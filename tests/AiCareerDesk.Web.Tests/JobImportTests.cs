using AiCareerDesk.Web.Data;
using AiCareerDesk.Web.Models;
using AiCareerDesk.Web.Services;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace AiCareerDesk.Web.Tests;

public class JobImportTests : IDisposable
{
    private readonly ApplicationDbContext db = new(new DbContextOptionsBuilder<ApplicationDbContext>()
        .UseSqlite("Data Source=:memory:").Options);
    private const string Row = """
        {"source":"Board","id":"ABC","company":"Example","title":"Software Engineer",
         "country":"US","location":"Chicago","description":"C# and SQL Server",
         "url":"https://example.org/apply?id=1&utm_source=mail","ownerId":"other","status":"Offer"}
        """;

    public JobImportTests()
    {
        db.Database.OpenConnection();
        db.Database.EnsureCreated();
        db.Users.AddRange(new IdentityUser { Id = "one" }, new IdentityUser { Id = "other" });
        db.SaveChanges();
    }

    [Fact]
    public async Task RepeatsAndCrossBoardCopiesAreSkippedPerAccount()
    {
        var service = new JobImporter(db);
        var copy = Row.Replace("Board", "Partner").Replace("&utm_source=mail", "");
        var moved = Row.Replace("id=1", "id=2");
        var result = await service.ImportAsync("one", $"[{Row},{copy},{moved}]", true);
        Assert.Equal(new JobImporter.Result(1, 2, 0, 0), result);
        var saved = await db.Jobs.SingleAsync();
        Assert.Equal("one", saved.OwnerId);
        Assert.Equal(ApplicationStatus.Saved, saved.Status);
        saved.Status = ApplicationStatus.Applied;
        saved.Notes = "Called";
        saved.ApplicationUrl = "";
        db.ResumeDrafts.Add(new ResumeDraft { OwnerId = "one", SourceJobId = saved.Id,
            Name = "Draft", ResumeSnapshot = "Original", Content = "Tailored" });
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        Assert.Equal(1, (await service.ImportAsync("one", $"[{copy}]", true)).Duplicates);
        Assert.Equal(1, (await service.ImportAsync("other", $"[{Row}]", true)).Added);
        var original = await db.Jobs.SingleAsync(j => j.OwnerId == "one");
        Assert.Equal(ApplicationStatus.Applied, original.Status);
        Assert.Equal("Called", original.Notes);
        Assert.Equal("Tailored", (await db.ResumeDrafts.SingleAsync()).Content);
        Assert.Empty(await db.StatusHistory.ToListAsync());
    }

    [Fact]
    public async Task ManualMatchesAreSkippedButDistinctRequisitionsSurvive()
    {
        db.Jobs.Add(new JobApplication { OwnerId = "one", Company = "Example", Title = "Developer",
            ApplicationUrl = "https://EXAMPLE.org/apply?id=1" });
        await db.SaveChangesAsync();
        var other = Row.Replace("id=1", "id=2").Replace("ABC", "DEF");
        var result = await new JobImporter(db).ImportAsync("one", $"[{Row},{other}]", true);
        Assert.Equal(new JobImporter.Result(1, 1, 0, 0), result);
    }

    [Fact]
    public async Task FiltersAndValidationAreIndependent()
    {
        var service = new JobImporter(db);
        var foreign = Row.Replace("US", "CA");
        var unrelated = Row.Replace("C# and SQL Server", "Python");
        var unsafeLink = Row.Replace("https:", "javascript:");
        Assert.Equal(new JobImporter.Result(0, 0, 2, 2),
            await service.ImportAsync("one", $"[null,{foreign},{unrelated},{unsafeLink}]", true));
        Assert.Equal(1, (await service.ImportAsync("one", $"[{Row}]", true, "Boston")).Filtered);
        Assert.Equal(1, (await service.ImportAsync("one", $"[{unrelated}]", false, "chicago")).Added);
        await Assert.ThrowsAsync<System.Text.Json.JsonException>(() => service.ImportAsync("one", "{}", false));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task DatabaseRejectsCompetingInsertOnEitherKey(bool sameId)
    {
        await new JobImporter(db).ImportAsync("one", $"[{Row}]", true);
        var saved = await db.Jobs.AsNoTracking().SingleAsync();
        saved.Id = Guid.NewGuid();
        if (sameId) saved.ImportUrlKey = "different";
        else saved.ImportKey = "different";
        db.Jobs.Add(saved);
        await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync());
    }

    public void Dispose() => db.Dispose();
}
