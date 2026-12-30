using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;

namespace AiCareerDesk.Web.Data;

public static class DatabaseReadiness
{
    public static async Task<IResult> CheckAsync(ApplicationDbContext db, HttpContext context,
        ILogger<ApplicationDbContext> logger, CancellationToken token)
    {
        context.Response.Headers.CacheControl = "no-store";
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(token);
        deadline.CancelAfter(TimeSpan.FromSeconds(85));
        var phase = "connect";
        try
        {
            await db.Database.OpenConnectionAsync(deadline.Token);
            try
            {
                phase = "migration history";
                var pending = await db.Database.GetPendingMigrationsAsync(deadline.Token);
                if (!pending.Any())
                    return Results.Ok(new { status = "ready" });
                logger.LogError("Readiness blocked by pending migrations");
            }
            finally
            {
                await db.Database.CloseConnectionAsync();
            }
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { throw; }
        catch (Exception ex)
        {
            logger.LogError("Readiness failed during {Phase} ({Type}, SQL code {Code})",
                phase, ex.GetType().Name, (ex as SqlException)?.Number);
        }
        return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
    }
}
