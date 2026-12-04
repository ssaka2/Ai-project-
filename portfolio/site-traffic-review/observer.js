'use strict';
const el = id => document.getElementById(id);
function render(id, rows) {
  const body = document.createDocumentFragment();
  for (const row of rows) {
    const tr = document.createElement('tr');
    for (const value of row) {
      const cell = document.createElement('td');
      cell.textContent = value;
      tr.append(cell);
    }
    body.append(tr);
  }
  el(id).replaceChildren(body);
}
async function snapshot() {
  const response = await fetch('/events');
  if (!response.ok) throw Error('Observer disconnected. Check that the local server is running.');
  return response.json();
}
async function refresh() {
  try {
    const {events, total} = await snapshot();
    render('timeline', events.slice(-100).reverse().map(e => [e.sequence,e.time,e.method,e.truncated ? e.path + '…' : e.path,e.status]));
    el('state').textContent = total + ' requests since startup · ' + events.length + ' retained · showing the latest 100 at most.';
  } catch {
    el('state').textContent = 'Live updates paused. Check the local server.';
  } finally { setTimeout(refresh, 2000); }
}
let revision = 0;
function reset() { revision++; render('matches', []); el('summary').textContent = ''; }
el('site').oninput = el('original').onchange = reset;
el('compare').onclick = async () => {
  reset();
  const current = revision;
  try {
    const host = websiteHost(el('site').value);
    const file = el('original').files[0];
    if (!file || file.size > 2*1024*1024) throw Error('Select a JSON Lines log up to 2 MiB.');
    const {rows, matched, invalid, other} = summarize(host, await file.text());
    const {events, total} = await snapshot();
    if (current !== revision) return;
    const counts = new Map();
    for (const e of events) if (!e.truncated) counts.set(e.path, (counts.get(e.path) || 0) + 1);
    const shared = rows.filter(r => counts.has(r.path));
    render('matches', shared.map(r => [r.path,counts.get(r.path),r.requests,r.denied]));
    el('summary').textContent = shared.length + ' shared routes at decoy request ' + total + ' · ' + matched + ' original requests for ' + host + ' · ' + invalid + ' invalid records · ' + other + ' other-host records.';
  } catch (error) { if (current === revision) el('summary').textContent = error.message; }
};
refresh();
