const states = new Set(["AK", "AL", "AR", "AZ", "CA", "CO", "CT", "DC", "DE", "FL", "GA", "HI", "IA", "ID", "IL", "IN", "KS", "KY", "LA", "MA", "MD", "ME", "MI", "MN", "MO", "MS", "MT", "NC", "ND", "NE", "NH", "NJ", "NM", "NV", "NY", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VA", "VT", "WA", "WI", "WV", "WY"]);
const names = new Set(["alabama", "alaska", "arizona", "arkansas", "california", "colorado", "connecticut", "delaware", "district of columbia", "florida", "georgia", "hawaii", "idaho", "illinois", "indiana", "iowa", "kansas", "kentucky", "louisiana", "maine", "maryland", "massachusetts", "michigan", "minnesota", "mississippi", "missouri", "montana", "nebraska", "nevada", "new hampshire", "new jersey", "new mexico", "new york", "north carolina", "north dakota", "ohio", "oklahoma", "oregon", "pennsylvania", "rhode island", "south carolina", "south dakota", "tennessee", "texas", "utah", "vermont", "virginia", "washington", "west virginia", "wisconsin", "wyoming"]);
const field = (v,n=250) => typeof v === 'string' ? v.trim().replace(/\s+/g,' ').slice(0,n) : '';
const us = /^(?:U\.?S\.?(?:A\.?)?|United States(?: of America)?)$/i;
function inUS(location,country) {
  if (country) return us.test(country);
  if (/\b(?:U\.?S\.?(?:A\.?)?|United States(?: of America)?)\b/i.test(location)) return true;
  const tail = location.split(',').at(-1).trim().replace(/(?:\s+\d{5}(?:-\d{4})?)?(?:\s*\([^()]*\))?$/,'').trim();
  return (location.includes(',') && states.has(tail.toUpperCase())) ||
    (names.has(tail.toLowerCase()) && (location.includes(',') || tail.toLowerCase() !== 'georgia'));
}
function link(value) {
  const error = new Error('Provide a valid HTTPS job link on a public domain.');
  if (typeof value !== 'string' || value.length > 3000 || !/^https:\/\//i.test(value) ||
      /[\s\\\x00-\x1f\x7f]/.test(value)) throw error;
  let url;
  try { url = new URL(value); } catch { throw error; }
  if (url.port || url.username || url.password || !/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(url.hostname)
      || /\.(local|localhost|internal)$/.test(url.hostname)) throw error;
  return url;
}
export function jobKey(job) {
  const u = link(job.url);
  const keep = [...u.searchParams].filter(([k]) => !/^(utm_|(?:gh_src|lever-source|gclid|fbclid)$)/i.test(k));
  const params = new URLSearchParams(keep.sort(([a,x],[b,y])=> a===b ? (x===y?0:x<y?-1:1) : (a<b?-1:1)));
  let path = u.pathname.replace(/\/+$/,'');
  if (u.hostname==='jobs.lever.co') path = path.replace(/\/apply$/,'');
  return u.origin+path+(params.toString()?'?'+params:'')+(/[/?]/.test(u.hash)?u.hash:'');
}
export function normalizeJob(job) {
  if (!job || typeof job !== 'object' || Array.isArray(job)) throw new Error('Expected a job object.');
  const company=field(job.company), title=field(job.title), location=field(job.location);
  if (!company || !title) throw new Error('Company and job title are required.');
  if (!inUS(location,field(job.country))) throw new Error('Specify a US location or confirmed US country.');
  link(job.url);
  const sponsorship=field(job.sponsorship).toLowerCase() || 'unknown';
  const remote=job.remote ?? /\bremote\b/i.test(location);
  if (!['yes','no','unknown'].includes(sponsorship)) throw new Error('Sponsorship must be yes, no or unknown.');
  if (typeof remote !== 'boolean') throw new Error('Remote must be a boolean.');
  return {company,title,location:location || 'United States',description:field(job.description,20000),
          url:job.url,country:'US',remote,sponsorship};
}
const entities = {amp:'&',gt:'>',lt:'<',nbsp:' ',quot:'"',apos:"'"};
function decode(s) {
  return s.replace(/&(amp|gt|lt|nbsp|quot|apos|#\d{1,7}|#x[a-f\d]{1,6});/gi,(all,v)=>{
    if (v[0]!=='#') return entities[v.toLowerCase()];
    const n=Number(v.slice(1).replace(/^x/i,'0x'));
    return n<=0x10ffff?String.fromCodePoint(n):' ';
  });
}
function plain(v) {
  return field(decode(decode(field(v,80000))).replace(/<\/?[a-zA-Z][^<>]{0,2048}>/g,' '),20000);
}
function convert(provider,board,row) {
  if (provider==='greenhouse') return normalizeJob({company:field(row.company_name)||board,
    title:row.title, url:row.absolute_url, location:row.location?.name, description:plain(row.content)});
  const details = [field(row.descriptionPlain,20000)||plain(row.description)];
  if (Array.isArray(row.lists)) for (const part of row.lists.slice(0,30)) {
    details.push(field(part?.text), plain(part?.content));
  }
  details.push(field(row.additionalPlain,20000)||plain(row.additional));
  return normalizeJob({company:board,title:row.text,url:row.hostedUrl||row.applyUrl,
    location:row.categories?.location,country:row.country,description:details.join(' '),
    remote:['remote','hybrid','on-site'].includes(row.workplaceType)?row.workplaceType==='remote':undefined});
}
async function readFeed(url) {
  const controller = new AbortController();
  const timer=setTimeout(()=>controller.abort(),10000);
  const max=8*1024*1024;
  try {
    const res=await fetch(url,{redirect:'error',signal:controller.signal});
    if (!res.ok || res.redirected || !res.body) throw new Error('Could not read the job board. Check its slug.');
    const reader=res.body.getReader(), decoder=new TextDecoder();
    let bytes=0, data='';
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      bytes+=value.byteLength;
      if (bytes>max) {
        await reader.cancel();
        throw new Error('Feed exceeded 8 MiB. Use manual import.');
      }
      data+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(data+decoder.decode());
  } finally { clearTimeout(timer); }
}
export async function fetchJobs(provider,board) {
  if (!['greenhouse','lever'].includes(provider)) throw new Error('Choose greenhouse or lever.');
  if (typeof board!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(board))
    throw new Error('Enter only the employer board slug.');
  const payload=await readFeed(provider==='greenhouse'
    ?'https://boards-api.greenhouse.io/v1/boards/'+board+'/jobs?content=true'
    :'https://api.lever.co/v0/postings/'+board+'?mode=json&limit=250');
  const rows=provider==='greenhouse'?payload?.jobs:payload;
  if (!Array.isArray(rows)) throw new Error('Unexpected job board response.');
  const jobs=new Map();
  for (const row of rows.slice(0,1000)) {
    if (!row || typeof row!=='object') continue;
    try {
      const closed=row.closed===true || row.status==='closed';
      const url=provider==='greenhouse'?row.absolute_url:row.hostedUrl||row.applyUrl;
      const job=closed?{url,closed:true}:convert(provider,board,row), key=jobKey(job);
      if (!closed && (typeof row.id === 'string' || Number.isSafeInteger(row.id))) {
        job.postingId = String(row.id).trim();
      }
      if (closed || !jobs.has(key)) jobs.set(key,job);
    } catch { continue; }
    if (jobs.size>=100) break;
  }
  return [...jobs.values()];
}
