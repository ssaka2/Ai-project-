from unittest import TestCase, main
from staffing.pipeline import STAGES, transition, next_task


class PipelineTests(TestCase):
    def setUp(self):
        self.item = dict(stage="matched", questions=[], blockers=[], candidate_id=17,
                         updated_at="2026-12-18T14:00:00Z", history=[])

    def test_flow(self):
        result = self.item
        for target, evidence in [("prepared", ""), ("approved", ""), ("applied", "Receipt ABC"),
                                 ("interview", ""), ("interview", "Round 2"),
                                 ("offer", "Written offer"), ("accepted", "Signed letter"),
                                 ("placed", "Started work on 2026-12-21")]:
            result = transition(result, target, "", evidence, True, timestamp="2026-12-21T17:00:00Z")
        self.assertEqual(result["started_on"], "2026-12-21")
        self.assertEqual(result["candidate_id"], 17)
        self.assertEqual(len(result["history"]), 8)
        self.assertEqual(result["history"][2]["stage"], "applied")
        self.assertEqual(result["history"][2]["evidence"], "Receipt ABC")
        self.assertEqual(self.item["history"], [])
        self.assertEqual(self.item["stage"], "matched")

    def test_consent_and_qa(self):
        for stage, target in [("prepared", "approved"), ("approved", "applied")]:
            item = dict(self.item, stage=stage)
            for consent in [False, "true", 1, None]:
                with self.assertRaises(ValueError):
                    transition(item, target, "", "Receipt ABC", consent)
            for field in ("questions", "blockers"):
                blocked = dict(item, **{field: ["Unresolved"]})
                with self.assertRaises(ValueError):
                    transition(blocked, target, "", "Receipt ABC", True)
                self.assertEqual(next_task(blocked)["agent"], "Intake")

    def test_evidence(self):
        for stage, target in [("approved", "applied"), ("interview", "offer"),
                              ("offer", "accepted"), ("accepted", "placed")]:
            with self.assertRaises(ValueError):
                transition({"stage": stage}, target, "done", "  ", True)
        for evidence in ("Planned start", "Started work on 2026-02-29", "Started work on 2027-01-01"):
            with self.assertRaises(ValueError):
                transition({"stage": "accepted"}, "placed", "", evidence, True, timestamp="2026-12-21")

    def test_terminal_and_invalid(self):
        for stage in ["rejected", "withdrawn", "placed", "bad", "matched"]:
            with self.assertRaises(ValueError):
                transition({"stage": stage}, "applied", "", "ID abc", True)
        self.assertEqual(transition(self.item, "withdrawn", "", "", False)["stage"], "withdrawn")

    def test_tasks(self):
        for stage in STAGES:
            task = next_task({"stage": stage})
            self.assertEqual(set(task), {"agent", "action", "due"})
            self.assertEqual(task["due"], "")
        self.assertEqual(next_task(dict(self.item, stage="applied"))["due"], "2026-12-25")
        self.assertEqual(next_task(dict(self.item, updated_at="2026-12-19"))["due"], "2026-12-21")
        self.assertEqual(next_task(dict(self.item, stage="withdrawn"))["due"], "")

    def test_followup_and_rejection(self):
        follow = transition(dict(self.item, stage="applied"), "applied", "Checked portal", "Portal status", True)
        rejection = transition(follow, "rejected", "", "", False)
        self.assertIn("unknown", next_task(rejection)["action"])
        self.assertEqual(next_task(rejection)["due"], "2026-12-21")
        rejection = transition(follow, "rejected", "Employer requested Java", "", False)
        self.assertEqual(next_task(rejection)["agent"], "Learning")
        self.assertIn("feedback", next_task(rejection)["action"])


if __name__ == "__main__":
    main()
