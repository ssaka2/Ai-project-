using Microsoft.AspNetCore.Identity.UI.Services;
using AiCareerDesk.Web.Models;
using AiCareerDesk.Web.Services;
using AiCareerDesk.Web.Services.AI;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection.Extensions;
using System.Net;
using System.Text.RegularExpressions;
using AiCareerDesk.Web.Data;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
namespace AiCareerDesk.Web.Tests;

public sealed class SqlServerFactAttribute : FactAttribute
{
    public SqlServerFactAttribute()
    {
        if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("TEST_SQL_CONNECTION")))
            Skip = "Set TEST_SQL_CONNECTION to a disposable SQL Server database to run this test.";
    }
}

public class SqlServerWorkflowTests
{
    private static WebApplicationFactory<Program> Factory(bool enableFakeAi = false, bool requireConfirmation = false) =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Testing");
            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<IEmailSender>();
                services.AddSingleton<IEmailSender, RecordingEmailSender>();
            });
            if (enableFakeAi)
                builder.ConfigureTestServices(services =>
                {
                    services.RemoveAll<IResumeTailoringService>();
                    services.AddSingleton<IResumeTailoringService>(new TestTailoringProvider());
                });
            builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(
                new Dictionary<string, string?>
                {
                    ["ConnectionStrings:DefaultConnection"] = Environment.GetEnvironmentVariable("TEST_SQL_CONNECTION"),
                    ["Identity:RequireConfirmedAccount"] = requireConfirmation.ToString(),
                    ["Email:Enabled"] = "true", ["Email:Host"] = "test-only",
                    ["Email:FromAddress"] = "test@example.test"
                }));
        });

    private static HttpClient Client(WebApplicationFactory<Program> factory) =>
        factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new Uri("https://localhost"), AllowAutoRedirect = false
        });

    private static async Task<HttpResponseMessage> Post(HttpClient client, string path, Dictionary<string, string> fields, string? getPath = null)
    {
        var page = await client.GetAsync(getPath ?? path);
        Assert.Equal(HttpStatusCode.OK, page.StatusCode);
        var html = await page.Content.ReadAsStringAsync();
        var input = Regex.Match(html, "<input[^>]*name=\"__RequestVerificationToken\"[^>]*>");
        Assert.True(input.Success, "Expected a real antiforgery form token.");
        var value = Regex.Match(input.Value, "value=\"([^\"]+)\"").Groups[1].Value;
        fields["__RequestVerificationToken"] = WebUtility.HtmlDecode(value);
        foreach (Match hidden in Regex.Matches(html, """<input[^>]*type="hidden"[^>]*>"""))
        {
            var name = Regex.Match(hidden.Value, """name="([^"]+)""").Groups[1].Value;
            var hiddenValue = Regex.Match(hidden.Value, """value="([^"]*)""").Groups[1].Value;
            if (!string.IsNullOrEmpty(name)) fields.TryAdd(name, WebUtility.HtmlDecode(hiddenValue));
        }
        return await client.PostAsync(path, new FormUrlEncodedContent(fields));
    }

    private static async Task Register(HttpClient client, string email)
    {
        var response = await Post(client, "/Identity/Account/Register", new()
        {
            ["Input.Email"] = email, ["Input.Password"] = "Synthetic-Test-Password42!",
            ["Input.ConfirmPassword"] = "Synthetic-Test-Password42!"
        });
        Assert.Equal(HttpStatusCode.Redirect, response.StatusCode);
    }

    [SqlServerFact]
    public async Task MigrationRegistrationOwnershipAndResumeWorkflowWorkOnSqlServer()
    {
        var suffix = Guid.NewGuid().ToString("N");
        var aliceEmail = "alice-" + suffix + "@example.test";
        var bobEmail = "bob-" + suffix + "@example.test";
        Guid jobId;
        Guid resumeId;
        Guid draftId;
        await using (var factory = Factory())
        {
            using (var scope = factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
                await db.Database.MigrateAsync();
                Assert.NotEmpty(await db.Database.GetAppliedMigrationsAsync());
                Assert.False(db.Database.HasPendingModelChanges());
                await db.Database.MigrateAsync(); // Reapplying is safe.
                Assert.Empty(await db.Database.GetPendingMigrationsAsync());
            }
            using var alice = Client(factory);
            using var bob = Client(factory);
            using var ready = await alice.GetAsync("/health/ready");
            Assert.Equal(HttpStatusCode.OK, ready.StatusCode);
            Assert.True(ready.Headers.CacheControl?.NoStore);
            await Register(alice, aliceEmail);
            await Register(bob, bobEmail);
            Assert.Equal(HttpStatusCode.OK, (await alice.GetAsync("/Jobs")).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await bob.GetAsync("/Jobs")).StatusCode);

            var created = await Post(alice, "/Jobs/Create", new()
            {
                ["Input.Title"] = "Private developer job", ["Input.Company"] = "Example",
                ["Input.Description"] = "Original SQL Server job", ["Input.Status"] = "0",
                ["OwnerId"] = "forged-owner"
            });
            Assert.Equal(HttpStatusCode.Redirect, created.StatusCode);
            jobId = Guid.Parse(created.Headers.Location!.ToString().Split('/').Last());

            var resumeResponse = await Post(alice, "/Resumes/Edit", new()
            {
                ["Input.Name"] = "Private resume", ["Input.Content"] = "Original SQL Server resume",
                ["OwnerId"] = "forged-owner"
            });
            Assert.Equal(HttpStatusCode.Redirect, resumeResponse.StatusCode);
            using (var scope = factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
                var owner = await db.Users.SingleAsync(x => x.Email == aliceEmail);
                Assert.Equal(owner.Id, (await db.Jobs.SingleAsync(x => x.Id == jobId)).OwnerId);
                resumeId = (await db.Resumes.SingleAsync(x => x.OwnerId == owner.Id)).Id;
            }
            var draftResponse = await Post(alice, "/Resumes/CreateDraft", new()
            {
                ["ResumeId"] = resumeId.ToString(), ["JobId"] = jobId.ToString()
            });
            Assert.Equal(HttpStatusCode.Redirect, draftResponse.StatusCode);
            draftId = Guid.Parse(draftResponse.Headers.Location!.ToString().Split('/').Last());

            // Obtain Bob's valid token from his own form, then attempt Alice's URLs.
            var bobPage = await bob.GetStringAsync("/Jobs/Create");
            var tokenInput = Regex.Match(bobPage, "<input[^>]*name=\"__RequestVerificationToken\"[^>]*>");
            var token = WebUtility.HtmlDecode(Regex.Match(tokenInput.Value, "value=\"([^\"]+)\"").Groups[1].Value);
            foreach (var path in new[] { "/Jobs/Edit/" + jobId, "/Jobs/Delete/" + jobId,
                "/Resumes/Edit/" + resumeId, "/Resumes/Delete/" + resumeId,
                "/Resumes/Draft/" + draftId, "/Resumes/Delete/" + draftId + "?draft=true" })
            {
                Assert.Equal(HttpStatusCode.NotFound, (await bob.GetAsync(path)).StatusCode);
                var attempt = await bob.PostAsync(path, new FormUrlEncodedContent(new Dictionary<string, string>
                {
                    ["__RequestVerificationToken"] = token, ["Input.Title"] = "Attack",
                    ["Input.Company"] = "Attack", ["Input.Name"] = "Attack", ["Input.Content"] = "Attack"
                }));
                Assert.Equal(HttpStatusCode.NotFound, attempt.StatusCode);
            }
            Assert.Equal(HttpStatusCode.NotFound, (await bob.GetAsync("/Resumes/Draft/" + draftId + "?handler=Download")).StatusCode);
            var download = await alice.GetStringAsync("/Resumes/Draft/" + draftId + "?handler=Download");
            Assert.Equal("Original SQL Server resume", download);
            Assert.DoesNotContain("Private developer job", await bob.GetStringAsync("/Jobs"));
            Assert.DoesNotContain("Private resume", await bob.GetStringAsync("/Resumes"));
            // A signed-in mutation without antiforgery must still fail.
            Assert.Equal(HttpStatusCode.BadRequest,
                (await alice.PostAsync("/Jobs/Delete/" + jobId, new FormUrlEncodedContent(new Dictionary<string, string>()))).StatusCode);
        }
        // A fresh host and fresh login prove persistence without reusing authentication cookies.
        await using (var factory = Factory())
        {
            using var alice = Client(factory);
            var login = await Post(alice, "/Identity/Account/Login", new()
            {
                ["Input.Email"] = aliceEmail, ["Input.Password"] = "Synthetic-Test-Password42!"
            });
            Assert.Equal(HttpStatusCode.Redirect, login.StatusCode);
            Assert.Contains("Private developer job", await alice.GetStringAsync("/Jobs"));
            Assert.Contains("Original SQL Server resume", await alice.GetStringAsync("/Resumes/Draft/" + draftId));
            var edit = await Post(alice, "/Resumes/Draft/" + draftId, new() { ["Input.Content"] = "Edited draft" });
            Assert.Equal(HttpStatusCode.Redirect, edit.StatusCode);
            Assert.Contains("Original SQL Server resume", await alice.GetStringAsync("/Resumes/Edit/" + resumeId));
            Assert.Equal(HttpStatusCode.Redirect, (await Post(alice, "/Jobs/Delete/" + jobId, new())).StatusCode);
            Assert.Equal(HttpStatusCode.Redirect, (await Post(alice, "/Resumes/Delete/" + resumeId, new())).StatusCode);
            Assert.Contains("Original SQL Server resume", await alice.GetStringAsync("/Resumes/Draft/" + draftId));
            Assert.Equal("Edited draft", await alice.GetStringAsync("/Resumes/Draft/" + draftId + "?handler=Download"));
        }
    }

    [SqlServerFact]
    public async Task AiSuggestionsRequireReviewAndRejectStaleHttpEdits()
    {
        await using var factory = Factory(enableFakeAi: true);
        using (var scope = factory.Services.CreateScope())
            await scope.ServiceProvider.GetRequiredService<ApplicationDbContext>().Database.MigrateAsync();
        using var alice = Client(factory);
        using var bob = Client(factory);
        var email = "ai-" + Guid.NewGuid().ToString("N") + "@example.test";
        await Register(alice, email);
        await Register(bob, "other-" + Guid.NewGuid().ToString("N") + "@example.test");
        Guid id; Guid originalVersion;
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            var owner = (await db.Users.SingleAsync(x => x.Email == email)).Id;
            var resume = await new ResumeService(db).CreateAsync(owner, new ResumeInput { Name = "Base", Content = "Original C# resume" });
            var job = await new JobService(db).CreateAsync(owner, new JobInput { Title = "C# role", Company = "Example", Description = "Cloud experience" });
            id = (await new ResumeService(db).CreateDraftAsync(owner, resume, job))!.Value;
            originalVersion = (await db.ResumeDrafts.SingleAsync(x => x.Id == id)).Version;
        }
        var path = "/Resumes/Tailor/" + id;
        var provider = (TestTailoringProvider)factory.Services.GetRequiredService<IResumeTailoringService>();
        var noConsent = await Post(alice, path + "?handler=Generate", new(), path);
        Assert.Equal(HttpStatusCode.OK, noConsent.StatusCode);
        Assert.Contains("Confirm that you want", await noConsent.Content.ReadAsStringAsync());
        Assert.Equal(0, provider.Calls);
        var forbidden = await Post(bob, path + "?handler=Generate", new() { ["Consent"] = "true" }, "/Jobs/Create");
        Assert.Equal(HttpStatusCode.NotFound, forbidden.StatusCode);
        Assert.Equal(0, provider.Calls);
        Assert.Equal(HttpStatusCode.BadRequest, (await alice.PostAsync(path + "?handler=Generate",
            new FormUrlEncodedContent(new Dictionary<string, string> { ["Consent"] = "true" }))).StatusCode);
        var generated = await Post(alice, path + "?handler=Generate", new() { ["Consent"] = "true" }, path);
        Assert.Equal(HttpStatusCode.Redirect, generated.StatusCode);
        Assert.Equal(1, provider.Calls);
        var comparison = await alice.GetStringAsync(path);
        Assert.Contains("Suggested C# resume", comparison);
        Assert.Contains("Cloud certification not evidenced", comparison);
        Assert.Equal("Original C# resume", await alice.GetStringAsync("/Resumes/Draft/" + id + "?handler=Download"));
        var manual = await Post(alice, "/Resumes/Draft/" + id, new()
        {
            ["Input.Content"] = "My saved manual edit", ["Input.Version"] = originalVersion.ToString()
        });
        Assert.Equal(HttpStatusCode.Redirect, manual.StatusCode);
        var staleApply = await Post(alice, path + "?handler=Apply", new() { ["ExpectedVersion"] = originalVersion.ToString() }, path);
        Assert.Equal(HttpStatusCode.Conflict, staleApply.StatusCode);
        Assert.Equal("My saved manual edit", await alice.GetStringAsync("/Resumes/Draft/" + id + "?handler=Download"));
        var staleEdit = await Post(alice, "/Resumes/Draft/" + id, new()
        {
            ["Input.Content"] = "Unsaved stale edit", ["Input.Version"] = originalVersion.ToString()
        });
        Assert.Equal(HttpStatusCode.Conflict, staleEdit.StatusCode);
        Assert.Contains("Unsaved stale edit", await staleEdit.Content.ReadAsStringAsync());
        var applied = await Post(alice, path + "?handler=Apply", new(), path);
        Assert.Equal(HttpStatusCode.Redirect, applied.StatusCode);
        Assert.Equal("Suggested C# resume", await alice.GetStringAsync("/Resumes/Draft/" + id + "?handler=Download"));
        provider.BeforeReturn = _ => throw new TailoringException("AI unavailable");
        var failed = await Post(alice, path + "?handler=Generate", new() { ["Consent"] = "true" }, path);
        Assert.Equal(HttpStatusCode.OK, failed.StatusCode);
        Assert.Contains("AI unavailable", await failed.Content.ReadAsStringAsync());
        Assert.Equal("Suggested C# resume", await alice.GetStringAsync("/Resumes/Draft/" + id + "?handler=Download"));
        Assert.Contains("Suggested C# resume", await alice.GetStringAsync(path));
    }

    [SqlServerFact]
    public async Task ConfirmationPasswordRecoveryAndLockoutWork()
    {
        await using var factory = Factory(requireConfirmation: true);
        using (var scope = factory.Services.CreateScope())
            await scope.ServiceProvider.GetRequiredService<ApplicationDbContext>().Database.MigrateAsync();
        using var client = Client(factory);
        var email = "confirmed-" + Guid.NewGuid().ToString("N") + "@example.test";
        await Register(client, email);
        Assert.Equal(HttpStatusCode.Redirect, (await client.GetAsync("/Jobs")).StatusCode);
        var blocked = await Post(client, "/Identity/Account/Login", new()
        {
            ["Input.Email"] = email, ["Input.Password"] = "Synthetic-Test-Password42!"
        });
        Assert.Equal(HttpStatusCode.OK, blocked.StatusCode);
        Assert.Contains("Unable to sign in", await blocked.Content.ReadAsStringAsync());
        var sender = (RecordingEmailSender)factory.Services.GetRequiredService<IEmailSender>();
        var originalConfirmation = sender.Messages[email];
        var unconfirmedRecovery = await Post(client, "/Identity/Account/ForgotPassword", new() { ["Input.Email"] = email });
        Assert.Equal(HttpStatusCode.Redirect, unconfirmedRecovery.StatusCode);
        Assert.Equal(originalConfirmation, sender.Messages[email]);
        var unknownEmail = "unknown-" + Guid.NewGuid().ToString("N") + "@example.test";
        var unknownRecovery = await Post(client, "/Identity/Account/ForgotPassword", new() { ["Input.Email"] = unknownEmail });
        Assert.Equal(unconfirmedRecovery.Headers.Location, unknownRecovery.Headers.Location);
        Assert.False(sender.Messages.ContainsKey(unknownEmail));
        var invalidRecovery = await Post(client, "/Identity/Account/ForgotPassword", new() { ["Input.Email"] = "invalid" });
        Assert.Equal(HttpStatusCode.OK, invalidRecovery.StatusCode);
        Assert.Contains("not a valid e-mail address", await invalidRecovery.Content.ReadAsStringAsync());
        var confirmationUrl = WebUtility.HtmlDecode(Regex.Match(sender.Messages[email], """href=['"]([^'"]+)""").Groups[1].Value);
        Assert.False(string.IsNullOrWhiteSpace(confirmationUrl));
        var confirmed = await client.GetAsync(confirmationUrl);
        Assert.Equal(HttpStatusCode.OK, confirmed.StatusCode);
        var recovery = await Post(client, "/Identity/Account/ForgotPassword", new() { ["Input.Email"] = email });
        Assert.Equal(HttpStatusCode.Redirect, recovery.StatusCode);
        var resetUrl = WebUtility.HtmlDecode(Regex.Match(sender.Messages[email], """href=['"]([^'"]+)""").Groups[1].Value);
        var reset = await Post(client, resetUrl, new()
        {
            ["Input.Email"] = email, ["Input.Password"] = "Replacement-Password42!",
            ["Input.ConfirmPassword"] = "Replacement-Password42!"
        });
        Assert.Equal(HttpStatusCode.Redirect, reset.StatusCode);
        var reused = await Post(client, resetUrl, new()
        {
            ["Input.Email"] = email, ["Input.Password"] = "Another-Password42!",
            ["Input.ConfirmPassword"] = "Another-Password42!"
        });
        Assert.Equal(HttpStatusCode.OK, reused.StatusCode);
        var login = await Post(client, "/Identity/Account/Login", new()
        {
            ["Input.Email"] = email, ["Input.Password"] = "Replacement-Password42!"
        });
        Assert.Equal(HttpStatusCode.Redirect, login.StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/Jobs")).StatusCode);
        // A separate cookie jar exercises failed-login lockout without signing out this client.
        using var attacker = Client(factory);
        for (var i = 0; i < 5; i++)
            await Post(attacker, "/Identity/Account/Login", new()
            {
                ["Input.Email"] = email, ["Input.Password"] = "Wrong-Password42!"
            });
        var locked = await Post(attacker, "/Identity/Account/Login", new()
        {
            ["Input.Email"] = email, ["Input.Password"] = "Replacement-Password42!"
        });
        Assert.Contains("Too many failed attempts", await locked.Content.ReadAsStringAsync());
    }

    [SqlServerFact]
    public async Task JobAndResumeConflictsPreserveSavedDataAndAccountDeletionCascades()
    {
        await using var factory = Factory();
        using var client = Client(factory);
        using (var scope = factory.Services.CreateScope())
            await scope.ServiceProvider.GetRequiredService<ApplicationDbContext>().Database.MigrateAsync();
        var email = "lifecycle-" + Guid.NewGuid().ToString("N") + "@example.test";
        await Register(client, email);
        Guid jobId; Guid resumeId; Guid draftId; Guid jobVersion; Guid resumeVersion; string owner;
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            owner = (await db.Users.SingleAsync(x => x.Email == email)).Id;
            jobId = await new JobService(db).CreateAsync(owner, new JobInput { Title = "Original", Company = "Example" });
            resumeId = await new ResumeService(db).CreateAsync(owner, new ResumeInput { Name = "Base", Content = "Original" });
            draftId = (await new ResumeService(db).CreateDraftAsync(owner, resumeId, jobId))!.Value;
            jobVersion = (await db.Jobs.SingleAsync(x => x.Id == jobId)).Version;
            resumeVersion = (await db.Resumes.SingleAsync(x => x.Id == resumeId)).Version;
        }
        Assert.Equal(HttpStatusCode.Redirect, (await Post(client, "/Jobs/Edit/" + jobId, new()
        {
            ["Input.Title"] = "Saved", ["Input.Company"] = "Example",
            ["Input.Status"] = "1", ["Input.Version"] = jobVersion.ToString()
        })).StatusCode);
        var jobConflict = await Post(client, "/Jobs/Edit/" + jobId, new()
        {
            ["Input.Title"] = "Stale job", ["Input.Company"] = "Example",
            ["Input.Status"] = "2", ["Input.Version"] = jobVersion.ToString()
        });
        Assert.Equal(HttpStatusCode.Conflict, jobConflict.StatusCode);
        Assert.Contains("Stale job", await jobConflict.Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.Redirect, (await Post(client, "/Resumes/Edit/" + resumeId, new()
        {
            ["Input.Name"] = "Base", ["Input.Content"] = "Saved resume",
            ["Input.Version"] = resumeVersion.ToString()
        })).StatusCode);
        var resumeConflict = await Post(client, "/Resumes/Edit/" + resumeId, new()
        {
            ["Input.Name"] = "Base", ["Input.Content"] = "Stale resume",
            ["Input.Version"] = resumeVersion.ToString()
        });
        Assert.Equal(HttpStatusCode.Conflict, resumeConflict.StatusCode);
        Assert.Contains("Stale resume", await resumeConflict.Content.ReadAsStringAsync());
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            Assert.Equal("Saved", (await db.Jobs.SingleAsync(x => x.Id == jobId)).Title);
            Assert.Single(await db.StatusHistory.Where(x => x.JobApplicationId == jobId).ToListAsync());
            Assert.Equal("Saved resume", (await db.Resumes.SingleAsync(x => x.Id == resumeId)).Content);
        }
        var deleted = await Post(client, "/Identity/Account/Manage/DeletePersonalData",
            new() { ["Input.Password"] = "Synthetic-Test-Password42!" });
        Assert.Equal(HttpStatusCode.Redirect, deleted.StatusCode);
        Assert.Equal(HttpStatusCode.Redirect, (await client.GetAsync("/Jobs")).StatusCode);
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            Assert.False(await db.Users.AnyAsync(x => x.Id == owner));
            Assert.False(await db.Jobs.AnyAsync(x => x.Id == jobId));
            Assert.False(await db.Resumes.AnyAsync(x => x.Id == resumeId));
            Assert.False(await db.ResumeDrafts.AnyAsync(x => x.Id == draftId));
            Assert.False(await db.StatusHistory.AnyAsync(x => x.JobApplicationId == jobId));
        }
    }

    [SqlServerFact]
    public async Task ExportIsPrivateAndStaleDeletionDoesNotDiscardNewerEdits()
    {
        await using var factory = Factory(enableFakeAi: true);
        using (var scope = factory.Services.CreateScope())
            await scope.ServiceProvider.GetRequiredService<ApplicationDbContext>().Database.MigrateAsync();
        using var alice = Client(factory);
        using var bob = Client(factory);
        var aliceEmail = "export-" + Guid.NewGuid().ToString("N") + "@example.test";
        var bobEmail = "other-export-" + Guid.NewGuid().ToString("N") + "@example.test";
        await Register(alice, aliceEmail);
        await Register(bob, bobEmail);
        Guid jobId; Guid resumeId; Guid draftId; Guid jobVersion; Guid resumeVersion; Guid draftVersion;
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            var owner = (await db.Users.SingleAsync(x => x.Email == aliceEmail)).Id;
            var other = (await db.Users.SingleAsync(x => x.Email == bobEmail)).Id;
            var jobs = new JobService(db);
            var resumes = new ResumeService(db);
            jobId = await jobs.CreateAsync(owner, new JobInput { Title = "Exported job", Company = "Example", Description = "C#" });
            resumeId = await resumes.CreateAsync(owner, new ResumeInput { Name = "Exported resume", Content = "Original source" });
            draftId = (await resumes.CreateDraftAsync(owner, resumeId, jobId))!.Value;
            await jobs.CreateAsync(other, new JobInput { Title = "Other account private job", Company = "Other" });
            await resumes.CreateAsync(other, new ResumeInput { Name = "Other private resume", Content = "Other secret content" });
            jobVersion = (await jobs.GetAsync(owner, jobId))!.Version;
            resumeVersion = (await resumes.GetAsync(owner, resumeId))!.Version;
            draftVersion = (await resumes.GetDraftAsync(owner, draftId))!.Version;
        }
        Assert.Equal(HttpStatusCode.Redirect, (await Post(alice, "/Jobs/Edit/" + jobId, new()
        {
            ["Input.Title"] = "Newer job", ["Input.Company"] = "Example", ["Input.Status"] = "1",
            ["Input.Version"] = jobVersion.ToString()
        })).StatusCode);
        Assert.Equal(HttpStatusCode.Redirect, (await Post(alice, "/Resumes/Edit/" + resumeId, new()
        {
            ["Input.Name"] = "Base", ["Input.Content"] = "Newer resume", ["Input.Version"] = resumeVersion.ToString()
        })).StatusCode);
        Assert.Equal(HttpStatusCode.Redirect, (await Post(alice, "/Resumes/Draft/" + draftId, new()
        {
            ["Input.Content"] = "Newer draft", ["Input.Version"] = draftVersion.ToString()
        })).StatusCode);
        foreach (var (path, version) in new[]
        {
            ("/Jobs/Delete/" + jobId, jobVersion),
            ("/Resumes/Delete/" + resumeId, resumeVersion),
            ("/Resumes/Delete/" + draftId + "?draft=true", draftVersion)
        })
        {
            var conflict = await Post(alice, path, new() { ["ExpectedVersion"] = version.ToString() });
            Assert.Equal(HttpStatusCode.Conflict, conflict.StatusCode);
            Assert.Contains("changed after you opened", await conflict.Content.ReadAsStringAsync());
            Assert.Equal(HttpStatusCode.OK, (await alice.GetAsync(path)).StatusCode);
        }
        var tailor = "/Resumes/Tailor/" + draftId;
        Assert.Equal(HttpStatusCode.Redirect, (await Post(alice, tailor + "?handler=Generate",
            new() { ["Consent"] = "true" }, tailor)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await alice.PostAsync("/Account/Export",
            new FormUrlEncodedContent(new Dictionary<string, string>()))).StatusCode);
        var postedExport = await Post(alice, "/Account/Export", new(), "/Jobs/Create");
        Assert.Equal(HttpStatusCode.OK, postedExport.StatusCode);
        var export = await alice.GetAsync("/Account/Export?handler=Download");
        Assert.Equal(HttpStatusCode.OK, export.StatusCode);
        Assert.Equal("application/json", export.Content.Headers.ContentType!.MediaType);
        Assert.True(export.Headers.CacheControl!.NoStore);
        var content = await export.Content.ReadAsStringAsync();
        using var json = System.Text.Json.JsonDocument.Parse(content);
        Assert.Equal(aliceEmail, json.RootElement.GetProperty("Account").GetProperty("Email").GetString());
        Assert.Equal(1, json.RootElement.GetProperty("Jobs").GetArrayLength());
        Assert.Equal(1, json.RootElement.GetProperty("StatusHistory").GetArrayLength());
        Assert.Equal(1, json.RootElement.GetProperty("Resumes").GetArrayLength());
        Assert.Equal(1, json.RootElement.GetProperty("Drafts").GetArrayLength());
        Assert.Equal(1, json.RootElement.GetProperty("Suggestions").GetArrayLength());
        Assert.Contains("Original source", content);
        Assert.Contains("Newer draft", content);
        Assert.DoesNotContain("Other secret content", content);
        Assert.DoesNotContain("Other account private job", content);
        Assert.DoesNotContain("PasswordHash", content);
        Assert.DoesNotContain("SecurityStamp", content);
        Assert.DoesNotContain("Synthetic-Test-Password42!", content);
        foreach (var path in new[] { "/Jobs/Delete/" + jobId, "/Resumes/Delete/" + resumeId,
            "/Resumes/Delete/" + draftId + "?draft=true" })
            Assert.Equal(HttpStatusCode.Redirect, (await Post(alice, path, new())).StatusCode);
    }
}
