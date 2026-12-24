import assert from 'node:assert/strict'
let handler
globalThis.Deno={env:{get:()=> 'https://example.invalid'},serve:f=>handler=f}
const j={id:'j',title:'Developer',country:'US',description:'Send your resume to apply@company.example'}
const row={mail_sender:'sender@example.org',mail_verified_at:new Date().toISOString(),revision:1,state:{jobs:[j],items:[{id:'i',job_id:'j',candidate_id:'c',stage:'approved',resume:'Test',cover_letter:'Test',history:[],blockers:[],questions:[]}],candidates:[{id:'c',name:'Test',consent:true}]}}
let writes=0
globalThis.fetch=async (url,opt)=>{
 if(url.endsWith('desk_access')) return Response.json(true)
 if(url.endsWith('desk_data?id=eq.1'))return Response.json([row])
 if(opt.method==='PATCH' && url.includes('desk_data?')){writes++;return Response.json([{revision:2}])}
 throw Error('Unexpected request')
}
await import('./index.ts')
for(const [listing,age,status] of [['closed',0,400],['unverified',0,400],['open',86400001,400],['open',0,200]]){
 Object.assign(j,{listing,verified_at:new Date(Date.now()-age).toISOString()})
 const response=await handler(new Request('https://example.invalid',{method:'POST',headers:{'x-desk-key':'a'.repeat(48)},body:JSON.stringify({action:'queue',revision:1,data:{id:'i',sender:row.mail_sender,email:'apply@company.example',confirmed:true}})}))
 assert.equal(response.status,status,await response.text())
}
assert.equal(writes,1)
console.log('Mock cloud queue gates passed')
