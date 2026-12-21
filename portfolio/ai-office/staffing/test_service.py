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
