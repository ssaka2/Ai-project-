import {transport} from './transport.mjs'
import {drafts} from './outreach.mjs'
import {act} from './desk.mjs'
import {nextTask} from './flow.mjs'
import {fetchJobs} from './boards.mjs'
const base=Deno.env.get('SUPABASE_URL')+'/rest/v1/'
const key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const headers={'Content-Type':'application/json','apikey':key,'Authorization':'Bearer '+key,'Prefer':'return=representation'}
const origin='https://saka-staffing-pilot.vercel.app'
const cors={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'content-type,x-desk-key','Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store'}
const reply=(x:unknown,status=200)=>Response.json(x,{headers:cors,status})
async function db(path:string,method='GET',body?:unknown){
 const r=await fetch(base+path,{method,headers,body:body?JSON.stringify(body):undefined})
 if(!r.ok)throw Error('Cloud database unavailable.')
 return await r.json()
}
async function signals(s:any,probe=false){
 const candidate=s.candidates.find((c:any)=>c.consent&&!c.demo&&s.items.some((i:any)=>i.candidate_id===c.id&&i.stage==='prepared'&&i.semantic==null))
 if(!candidate&&!probe)return 'No pending AI comparisons'
 const model=new Supabase.ai.Session('gte-small')
 const embed=(v:string)=>model.run(v.slice(0,260),{mean_pool:true,normalize:true})
 const left=await embed(candidate?candidate.target_role+' '+candidate.skills.join(' '):'C# .NET developer')
 const cases=probe?[{}]:s.items.filter((i:any)=>i.candidate_id===candidate.id&&i.stage==='prepared'&&i.semantic==null).sort((a:any,b:any)=>b.score-a.score).slice(0,1)
 for(const i of cases){
  const job=s.jobs.find((j:any)=>j.id===i.job_id)
  const right=await embed(probe?'Software engineer C#':job.title+' '+job.description)
  i.semantic=Math.round(100*left.reduce((acc:number,x:number,k:number)=>acc+x*right[k],0))
  if(!Number.isFinite(i.semantic))throw Error('No score')
 }
 return probe?'Embedding test '+cases[0].semantic:cases.length+' AI comparisons'
}
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{headers:cors})
 if(req.method!=='POST')return reply({error:'POST required'},405)
 try{
  if(new URL(req.url).pathname.endsWith('/activate')){
   const {ticket,code}=await req.json()
   if(typeof ticket!=='string'||!/^[a-f0-9]{64}$/.test(ticket)||!await db('rpc/staffing_use_invite','POST',{ticket}))
    return reply({error:'Link expired, used or invalid.'},403)
   if(typeof code!=='string'||!/^\d{6}$/.test(code))return reply({error:'Enter six digits.'},400)
   const rpc=(op:string,args={})=>db('rpc/staffing_transport','POST',{op,args})
   try{return reply(await transport('verifyMail',{code,received:true},rpc))}
   catch{return reply({error:'Verification failed. Check the AgentMail code. Five attempts per link.'},400)}
  }
  const passcode=req.headers.get('x-desk-key')||''
  if(!/^[a-f0-9]{48,64}$/.test(passcode))return reply({error:'Unlock cloud access.'},401)
  const {action,data={},revision}=await req.json()
  const worker=['scan','probe','dispatch'].includes(action)
  if(!await db('rpc/desk_access','POST',{passcode,worker}))return reply({error:'Invalid access key.'},403)
  if(['verifyMail','dispatch','inbox'].includes(action)){
   const rpc=(op:string,args={})=>db('rpc/staffing_transport','POST',{op,args})
   return reply(await transport(action,data,rpc))
  }
  const [row]=await db('desk_data?id=eq.1')
  const s=row.state
  s.revision=row.revision
  if(action==='probe'){
   const jobs=await fetchJobs('greenhouse','stripe')
   const sim={items:[],candidates:[],jobs:[],boards:[],revision:0}
   await act(sim,'demo',{})
   for(const target of ['approved','applied','interview','offer','accepted','placed'])
    await act(sim,'transition',{id:sim.items[0].id,target,evidence:'Started work on 2025-01-03'})
   let ai='Unavailable'
   try{ai=await signals(sim,true)}catch{}
   return reply({jobs:jobs.length,stage:sim.items[0].stage,ai})
  }
  if(action==='state'){
   for(const item of s.items){
    const c=s.candidates.find((v:any)=>v.id===item.candidate_id)
    item.task=c?.consent?nextTask(item):{agent:'Intake',action:'Paused until consent',due:''}
    if(item.mailTo)item.task={agent:'Mail',action:'Delivery status: '+(item.mailStatus||'queued'),due:item.mailStatus==='sent'?item.task.due:''}
   }
   return reply({...s,cloud:true,activated:row.mail_activated,mailSender:row.mail_sender,mailReady:!!row.mail_verified_at && Date.now()-Date.parse(row.mail_verified_at)<14400000,health:row.health,last_scan:row.last_scan})
  }
  if(!worker&&revision!==row.revision)return reply({error:'Refresh before saving. The cloud copy changed.'},409)
  if(action==='checkBoards'){
   // Operator-only dry run. Use configured sources, no candidate or persisted changes.
   const preview={boards:structuredClone(s.boards),jobs:[],items:[],candidates:[],revision:row.revision}
   await act(preview,'sync',{})
   return reply({revision:row.revision,boards:preview.boards.map(({provider,board,status}:any)=>({provider,board,status}))})
  }
  let message=''; const patch:any={}
  if(action==='scan'){
   message=await act(s,'sync',{})
   try{message+=' · '+await signals(s)}catch{message+=' · Embedding unavailable'}
   patch.last_scan=new Date().toISOString();patch.health=message
  }else if(action==='queue'){
   if(!row.mail_sender||data.sender!==row.mail_sender||!row.mail_verified_at||Date.now()-Date.parse(row.mail_verified_at)>=14400000)throw Error('Mailbox not verified. Use the manual draft option.')
   const i=s.items.find((x:any)=>x.id===data.id)
   const c=s.candidates.find((x:any)=>x.id===i?.candidate_id)
   const j=s.jobs.find((x:any)=>x.id===i?.job_id)
   const email=String(data.email||'').toLowerCase().trim()
   if(!i||!c?.consent||c.demo||!j||j.demo||i.stage!=='approved'||i.mailTo||!i.resume||i.blockers.length||i.questions.length||s.items.some((x:any)=>x.candidate_id===c.id&&['accepted','placed'].includes(x.stage)))throw Error('Case is not eligible for mail.')
   if(!drafts(i,c,j,s.items).some((entry:any)=>entry.email===email))throw Error('No matching application instructions.')
   const addresses=j.description.toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g)||[]
   if(!addresses.includes(email)||data.confirmed!==true||!/(apply|submit|send|email|resume|résumé)/i.test(j.description))throw Error('Confirm the exact application address from the listing.')
   i.mailTo=email;i.mailStatus='queued'
   i.history.push({at:new Date().toISOString(),stage:i.stage,note:'Authorized email application and at most one follow-up to '+email})
   message='Queued for employer verification.'
  }else{
   if(!['demo','job','listing','board','remove_board','candidate','transition','verify','erase','sync'].includes(action))throw Error('Unsupported action')
   if(action==='board'&&s.boards.length>=5)throw Error('Pilot limit: five boards.')
   message=await act(s,action,data)
   for(const i of s.items){
    if(action==='candidate'&&data.id===i.candidate_id){delete i.semantic}
    if(i.mailTo&&!['approved','applied'].includes(i.stage)){i.mailStatus='stopped';delete i.mailTo}
   }
  }
  delete s.revision
  if(JSON.stringify(s).length>5500000)throw Error('Workspace size limit. Reduce boards or use manual entries.')
  const rows=await db('desk_data?id=eq.1&revision=eq.'+row.revision+'&select=revision','PATCH',{state:s,revision:row.revision+1,...patch})
  if(!rows.length)return reply({error:'Concurrent update. Please refresh.'},409)
  return reply({message})
 }catch(e){return reply({error:e instanceof Error?e.message.slice(0,160):'Request failed'},400)}
})
