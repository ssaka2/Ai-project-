import {verified} from './flow.mjs'
import {drafts} from './outreach.mjs'
const api='https://api.agentmail.to/v0'
export async function transport(action,data,rpc,request=fetch){
 const config=await rpc('config')
 const root='/inboxes/'+encodeURIComponent(config.inbox)
 async function call(path,payload){
  const response=await request(api+path,{
   headers:{Authorization:'Bearer '+config.key,'Content-Type':'application/json'},
   method:payload?'POST':'GET',body:payload?JSON.stringify(payload):undefined,
   redirect:'error',signal:AbortSignal.timeout(9000)
  })
  if(!response.ok)throw Error('Mailbox request failed ('+response.status+').')
  const text=await response.text()
  return text?JSON.parse(text):{}
 }
 if(action==='verifyMail'){
  if(!/^\d{6}$/.test(data.code)||data.received!==true)throw Error('Confirm receipt and enter the six-digit AgentMail code.')
  if(!config.activated){
   const org=await call('/organizations')
   if(!(org.inbox_limit>=3))await call('/agent/verify',{otp_code:data.code})
   const verified=await call('/organizations')
   if(!(verified.inbox_limit>=3)||verified.suspended)throw Error('Mailbox verification pending.')
   await rpc('activate')
  }
  return {message:'Mailbox activated. Only approved and queued packets are eligible.'}
 }
 const list=await call(root+'/messages?limit=100')
 if(!Array.isArray(list.messages))throw Error('Unexpected mailbox response.')
 if(action==='inbox')return {messages:list.messages.slice(0,25).map(({timestamp,from,subject,preview,labels})=>({timestamp,from,subject,preview,labels}))}
 if(!config.activated)return {message:'Awaiting verification',messages:list.messages.length}
 await rpc('heartbeat')
 const p=await rpc('next')
 if(!p)return {message:'No approved mail due'}
 const finish=(outcome,receipt,thread='')=>rpc('finish',{id:p.id,outcome,receipt,thread})
 const hold=async(reason)=>{await finish('hold',reason);return {message:reason}}
 const first=p.status==='queued'
 // Reload the case instead of assuming a previously queued packet is still eligible.
 const reviewed=await rpc('reviewCase')
 // next_mail() rebuilds the packet under lock at claim. Reject stale reads without consuming it.
 if(!Number.isSafeInteger(p.revision)||reviewed?.revision!==p.revision)
   return {message:'Workspace changed. Retry verification on the next scan.'}
 const state=reviewed.state
 const item=state?.items.find(i=>i.id===p.id)
 const c=state?.candidates.find(v=>v.id===item?.candidate_id)
 const job=state?.jobs.find(v=>v.id===item?.job_id)
 if(!verified(p.posting)||!item||!c||!job||c.demo||job.demo||item.mailTo!==p.recipient||
    item.stage!==(first?'approved':'applied')||job.id!==p.posting.id||
    item.resume!==p.resume||item.cover_letter!==p.letter||c.email!==p.contact||c.name!==p.name)
   return hold('Review changed application before dispatch')
 // Generate the original subject for duplicate detection. SQL controls follow-up timing.
 const choices=drafts({...item,stage:'approved',mailTo:null},c,job,state.items)
 const packet=choices.find(d=>d.email===p.recipient)
 if(!packet||!p.resume||!p.letter||p.posting.country!=='US'||/no[-_]?reply@|@example\.(org|com|net)$|\.invalid$/i.test(p.recipient))return hold('Check posting and address')
 if(list.next_page_token)return hold('Review mailbox history before sending')
 const sameTo=m=>Array.isArray(m.to)&&m.to.some(x=>x.toLowerCase().includes(p.recipient))
 if(first&&list.messages.some(m=>sameTo(m)&&m.subject===packet.subject))return hold('Possible duplicate')
 if(!first){
  const thread=await call(root+'/threads/'+encodeURIComponent(p.thread))
  const original=thread.messages?.find(m=>m.message_id===p.message)
  if(!original||!sameTo(original)||!original.labels?.includes('sent'))return hold('Check original message')
  if(thread.messages.length!==1||list.messages.some(m=>m.message_id!==p.message&&
      (m.thread_id===p.thread||String(m.from).toLowerCase().includes(p.recipient)||/mailer-daemon|postmaster/i.test(m.from)))){
   await finish('replied','Conversation changed. Review inbox before further contact.')
   return {message:'Follow-up suppressed'}
  }
  if(original.labels.some(l=>/bounce|complaint|reject|spam|fail/i.test(l)))return hold('Check delivery')
 }
 if(!await rpc('claim',p))return {message:'Case changed, already claimed or daily limit reached'}
 try{
  const result=first?await call(root+'/messages/send',{to:[packet.email],subject:packet.subject,text:packet.full}):
    await call(root+'/messages/'+encodeURIComponent(p.message)+'/reply',{to:[packet.email],reply_all:false,text:'Hello, I am following up on the '+p.posting.title+' application for '+p.name+'. Please let us know if there are any updates. Thank you for your time.'})
  if(!result.message_id||!result.thread_id)throw Error('Unconfirmed')
  await finish(first?'sent':'followed',result.message_id,result.thread_id)
  return {message:'Provider accepted the message'}
 }catch{
  return hold('Unconfirmed send. Check Sent before any retry.')
 }
}
