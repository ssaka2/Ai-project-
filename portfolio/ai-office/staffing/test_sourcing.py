import io
import json
import unittest
from unittest.mock import patch

from staffing import sourcing


class SourcingTests(unittest.TestCase):
    def setUp(self):
        self.job = dict(company='Acme', title='Engineer', location='Chicago, IL',
                        url='https://careers.example.org/jobs?id=5')

    def fetch(self, provider, fixture):
        with patch.object(sourcing, 'build_opener') as builder:
            opener = builder.return_value
            opener.open.return_value = io.BytesIO(json.dumps(fixture).encode())
            result = sourcing.fetch_jobs(provider, 'Acme')
            self.assertIsInstance(builder.call_args.args[0], sourcing._NoRedirect)
            self.assertEqual(opener.open.call_args.kwargs['timeout'], 10)
            self.assertTrue(opener.open.call_args.args[0].startswith(
                'https://api.lever.co/' if provider == 'lever' else 'https://boards-api.greenhouse.io/'))
            return result

    def test_export_preserves_board_ids(self):
        from staffing.service import add_jobs
        row = dict(title='Developer', location={'name':'Chicago, IL'},
                   absolute_url=self.job['url'], content='C#')
        board = dict(provider='greenhouse', board='Acme')
        state = dict(jobs=[], items=[], candidates=[])
        add_jobs(state, self.fetch('greenhouse', {'jobs':[row]}), board)
        job, = state['jobs']
        original = job['id']
        add_jobs(state, self.fetch('greenhouse', {'jobs':[dict(row, id=123)]}), board)
        self.assertEqual((job['id'], job['postingId'], job['source']), (original, '123', 'greenhouse/acme'))
        lever = dict(text='Developer', categories={'location':'Remote'}, country='US',
                     hostedUrl='https://jobs.lever.co/acme/AbC', id='AbC')
        self.assertEqual(self.fetch('lever', [lever])[0]['postingId'], 'AbC')

    def test_greenhouse(self):
        item = dict(title='Engineer', location={'name': 'Chicago, IL'},
                    absolute_url=self.job['url'], content='&lt;p&gt;C# &amp; SQL&lt;/p&gt;')
        jobs = self.fetch('greenhouse', {'jobs': [item, None, {},
            dict(item, absolute_url=item['absolute_url']+'&gh_src=a'),
            dict(item, absolute_url='https://example.org/job2', location={'name': 'Remote'}),
            dict(item, absolute_url='https://example.org/job3', location={'name': 'Toronto, ON'})]})
        self.assertEqual(jobs, [dict(self.job, description='C# & SQL', remote=False,
                                     country='US', sponsorship='unknown')])

    def test_provider_state_names_and_case(self):
        for location in ['Chicago, Illinois', 'New York, New York', 'Chicago, iL 60601', 'Boston, ma (Hybrid)']:
            with self.subTest(location=location):
                gh = dict(title='Engineer', location={'name': location}, absolute_url=self.job['url'])
                lever = dict(text='Engineer', categories={'location': location}, hostedUrl=self.job['url'])
                self.assertEqual(len(self.fetch('greenhouse', {'jobs': [gh]})), 1)
                self.assertEqual(len(self.fetch('lever', [lever])), 1)
                self.assertFalse(self.fetch('lever', [dict(lever, country='CA')]))

    def test_lever(self):
        item = dict(text='Engineer', categories={'location':'Remote'}, country='us',
                    workplaceType='remote', hostedUrl='https://jobs.lever.co/acme/abc',
                    lists=[{'text':'Required', 'content':'<li>C#</li>'}])
        jobs = self.fetch('lever', [item, dict(item, country='CA', hostedUrl='https://jobs.lever.co/acme/def')])
        self.assertEqual(len(jobs), 1)
        self.assertEqual(jobs[0]['description'], 'Required C#')
        self.assertTrue(jobs[0]['remote'])
        self.assertEqual(sourcing.job_key(jobs[0]), sourcing.job_key({'url': item['hostedUrl']+'/apply'}))

    def test_manual(self):
        self.assertEqual(sourcing.normalize_job(dict(self.job, sponsorship='Yes'))['sponsorship'], 'yes')
        self.assertNotEqual(sourcing.job_key(self.job), sourcing.job_key(dict(self.job, url=self.job['url']+'9')))
        for row in [dict(country='IN'), dict(remote='false'), dict(location='London, UK'),
                    dict(url='javascript:alert(1)'), dict(url='https://example.org@evil.test'),
                    dict(url='https://127.0.0.1/jobs'), dict(url='http://example.org/test')]:
            with self.assertRaises(ValueError):
                sourcing.normalize_job(dict(self.job, **row))

    def test_bounds(self):
        self.assertEqual(len(self.fetch('greenhouse', {'jobs': [
            dict(title='Developer', location={'name':'USA'}, absolute_url='https://example.org/'+str(i))
            for i in range(110)]})), 100)
        with patch.object(sourcing, '_MAX_BYTES', 1), self.assertRaises(ValueError):
            self.fetch('lever', [])

    def test_no_redirects_or_arbitrary_requests(self):
        self.assertIsNone(sourcing._NoRedirect().redirect_request(None, None, 302, '', {}, 'https://example.org'))
        with patch.object(sourcing, 'build_opener') as builder:
            for slug in ['../bad', 'http://example.org', 'slug?x=1', 'bad/slug', '%2F', '']:
                with self.assertRaises(ValueError):
                    sourcing.fetch_jobs('lever', slug)
            builder.assert_not_called()
            builder.return_value.open.side_effect = TimeoutError()
            with self.assertRaises(ValueError):
                sourcing.fetch_jobs('greenhouse', 'acme')

    def test_explicit_closures_need_only_the_original_link(self):
        url = self.job['url']
        expected = [dict(url=url, closed=True)]
        self.assertEqual(self.fetch('greenhouse', {'jobs': [dict(status='closed', absolute_url=url)]}), expected)
        self.assertEqual(self.fetch('lever', [dict(closed=True, hostedUrl=url)]), expected)


if __name__ == '__main__':
    unittest.main()
