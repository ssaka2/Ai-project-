using System.Data;
using System.Data.Common;
using AiCareerDesk.Web.Data;
using Microsoft.AspNetCore.Http;
using Microsoft.Data.Sqlite;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace AiCareerDesk.Web.Tests;

public class DatabaseRecoveryTests
{
    private sealed class Failure(int number) : DbException("Simulated SQL error", number);

    private static AzureSqlOpenInterceptor Recovery() =>
        new(NullLogger<AzureSqlOpenInterceptor>.Instance);

    [Theory]
    [InlineData(40613, true)]
    [InlineData(-2, true)]
    [InlineData(40501, true)]
    [InlineData(18456, false)]
    [InlineData(40615, false)]
    [InlineData(2627, false)]
    [InlineData(0, false)]
    public void SqlCodesAreRestricted(int code, bool retryable) =>
        Assert.Equal(retryable, AzureSqlOpenInterceptor.IsRetryable(code));

    [Fact]
    public async Task OnlyHandlesAzureSqlAndHonorsEarlierSuppression()
    {
        await using var local = new SqlConnection("Server=localhost;Database=unused");
        await using var azure = new SqlConnection("Server=tcp:example.database.windows.net,1433;Database=unused");
        var interceptor = Recovery();
        var cancelled = new CancellationToken(true);
        Assert.False((await interceptor.ConnectionOpeningAsync(local, null!, default, cancelled)).IsSuppressed);
        Assert.True((await interceptor.ConnectionOpeningAsync(azure, null!, InterceptionResult.Suppress(), cancelled)).IsSuppressed);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            interceptor.ConnectionOpeningAsync(azure, null!, default, cancelled).AsTask());
    }

    [Fact]
    public async Task RecoversAfterTwoFailures()
    {
        var calls = 0;
        var delays = new List<TimeSpan>();
        await Recovery().OpenAsync(_ => ++calls <= 2 ? throw new Failure(40613) : Task.CompletedTask,
            (delay, _) => { delays.Add(delay); return Task.CompletedTask; }, default);
        Assert.Equal(3, calls);
        Assert.Equal([TimeSpan.FromSeconds(3), TimeSpan.FromSeconds(7)], delays);
    }

    [Theory]
    [InlineData(true, 5)]
    [InlineData(false, 1)]
    public async Task StopsAndPropagatesFailure(bool transient, int expectedCalls)
    {
        var calls = 0;
        await Assert.ThrowsAsync<Failure>(() => Recovery().OpenAsync(
            _ => { calls++; throw new Failure(transient ? 40613 : 18456); }, (_, _) => Task.CompletedTask, default));
        Assert.Equal(expectedCalls, calls);
    }

    [Fact]
    public async Task ClientCancellationStopsRecovery()
    {
        using var caller = new CancellationTokenSource();
        var calls = 0;
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => Recovery().OpenAsync(
            _ => { calls++; throw new Failure(40613); },
            (_, token) => { caller.Cancel(); token.ThrowIfCancellationRequested(); return Task.CompletedTask; },
            caller.Token));
        Assert.Equal(1, calls);
    }

    [Fact]
    public async Task ReadinessRejectsMissingMigrationsWithoutApplyingThem()
    {
        await using var connection = new SqliteConnection("Data Source=:memory:");
        await connection.OpenAsync();
        await using var db = new ApplicationDbContext(new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseSqlite(connection).AddInterceptors(Recovery()).Options);
        var context = new DefaultHttpContext();
        var result = await DatabaseReadiness.CheckAsync(db, context, NullLogger<ApplicationDbContext>.Instance, default);
        Assert.Equal(503, Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode);
        Assert.Empty(await db.Database.GetAppliedMigrationsAsync());
        Assert.Equal("no-store", context.Response.Headers.CacheControl.ToString());

        // Only seed history in this disposable database to exercise the healthy path.
        await db.Database.ExecuteSqlRawAsync("CREATE TABLE __EFMigrationsHistory (MigrationId TEXT PRIMARY KEY, ProductVersion TEXT)");
        foreach (var migration in db.Database.GetMigrations())
            await db.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO __EFMigrationsHistory VALUES ({migration}, '10.0.16')");
        result = await DatabaseReadiness.CheckAsync(db, context, NullLogger<ApplicationDbContext>.Instance, default);
        Assert.Equal(200, Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode);
        Assert.Equal(ConnectionState.Open, connection.State);
    }
}
