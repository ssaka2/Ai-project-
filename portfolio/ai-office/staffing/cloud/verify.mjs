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
const pending={name:'Test Candidate',email:'test@example.org',target_role:'Software Engineer',experience:'Built SQL reports',skills:['SQL'],locations:['US'],authorization:'opt_pending',future_sponsorship:true,consent:true}
await assert.rejects(act(desk,'candidate',pending),/start conditions/)
await act(desk,'candidate',{...pending,availability:'Available after graduation and OPT approval.'})
const draft=desk.items[0]
assert.match(draft.cover_letter,/OPT application is pending/)
assert.match(draft.cover_letter,/graduation and OPT approval/)
assert.match(draft.cover_letter,/future H-1B sponsorship/)
assert.ok(draft.questions.some(q=>q.includes('pending OPT')))
await assert.rejects(act(desk,'transition',{id:draft.id,target:'approved'}))
console.log('Verified pending OPT disclosure and review gate')
