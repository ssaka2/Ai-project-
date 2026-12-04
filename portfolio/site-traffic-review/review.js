'use strict';

function websiteHost(value) {
  let url;
  try { url = new URL(value); } catch { throw Error('Enter a full website URL, including https:// or http://.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw Error('Use an HTTP or HTTPS URL without embedded credentials.');
  }
  return url.host;
}

function summarize(host, input) {
  const routes = new Map();
  let invalid = 0, other = 0, matched = 0;
  for (const line of input.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let event;
    try { event = JSON.parse(line); } catch { invalid++; continue; }
    if (!event || typeof event.host !== 'string' || typeof event.path !== 'string' ||
        !/^\/(?!\/)/.test(event.path) || !Number.isInteger(event.status) ||
        event.status < 100 || event.status > 599) { invalid++; continue; }
    if (event.host.toLowerCase() !== host) { other++; continue; }
    matched++;
    const path = event.path.split(/[?#]/, 1)[0];
    const row = routes.get(path) || { path, requests: 0, denied: 0, missing: 0, errors: 0 };
    row.requests++;
    if (event.status === 401 || event.status === 403) row.denied++;
    if (event.status === 404) row.missing++;
    if (event.status >= 500) row.errors++;
    routes.set(path, row);
  }
  const rows = [...routes.values()].sort((a,b) => b.denied-a.denied || b.missing-a.missing || b.errors-a.errors || b.requests-a.requests || a.path.localeCompare(b.path));
  return {rows, invalid, other, matched};
}

if (typeof module !== 'undefined') module.exports = {websiteHost, summarize};
