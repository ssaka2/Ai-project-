import assert from 'node:assert/strict'
import {fetchJobs} from './web/lib/boards.mjs'

const original=globalThis.fetch
try {
 for(const root of ['cloud','web/public']){
  const {act}=await import('./'+root+'/desk.mjs')
  const {drafts}=await import('./'+root+'/outreach.mjs')
  const s={items:[],boards:[],jobs:[],candidates:[],revision:0}
  const run=(a,d={})=>act(s,a,d)
  const row={title:'Software Engineer',absolute_url:'https://example.org/jobs/1',
    location:{name:'Chicago, IL'},content:'SQL and C#. Send your resume to apply@example.org'}
  let rows=[row]
  globalThis.fetch=async url=>{
   if(rows===null)throw Error('offline')
   if(url.startsWith('/api/jobs?'))return Response.json({jobs:await fetchJobs('greenhouse','sample')})
   return Response.json({jobs:rows})
  }
  await run('board',{board:'sample',provider:'greenhouse'})
  await run('candidate',{name:'Test User',email:'test@example.org',target_role:'Software Engineer',
    skills:['SQL','C#'],locations:['Chicago'],experience:'Built reports',authorization:'authorized',
    future_sponsorship:false,consent:true})
  await run('sync')
  const [j]=s.jobs,[x]=s.items
  const advance=target=>run('transition',{id:x.id,target,evidence:'Sample receipt'})
  await advance('approved')
  const packet=structuredClone(x)
  for(const partial of [[],null,[{...row,content:''}]]){
   const at=j.verified_at
   rows=partial
   await run('sync')
   assert.equal(j.listing,'unverified')
   assert.equal(j.verified_at,at)
   assert.deepEqual(drafts(x,s.candidates[0],j,s.items),[])
   await assert.rejects(advance('applied'),/Verify/)
   rows=[row]
   await run('sync')
   assert.deepEqual(x,packet)
  }
  j.verified_at='2001-01-01T00:00:00Z'
  await assert.rejects(advance('applied'),/Verify/)
  x.mailTo='apply@example.org'
  rows=[{...row,absolute_url:row.absolute_url+'?gh_src=x',content:'SQL only'}]
  await run('sync')
  assert.equal(x.stage,'prepared')
  assert.equal(x.mailTo,undefined)
  assert.notEqual(x.score,packet.score)
  assert.equal(s.jobs.length,1)
  assert.equal(s.items.length,1)
  const closed={absolute_url:row.absolute_url,status:'closed'}
  rows=[closed]
  await run('sync')
  rows=[]
  await run('sync')
  assert.equal(j.listing,'closed')
  assert.equal(x.resume,'')
  await assert.rejects(advance('approved'),/Verify/)
  rows=[row]
  await run('sync')
  assert.ok(x.resume)
  await advance('approved')
  await advance('applied')
  const history=structuredClone(x.history)
  for(rows of [[closed],[row],[{...row,content:'New role'}]]){
   await run('sync')
   assert.equal(x.stage,'applied')
   assert.equal(x.outreachPaused,true)
   assert.deepEqual(x.history,history)
   assert.equal(s.items.length,1)
  }
  await run('job',{title:'Software Engineer',company:'Example',url:'https://example.org/jobs/2',location:'Chicago, IL',description:'SQL and C#'})
  const manual=s.jobs.at(-1),id=s.items.at(-1).id
  await assert.rejects(run('transition',{id,target:'approved'}),/Verify/)
  await run('listing',{id:manual.id,status:'open',description:manual.description,evidence:'Employer confirmation'})
  await run('transition',{id,target:'approved'})
  console.log(root+' listing checks passed')
 }
} finally {
 globalThis.fetch=original
}
