import assert from 'node:assert/strict'
import test from 'node:test'
import {act} from './desk.mjs'

// Exercise the real Edge handler, substituting only host, database, model and board.
let handler, row, prompts, infer, listings
globalThis.Deno={env:{get:()=> 'https://example.invalid'},serve:f=>handler=f}
globalThis.Supabase={ai:{Session:class {
  constructor(name){ assert.equal(name,'gte-small') }
  run(text,opts){
    assert.deepEqual(opts,{mean_pool:true,normalize:true})
    prompts.push(text)
    return infer(text)
  }
}}}
globalThis.fetch=async (url,opt)=>{
  if(url.endsWith('desk_access')) return Response.json(true)
  if(url.endsWith('desk_data?id=eq.1')) return Response.json([row])
  if(url.startsWith('https://boards-api.greenhouse.io/')) return Response.json({jobs:listings})
  if(opt.method==='PATCH' && url.includes('desk_data?')){
    if(!url.endsWith('revision=eq.'+row.revision+'&select=revision'))return Response.json([])
    Object.assign(row,JSON.parse(opt.body))
    return Response.json([{revision:row.revision}])
  }
  throw Error('Unexpected request')
}
await import('./index.ts')
async function call(action,data={},expected=200){
  const res=await handler(new Request('https://example.invalid',{method:'POST',
    headers:{'x-desk-key':'a'.repeat(48)},body:JSON.stringify({action,revision:row.revision,data})}))
  const body=await res.json()
  assert.equal(res.status,expected,JSON.stringify(body))
  return body
}
const intro='We work together to deliver the best possible outcomes for our customers. '.repeat(240)
const dotnet='Minimum qualifications: 4+ years of software engineering experience. Build APIs in C#, ASP.NET Core and SQL Server.'
const mobile='Minimum qualifications: 4+ years of software engineering experience. Build Android apps in Kotlin and Java.'
const candidate={name:'Private Person',email:'private@example.org',target_role:'Software Engineer',
  skills:[...Array.from({length:50},(_,i)=>'Other skill '+i),'C#','ASP.NET Core','SQL Server'],
  experience:'Contact private@example.org. 5+ years of software engineering experience.',
  consent:true,locations:['US'],authorization:'opt_pending',future_sponsorship:true,availability:'After graduation and OPT approval.'}
const listing=(content,n)=>({title:'Software Engineer',location:{name:'Chicago, IL'},content,
  absolute_url:'https://example.org/jobs/'+n,id:n})
async function setup(contents=[intro+dotnet,intro+mobile]){
  row={state:{jobs:[],items:[],boards:[],candidates:[]},revision:1}
  prompts=[]
  infer=text=>text.includes('C#') ? new Float32Array([1,0]) : new Float32Array([0,1])
  listings=contents.map(listing)
  await call('candidate',candidate)
  await call('board',{board:'sample',provider:'greenhouse'})
  await call('sync')
}

test('identical long introductions yield distinct model inputs and fit explanations in one scan',async()=>{
  await setup()
  const overlap=row.state.items.map(i=>i.score)
  assert.deepEqual(overlap,[6,0])
  await call('scan')
  assert.equal(prompts.length,3,'one candidate embedding and two different jobs')
  const [profile,api,android]=prompts
  for(const text of [profile,api]){
    for(const skill of ['C#','ASP.NET Core','SQL Server'])assert.ok(text.includes(skill),text)
  }
  assert.match(profile,/5\+ years/)
  assert.match(api,/4\+ years/)
  assert.match(android,/Kotlin/)
  assert.doesNotMatch(android,/C#/)
  assert.ok(prompts.every(t=>t.length<=900 && !/private|example\.org|sponsorship|OPT approval/i.test(t)))
  const {items:[first,second]}=await call('state')
  assert.ok(first.fit.score>second.fit.score)
  assert.deepEqual(first.fit.matched,['C#','ASP.NET Core','SQL Server'])
  assert.ok(second.fit.other.includes('Kotlin'))
  assert.deepEqual([first.score,second.score],overlap)
  assert.ok(first.questions.some(q=>q.includes('OPT')))
  assert.ok(first.questions.some(q=>q.includes('H-1B')))
  await assert.rejects(act(row.state,'transition',{id:first.id,target:'approved'}),/Resolve blockers/)
  await call('scan')
  assert.equal(prompts.length,3,'unchanged jobs reuse scores')
})

test('edits clear old scores immediately, refresh in place and preserve review gates',async()=>{
  await setup()
  await call('scan')
  const [c]=row.state.candidates
  const [before,unchanged]=row.state.items
  const original=before.semanticKey
  const revised={...c,skills:['Kotlin','Java','Android'],experience:'2 years developing apps.'}
  await call('candidate',revised)
  assert.ok(row.state.items.every(i=>i.semantic==null && !i.semanticKey))
  assert.ok((await call('state')).items.every(i=>i.fitPending && !i.fit))
  await call('scan')
  const [api,android]=(await call('state')).items
  assert.ok(api.fit.score<android.fit.score)
  assert.equal(android.fit.profileYears,'2 years')
  assert.notEqual(row.state.items[0].semanticKey,original)
  const key=row.state.items[1].semanticKey
  listings[0].content=intro+mobile
  listings.push({...listings[0],absolute_url:listings[0].absolute_url+'?utm_source=duplicate'})
  await call('sync')
  assert.equal(row.state.items.length,2)
  assert.equal(row.state.jobs.length,2)
  assert.equal(row.state.items[0].id,before.id)
  assert.equal(row.state.items[0].semantic,undefined)
  assert.equal(row.state.items[1].id,unchanged.id)
  assert.equal(row.state.items[1].semanticKey,key)
  await call('scan')
  assert.equal((await call('state')).items[0].fit.score,android.fit.score)
  await call('listing',{id:before.job_id,status:'open',description:dotnet,evidence:'Synthetic'})
  assert.equal(row.state.items[0].semantic,undefined)
  await call('candidate',{...revised,consent:false})
  assert.ok(row.state.items.every(i=>!i.semanticKey && i.semantic==null && !i.resume))
  prompts=[]
  await call('scan')
  assert.deepEqual(prompts,[])
  assert.ok((await call('state')).items.every(i=>!i.fitPending && !i.fit))
  await call('candidate',revised)
  await call('scan')
  assert.ok(row.state.items.every(i=>Number.isFinite(i.semantic)))
  await call('erase',{id:c.id})
  assert.equal(row.state.items.length,0)
})

test('old, malformed and independently changed scores are hidden before any rescan',async()=>{
  await setup([dotnet])
  const [legacy]=row.state.items
  legacy.semantic=91
  assert.equal((await call('state')).items[0].semantic,undefined)
  await call('scan')
  const original=row.state.items[0].semanticKey
  row.state.items[0].semantic=-1
  assert.equal((await call('state')).items[0].fit,undefined)
  row.state.items[0].semantic=90
  row.state.candidates[0].experience+=' More recent experience.'
  assert.equal((await call('state')).items[0].semantic,undefined)
  await call('scan')
  assert.notEqual(row.state.items[0].semanticKey,original)
  row.state.jobs[0].description+=' New conditions.'
  assert.equal((await call('state')).items[0].semantic,undefined)
  assert.ok(!('fit' in row.state.items[0]))
  assert.ok(!('semanticKey' in (await call('state')).items[0]))
})

test('partial model failures, invalid vectors and retries do not stop the feed or leak model errors',async()=>{
  await setup([dotnet,mobile,'Requires Rust.','Requires Scala.','Requires Django.','Requires Swift.'])
  infer=t=>{
    if(t.includes('Kotlin'))throw Error('private error')
    if(t.includes('Rust'))return [NaN,0]
    if(t.includes('Scala'))return [1]
    if(t.includes('Django'))return [0,0]
    if(t.includes('Swift'))return [-1,0]
    return [2,0]
  }
  const {message}=await call('scan')
  assert.match(message,/2 AI comparisons.*4 pending/)
  assert.doesNotMatch(message,/private/)
  assert.deepEqual(row.state.items.map(i=>i.semantic),[100,undefined,undefined,undefined,undefined,0])
  infer=()=>[1,0]
  await call('scan')
  assert.deepEqual(row.state.items.map(i=>i.semantic),[100,100,100,100,100,0])
  assert.ok(row.state.items.every(i=>!i.semanticRetry))
})

test('eight-pair batches reuse vectors, defer failures and rotate through candidates',async()=>{
  await setup(Array.from({length:12},(_,n)=>'Role '+n+'. '+dotnet))
  await call('candidate',{...candidate,email:'second@example.org',target_role:'Web Engineer'})
  infer=t=>{if(t.includes('Role 0.'))throw Error('retry');return [1,0]}
  const {message}=await call('scan')
  assert.match(message,/6 AI comparisons.*18 pending/)
  for(const c of row.state.candidates){
    assert.equal(row.state.items.filter(i=>i.candidate_id===c.id && i.semantic!=null).length,3)
  }
  assert.ok(prompts.length<=8,'successful vacancy embeddings reused across candidates')
  prompts=[]
  await call('scan')
  assert.ok(!prompts.some(t=>t.includes('Role 0.')))
  assert.equal(row.state.items.filter(i=>i.semantic!=null).length,14)
  infer=()=>[1,0]
  await call('scan')
  await call('scan')
  assert.equal(row.state.items.filter(i=>i.semantic!=null).length,24)
})

test('closed, demo, placed, already submitted and non-consenting cases do not run',async()=>{
  await setup([dotnet])
  await call('scan')
  const [first]=row.state.items
  const history=structuredClone(first.history)
  first.stage='applied'
  listings[0].closed=true
  prompts=[]
  await call('scan')
  const [applied]=row.state.items
  assert.ok(applied.outreachPaused)
  assert.equal(applied.semantic,undefined)
  assert.deepEqual(applied.history,history)
  assert.equal(applied.stage,'applied')
  listings[0].closed=false
  await call('scan')
  assert.deepEqual(prompts,[])
  await setup([dotnet,mobile])
  row.state.items[0].stage='placed'
  await call('scan')
  assert.deepEqual(prompts,[])
  await setup([dotnet])
  row.state.jobs[0].demo=true
  row.state.candidates[0].demo=true
  await call('scan')
  assert.deepEqual(prompts,[])
  await setup([dotnet])
  listings[0].closed=true
  await call('scan')
  assert.deepEqual(prompts,[])
})

test('probe is synthetic and independent of pending candidates',async()=>{
  await setup()
  const snapshot=structuredClone(row)
  const response=await call('probe')
  assert.equal(response.stage,'placed')
  assert.equal(response.ai,'Embedding test 100')
  assert.deepEqual(prompts,['C# .NET developer','Software engineer C#'])
  assert.deepEqual(row,snapshot)
})

test('fit separates distinct technologies with identical model similarity and distinguishes preferences',async()=>{
  const common='About us: For 40 years we have served customers. '+intro
  await setup([
    common+
      'Required qualifications: 3–5 years as a senior developer. C Sharp, ASP.NET Core, MSSQL. Preferred skills: Azure. Benefits: Android devices.',
    common+'Technical skills: JavaScript, not Java. MySQL. C++.',
    'Reporting, documentation and other tasks.'
  ])
  // Keep the same 80/100 AI similarity for all openings, isolating the contribution of coverage.
  infer=t=>t.includes('Other skill')?[1,0]:[.8,.6]
  await call('scan')
  const {items:[good,unrelated,unknown]}=await call('state')
  assert.equal(good.semantic,80)
  assert.equal(good.semantic,unrelated.semantic)
  assert.equal(good.fit.seniority,'senior')
  assert.equal(good.fit.years,'3–5 years')
  assert.equal(good.fit.coverage,86) // 3 matches at full weight plus 1 preference at half weight
  assert.deepEqual(good.fit.other,['Azure'])
  assert.equal(good.fit.score,84)
  assert.deepEqual(unrelated.fit.other,['JavaScript','MySQL','C++'])
  assert.equal(unrelated.fit.score,32)
  assert.equal(unknown.fit.coverage,null)
  assert.equal(unknown.fit.score,32)
})

test('one recognized match uses breadth and cannot outrank stronger stack evidence on coverage alone',async()=>{
  await setup([
    intro+'Requirements: Build interfaces with JavaScript. JavaScript experience required.',
    'Required qualifications: C# .NET ASP.NET SQL Server JavaScript and SQL.',
    'Required qualifications: C# .NET ASP.NET SQL Server JavaScript Azure AWS. Preferred skills: TypeScript.'
  ])
  await call('candidate',{...row.state.candidates[0],skills:[
    'JavaScript','C#','.NET','ASP.NET','MSSQL','Redis','Docker','Blazor','PostgreSQL'
  ]})
  infer=()=>[1,0]
  await call('scan')
  // Replay existing similarity values without recomputing or invalidating them.
  row.state.items.forEach((x,i)=>{x.semantic=[87,91,92][i]})
  const saved=JSON.stringify(row)
  const {items:[one,stack,cloud]}=await call('state')
  assert.equal(one.fit.score,68)
  assert.equal(one.fit.singleMatch,true)
  assert.equal(one.fit.coverage,100)
  assert.equal(one.fit.overlap,11)
  assert.deepEqual(one.fit.matched,['JavaScript'])
  assert.equal(stack.fit.coverage,83)
  assert.equal(stack.fit.score,86)
  assert.equal(cloud.fit.coverage,67)
  assert.equal(cloud.fit.score,77)
  assert.equal(stack.fit.singleMatch,false)
  assert.equal(JSON.stringify(row),saved)
})

test('a single match excludes waived evidence, and missing or multiple technologies keep the original calculation',async()=>{
  await setup(['Java required. No prior Python experience required.', 'SQL Server required.',
    'Java and React required.', 'No prior Python experience required.'])
  await call('candidate',{...row.state.candidates[0],skills:['Java','Python']})
  infer=()=>[1,0]
  await call('scan')
  const {items:[one,missing,multi,empty]}=await call('state')
  assert.equal(one.score,100)
  assert.equal(one.fit.overlap,50)
  assert.equal(one.fit.score,85)
  assert.equal(missing.fit.singleMatch,false)
  assert.equal(missing.fit.score,40)
  assert.equal(multi.fit.singleMatch,false)
  assert.equal(multi.fit.score,70)
  assert.equal(empty.fit.singleMatch,false)
  assert.equal(empty.fit.score,40)
})

test('model calls are bounded across many profiles and a deadline stops further work',async()=>{
  const {scoreBatch}=await import('./matching.mjs')
  await setup([dotnet])
  const seed=row.state
  const state={jobs:[],items:[],candidates:[]}
  for(let i=0;i<10;i++){
    const id='test-'+i
    state.candidates.push({...seed.candidates[0],id,target_role:'Engineer '+i})
    state.jobs.push({...seed.jobs[0],id,title:'Role '+i})
    state.items.push({...seed.items[0],id,job_id:id,candidate_id:id})
  }
  let calls=0
  await scoreBatch(state,()=>{calls++;return [1]},Date.now()+5000)
  assert.equal(calls,12)
  assert.equal(state.items.filter(i=>i.semantic!=null).length,6)
  const expired=await scoreBatch(state,()=>{calls++;return [1]},Date.now()-1)
  assert.match(expired,/AI time limit/)
  assert.equal(calls,12)
  const hung=await scoreBatch(state,async()=>{calls++;return new Promise(()=>{})},Date.now()+100)
  assert.equal(calls,13)
  assert.match(hung,/4 pending.*AI time limit/)
  assert.equal(state.items.filter(i=>i.semantic!=null).length,6)
  await scoreBatch(state,()=>[1],Date.now()+5000)
  assert.ok(state.items.every(i=>i.semantic===100))
})

test('a fresh, high-scoring match cannot bypass sponsorship, consent or manual verification',async()=>{
  await setup([])
  const description=dotnet
  await call('job',{company:'Example',title:'Software Engineer',url:'https://example.org/one',
    location:'Chicago, IL',country:'US',description,sponsorship:'no'})
  await call('scan')
  const {items:[item]}=await call('state')
  assert.equal(item.fit.score,100)
  assert.match(item.blockers[0],/sponsorship/)
  const approve=()=>act(row.state,'transition',{id:item.id,target:'approved'})
  await assert.rejects(approve(),/Verify the opening/)
  await call('listing',{id:item.job_id,status:'open',description,evidence:'Employer confirmed'})
  await assert.rejects(approve(),/Resolve blockers/)
  await call('candidate',{...row.state.candidates[0],consent:false})
  await assert.rejects(approve(),/Consent required/)
})

test('near the workspace cap, a scan still saves job updates and defers optional cache growth',async()=>{
  await setup([dotnet])
  row.state.padding='x'.repeat(5499500-JSON.stringify(row.state).length)
  listings[0].content=mobile
  const result=await call('scan')
  assert.match(result.message,/deferred near workspace limit/)
  assert.equal(row.state.jobs[0].description,mobile)
  assert.equal(prompts.length,0)
  delete row.state.padding
  await call('scan')
  assert.equal(prompts.length,2)
})

test('a concurrent profile edit wins over a scan based on an older revision',async()=>{
  await setup([dotnet])
  infer=()=>{
    if(prompts.length===1){
      row.revision++
      row.state.candidates[0].experience='Updated during inference.'
    }
    return [1,0]
  }
  const response=await call('scan',{},409)
  assert.match(response.error,/Concurrent update/)
  assert.equal(row.state.candidates[0].experience,'Updated during inference.')
  assert.equal(row.state.items[0].semantic,undefined)
  await call('scan')
  assert.equal(row.state.items[0].semantic,100)
})

test('single flattened paragraph retains late terms and context on both sides',async()=>{
  await setup(['About us '+('welcome '.repeat(2450))+'design APIs with C# ASP.NET Core and SQL Server'])
  await call('candidate',{...row.state.candidates[0],
    skills:[...Array.from({length:75},(_,n)=>'Unrelated skill number '+n),'C#','ASP.NET Core','SQL Server','F#'],
    experience:'Review projects. '.repeat(600)+'7 years using Azure and Docker.'})
  await call('scan')
  const [profile,role]=prompts
  for(const text of [profile,role]){
    assert.ok(text.length<=900)
    assert.match(text,/C#/);assert.match(text,/ASP\.NET Core/);assert.match(text,/SQL Server/)
  }
  assert.match(profile,/F#/)
  assert.match(profile,/7 years/)
  assert.match(profile,/Azure/)
  assert.doesNotMatch(profile,/Review projects/)
  assert.match(role,/design APIs/)
})

test('waived experience is excluded from coverage and job embeddings without losing nearby requirements',async()=>{
  const descriptions=[
    'Java is required. No prior Python experience required.',
    'Java is required, but no previous experience with Python is necessary.',
    'Python experience is not necessary, but Java is required.',
    'We do not require prior experience in Python. Java required.',
    'Java required. Experience with Python or Ruby is not required.',
    'Java required. No prior C# or ASP.NET Core experience required.',
    'Java required. No prior SQL Server experience is needed.'
  ]
  await setup(descriptions)
  await call('candidate',{...row.state.candidates[0],skills:['Java'],experience:'Developed web services.'})
  infer=()=>[1,0]
  await call('scan')
  const result=await call('state')
  assert.equal(result.items.length,descriptions.length)
  for(const item of result.items){
    assert.equal(item.fit.coverage,100)
    assert.deepEqual(item.fit.matched,['Java'])
    assert.deepEqual(item.fit.other,[])
  }
  assert.ok(prompts.every(t=>!/(?:Python|Ruby|C#|ASP\.NET|SQL Server)/i.test(t)))
})

test('waived skills alone cannot earn fit points through the literal overlap fallback',async()=>{
  await setup(['No prior Python experience is required. Training provided.'])
  await call('candidate',{...row.state.candidates[0],skills:['Python']})
  infer=()=>[1,0]
  await call('scan')
  const {items:[item]}=await call('state')
  assert.equal(item.score,100,'original literal overlap stays visible')
  assert.deepEqual(item.fit.matched,[])
  assert.equal(item.fit.score,40)
})
