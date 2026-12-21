import assert from 'node:assert/strict'
import {act} from './desk.mjs'
const desk={items:[],boards:[],candidates:[],jobs:[],revision:0}
const listings=Array.from({length:100},(_,n)=>({title:'Software Engineer',location:{name:'Chicago, Illinois'},absolute_url:'https://example.org/jobs/'+n,content:'C# and SQL'}))
globalThis.fetch=async()=>Response.json({jobs:listings})
await act(desk,'board',{provider:'greenhouse',board:'example'})
await act(desk,'sync',{})
await act(desk,'candidate',{name:'Test User',email:'test@example.org',target_role:'Software Engineer',experience:'Created SQL reports',skills:['SQL'],locations:['US'],authorization:'authorized',future_sponsorship:false,consent:true})
const id=desk.candidates[0].id
await act(desk,'sync',{})
assert.equal(desk.jobs.length,100)
assert.equal(desk.items.length,100)
assert.ok(desk.items.every(i=>i.stage==='prepared' && i.score===100 && i.resume && i.cover_letter))
await act(desk,'erase',{id})
assert.equal(desk.items.length,0)
console.log('Verified repeated cloud scans and profile erasure')
