import assert from 'node:assert/strict';
import test from 'node:test';
import {buildExport} from './web/public/export.mjs';
import {verified} from './web/public/flow.mjs';
import {fetchJobs} from './web/lib/boards.mjs';

const base = {
  source:'greenhouse/acme', postingId:'123', title:'Software Engineer', company:'Acme',
  location:'Chicago, IL', country:'US', description:'C#', url:'https://example.org/jobs/123',
  listing:'open', verified_at:new Date().toISOString()
};
const run = jobs=>buildExport(jobs,verified);

for (const root of ['cloud','web/public']) test(root+' sync and identity backfill',async t=>{
  const {act} = await import('./'+root+'/desk.mjs');
  const state = {items:[],jobs:[],candidates:[],boards:[],revision:0};
  const gh = {title:base.title,location:{name:base.location},absolute_url:base.url,content:'C#'};
  const lever = {id:'Aa-1',text:'Developer',categories:{location:'Remote'},country:'US',
    applyUrl:'https://jobs.lever.co/acme/Aa-1/apply?lever-source=tracking',descriptionPlain:'.NET'};
  t.mock.method(globalThis,'fetch',async url=>{
    if (url.startsWith('/api/jobs?')) {
      const params = new URL(url,'https://example.org').searchParams;
      return Response.json({jobs:await fetchJobs(params.get('provider'),params.get('board'))});
    }
    return Response.json(url.includes('greenhouse.io') ? {jobs:[gh]} : [lever]);
  });
  for (const provider of ['greenhouse','lever']) await act(state,'board',{provider,board:'Acme'});
  await act(state,'sync',{});
  assert.equal(run(state.jobs).count,1);
  const [job] = state.jobs;
  const localId = job.id;
  state.candidates.push({id:'private',consent:false});
  state.items.push({candidate_id:'private',job_id:localId,stage:'approved',history:[{note:'private'}]});
  gh.id = 123;
  await act(state,'sync',{});
  assert.equal(job.id,localId);
  assert.equal(state.items[0].stage,'approved');
  assert.deepEqual(state.items[0].history,[{note:'private'}]);
  const before = structuredClone(state);
  const result = run(state.jobs);
  assert.deepEqual(state,before);
  assert.deepEqual(JSON.parse(result.batches[0]).map(j=>[j.source,j.id,j.url]),[
    ['greenhouse/acme','123',base.url],['lever/acme','Aa-1','https://jobs.lever.co/acme/Aa-1']]);
  await act(state,'listing',{id:localId,status:'open',description:'Private notes',evidence:'private'});
  assert.equal(run(state.jobs).count,1);
});

test('allowlist, identity and URL collisions, distinct boards and case',()=>{
  const job = {...base,id:'local',resume:'private',checks:['private'],token:'private',
    url:'https://EXAMPLE.org/jobs/123/?utm_source=private&gh_src=x&lang=en&id=7#Role'};
  const out = run([job,{...base,url:'https://example.org/other'},
    {...base,postingId:'ABC',url:'https://example.org/jobs/123?id=7&lang=en#Role'},
    {...base,source:'greenhouse/second'}, {...base,postingId:'abc',url:'https://example.org/ABC'},
    {...base,postingId:'ABC',url:'https://example.org/abc'}]);
  assert.equal(out.skipped.duplicates,2);
  assert.equal(out.count,4);
  assert.deepEqual(JSON.parse(out.batches[0])[0],{source:base.source,id:'123',title:base.title,
    company:'Acme',country:'US',location:base.location,description:'C#',
    url:'https://example.org/jobs/123?id=7&lang=en#Role'});
});

test('invalid, stale, private and closed records stay out',()=>{
  for (const change of [{demo:true},{listing:'closed'},{verified_at:'2000-01-01'},{country:'CA'},
    {source:''},{postingId:''},{title:' '},{company:'a'.repeat(201)},{title:'Manager'},
    {url:'https://user:secret@example.org/job'},{url:base.url+'?token=secret'},{url:'javascript:alert(1)'}])
    assert.deepEqual(run([{...base,...change}]).batches,[]);
});

test('row and UTF-8 limits with no loss across batches',()=>{
  for (const description of ['C#','界'.repeat(20000)]) {
    const rows = Array.from({length:251},(_,i)=>({...base,postingId:String(i),url:base.url+'/'+i,description}));
    const out = run([...rows,rows[0]]);
    assert.equal(out.skipped.duplicates,1);
    assert.equal(out.batches.flatMap(json=>{
      assert.ok(Buffer.byteLength(json)<=1048576);
      assert.ok(JSON.parse(json).length<=250);
      return JSON.parse(json);
    }).length,251);
  }
});
