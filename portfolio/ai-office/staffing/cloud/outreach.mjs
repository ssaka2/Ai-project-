import {eligible} from './eligibility.mjs'
import {verified} from './flow.mjs'
const clean = v => String(v||'').replace(/[\r\n\u0000-\u001f]+/g,' ').trim();
export function drafts(item,c,j,items,today=new Date().toISOString().slice(0,10)){
 if(!eligible(item,c,j)||item.outreachPaused||!verified(j)||!c.consent||item.mailTo||item.questions.length||item.blockers.length||items.some(i=>i.candidate_id===item.candidate_id&&['accepted','placed'].includes(i.stage)))return [];
 const applied=item.stage==='applied';
 if(applied && (!item.task.due||item.task.due>today||item.history.filter(h=>h.stage==='applied').length!==1))return [];
 if(!applied&&item.stage!=='approved')return [];
 if(/do not (?:email|contact|send)|no (?:emails?|follow[- ]?ups?|direct contact)/i.test(j.description))return [];
 const addresses=new Set();
 for(const m of j.description.matchAll(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/ig)){
  const before=j.description.slice(Math.max(0,m.index-110),m.index);
  if(!/(?:apply (?:by|via|at|to)|(?:send|submit|email).{0,70}(?:resume|résumé|cv|application)|applications? (?:to|via))/i.test(before)||/accommodat|privacy|disabilit|accessibility|technical support|fraud/i.test(before))continue;
  addresses.add(m[0].toLowerCase());
 }
 const role=clean(j.title),name=clean(c.name);
 const subject=(applied?'Follow-up':'Application')+' – '+role+' – '+name;
 const intro='I am writing on behalf of '+name+' with their permission. Candidate contact: '+clean(c.email)+'.';
 const letter=applied?'Dear hiring team,\n\n'+intro+' I am following up on the '+role+' application. Could you share any updates on the next steps? Thank you for your time.':intro+'\n\n'+item.cover_letter;
 const full=applied?letter:letter+'\n\n'+item.resume;
 return [...addresses].map(email=>{
  const url=body=>'mailto:'+email+'?subject='+encodeURIComponent(subject)+'&body='+encodeURIComponent(body);
  const short=url(full).length>1750;
  return {email,subject,full,applied,short,href:url(short?letter.slice(0,400):full)};
 });
}
