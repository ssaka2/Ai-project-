"""Exercise the whole local placement flow using synthetic sample cases."""
import json
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import tempfile
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from office import make_server


def run(hosted=False):
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        if hosted:
            directory = Path(__file__).parent / 'staffing/web/public'
            server = ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=str(directory)))
        else:
            server = make_server(Path(tmp) / 'test.sqlite3', 0)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            browser = pw.chromium.launch(executable_path=os.getenv('OFFICE_TEST_CHROMIUM'))
            page = browser.new_page(viewport={'width':390,'height':844})
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            url = f'http://127.0.0.1:{server.server_port}'
            page.goto(url + ('/' if hosted else '/staffing/'))
            page.locator('#demo').click()
            expect(page.locator('.case')).to_have_count(2)
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            page.locator('.case').filter(has_text='Prairie Software').click()
            expect(page.locator('option[value=approved]').and_(page.locator('#advance option'))).to_have_count(0)
            page.locator('#close').click()
            page.set_viewport_size({'width':1300,'height':850})
            case = page.locator('.case').filter(has_text='Lakefront Labs')
            for stage, proof in [('approved',''),('applied','Demo receipt'),('interview',''),
                                 ('offer','Demo offer'),('accepted','Demo acceptance'),
                                 ('placed','Started work on 2025-04-01')]:
                case.click()
                if hosted and stage == 'applied':
                    expect(page.get_by_role('button', name='Copy résumé')).to_be_visible()
                    expect(page.locator('a[href^="mailto:"]')).to_have_count(0)
                if stage == 'applied':
                    expect(page.locator('#detail a')).to_have_attribute('href','https://example.org/demo/yes')
                page.locator('#advance select').select_option(stage)
                page.locator('#advance [name=evidence]').fill(proof)
                page.locator('#advance button').click()
                expect(case.locator('.badge')).to_have_text(stage)
            page.reload()
            expect(case.locator('.badge')).to_have_text('placed')
            if hosted:
                page.route('**/api/jobs?*', lambda route: route.fulfill(json={'jobs': [
                    dict(company='Demo Corp', title='Software Engineer', postingId='345', location='Chicago, IL', country='US',
                         url='https://example.org/demo/job1', description='C# developer')
                ]}))
                page.locator('[data-view=sources]').click()
                page.get_by_text('+ Add board').click()
                page.locator('[name=board]').fill('example')
                page.get_by_text('Connect', exact=True).click()
                expect(page.get_by_text('Ready to sync')).to_be_visible()
                page.get_by_role('button', name='Sync now', exact=True).click()
                expect(page.get_by_text('1 new jobs · 0 unavailable boards')).to_be_visible()
                page.get_by_role('button', name='Sync now', exact=True).click()
                expect(page.get_by_text('0 new jobs · 0 unavailable boards')).to_be_visible()
                page.reload()
                page.locator('[data-view=jobs]').click()
                expect(page.get_by_text('Demo Corp', exact=False)).to_have_count(1)
                page.locator('#search').fill('Demo Corp')
                page.get_by_text('Preview CareerDesk export').click()
                preview = page.get_by_label('CareerDesk JSON').input_value()
                assert json.loads(preview) == [dict(source='greenhouse/example', id='345',
                    company='Demo Corp', title='Software Engineer', location='Chicago, IL', country='US',
                    url='https://example.org/demo/job1', description='C# developer')]
                with page.expect_download() as download:
                    page.get_by_text('Download JSON').click()
                assert download.value.path().read_text() == preview
                if output := os.getenv('STAFFING_EXPORT'):
                    download.value.save_as(output)
                page.locator('#close').click()
                # A pending role has greater literal overlap, but ranks below a stronger scored role.
                cloud = dict(boards=[], revision=1, cloud=True, health='Test scan passed',
                             candidates=[dict(id='c', name='Sample', target_role='Developer', consent=True,
                                              email='sample@example.org', skills=['C#'], locations=['Chicago'],
                                              experience='Built C# applications', authorization='opt_pending',
                                              availability='After graduation and OPT approval', future_sponsorship=True)],
                             jobs=[], items=[])
                for number, company in enumerate(['Pending Systems', 'Lakefront API']):
                    cloud['jobs'].append(dict(id=number, title='Developer', location='Chicago', company=company,
                                              country='US', url=f'https://example.org/jobs/{number}',
                                              description='Requires C# and SQL Server.', listing='unverified'))
                    cloud['items'].append(dict(id=str(number), job_id=number, candidate_id='c',
                                               stage='prepared', score=50 if number else 75, evidence=['C#'],
                                               history=[], questions=[], blockers=[],
                                               task=dict(agent='Intake', action='Verify details.')))
                cloud['items'][0]['fitPending'] = True
                cloud['items'][1].update(semantic=80, fit=dict(score=92, coverage=100, years='4+ years',
                                         profileYears='5 years', matched=['C#', 'SQL Server'], other=[]))
                # Offline fixture only. Reject the same malformed strings as the hosted worker.
                requests = []
                delayed = []
                cors = {'access-control-allow-origin':'*','access-control-allow-headers':'content-type,x-desk-key'}

                def cloud_reply(route):
                    key = route.request.headers.get('x-desk-key', '')
                    requests.append(route.request.post_data_json['action'])
                    if key == 'ab' * 24:
                        route.fulfill(headers=cors, json=cloud)
                    elif key == 'cc' * 24:
                        route.fulfill(headers=cors, status=403, json={'error':'Invalid access key.'})
                    elif key == 'ee' * 24:
                        delayed.append(route)
                    else:
                        route.fulfill(headers=cors, status=401, json={'error':'Unlock cloud access.'})

                page.route('https://szalpqiidotcpkvzawuz.supabase.co/**', cloud_reply)
                page.set_viewport_size({'width':390,'height':844})
                page.get_by_role('button', name='Cloud desk').click()
                field = page.get_by_label('Operator key', exact=True)
                unlock = page.get_by_role('button',name='Unlock cloud')
                expect(field).to_have_attribute('type','password')
                for invalid in ('   ', 'staffing_operator', 'x' * 48, 'dd' * 32):
                    field.fill(invalid)
                    unlock.click()
                    expect(page.locator('#error')).to_contain_text('48')
                    expect(page.locator('#mode')).to_contain_text('Local desk')
                    assert page.locator('#modal').evaluate('(el) => el.scrollWidth <= el.clientWidth')
                    assert not requests
                field.fill('cc' * 24)
                unlock.click()
                expect(page.locator('#error')).to_contain_text('rejected')
                expect(field).to_have_value('')
                expect(page.locator('#mode')).to_contain_text('Local desk')
                assert requests == ['state']
                # A late response after cancellation must not switch accounts or save a key.
                field.fill('ee' * 24)
                with page.expect_request('**/functions/v1/staffing'):
                    unlock.click()
                expect(page.get_by_role('button',name='Checking key…')).to_be_disabled()
                page.locator('#close').click()
                with page.expect_response('**/functions/v1/staffing'):
                    delayed.pop().fulfill(headers=cors, json=cloud)
                page.get_by_role('button', name='Cloud desk').click()
                expect(field).to_have_value('')
                expect(page.locator('#mode')).to_contain_text('Local desk')
                field.fill('  ' + 'AB' * 24 + '  ')
                unlock.click()
                expect(page.locator('#mode')).to_contain_text('Test scan passed')
                assert requests == ['state'] * 3
                page.reload()
                expect(page.locator('#mode')).to_contain_text('Test scan passed')
                first = page.locator('.case').first
                expect(first).to_contain_text('Lakefront API')
                expect(first).to_contain_text('Fit 92/100')
                expect(page.locator('.case').last).to_contain_text('AI fit pending')
                page.set_viewport_size({'width':390,'height':844})
                first.click()
                expect(page.locator('.fit')).to_contain_text('C#, SQL Server')
                expect(page.locator('.fit')).to_contain_text('4+ years')
                for requirement in ('accepts pending OPT', 'start condition', 'future H-1B sponsorship'):
                    expect(page.locator('#detail summary').filter(has_text=requirement)).to_have_count(1)
                expect(page.locator('#advance option[value=approved]')).to_have_count(0)
                assert page.locator('#modal').evaluate('(el) => el.scrollWidth <= el.clientWidth')
                page.locator('#close').click()
                # One recognized technology splits technical credit with literal overlap.
                cloud['items'][1].update(semantic=87, score=11, fit=dict(score=68, coverage=100, overlap=11,
                                         singleMatch=True, matched=['JavaScript'], other=[]))
                page.locator('#refresh').click()
                expect(first).to_contain_text('Pending Systems')
                limited = page.locator('.case').last
                expect(limited).to_contain_text('Fit 68/100')
                limited.click()
                expect(page.locator('.fit')).to_contain_text('Only one technology')
                expect(page.locator('.fit')).to_contain_text('30% from technology coverage (100%)')
                expect(page.locator('.fit')).to_contain_text('30% from skill overlap (11%)')
                expect(page.locator('.fit')).to_contain_text('40% from AI similarity (87/100)')
                assert page.locator('#modal').evaluate('(el) => el.scrollWidth <= el.clientWidth')
                page.locator('#close').click()
                cloud['items'][1].pop('fit')
                cloud['items'][1].pop('semantic')
                cloud['items'][1]['fitPending'] = True
                page.locator('#refresh').click()
                expect(page.locator('.fit-score')).to_have_count(0)
                expect(first).to_contain_text('Pending Systems')
                page.set_viewport_size({'width':1300,'height':850})
                page.get_by_role('button',name='Verify mailbox').click()
                expect(page.locator('input[name=code]')).to_have_attribute('type','password')
                page.locator('#close').click()
                page.get_by_role('button',name='Lock cloud').click()
                expect(case.locator('.badge')).to_have_text('placed')
            if not hosted:
                page.locator('[data-view=jobs]').click()
                page.get_by_text('Preview CareerDesk export').click()
                expect(page.locator('#detail')).to_contain_text('0 of 2 visible jobs ready')
                expect(page.get_by_text('Download JSON')).to_have_count(0)
            assert not errors, errors
            browser.close()
        finally:
            server.shutdown()
            server.server_close()
            thread.join()


if __name__ == '__main__':
    run()
    run(hosted=True)
