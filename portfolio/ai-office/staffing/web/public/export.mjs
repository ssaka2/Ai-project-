// CareerDesk accepts one JSON array per paste. Build only from public job fields.
const encoder = new TextEncoder();
const role = /\b(software|developer|programmer|sde|swe|full[ -]?stack|back[ -]?end|front[ -]?end|devops|web engineer|application engineer)\b/i;
const slug = /^[a-z0-9][a-z0-9_.-]*$/i;

function applicationUrl(raw) {
  if (typeof raw !== 'string' || !/^https:\/\//i.test(raw) || /[\s\\\x00-\x1f\x7f]/.test(raw)) return;
  let u;
  try { u = new URL(raw); } catch { return; }
  if (u.username || u.password || u.port || !/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(u.hostname)
      || /\.(local|localhost|internal)$/.test(u.hostname)) return;

  // Reject unexpected parameters instead of exporting signed or personalized links.
  const params = [];
  for (const [name,value] of u.searchParams) {
    if (/^(utm_|(?:gh_src|lever-source|gclid|fbclid)$)/i.test(name)) continue;
    if (!/^(gh_jid|id|job_?id|posting_?id|req_?id|requisition_?id|lang|locale)$/i.test(name)
        || !slug.test(value)) return;
    params.push(name+'='+value);
  }
  if (u.hash && !/^#[a-z0-9_./!-]+$/i.test(u.hash)) return;
  let path = u.pathname.replace(/\/+$/, '');
  if (u.hostname === 'jobs.lever.co') path = path.replace(/\/apply$/, '');
  if (!path && !params.length && !u.hash) return;
  return u.origin + path + (params.length ? '?'+params.sort().join('&') : '') + u.hash;
}

function listing(job) {
  const {source,postingId:id,company,title,country,location='',description=''} = job;
  const url = applicationUrl(job.url);
  if (typeof source !== 'string' || !/^(greenhouse|lever)\/[a-z0-9][a-z0-9_-]*$/i.test(source)
      || source.length > 80 || typeof id !== 'string' || !slug.test(id) || id.length > 256
      || country !== 'US' || !url || url.length > 2000) return;
  if ([company,title,location,description].some(v=>typeof v !== 'string')
      || !company.trim() || !title.trim() || company.length > 200 || title.length > 200
      || location.length > 200 || description.length > 20000) return;
  return {source:source.toLowerCase(),id,company,title,country,location,description,url};
}

export function buildExport(jobs,verified) {
  const ids = new Set(), urls = new Set(), batches = [];
  const skipped = {unverified:0, incomplete:0, otherRoles:0, duplicates:0};
  let count = 0, bytes = 2, rows = [];
  for (const job of jobs) {
    if (!job || job.demo || !verified(job)) { skipped.unverified++; continue; }
    const row = listing(job);
    if (!row) { skipped.incomplete++; continue; }
    if (!role.test(row.title)) { skipped.otherRoles++; continue; }
    const key = row.source+'/'+row.id;
    if (ids.has(key) || urls.has(row.url)) { skipped.duplicates++; continue; }
    ids.add(key);
    urls.add(row.url);
    const json = JSON.stringify(row), size = encoder.encode(json).length;
    if (rows.length === 250 || bytes + size + 1 > 1048576) {
      batches.push('['+rows.join(',')+']');
      rows = [];
      bytes = 2;
    }
    bytes += size + (rows.length ? 1 : 0);
    rows.push(json);
    count++;
  }
  if (rows.length) batches.push('['+rows.join(',')+']');
  return {count,skipped,batches};
}

export function preview(jobs,verified,{show,el,button}) {
  const {count,skipped:s,batches} = buildExport(jobs,verified);
  const summary = el('p',count+' of '+jobs.length+' visible jobs ready. Skipped '+s.unverified+
    ' sample or unverified, '+s.incomplete+' missing board data or invalid, '+s.otherRoles+
    ' outside the software filter and '+s.duplicates+' duplicates.');
  if (!count) {
    show('CareerDesk export',summary,el('p','Sync your Greenhouse or Lever boards and check your search.'));
    return;
  }
  const help = el('p','Paste each batch into CareerDesk → Import jobs. Account duplicates and your skill filters are checked there.');
  const label = el('label','Batch ');
  const select = el('select');
  label.append(select);
  batches.forEach((json,i)=>select.add(new Option((i+1)+' of '+batches.length+' · '+JSON.parse(json).length+' jobs',i)));
  const box = el('textarea');
  box.readOnly = true;
  box.rows = 10;
  box.setAttribute('aria-label','CareerDesk JSON');
  const status = el('p');
  status.setAttribute('role','status');
  select.onchange = ()=>{ box.value = batches[select.selectedIndex]; status.textContent = ''; };
  select.onchange();
  const copy = button('Copy JSON',async ()=>{
    try {
      await navigator.clipboard.writeText(box.value);
      status.textContent = 'Copied.';
    } catch {
      box.select();
      status.textContent = 'Use your device’s Copy command on the selected text.';
    }
  });
  const download = button('Download JSON',()=>{
    const link = el('a');
    link.href = URL.createObjectURL(new Blob([box.value],{type:'application/json'}));
    link.download = 'careerdesk-'+(select.selectedIndex+1)+'.json';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  });
  show('CareerDesk export',summary,help,label,box,copy,download,status);
}
