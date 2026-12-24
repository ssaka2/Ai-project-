# Dependency maintenance

The repository's `.github/dependabot.yml` configures weekly update checks.

| Coverage | Location |
| --- | --- |
| GitHub Actions | `.github/workflows/` |
| NuGet application and test dependencies | Root solution |
| MCP Python SDK | `portfolio/mcp-knowledge-tools/` |
| JSON Schema validation | `portfolio/ai-response-contract-lab/` |
| Playwright browser verification | `portfolio/booking-web-api/requirements-browser.txt` |
| .NET SDK and runtime container tags | `Dockerfile` |
| Mailpit and SQL Server container tags | `compose.yaml` |

Updates are proposed as pull requests. This configuration does not automatically merge updates or deploy applications. Check the Dependabot update logs to confirm each scheduled check ran successfully; saving the configuration is not evidence that every dependency is current.

## One-time cleanup for CVE-2026-136567

On machines that restored packages with an affected SDK, updating the SDK
alone can leave packages from unintended feeds in the cache. Follow
[Microsoft's advisory](https://github.com/dotnet/announcements/issues/548).
Install .NET 10 SDK 10.0.405 or a later compatible .NET 10 SDK. From the
repository root, check `dotnet --version` before continuing.

Close IDEs and stop builds first. The clear command affects all projects for
the current user. Confirm access to the intended feeds before clearing.
On persistent runners, invalidate saved NuGet package caches before the next
job so they cannot repopulate the local cache. Use fresh runners for CI.

```sh
dotnet nuget locals all --clear
dotnet tool restore
dotnet restore AiCareerDesk.slnx
dotnet build AiCareerDesk.slnx -c Release --no-restore
dotnet build portfolio/booking-web-api/BookingApi.csproj -c Release
dotnet build portfolio/support-ticket-api/SupportTickets.csproj -c Release
dotnet list AiCareerDesk.slnx package --vulnerable --include-transitive
```

For Docker builds, rebuild from fresh base images without cached restore
layers using `docker build --pull --no-cache -t careerdesk:verified .`.
Review the audit output and run the integration tests before deploying.

## Review an update

1. Read the dependency's release notes, including migrations and breaking changes.
2. Wait for the relevant GitHub Actions jobs to pass on the proposed commit.
3. For .NET or container changes, require CareerDesk's SQL Server, email, browser, Docker startup, and restart checks.
4. For Playwright changes, require booking tests in Chromium, Firefox, WebKit, and the narrow Chromium viewport, plus the published-package checks.
5. Merge the verified change. Keep the previous successful commit available for rollback.

.NET container minor and patch changes are grouped so SDK and runtime images can be reviewed together. Major .NET container and SQL Server upgrades require a deliberate compatibility review and are excluded from these automatic version proposals. The local `ai-career-desk:local` image is built from this repository and is excluded from Compose registry updates.

## Manual review still required

- Go and Rust toolchain versions embedded in workflow commands and documentation.
- Node.js and .NET runtime selections in workflow inputs and project target frameworks.
- Image tags embedded in shell commands, including the Mailpit test inbox in `.github/workflows/ci.yml`. Keep that version aligned when updating Compose's Mailpit image.
- Changes behind floating container tags such as `10.0` and `2022-latest`; an unchanged tag does not mean identical image contents.
- Real Ollama models, external services, deployment configuration, and production credentials.

Go Health Probe, Rust Log Metrics, and the two Node.js services currently have no third-party package dependencies. Add dependency monitoring when introducing such packages.

See [GitHub's supported ecosystems](https://docs.github.com/en/code-security/reference/supply-chain-security/supported-ecosystems-and-repositories) for supported update mechanisms.

## October 16, 2026 security maintenance

The post-merge audit in Actions run 38851990043 found
`System.Security.Cryptography.Pkcs` 10.0.0 transitively in both the web and test
projects. The web project explicitly pins this package to address
GHSA-846f-f764-76mx and GHSA-2fmv-rv2c-59x7. See the current version in
`src/AiCareerDesk.Web/AiCareerDesk.Web.csproj`. This reference flows to the test
project through its project reference; do not remove it until the resolved
transitive dependency is independently patched. The advisory gate remains enabled.

Compare the `axllent/mailpit` image in `.github/workflows/ci.yml` with the one in
`compose.yaml`. Update both in the same PR. The browser tests use the standalone
CI inbox for email confirmation and password reset. The Compose smoke test alone
does not verify those flows.

Validation requires the existing dependency audit, SQL and browser tests, and
Docker startup/restart checks to pass on the fix commit. This dependency change
does not supply production SQL, SMTP, storage, or a public deployment.
