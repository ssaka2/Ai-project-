import {prepare,profile} from './intake.mjs'
import {transition,nextTask,verified} from './flow.mjs'
import {feedStatus,fetchJobs,jobKey,normalizeJob} from './boards.mjs'
const uid=()=>crypto.randomUUID();
const clock=()=>new Date().toISOString();
const find=(rows,id)=>{let x=rows.find(v=>v.id===id);if(!x)throw Error("Record changed. Refresh the dashboard.");return x}
function assign(s,refresh){
 const map=new Map(s.items.map(i=>[i.candidate_id+'/'+i.job_id,i]));
 for(const c of s.candidates) for(const j of s.jobs){
  if(j.listing==='closed'||!c.consent||s.items.some(i=>i.candidate_id===c.id&&["accepted","placed"].includes(i.stage))||!!j.demo!==!!c.demo)continue;
  let x=map.get(c.id+'/'+j.id);
  if(x && (refresh!==c.id||!['prepared','approved'].includes(x.stage))) continue;
  if(!x){x={id:uid(),candidate_id:c.id,job_id:j.id,history:[]};s.items.push(x)}
  Object.assign(x,prepare(c,j),{updated_at:clock(),stage:'prepared'});
  x.history.push({stage:'prepared',at:clock(),note:'Drafts prepared for review.'})
 }
}
const add=(s,j)=>{if(s.jobs.some(x=>jobKey(x)===jobKey(j)))return false;s.jobs.push({...j,id:uid(),listing:'unverified'});return true}
const source = b => b.provider+'/'+b.board.toLowerCase();
export function invalidateMatch(item){
  delete item.semantic
  delete item.semanticKey
  delete item.semanticRetry
}

function refresh(s,j,row,closed){
 const changed=Object.keys(row).some(k=>k!=='url' && j[k]!==row[k]);
 const reset=closed ? j.listing!=='closed' : changed || !j.listing || j.listing==='closed';
 if(!closed) Object.assign(j,row);
 j.listing=closed?'closed':'open';
 j.verified_at=clock();
 if(!reset)return;
 for(const x of s.items.filter(i=>i.job_id===j.id)){
  invalidateMatch(x);
  if(x.stage==='applied')x.outreachPaused=true;
  if(x.mailTo){
   delete x.mailTo;
   x.mailStatus='stopped';
  }
  if(!['prepared','approved'].includes(x.stage))continue;
  const c=find(s.candidates,x.candidate_id);
  Object.assign(x,{stage:'prepared',updated_at:clock(),resume:'',cover_letter:''});
  if(!closed && c.consent)Object.assign(x,prepare(c,j));
  x.history.push({stage:'prepared',at:x.updated_at,note:closed?'Listing closed.':'Listing refreshed. Review again.'});
 }
}

function reconcile(s,b,rows,known){
 const origin=source(b);
 const missing=new Set(s.jobs.filter(j=>j.source===origin));
 let added=0;
 for(const row of rows){
  const key=jobKey(row);
  let j=known.get(key);
  if(j?.demo || (j?.source && j.source!==origin))continue;
  if(!j){
   if(row.closed)continue;
   j={...row,id:uid(),listing:'unverified'};
   known.set(key,j);
   s.jobs.push(j);
   added++;
  }
  j.source=origin;
  if(row.closed || row.description){
   missing.delete(j);
   // Board metadata must never replace the local UUID or reset an approval.
   const {postingId,...listing}=row;
   if(!row.closed)j.postingId=postingId || '';
   refresh(s,j,listing,!!row.closed);
  }
 }
 for(const j of missing)if(j.listing!=='closed')j.listing='unverified';
 return added;
}

export async function act(s,a,d){
 let msg='Saved';
 if(a==='demo'){
  if(s.jobs.length||s.candidates.length||s.boards.length)throw Error('Use an empty desk for the sample.');
  s.candidates.push({id:uid(),demo:true,name:'Jordan Lee (demo)',email:'jordan@example.org',target_role:'Software Engineer',skills:['C#','.NET','SQL Server'],locations:['Chicago'],authorization:'authorized',future_sponsorship:true,consent:true,experience:'Built an ASP.NET Core scheduling system and maintained SQL Server reporting queries.'});
  for(const [company,sponsorship] of [['Lakefront Labs (demo)','yes'],['Prairie Software (demo)','no']])
   s.jobs.push({id:uid(),demo:true,company,sponsorship,location:'Chicago, IL',country:'US',title:'Software Engineer',description:'Build APIs in C# and .NET and maintain SQL Server queries.',remote:false,url:'https://example.org/demo/'+sponsorship});
  assign(s)
 }else if(a==='candidate'){
  let c=profile(d);
  if(s.candidates.some(x=>x.id!==d.id&&x.email.toLowerCase()===c.email.toLowerCase()))throw Error('Email already tracked.');
  if(d.id) Object.assign(find(s.candidates,d.id),c);else s.candidates.push({...c,id:uid()});
  if(d.id) for(const x of s.items.filter(x=>x.candidate_id===d.id)){
   invalidateMatch(x);
   if(c.consent||!['approved','prepared'].includes(x.stage))continue;
   Object.assign(x,{stage:'prepared',resume:'',cover_letter:''});x.history.push({stage:'prepared',at:clock(),note:'Consent paused. Approval reset.'})
  }
  assign(s,d.id)
 }else if(a==='erase'){
  let c=find(s.candidates,d.id);s.candidates=s.candidates.filter(x=>x.id!==d.id);s.items=s.items.filter(x=>x.candidate_id!==d.id);
  if(c.demo)s.jobs=s.jobs.filter(j=>!j.demo)
 }else if(a==='job'){
  if(!add(s,normalizeJob(d)))msg='Already tracked. No duplicate created.';
  assign(s)
 }else if(a==='listing'){
  const j=find(s.jobs,d.id);
  if(j.demo || !['closed','open'].includes(d.status) || typeof d.evidence!=='string' ||
     !d.evidence.trim() || d.evidence.length>1000)throw Error('Record employer evidence for an open or closed listing.');
  const closed=d.status==='closed';
  const row=closed?{}:normalizeJob({...j,description:d.description});
  if(!closed && !row.description)throw Error('Confirm the current job description.');
  // Only export descriptions from the public feed.
  if(!closed && j.description!==row.description)delete j.postingId;
  refresh(s,j,row,closed);
  (j.checks??=[]).push({at:j.verified_at,status:d.status,evidence:d.evidence.trim()});
  assign(s);
 }else if(a==='board'){
  if(!['lever','greenhouse'].includes(d.provider)||!/^[a-z0-9][a-z0-9_-]{0,79}$/i.test(d.board))throw Error('Check board slug.');
  if(s.boards.some(b=>b.provider===d.provider&&b.board.toLowerCase()===d.board.toLowerCase()))throw Error('Board already listed.');
  s.boards.push({id:uid(),board:d.board,provider:d.provider,status:'Ready to sync'})
 }else if(a==='remove_board'){
  reconcile(s,find(s.boards,d.id),[],new Map());
  s.boards=s.boards.filter(x=>x.id!==d.id)
 }else if(a==='sync'){
  let count=0,failed=0;
  const known=new Map(s.jobs.map(j=>[jobKey(j),j]));
  const results=await Promise.allSettled(s.boards.map(b=>fetchJobs(b.provider,b.board)));
  for(const [index,b] of s.boards.entries()){
   const result=results[index];
   if(result.status==='rejected'){
    failed++;
    b.status='Feed unavailable: '+feedStatus(result.reason);
    reconcile(s,b,[],known);
    continue;
   }
   const jobs=result.value;
   count+=reconcile(s,b,jobs,known);
   b.status=jobs.length+' US roles · '+clock().slice(0,16)+' UTC';
  }
  assign(s);msg=count+' new jobs · '+failed+' unavailable boards'
 }else{
  const x=find(s.items,d.id),c=find(s.candidates,x.candidate_id);
  if(!c.consent&&d.target!=='withdrawn')throw Error('Consent required.');
  if(a==='verify'){
   if(c.authorization==='unknown'||c.future_sponsorship===null||!d.note.trim()||x.blockers.length||!x.questions.length)throw Error('Complete the candidate profile and record verified answers.');
   x.history.push({stage:x.stage,at:clock(),note:d.note,evidence:x.questions.join(' ')});x.questions=[]
  }else if(a==='transition'){
   const j=find(s.jobs,x.job_id);
   if(['approved','applied'].includes(d.target) && !(j.demo && c.demo) && !verified(j))
    throw Error('Verify the opening before approval or application.');
   if(['withdrawn','rejected'].includes(d.target)&&!d.note?.trim())throw Error('Add feedback or record reason unknown.');
   Object.assign(x,transition(x,d.target,d.note||'',d.evidence||'',c.consent,clock()));msg='Event recorded. Nothing was sent externally.'
  }else throw Error('Unknown action')
 }
 for(const x of s.items)x.task=find(s.candidates,x.candidate_id).consent?nextTask(x):{agent:'Intake',action:'Paused pending consent.',due:''};
 s.revision++;return msg
}
