# Sai Sandeep Saka · Full-stack .NET developer

I build web applications with C#, ASP.NET Core, and SQL Server. My portfolio covers the path from a browser interaction to a database transaction, with tests for what happens when requests overlap or a service restarts.

CareerDesk helps job seekers track applications and tailor resumes. Each draft keeps a snapshot of the original job and resume so later edits preserve what the applicant worked from.

[Run CareerDesk locally](#start-the-full-stack) · [Take the five-minute tour](docs/project-guide.md) · [Browse the portfolio](portfolio/README.md)

[![CareerDesk build](https://github.com/ssaka2/Ai-project-/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ssaka2/Ai-project-/actions/workflows/ci.yml)
[![Portfolio tests](https://github.com/ssaka2/Ai-project-/actions/workflows/portfolio.yml/badge.svg?branch=main)](https://github.com/ssaka2/Ai-project-/actions/workflows/portfolio.yml)

## Featured full-stack work

**[Answer Review](portfolio/answer-review/)** · TypeScript, Node.js, SQLite  
Compare candidate AI answers with source excerpts and record a verdict in the browser. The server persists each decision and prevents a second reviewer from overwriting it. Run locally with Node.js 24.

**[Appointment Booking](portfolio/booking-web-api/)** · ASP.NET Core, JavaScript, Playwright  
Follow a reservation from the browser to the API, then inspect the tests for competing bookings and restart persistence.

## Engineering walkthroughs

| Project | Engineering question |
| --- | --- |
| [CareerDesk](src/AiCareerDesk.Web/) | How can two sessions edit a job record without silently overwriting each other? |
| [Appointment Booking API](portfolio/booking-web-api/) | What happens when two clients try to reserve the same appointment? |
| [MCP Knowledge Tools](portfolio/mcp-knowledge-tools/) | How can an agent retrieve a document and cite the source it used? |
| [OpenTelemetry Trace Inspector](portfolio/otel-trace-inspector/) | Which spans account for latency and errors within a request? |

[Try the browser Web Lab](https://sandeep-ai-engineering-lab.ssaka2.chatgpt.site) · [Download built projects](portfolio/README.md#download-built-projects) · [Set up a development VM](docs/portfolio-vm.md)

## Local AI Office task board

[Open the AI Office project](portfolio/ai-office/) for a local task board with customizable agent roles, scheduled starts, review history, and SQLite persistence. This original project is a manual planning workspace; it does not execute AI agents. Run `python portfolio/ai-office/office.py` and open `http://127.0.0.1:4521`.

## External projects to explore

- **[Agents Office](https://github.com/ajsahni/agents-office)** — an independent project by AJ Sahni / Sahni.ai. Follow the upstream README for installation and usage.
- **[Agents Office license](https://github.com/ajsahni/agents-office/blob/main/LICENSE)** — PolyForm Noncommercial 1.0.0 with Sahni.ai additional terms.

This is an external reference, not an original portfolio project or an included dependency. Agents Office is not bundled, integrated, deployed, or tested by this repository. Its additional terms restrict rebranding and bundling with another product or system.

## Evidence you can inspect

- [Application CI](.github/workflows/ci.yml) builds CareerDesk, audits dependencies, runs SQL and browser tests, and verifies Docker restart.
- [Portfolio CI](.github/workflows/portfolio.yml) tests Python 3.11–3.14 and the .NET, Node.js, Go, Rust, and VPN projects.
- [VM verification](docs/vm-verification-2026-10-02.md) records 66/66 CareerDesk tests, four booking browser configurations, and container/tunnel checks against a specific commit.
- Every project documents setup and limits. Synthetic examples work without paid model APIs; real Ollama inference needs a separately installed model.

## What you can do

- Register, confirm email, sign in, recover a password, and delete your account.
- Keep private job records with descriptions, links, notes, and status filters.
- Track dashboard counts and timestamped status changes.
- Save base resumes, create independent job-specific drafts, and download text.
- Preserve original resume/job snapshots even after editing or deleting sources.
- Optionally generate AI suggestions and skill gaps, then review before applying.
- Receive a conflict message when another session has changed a record you are editing or deleting.
- Export your account details, jobs, history, resumes, drafts, and suggestions as JSON.

AI is disabled by default. Core tracking and editing work without an API key.
[Import US software jobs](docs/job-import.md) from pasted JSON or a configured feed. CareerDesk does not submit applications.

## Start the full stack

Install Docker with Compose v2 and Linux container support.

```sh
git clone https://github.com/ssaka2/Ai-project-.git
cd Ai-project-
git checkout main
python3 scripts/setup.py
docker compose up --build -d --wait web
```

On Windows, replace the Python command with
`powershell -File scripts/setup.ps1`.

Open http://localhost:8080. Register with a test address, then open the
confirmation email in the local inbox at http://localhost:8025.
Sign in → save a job → save a base resume → create, edit, and download a draft.

SQL Server, the web app, migrations, and a local SMTP inbox run together.
Database data and application keys persist across restarts.
See [full setup and production configuration](docs/full-stack-setup.md)
for .NET SDK development, ports, updates, and account behavior.

For the free Azure target, start with the [read-only deployment diagnostics](docs/azure-free-deployment.md).
For Railway, see [deployment configuration and required service settings](docs/railway-deployment.md).

This is a runnable development version. Public hosting and live AI evaluation
remain release work.

## Workflow details

Choose Applied only after submitting the application yourself.
Statuses: Saved, Applied, Interviewing, Offer, Rejected, Withdrawn.
Actual status changes record their old/new value and UTC time in the same database
transaction. Saving without a status change adds no event.

Drafts start as copies of base resumes. AI suggestions remain separate until
accepted. Jobs, base resumes, drafts, and AI acceptance detect stale edits and
preserve submitted text for comparison. Open the latest record and transfer the
edits you want to keep after a conflict.

Deleting a source job or resume preserves existing draft snapshots.
Deleting a draft removes its snapshots and suggestions.
Deleting an account removes its associated records.

## Technology and structure

.NET 10, Razor Pages, Identity, EF Core, SQL Server, MailKit, xUnit,
Playwright, Docker Compose, and GitHub Actions.

| Path | Responsibility |
| --- | --- |
| src/AiCareerDesk.Web/Pages | Dashboard, jobs, resumes, drafts, review UI |
| src/AiCareerDesk.Web/Areas/Identity | Account pages and sign-in behavior |
| src/AiCareerDesk.Web/Models | Entities and validated inputs |
| src/AiCareerDesk.Web/Data | DbContext, design-time factory, migrations |
| src/AiCareerDesk.Web/Services | Owner-scoped operations, AI, SMTP |
| tests/AiCareerDesk.Web.Tests | Service, SQL Server, HTTP, Chromium/Firefox/WebKit tests |
| Dockerfile, compose.yaml | Local full-stack deployment |
| scripts | Local configuration setup |
| docs | Scope, setup, backlog, verification |
| .github/workflows | Build, audit, test, deployment checks |

## Verification

```sh
dotnet restore AiCareerDesk.slnx
dotnet tool restore
dotnet build AiCareerDesk.slnx --configuration Release
dotnet test AiCareerDesk.slnx --configuration Release
dotnet ef migrations has-pending-model-changes --project src/AiCareerDesk.Web
```

SQL tests require TEST_SQL_CONNECTION pointing to a disposable SQL Server database.
Browser tests additionally require RUN_BROWSER_TESTS=true, Chromium, Firefox, and WebKit installed
with the built test project's playwright.ps1 script, and Mailpit on ports
1025/8025. These tests are explicitly skipped when their prerequisites are absent.

CI provisions these dependencies, runs all tests, checks package advisories and
committed migrations, then builds and restarts the Docker stack.
See [verification results and limits](docs/verification.md).
Only use synthetic test data in disposable databases.

## Remaining milestones

1. Configure and evaluate the [optional AI provider](docs/ai-setup.md).
2. Complete manual keyboard/screen-reader review.
3. Deploy with production HTTPS/SMTP/SQL, protected persistent keys, and tested backups.

See [MVP scope](docs/mvp.md) and [implementation tasks](docs/backlog.md).
Google sign-in, feeds, PDF/DOCX processing, reminders, and automatic applications
are outside this version.

## License

No license has been selected.

