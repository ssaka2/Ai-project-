using System.Security.Claims;
using System.Text.Json;
using AiCareerDesk.Web.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;

namespace AiCareerDesk.Web.Pages.Jobs;

[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[RequestSizeLimit(4_300_000)]
public class ImportModel(JobImporter importer, IConfiguration config, IHttpClientFactory clients) : PageModel
{
    [BindProperty] public string? Listings { get; set; }
    [BindProperty] public bool StackOnly { get; set; } = true;
    [BindProperty] public string? Search { get; set; }
    public JobImporter.Result? Result { get; private set; }
    private Uri? Feed => Uri.TryCreate(config["Jobs:FeedUrl"], UriKind.Absolute, out var url)
        && url.Scheme == "https" && url.UserInfo.Length == 0 ? url : null;
    public bool HasFeed => Feed != null;

    public async Task<IActionResult> OnPostAsync(string mode, CancellationToken token)
    {
        var owner = User.FindFirstValue(ClaimTypes.NameIdentifier);
        if (string.IsNullOrWhiteSpace(owner)) return Challenge();
        if (!ModelState.IsValid || Search?.Length > 200) return BadRequest();
        try
        {
            var json = Listings;
            if (mode == "feed" && Feed is { } url)
            {
                using var client = clients.CreateClient("JobFeed");
                using var response = await client.GetAsync(url, token);
                response.EnsureSuccessStatusCode();
                json = await response.Content.ReadAsStringAsync(token);
            }
            else if (mode != "paste") return BadRequest();
            Result = await importer.ImportAsync(owner, json ?? "", StackOnly, Search, token);
            ModelState.Clear();
            Listings = null;
        }
        catch (JsonException)
        {
            ModelState.AddModelError("", "Use a JSON array of 1–250 jobs, up to 1 MiB.");
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !token.IsCancellationRequested)
        {
            ModelState.AddModelError("", "Could not load the configured feed. Try again or paste JSON.");
        }
        return Page();
    }
}
