using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using AiCareerDesk.Web.Data;
using AiCareerDesk.Web.Models;
using Microsoft.EntityFrameworkCore;

namespace AiCareerDesk.Web.Services;

public sealed class JobImporter(ApplicationDbContext db)
{
    public const int MaxBytes = 1_048_576;
    public record Result(int Added, int Duplicates, int Filtered, int Invalid);
    private record Listing(string? Source, string? Id, string? Company, string? Title,
        string? Country, string? Location, string? Url, string? Description);

    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web) { MaxDepth = 8 };
    private static readonly Regex Role = new(
        @"\b(software|developer|programmer|sde|swe|full[ -]?stack|back[ -]?end|front[ -]?end|devops|web engineer|application engineer)\b",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    private static readonly Regex Skills = new(
        @"(?<!\w)c#(?!\w)|(?:asp)?\.net\b|\bdotnet\b|\bsql\s+server\b",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    private static string Key(string value) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value)));

    private static string? UrlKey(string? value)
    {
        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri) ||
            uri.Scheme is not ("https" or "http") || uri.UserInfo.Length != 0 ||
            string.IsNullOrEmpty(uri.Host)) return null;

        // Preserve case-sensitive paths, hash routes and job-identifying parameters.
        var query = uri.Query.TrimStart('?').Split('&', StringSplitOptions.RemoveEmptyEntries)
            .Where(part => !part.StartsWith("utm_", StringComparison.OrdinalIgnoreCase)
                && !part.StartsWith("gh_src=", StringComparison.OrdinalIgnoreCase))
            .Order(StringComparer.Ordinal);
        return Key(uri.GetLeftPart(UriPartial.Path).TrimEnd('/') + "?" +
            string.Join("&", query) + uri.Fragment);
    }

    public async Task<Result> ImportAsync(string owner, string json, bool stackOnly,
        string? search = null, CancellationToken token = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(owner);
        if (Encoding.UTF8.GetByteCount(json) > MaxBytes) throw new JsonException();
        using var document = JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = 8 });
        var rows = document.RootElement;
        if (rows.ValueKind != JsonValueKind.Array || rows.GetArrayLength() is < 1 or > 250)
            throw new JsonException();

        int invalid = 0, filtered = 0, duplicates = 0, added = 0;
        var candidates = new List<(JobApplication Job, int Score)>();
        foreach (var element in rows.EnumerateArray())
        {
            Listing? row;
            try { row = element.Deserialize<Listing>(Options); }
            catch (JsonException) { invalid++; continue; }
            if (row is null || string.IsNullOrWhiteSpace(row.Source) || row.Source.Length > 80 ||
                string.IsNullOrWhiteSpace(row.Id) || row.Id.Length > 256 ||
                string.IsNullOrWhiteSpace(row.Company) || row.Company.Length > 200 ||
                string.IsNullOrWhiteSpace(row.Title) || row.Title.Length > 200 ||
                string.IsNullOrWhiteSpace(row.Country) || row.Location?.Length > 200 ||
                row.Description?.Length > 20000 || string.IsNullOrWhiteSpace(row.Url) ||
                row.Url.Length > 2000 || row.Url.Any(char.IsControl) ||
                UrlKey(row.Url.Trim()) is not string urlKey)
            {
                invalid++;
                continue;
            }

            var text = $"{row.Title} {row.Description}";
            var score = Skills.IsMatch(text) ? (Skills.IsMatch(row.Title) ? 2 : 1) : 0;
            if (row.Country.Trim().ToUpperInvariant() is not ("US" or "USA" or "UNITED STATES") ||
                !Role.IsMatch(row.Title) || (stackOnly && score == 0) ||
                (!string.IsNullOrWhiteSpace(search) &&
                 !$"{text} {row.Company} {row.Location}".Contains(search.Trim(), StringComparison.OrdinalIgnoreCase)))
            {
                filtered++;
                continue;
            }
            candidates.Add((new JobApplication
            {
                OwnerId = owner, Title = row.Title.Trim(), Company = row.Company.Trim(),
                Location = row.Location?.Trim() ?? "", Description = row.Description ?? "",
                ImportSource = row.Source.Trim(), ImportUrl = row.Url.Trim(), ApplicationUrl = row.Url.Trim(),
                ImportKey = Key(JsonSerializer.Serialize(new[] { row.Source.Trim().ToUpperInvariant(), row.Id.Trim() })),
                ImportUrlKey = urlKey
            }, score));
        }

        var owned = db.Jobs.AsNoTracking().Where(j => j.OwnerId == owner);
        var existing = await owned.Select(j => new { j.ImportKey, j.ImportUrlKey, j.ApplicationUrl })
            .ToListAsync(token);
        var ids = existing.Select(j => j.ImportKey).ToHashSet();
        var urls = existing.Select(j => j.ImportUrlKey).Concat(existing.Select(j => UrlKey(j.ApplicationUrl))).ToHashSet();
        foreach (var (job, _) in candidates.OrderByDescending(x => x.Score))
        {
            if (ids.Contains(job.ImportKey) || urls.Contains(job.ImportUrlKey))
            {
                duplicates++;
                continue;
            }
            db.Jobs.Add(job);
            try
            {
                await db.SaveChangesAsync(token);
                added++;
                ids.Add(job.ImportKey);
                urls.Add(job.ImportUrlKey);
            }
            catch (DbUpdateException)
            {
                db.Entry(job).State = EntityState.Detached;
                // Another request may have committed after our initial read.
                if (!await owned.AnyAsync(j => j.ImportKey == job.ImportKey ||
                    j.ImportUrlKey == job.ImportUrlKey, token)) throw;
                duplicates++;
            }
        }
        return new(added, duplicates, filtered, invalid);
    }
}
