import unittest
from staffing.intake import prepare


class IntakeTests(unittest.TestCase):
    def setUp(self):
        self.person = dict(name="Example Candidate", email="demo@example.com",
                           experience="Built internal tools.", target_role="Developer",
                           authorization="authorized", future_sponsorship=False,
                           locations=["Chicago"], skills=["Python", "C#", "SQL Server", "c#"])
        self.job = dict(company="Example Inc", title="Senior Developer",
                        location="Chicago, IL", country="U.S.A.", remote=False,
                        url="https://example.com/job", sponsorship="unknown",
                        description="C# and SQL Server. Must have 20 years in Rust.")

    def test_relevance_and_truth(self):
        result = prepare(self.person, self.job)
        self.assertEqual(result["score"], 67)
        self.assertEqual(result["evidence"], ["C#", "SQL Server"])
        self.assertEqual(result["questions"] + result["blockers"], [])
        self.assertIn("C#, SQL Server, Python", result["resume"])
        self.assertIn(self.person["experience"], result["resume"])
        self.assertNotIn("Rust", result["resume"] + result["cover_letter"])
        self.assertNotIn("Python", result["cover_letter"])

    def test_punctuation(self):
        self.person["skills"] = ["C", "C#", ".NET", "Java", "C++", "SQL", "Go"]
        self.job["description"] = "C# .NET C++, JavaScript, PostgreSQL, Django"
        self.assertEqual(prepare(self.person, self.job)["evidence"], ["C#", ".NET", "C++"])

    def test_sponsorship(self):
        self.person["future_sponsorship"] = True
        self.assertTrue(prepare(self.person, self.job)["questions"])
        self.job["sponsorship"] = "no"
        self.assertTrue(prepare(self.person, self.job)["blockers"])
        self.person.update(authorization="needs_sponsorship", future_sponsorship=False)
        self.assertTrue(prepare(self.person, self.job)["blockers"])
        self.job["sponsorship"] = "yes"
        self.assertFalse(prepare(self.person, self.job)["blockers"])

    def test_region(self):
        self.job.update(remote=True, country="Canada")
        self.assertTrue(prepare(self.person, self.job)["blockers"])
        self.job.update(remote=False, country="US", location="Austin, TX")
        self.assertTrue(prepare(self.person, self.job)["questions"])

    def test_missing(self):
        result = prepare({}, {})
        self.assertEqual(result["score"], 0)
        self.assertTrue(result["questions"])
        self.assertEqual(result["resume"], "")
        self.assertNotIn("None", result["cover_letter"])

    def test_bad_link(self):
        for url in ("javascript:alert(1)", "https://[", "https://a@b"):
            self.assertTrue(prepare(self.person, dict(self.job, url=url))["questions"])


if __name__ == "__main__":
    unittest.main()
