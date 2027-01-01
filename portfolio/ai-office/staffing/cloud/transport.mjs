import {verified} from './flow.mjs'
import {drafts} from './outreach.mjs'
const api='https://api.agentmail.to/v0'
const pageSize=100, maxPages=10
const nonempty=value=>typeof value==='string'&&value.trim().length>0
const strings=value=>Array.isArray(value)&&value.every(nonempty)
const address=value=>(value.match(/<([^<>]+)>\s*$/)?.[1]??value).trim().toLowerCase()
const deliveryFailed=m=>m.labels.some(l=>/bounce|complaint|reject|spam|fail/i.test(l))
function validMessage(m){
 return nonempty(m?.message_id)&&nonempty(m.thread_id)&&nonempty(m.from)&&strings(m.to)&&strings(m.labels)
  &&(m.subject==null||typeof m.subject==='string')
  &&(m.in_reply_to==null||nonempty(m.in_reply_to))&&(m.references==null||strings(m.references))
}
export async function transport(action,data,rpc,request=fetch){
 const config=await rpc('config')
 const root='/inboxes/'+encodeURIComponent(config.inbox)
 async function call(path,payload,timeout=9000){
  const response=await request(api+path,{
   headers:{Authorization:'Bearer '+config.key,'Content-Type':'application/json'},
   method:payload?'POST':'GET',body:payload?JSON.stringify(payload):undefined,
   redirect:'error',signal:AbortSignal.timeout(timeout)
  })
  if(!response.ok||response.status===206)throw Error('Mailbox request failed ('+response.status+').')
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
 // Reserve time in the 40-second poll for the claim, send and receipt.
 const deadline=Date.now()+20000
 const readError='Mailbox verification failed. No message sent.'
 async function read(path){
  const remaining=deadline-Date.now()
  if(remaining<=0)throw Error(readError)
  try{
   const result=await call(root+path,undefined,Math.min(remaining,9000))
   if(Date.now()>=deadline)throw Error(readError)
   return result
  }catch{
   // Leave the case unclaimed for the next poll. Provider errors may contain tokens.
   throw Error(readError)
  }
 }
 const history='/messages?limit='+pageSize
 let list=await read(history)
 if(!Array.isArray(list?.messages))throw Error('Unexpected mailbox response.')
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
 if(!first&&(p.status!=='sent'||!nonempty(p.message)||!nonempty(p.thread)))return hold('Check original message')
 const sameTo=m=>m.to.some(x=>address(x)===p.recipient)
 const changed=m=>m.message_id!==p.message&&(m.thread_id===p.thread||m.in_reply_to===p.message||
  m.references?.includes(p.message)||address(m.from)===p.recipient||/mailer-daemon|postmaster/i.test(m.from))
 const tokens=new Set()
 let conversationChanged=false
 // Inspect each page in place. Overlapping messages must never hide new evidence.
 for(let page=1;;page++){
  if(!Array.isArray(list?.messages)||list.messages.length>pageSize||
     (list.count!==undefined&&list.count!==list.messages.length)||!list.messages.every(validMessage))
   return hold('Check mailbox history response')
  if(first){
   if(list.messages.some(m=>sameTo(m)&&m.subject===packet.subject))return hold('Possible duplicate')
  }else{
   if(list.messages.some(m=>m.message_id===p.message&&deliveryFailed(m)))return hold('Check delivery')
   conversationChanged=list.messages.some(changed)
   if(conversationChanged)break
  }
  const token=list.next_page_token
  if(token==null)break
  if(!nonempty(token)||tokens.has(token)||page>=maxPages)return hold('Mailbox history incomplete. Review before sending.')
  tokens.add(token)
  list=await read(history+'&page_token='+encodeURIComponent(token))
 }
 if(!first){
  const thread=await read('/threads/'+encodeURIComponent(p.thread))
  // A follow-up requires a complete thread containing just the original send.
  if(!Array.isArray(thread?.messages)||thread.next_page_token!=null||
     (thread.thread_id!==undefined&&thread.thread_id!==p.thread)||
     (thread.count!==undefined&&thread.count!==thread.messages.length)||
     (thread.message_count!==undefined&&thread.message_count!==thread.messages.length))
   return hold('Check conversation history')
  const original=thread.messages.find(m=>m?.message_id===p.message)
  if(!original||original.thread_id!==p.thread||!strings(original.to)||!sameTo(original)||
     !strings(original.labels)||!original.labels.includes('sent'))return hold('Check original message')
  if(thread.messages.length!==1||conversationChanged){
   await finish('replied','Conversation changed. Review inbox before further contact.')
   return {message:'Follow-up suppressed'}
  }
  if(thread.last_message_id!==undefined&&thread.last_message_id!==p.message)return hold('Check conversation history')
  if(deliveryFailed(original))return hold('Check delivery')
 }
 if(Date.now()>=deadline)throw Error(readError)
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
