import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path
from office import Office
from staffing.service import Desk


class Workflow(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.office = Office(Path(tmp.name) / 'workspace.sqlite3')
        self.desk = Desk(self.office)
        self.act = self.desk.act
        self.act('demo', {})
        state = self.desk.snapshot()
        self.ready, self.blocked = state['items']
        self.candidate = state['candidates'][0]

    def advance(self, stage, evidence=''):
        self.act('transition', dict(id=self.ready['id'], target=stage, evidence=evidence))

    def test_confirmation_chain_persists(self):
        self.advance('approved')
        with self.assertRaises(ValueError):
            self.advance('applied')
        self.advance('applied', 'Employer email 124')
        self.advance('interview')
        self.advance('offer', 'Offer letter')
        self.advance('accepted', 'Candidate confirmed')
        with self.assertRaises(ValueError):
            self.advance('placed', 'Started work on 2099-01-01')
        self.advance('placed', 'Started work on 2025-01-01')
        case = Desk(self.office).snapshot()['items'][0]
        self.assertEqual(case['stage'], 'placed')
        self.assertEqual(case['history'][2]['evidence'], 'Employer email 124')
        self.assertIn('C#', case['evidence'])

    def test_blocker_consent_and_deletion(self):
        with self.assertRaises(ValueError):
            self.act('transition', dict(id=self.blocked['id'], target='approved'))
        self.advance('approved')
        self.act('candidate', dict(self.candidate, consent=False))
        with self.assertRaises(ValueError):
            self.advance('approved')
        self.act('erase', self.candidate)
        self.assertFalse(self.desk.snapshot()['items'])

    def test_sync_is_idempotent_and_isolates_errors(self):
        for name in ('alpha', 'beta'):
            self.act('board', dict(provider='lever', board=name))
        job = dict(self.desk.snapshot()['jobs'][0], url='https://example.org/test')
        job.pop('demo')
        with patch('staffing.sourcing.fetch_jobs', side_effect=[
                [job], ValueError('offline'), [dict(job,url=job['url']+'?utm_source=x')], []]):
            self.assertIn('1 boards failed', self.act('sync', {}))
            self.assertIn('0 new jobs', self.act('sync', {}))
        self.assertEqual(len(self.desk.snapshot()['jobs']), 3)
        self.assertEqual(len(self.desk.snapshot()['items']), 2)

    def test_stale_review(self):
        rev = self.desk.snapshot()['revision']
        self.act('candidate', self.candidate)
        with self.assertRaises(ValueError):
            self.act('transition', dict(id=self.ready['id'], target='approved', revision=rev))

    def test_local_brief_never_advances_stage(self):
        with patch('ai_staff.model_name', return_value='demo'), patch(
                'ai_staff.generate', return_value='Check the SQL examples.') as generate:
            self.act('brief', self.ready)
            self.assertNotIn(self.candidate['email'], generate.call_args.args[1])
        self.assertEqual(self.desk.snapshot()['items'][0]['stage'], 'prepared')

    def listing_fixture(self):
        candidate = dict(self.candidate, email='realistic@example.org')
        candidate.pop('demo')
        candidate.pop('id')
        self.act('candidate', candidate)
        self.act('board', dict(provider='greenhouse', board='example'))
        row = dict(company='Example', title='Software Engineer', description='C# and SQL Server .NET',
                   location='Chicago, IL', country='US', remote=False, sponsorship='yes',
                   url='https://example.org/jobs/1')
        self.scan([row])
        self.ready = self.desk.snapshot()['items'][-1]
        return row

    def scan(self, rows):
        with patch('staffing.sourcing.fetch_jobs', side_effect=[rows]):
            self.act('sync', {})
        return self.desk.snapshot()['jobs'][-1]

    def test_missing_and_failed_feed_pause_without_closing(self):
        row = self.listing_fixture()
        self.advance('approved')
        before = self.desk.snapshot()['jobs'][-1]
        approved_item = self.desk.snapshot()['items'][-1]
        for result in ([], ValueError('offline'), [dict(row, description='')]):
            job = self.scan(result)
            self.assertEqual(job['listing'], 'unverified')
            self.assertEqual(job['verified_at'], before['verified_at'])
            with self.assertRaisesRegex(ValueError, 'Verify'):
                self.advance('applied', 'Receipt')
            self.assertEqual(self.scan([row])['listing'], 'open')
            before = self.desk.snapshot()['jobs'][-1]
            self.assertEqual(self.desk.snapshot()['items'][-1], approved_item)

    def test_changed_reopened_and_submitted(self):
        row = self.listing_fixture()
        self.advance('approved')
        self.scan([dict(row, description='SQL Server', url=row['url']+'?utm_source=x')])
        item = self.desk.snapshot()['items'][-1]
        self.assertEqual(item['stage'], 'prepared')
        self.assertEqual(item['id'], self.ready['id'])
        self.assertNotEqual(item['score'], self.ready['score'])
        closed = dict(url=row['url'], closed=True)
        self.scan([closed])
        self.assertEqual(self.scan([])['listing'], 'closed')
        self.assertFalse(self.desk.snapshot()['items'][-1]['resume'])
        with self.assertRaisesRegex(ValueError, 'Verify'):
            self.advance('approved')
        self.scan([row])
        self.advance('approved')
        self.advance('applied', 'Test receipt')
        sent = self.desk.snapshot()['items']
        for rows in ([closed], [row], [dict(row, description='New requirements')]):
            self.scan(rows)
            self.assertEqual(self.desk.snapshot()['items'], sent)

    def test_legacy_and_expired_checks_require_employer_evidence(self):
        self.listing_fixture()
        job = self.desk.snapshot()['jobs'][-1]
        for date in (None, '2000-01-01T00:00:00Z', '2099-01-01T00:00:00Z'):
            self.desk.write(lambda s: s['jobs'][-1].update(verified_at=date))
            with self.assertRaisesRegex(ValueError, 'Verify'):
                self.advance('approved')
        self.act('listing', dict(job, status='open', evidence='Employer confirmed'))
        self.advance('approved')
