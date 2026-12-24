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
export async function fetchJobs(provider,board){
 const r=await fetch('/api/jobs?'+new URLSearchParams({provider,board}));
 if(!r.ok)throw Error('Feed unavailable');
 return (await r.json()).jobs.map(j=>{
   if(j.closed!==true){
     const job=normalizeJob(j);
     if(typeof j.postingId==='string')job.postingId=j.postingId;
     return job;
   }
   link(j.url);
   return {url:j.url,closed:true};
 })
}
