# Site Traffic Review

Enter a website URL and import its access logs to see a read-only map of observed routes. The dashboard highlights denied requests, missing pages and server errors. All processing runs in your browser. The URL selects the host to analyze. The app never contacts that host or copies its pages.

## Try it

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
