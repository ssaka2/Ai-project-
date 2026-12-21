'use strict';
const get = id => document.getElementById(id);
const sample = [
  ['/account', 401], ['/account', 403], ['/account', 401], ['/account', 200],
  ['/help/old', 404], ['/reports', 503], ['/', 200]
].map(([path,status]) => JSON.stringify({host:'example.org',path,status})).join('\n');
let revision = 0;
function clearResults() {
  revision++;
  get('results').hidden = true;
  document.querySelector('tbody').replaceChildren();
  get('status').textContent = '';
}
function show(host, log, source) {
  const {rows, matched, invalid, other} = summarize(host, log);
  get('status').textContent = source + ' · ' + host + ' · ' + matched + ' matching requests · ' + other + ' other-host records · ' + invalid + ' invalid records.';
  const body = document.querySelector('tbody');
  for (const row of rows.slice(0,100)) {
    const tr = body.insertRow();
    for (const key of ['path','requests','denied','missing','errors']) tr.insertCell().textContent = row[key];
  }
  if (rows.length > 100) get('status').textContent += ' Showing the first 100 of ' + rows.length + ' routes.';
  get('results').hidden = !rows.length;
}
get('site').oninput = get('logs').onchange = clearResults;
get('sample').onclick = () => {
  clearResults();
  get('site').value = 'https://example.org';
  get('logs').value = '';
  show('example.org', sample, 'Synthetic sample');
};
get('analyze').onclick = async () => {
  clearResults();
  const active = revision;
  try {
    const host = websiteHost(get('site').value);
    const file = get('logs').files[0];
    if (!file || file.size > 2 * 1024 * 1024) throw Error('Choose a JSON Lines file up to 2 MiB.');
    const log = await file.text();
    if (active === revision) show(host, log, 'Imported log');
  } catch (error) {
    if (active === revision) get('status').textContent = error.message;
  }
};
