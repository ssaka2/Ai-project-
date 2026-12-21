import {prepare,profile} from './intake.mjs'
import {transition,nextTask} from './flow.mjs'
import {fetchJobs,jobKey,normalizeJob} from './boards.mjs'
const uid=()=>crypto.randomUUID();
const clock=()=>new Date().toISOString();
const find=(rows,id)=>{let x=rows.find(v=>v.id===id);if(!x)throw Error("Record changed. Refresh the dashboard.");return x}
function assign(s,refresh){
 const map=new Map(s.items.map(i=>[i.candidate_id+'/'+i.job_id,i]));
 for(const c of s.candidates) for(const j of s.jobs){
  if(!c.consent||s.items.some(i=>i.candidate_id===c.id&&["accepted","placed"].includes(i.stage))||!!j.demo!==!!c.demo)continue;
  let x=map.get(c.id+'/'+j.id);
  if(x && (refresh!==c.id||!['prepared','approved'].includes(x.stage))) continue;
  if(!x){x={id:uid(),candidate_id:c.id,job_id:j.id,history:[]};s.items.push(x)}
  Object.assign(x,prepare(c,j),{updated_at:clock(),stage:'prepared'});
  x.history.push({stage:'prepared',at:clock(),note:'Drafts prepared for review.'})
 }
}
const add=(s,j)=>{if(s.jobs.some(x=>jobKey(x)===jobKey(j)))return false;s.jobs.push({...j,id:uid()});return true}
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
  if(!c.consent) for(const x of s.items.filter(x=>x.candidate_id===d.id&&['approved','prepared'].includes(x.stage))){
   Object.assign(x,{stage:'prepared',resume:'',cover_letter:''});x.history.push({stage:'prepared',at:clock(),note:'Consent paused. Approval reset.'})
  }
  assign(s,d.id)
 }else if(a==='erase'){
  let c=find(s.candidates,d.id);s.candidates=s.candidates.filter(x=>x.id!==d.id);s.items=s.items.filter(x=>x.candidate_id!==d.id);
  if(c.demo)s.jobs=s.jobs.filter(j=>!j.demo)
 }else if(a==='job'){
  if(!add(s,normalizeJob(d)))msg='Already tracked. No duplicate created.';
  assign(s)
 }else if(a==='board'){
  if(!['lever','greenhouse'].includes(d.provider)||!/^[a-z0-9][a-z0-9_-]{0,79}$/i.test(d.board))throw Error('Check board slug.');
  if(s.boards.some(b=>b.provider===d.provider&&b.board.toLowerCase()===d.board.toLowerCase()))throw Error('Board already listed.');
  s.boards.push({id:uid(),board:d.board,provider:d.provider,status:'Ready to sync'})
 }else if(a==='remove_board'){
  s.boards=s.boards.filter(x=>x.id!==d.id)
 }else if(a==='sync'){
  let count=0,failed=0;
  const known=new Set(s.jobs.map(jobKey));
  for(let b of s.boards)try{
   let jobs=await fetchJobs(b.provider,b.board);
   for(const j of jobs){
    const k=jobKey(j);
    if(!known.has(k)){known.add(k);s.jobs.push({...j,id:uid()});count++}
   }
   b.status=jobs.length+' US roles · '+clock().slice(0,16)+' UTC'
  }catch{failed++;b.status='Feed unavailable. Check board slug or add jobs manually.'}
  assign(s);msg=count+' new jobs · '+failed+' unavailable boards'
 }else{
  const x=find(s.items,d.id),c=find(s.candidates,x.candidate_id);
  if(!c.consent&&d.target!=='withdrawn')throw Error('Consent required.');
  if(a==='verify'){
   if(c.authorization==='unknown'||c.future_sponsorship===null||!d.note.trim()||x.blockers.length||!x.questions.length)throw Error('Complete the candidate profile and record verified answers.');
   x.history.push({stage:x.stage,at:clock(),note:d.note,evidence:x.questions.join(' ')});x.questions=[]
  }else if(a==='transition'){
   if(['withdrawn','rejected'].includes(d.target)&&!d.note?.trim())throw Error('Add feedback or record reason unknown.');
   Object.assign(x,transition(x,d.target,d.note||'',d.evidence||'',c.consent,clock()));msg='Event recorded. Nothing was sent externally.'
  }else throw Error('Unknown action')
 }
 for(const x of s.items)x.task=find(s.candidates,x.candidate_id).consent?nextTask(x):{agent:'Intake',action:'Paused pending consent.',due:''};
 s.revision++;return msg
}
