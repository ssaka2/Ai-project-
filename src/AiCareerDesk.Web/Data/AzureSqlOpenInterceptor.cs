using System.Data.Common;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace AiCareerDesk.Web.Data;

// An idle Azure SQL database can reject the first login while waking up.
// Limit retries to opening the connection. Never replay a command or a transaction.
public sealed class AzureSqlOpenInterceptor(ILogger<AzureSqlOpenInterceptor> logger) : DbConnectionInterceptor
{
    private static readonly int[] Delays = [3, 7, 15, 25];

    public override async ValueTask<InterceptionResult> ConnectionOpeningAsync(DbConnection connection,
        ConnectionEventData eventData, InterceptionResult result, CancellationToken cancellationToken = default)
    {
        if (result.IsSuppressed || connection is not SqlConnection sql ||
            !sql.DataSource.Split(',')[0].Trim().EndsWith(".database.windows.net", StringComparison.OrdinalIgnoreCase))
            return result;

        await OpenAsync(sql.OpenAsync, Task.Delay, cancellationToken);
        return InterceptionResult.Suppress();
    }

    internal async Task OpenAsync(Func<CancellationToken, Task> open,
        Func<TimeSpan, CancellationToken, Task> delay, CancellationToken caller)
    {
        using var budget = CancellationTokenSource.CreateLinkedTokenSource(caller);
        budget.CancelAfter(TimeSpan.FromSeconds(75));
        var token = budget.Token;
        for (var attempt = 0; ; attempt++)
        {
            token.ThrowIfCancellationRequested();
            try
            {
                await open(token);
                if (attempt > 0)
                    logger.LogInformation("Azure SQL connection recovered after {Retries} retries", attempt);
                return;
            }
            catch (DbException ex) when (attempt < Delays.Length && !token.IsCancellationRequested &&
                IsRetryable(ex is SqlException sql ? sql.Number : ex.ErrorCode))
            {
                logger.LogWarning("SQL open failed with code {Code}. Retry {Retry} in {Seconds}s",
                    (ex as SqlException)?.Number, attempt + 1, Delays[attempt]);
                await delay(TimeSpan.FromSeconds(Delays[attempt]), token);
            }
        }
    }

    internal static bool IsRetryable(int code) => code is 40613 or 40197 or 40501 or -2 or 10053 or 10054 or 10060;
}
