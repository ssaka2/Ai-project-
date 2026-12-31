import assert from 'node:assert/strict'
import {transport} from './transport.mjs'
const recipient='apply@company.example'
const base={revision:7,id:'test',status:'queued',recipient,posting:{id:'j',company:'Example',location:'Chicago, IL',url:'https://company.example/job',listing:'open',verified_at:new Date().toISOString(),title:'Engineer',description:'SQL. Apply by email. Send your resume to '+recipient,country:'US'},resume:'Sample experience',letter:'Sample letter',name:'Test Candidate',contact:'test@example.org'}
async function scenario({active=true,claim=true,pending=false,revision=7,packet=base,messages=[],thread=[],fail=false}={}){
 const sent=[],events=[];
 const rpc=async(op,args)=>{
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
  if(url.includes('messages?'))return Response.json({messages})
  if(url.includes('/threads/'))return Response.json({messages:thread})
  sent.push([url,JSON.parse(init.body)])
  if(fail)throw Error('test only')
  return Response.json({message_id:'receipt',thread_id:'thread'})
 }
 await transport('dispatch',{},rpc,request)
 return {sent,events}
}
const first=await scenario()
assert.deepEqual(first.sent[0][1].to,[recipient])
assert.ok(first.sent[0][1].text.includes('Sample experience'))
assert.equal(first.events[0].outcome,'sent')
for(const opts of [{revision:8},{packet:{...base,revision:undefined}},{pending:true},{active:false},{claim:false},{packet:{...base,recipient:'other@example.org'}},{messages:[{to:[recipient],subject:first.sent[0][1].subject}]}])
 assert.equal((await scenario(opts)).sent.length,0)
const packet={...base,status:'sent',message:'orig',thread:'thread'}
const original={message_id:'orig',to:[recipient],labels:['sent'],thread_id:'thread'}
const reply=await scenario({packet,thread:[original]})
assert.ok(reply.sent[0][0].endsWith('/messages/orig/reply'))
assert.deepEqual(reply.sent[0][1].to,[recipient])
assert.equal(reply.events[0].outcome,'followed')
for(const opts of [{thread:[original,{}]},{thread:[original],messages:[{from:recipient}]},{thread:[{...original,labels:['sent','bounced']}]},{thread:[original],messages:[{from:'mailer-daemon@example.org'}]}])
 assert.equal((await scenario({packet,...opts})).sent.length,0)
assert.equal((await scenario({fail:true})).events[0].outcome,'hold')
console.log('Mail application, duplicate, recipient, follow-up, reply, bounce and uncertain-send checks passed')
for(const state of [{listing:'unverified'},{listing:'closed'},{verified_at:null},{verified_at:'2001-01-01T00:00:00Z'}]){
 const posting={...base.posting,...state}
 assert.equal((await scenario({packet:{...base,posting}})).sent.length,0)
}
