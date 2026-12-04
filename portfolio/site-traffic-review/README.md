# Site Traffic Review

Enter a website URL and import its access logs to see a read-only map of observed routes. The dashboard highlights denied requests, missing pages and server errors. All processing runs in your browser. The URL selects the host to analyze. The app never contacts that host or copies its pages.

## Run the CareerDesk decoy

From a full checkout, run `python portfolio/site-traffic-review/careerdesk_decoy.py` from the repository root. Python 3.9+ is sufficient. The read-only decoy reuses CareerDesk’s stylesheet and navigation and serves fictional job and resume pages. Both listeners bind to IPv4 loopback.

1. Open http://127.0.0.1:8088 and select **Open my job dashboard**, then **View job**.
2. Open http://127.0.0.1:8089 to see the request sequence, UTC timestamp, method, route and response status. The timeline refreshes every two seconds.
3. To compare with an original deployment, enter its URL on the observer page and select a JSON Lines access log in the format below. Select **Compare routes**. Original logs are parsed in the browser. The table shows shared paths, request counts and original denials at the time of comparison.

The observer retains the most recent 1,000 decoy requests in memory and displays up to 100. Restarting clears the timeline. It drops query strings, omits headers and bodies, and truncates paths at 256 characters. Truncated paths are excluded from comparisons. Avoid putting sensitive data in paths.

The decoy runs independently. Only traffic sent to its own listener appears in the timeline. Shared paths are leads for investigation. Use original authentication records, timestamps and an authorization review to assess whether there is an actual defect.

## Try the standalone log viewer

From this directory run `python -m http.server 8087 --bind 127.0.0.1`, then open http://127.0.0.1:8087 and select **Try sample traffic**. The example contains seven synthetic requests. The account route has three denials and one successful response.

## Review your own traffic

Export logs from a web server or reverse proxy you administer. Supply one JSON object per line, with the request host (including a nondefault port), path and numeric HTTP response status. For example:

```json
{"host":"example.org","path":"/account","status":401}
{"host":"example.org","path":"/account","status":200}
```

Enter the corresponding URL, choose the file and select **Review log**. The report counts invalid lines and other hosts separately. Query strings and fragments are removed from displayed paths. Export only the fields needed. A path can itself contain personal data.

The table shows up to 100 routes, sorted first by denials. Counts cover the entire selected file. The records determine the time window. Repeated denials merit investigation alongside your authentication or firewall logs. The dashboard cannot establish attacker identity or intent, and only routes present in the file appear.

## Verify

Run `node --test test.cjs` to check host matching, URL validation, status aggregation and query stripping.
