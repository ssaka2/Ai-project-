import assert from 'node:assert/strict'
import {transport} from './transport.mjs'
const recipient='apply@company.example'
const base={revision:7,id:'test',status:'queued',recipient,posting:{id:'j',company:'Example',location:'Chicago, IL',url:'https://company.example/job',listing:'open',verified_at:new Date().toISOString(),title:'Engineer',description:'SQL. Apply by email. Send your resume to '+recipient,country:'US'},resume:'Sample experience',letter:'Sample letter',name:'Test Candidate',contact:'test@example.org'}
async function scenario({active=true,claim=true,pending=false,revision=7,packet=base,messages=[],pages=[{messages}],thread=[],fail=false,action='dispatch',trace=[]}={}){
 const sent=[],events=[],reads=[]
 const rpc=async(op,args)=>{
  trace.push(op)
  if(op==='config')return {key:'stub',inbox:'fake@example.org',activated:active}
  if(op==='next')return packet
  if(op==='reviewCase')return {revision,state:{
   candidates:[{id:'c',name:'Test Candidate',email:'test@example.org',consent:true,experience:'Built SQL reports',skills:['SQL'],locations:['US'],target_role:'Engineer',authorization:'authorized',future_sponsorship:false,...(pending?{authorization:'opt_pending',availability:'After approval'}:{})}],
   jobs:[base.posting],items:[{id:base.id,job_id:'j',candidate_id:'c',mailTo:base.recipient,
    stage:packet.status==='queued'?'approved':'applied',resume:base.resume,cover_letter:base.letter,questions:[],blockers:[]}]}}
  if(op==='claim')return claim
  if(op==='finish')events.push(args)
 }
 const request=async(url,init)=>{
  if(url.includes('messages?')){
   trace.push('list')
   const page=pages[reads.length]
   reads.push(url)
   if(typeof page==='function')return page()
   return Response.json(page)
  }
  if(url.includes('/threads/')){
   trace.push('thread')
   return thread instanceof Response?thread:Response.json(Array.isArray(thread)?{messages:thread}:thread)
  }
  trace.push('post')
  sent.push([url,JSON.parse(init.body)])
  if(fail)throw Error('test only')
  return Response.json({message_id:'receipt',thread_id:'thread'})
 }
 const result=await transport(action,{},rpc,request)
 return {sent,events,reads,trace,result}
}
const first=await scenario()
assert.deepEqual(first.sent[0][1].to,[recipient])
assert.ok(first.sent[0][1].text.includes('Sample experience'))
assert.equal(first.events[0].outcome,'sent')
const original={message_id:'orig',from:'fake@example.org',to:[recipient],labels:['sent'],thread_id:'thread',subject:first.sent[0][1].subject}
for(const opts of [{revision:8},{packet:{...base,revision:undefined}},{pending:true},{active:false},{claim:false},{packet:{...base,recipient:'other@example.org'}},{messages:[original]}])
 assert.equal((await scenario(opts)).sent.length,0)
const packet={...base,status:'sent',message:'orig',thread:'thread'}
const reply=await scenario({packet,thread:[original]})
assert.ok(reply.sent[0][0].endsWith('/messages/orig/reply'))
assert.deepEqual(reply.sent[0][1].to,[recipient])
assert.equal(reply.events[0].outcome,'followed')
const other={message_id:'other',thread_id:'unrelated',from:'news@example.org',to:['fake@example.org'],labels:['received']}
for(const opts of [{thread:[original,other]},{thread:[original],messages:[{...other,from:recipient}]},{thread:[{...original,labels:['sent','bounced']}]},{thread:[original],messages:[{...other,from:'mailer-daemon@example.org'}]}])
 assert.equal((await scenario({packet,...opts})).sent.length,0)
assert.equal((await scenario({fail:true})).events[0].outcome,'hold')
for(const state of [{listing:'unverified'},{listing:'closed'},{verified_at:null},{verified_at:'2001-01-01T00:00:00Z'}]){
 const posting={...base.posting,...state}
 assert.equal((await scenario({packet:{...base,posting}})).sent.length,0)
}

// Short or empty pages can still have a continuation. Repeated messages are harmless.
const token='next+/=&limit=1?#%'
const full={messages:Array.from({length:100},(_,i)=>({...other,message_id:'m'+i})),next_page_token:token}
const empty={messages:[],next_page_token:'last'}
const clean=[full,empty,{count:2,messages:[full.messages[99],other]}]
// Review eligibility and the packet revision before scanning more pages or claiming mail.
for(const current of [base,packet]){
 for(const gate of [{revision:8},{pending:true},{packet:{...current,revision:undefined}}]){
  const stopped=await scenario({packet:current,thread:[original],pages:clean,...gate})
  assert.deepEqual(stopped.trace.slice(0,5),['config','list','heartbeat','next','reviewCase'])
  assert.equal(stopped.reads.length,1)
  assert.ok(!stopped.trace.some(op=>['thread','claim','post'].includes(op)))
  assert.equal(stopped.sent.length,0)
  assert.deepEqual(stopped.events.map(e=>e.outcome),gate.pending?['hold']:[])
 }
}
const application=await scenario({pages:clean})
assert.equal(application.sent.length,1)
assert.deepEqual(application.events.map(e=>e.outcome),['sent'])
assert.deepEqual(application.trace,['config','list','heartbeat','next','reviewCase','list','list','claim','post','finish'])
for(const [i,url] of application.reads.entries()){
 const parsed=new URL(url)
 assert.equal(parsed.origin+parsed.pathname,'https://api.agentmail.to/v0/inboxes/fake%40example.org/messages')
 const expected=[['limit','100']]
 if(i)expected.push(['page_token',i===1?token:'last'])
 assert.deepEqual([...parsed.searchParams],expected)
}
const follow={packet,thread:{thread_id:'thread',message_count:1,count:1,last_message_id:'orig',messages:[original]}}
const followed=await scenario({...follow,pages:[full,{messages:[original],next_page_token:'last'},{messages:[original]}]})
assert.deepEqual(followed.trace.slice(-5),['list','thread','claim','post','finish'])
assert.deepEqual(followed.events.map(e=>e.outcome),['followed'])
assert.equal(followed.sent.length,1)
assert.equal(followed.sent[0][1].reply_all,false)

async function blocked(opts,outcome='hold'){
 const run=await scenario(opts)
 assert.equal(run.trace.includes('claim'),false)
 assert.equal(run.sent.length,0)
 assert.deepEqual(run.events.map(e=>e.outcome),[outcome])
 return run
}
const duplicate=await blocked({pages:[full,empty,{messages:[original,original]}]})
assert.equal(duplicate.events[0].receipt,'Possible duplicate')
for(const change of [{thread_id:packet.thread},{from:'Hiring <APPLY@company.example>'},{from:'postmaster@example.org'},
 {in_reply_to:packet.message},{references:[packet.message]}]){
 await blocked({...follow,pages:[full,empty,{messages:[{...other,...change}]}]},'replied')
}
await blocked({...follow,pages:[full,{messages:[{...original,labels:['sent','bounced']}]}]})
await blocked({...follow,pages:clean,thread:[{...original,thread_id:'wrong'}]})
await blocked({...follow,pages:clean,thread:[original,other]},'replied')
for(const change of [{next_page_token:'older'},{message_count:2},{count:2},{thread_id:'wrong'},{last_message_id:'new'},
 {messages:[{...original,to:['notapply@company.example']}]}]){
 await blocked({packet,pages:clean,thread:{...follow.thread,...change}})
}
const named={...original,to:['Hiring <APPLY@company.example>']}
await blocked({pages:[full,{messages:[named]}]})
assert.equal((await scenario({packet,pages:clean,thread:[named]})).sent.length,1)

for(const bad of [{},{messages:[null]},{messages:[{}]},{messages:[{...other,to:123}]},{messages:[],count:1},
 {messages:[],next_page_token:42},{messages:[],next_page_token:'  '}]){
 await blocked({pages:[full,bad]})
}
const loop=await blocked({pages:[full,empty,full]})
assert.equal(loop.reads.length,3)
const pages=Array.from({length:10},(_,i)=>({messages:[],next_page_token:'p'+i}))
assert.equal((await blocked({pages})).reads.length,10)
assert.equal((await scenario({pages:[...pages.slice(0,9),{messages:[]}]})).sent.length,1)

// A failed read leaves the case unclaimed for the next poll. Never expose provider data.
const unavailable=()=>new Response('private',{status:503})
for(const opts of [{pages:[unavailable]},{pages:[full,unavailable]},{...follow,pages:[full,()=>new Response('private')]},
 {pages:[full,()=>Response.json({messages:[]},{status:206})]},
 {pages:[full,()=>{throw Error(token)}]},{...follow,pages:clean,thread:unavailable()}]){
 const trace=[]
 await assert.rejects(scenario({...opts,trace}),{message:'Mailbox verification failed. No message sent.'})
 assert.ok(!trace.some(op=>['claim','post','finish'].includes(op)))
}
const now=Date.now
try{
 const trace=[]
 await assert.rejects(scenario({trace,pages:[full,()=>{
  Date.now=()=>now()+21000
  return Response.json({messages:[]})
 }]}),/Mailbox verification failed/)
 assert.ok(!trace.includes('claim'))
}finally{Date.now=now}

for(const opts of [{action:'inbox'},{active:false},{packet:null}]){
 const run=await scenario({...opts,pages:clean})
 assert.equal(run.reads.length,1)
 assert.equal(run.sent.length,0)
 if(opts.action==='inbox')assert.equal(run.result.messages.length,25)
}
const denied=await scenario({pages:clean,claim:false})
assert.equal(denied.trace.at(-1),'claim')
assert.equal(denied.sent.length,0)
assert.equal(denied.events.length,0)
console.log('Mail dispatch, pagination, duplicate, reply, delivery and failure checks passed')
