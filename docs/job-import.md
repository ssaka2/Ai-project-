# Import US software jobs

Sign in, open My job dashboard → Import jobs, and paste a JSON array. Only use data you have permission to import.

```json
[
  {
    "source": "Example Careers",
    "id": "123",
    "company": "Example",
    "title": "Software Engineer",
    "country": "US",
    "location": "Chicago, IL",
    "description": "Build ASP.NET Core APIs",
    "url": "https://example.org/jobs/123"
  }
]
```

Use strings. Location and description are optional. Use a stable source namespace including the employer if IDs are employer-specific. IDs are case-sensitive. Each URL should identify one opening. Remote roles need an explicit US, USA or United States country. Software title matching is heuristic. Clear the stack checkbox to include other software roles. Search matches a literal substring. The dashboard includes descriptions and sources in search and retains its status filter.

For on-demand feed import, set Jobs__FeedUrl to a trusted HTTPS endpoint serving this same JSON format. Leave unset to disable. Redirects are disabled. No scheduled polling or scraping. Limit each batch to 250 listings and 1 MiB. Invalid rows are counted separately. A malformed document is rejected before writes.

Each account has unique indexes on source plus ID and on normalized original URL. Matching uses either key, plus current application links including manual entries. URL matching ignores utm_* and gh_src, query order and trailing path slashes. Paths and fragments retain case. Existing jobs are skipped without edits. Within a batch, title skill matches take priority over description matches, then input order. Inserts commit individually so a failed batch can be retried. Manual saves remain unrestricted. Records without a matching key or URL, including syndicated jobs with entirely different identifiers and links, can still duplicate.

## Verification and rollout

Run dotnet test AiCareerDesk.slnx and dotnet ef migrations has-pending-model-changes --project src/AiCareerDesk.Web. Run the SQL Server suite with TEST_SQL_CONNECTION on a disposable database. Apply AddJobImports through the migration bundle before starting the updated app. Import the example twice in one account and once in another. Expect one job per account. Verify dashboard search, CSV, and edited status after another import. Rolling back the migration drops import identifiers and source metadata but keeps job records.
