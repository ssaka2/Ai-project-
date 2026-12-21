"""Exercise the whole local placement flow using synthetic sample cases."""
import os
import tempfile
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from office import make_server


def run():
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        server = make_server(Path(tmp) / 'test.sqlite3', 0)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            browser = pw.chromium.launch(executable_path=os.getenv('OFFICE_TEST_CHROMIUM'))
            page = browser.new_page(viewport={'width':390,'height':844})
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            url = f'http://127.0.0.1:{server.server_port}'
            page.goto(url + '/staffing/')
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
                if stage == 'applied':
                    expect(page.locator('#detail a')).to_have_attribute('href','https://example.org/demo/yes')
                page.locator('#advance select').select_option(stage)
                page.locator('#advance [name=evidence]').fill(proof)
                page.locator('#advance button').click()
                expect(case.locator('.badge')).to_have_text(stage)
            page.reload()
            expect(case.locator('.badge')).to_have_text('placed')
            assert not errors, errors
            browser.close()
        finally:
            server.shutdown()
            server.server_close()
            thread.join()


if __name__ == '__main__':
    run()
