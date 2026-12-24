using AiCareerDesk.Web.Data;
using AiCareerDesk.Web.Models;
using AiCareerDesk.Web.Services;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace AiCareerDesk.Web.Tests;

public sealed class StaffingExportTests
{
    [Fact]
    public async Task ChromiumDownloadImportsOncePerAccountAndPreservesEdits()
    {
        var json = await File.ReadAllTextAsync(Environment.GetEnvironmentVariable("STAFFING_EXPORT")!);
        using var db = new ApplicationDbContext(new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseSqlite("Data Source=:memory:").Options);
        db.Database.OpenConnection();
        db.Database.EnsureCreated();
        db.Users.AddRange(new IdentityUser { Id = "one" }, new IdentityUser { Id = "two" });
        await db.SaveChangesAsync();
        var importer = new JobImporter(db);
        Assert.Equal(new JobImporter.Result(1, 0, 0, 0), await importer.ImportAsync("one", json, true));
        var job = await db.Jobs.SingleAsync();
        Assert.Equal("greenhouse/example", job.ImportSource);
        Assert.Equal("https://example.org/demo/job1", job.ApplicationUrl);
        Assert.Equal("Demo Corp", job.Company);
        job.Status = ApplicationStatus.Applied;
        job.Notes = "Preserve this note";
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        Assert.Equal(new JobImporter.Result(0, 1, 0, 0), await importer.ImportAsync("one", json, true));
        Assert.Equal(1, (await importer.ImportAsync("two", json, true)).Added);
        var original = await db.Jobs.SingleAsync(j => j.OwnerId == "one");
        Assert.Equal(ApplicationStatus.Applied, original.Status);
        Assert.Equal("Preserve this note", original.Notes);
        Assert.Equal(2, await db.Jobs.CountAsync());
    }
}
