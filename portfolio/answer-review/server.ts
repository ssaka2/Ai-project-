import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

const samples = [
  ['Refund window', 'Customers can request a refund within 30 days.', 'Refund requests are accepted within 30 days of purchase.'],
  ['Export format', 'The export supports PDF and CSV.', 'The download is a CSV file.'],
  ['Support hours', 'Support is available around the clock.', 'Support is staffed Monday through Friday, 9 AM to 5 PM.'],
];
const escape = (text: string) => text.replace(/[&<>"]/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'}[c]!));

export function reviewServer(filename: string) {
  const db = new DatabaseSync(filename);
  db.exec(`CREATE TABLE IF NOT EXISTS answers (
    id INTEGER PRIMARY KEY, topic TEXT NOT NULL, answer TEXT NOT NULL,
    source TEXT NOT NULL, verdict TEXT CHECK(verdict IN ('supported','unsupported'))
  )`);
  const seed = db.prepare('INSERT OR IGNORE INTO answers(id,topic,answer,source) VALUES(?,?,?,?)');
  samples.forEach((sample, index) => seed.run(index + 1, ...sample));
  const server = createServer((req, res) => {
    const host = '127.0.0.1:' + req.socket.localPort;
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'");
    const finish = (status: number, body: string) => { res.writeHead(status); res.end(body); };
    if (req.headers.host !== host) return finish(403, 'Use the printed loopback URL.');
    const route = /^\/answers\/([1-9]\d*)\/(supported|unsupported)$/.exec(req.url ?? '');
    if (route && req.method === 'POST') {
      if (req.headers.origin !== 'http://' + host) return finish(403,'Open the review page to submit.');
      const result = db.prepare('UPDATE answers SET verdict=? WHERE id=? AND verdict IS NULL').run(route[2],route[1]);
      if (!result.changes) return finish(409,'This answer is no longer available for review. Return to the inbox.');
      res.writeHead(303, {Location:'/'}); return res.end();
    }
    if (req.method !== 'GET' || req.url !== '/') return finish(404,'Page not found');
    const rows = db.prepare('SELECT * FROM answers ORDER BY verdict IS NOT NULL, id').all();
    const pending = rows.filter(row => row.verdict === null).length;
    const cards = rows.map(row => {
      const actions = row.verdict === null
        ? ['supported','unsupported'].map(v => `<form method="post" action="/answers/${row.id}/${v}"><button>${v === 'supported' ? 'Supported' : 'Unsupported'}</button></form>`).join('')
        : `<strong>Reviewed · ${escape(String(row.verdict))}</strong>`;
      return `<article><h2>${escape(String(row.topic))}</h2><h3>Candidate answer</h3><p>${escape(String(row.answer))}</p><h3>Source excerpt</h3><blockquote>${escape(String(row.source))}</blockquote><footer>${actions}</footer></article>`;
    }).join('');
    res.setHeader('Content-Type','text/html; charset=utf-8');
    finish(200,`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Answer Review</title><style>
    *{box-sizing:border-box}body{margin:0;background:#f3f5f2;color:#172a27;font:1rem/1.55 system-ui,sans-serif}main{max-width:52rem;margin:auto;padding:2rem 1rem}h1{font-size:clamp(2.3rem,7vw,3.6rem);letter-spacing:-.05em;margin:0}h2{margin:0;font-size:1.45rem}h3{font-size:.85rem;margin:1rem 0 .15rem;color:#425d55}p{margin:0}header{margin-bottom:1.5rem}article{background:white;border:1px solid #cbd5ce;border-radius:.65rem;padding:1.5rem;margin:1rem 0}blockquote{margin:0;border-left:3px solid #92b4a1;padding-left:.8rem}footer{display:flex;gap:.6rem;margin-top:1.4rem;flex-wrap:wrap}button{font:inherit;border:1px solid #235445;color:#235445;background:white;padding:.45rem 1rem;border-radius:.4rem;cursor:pointer}form:first-child button{background:#235445;color:white}button:focus-visible{outline:3px solid #b26713;outline-offset:3px}</style><main><header><h1>Answer review</h1><p>${pending} of ${rows.length} awaiting review</p></header><p>Compare each sample answer with its source. Mark it supported only when the excerpt backs the whole answer.</p>${cards}</main></html>`);
  });
  server.once('close', () => db.close());
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = reviewServer(process.env.REVIEW_DB || 'reviews.sqlite');
  server.listen(4173,'127.0.0.1', () => console.log('Answer Review: http://127.0.0.1:4173'));
}
