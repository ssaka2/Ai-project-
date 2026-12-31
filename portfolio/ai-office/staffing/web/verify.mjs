import {act} from './public/desk.mjs'
import assert from 'node:assert/strict'
let s={candidates:[],jobs:[],boards:[],items:[],revision:0};
await act(s,'demo',{})
assert.equal(s.items.length,2)
await assert.rejects(act(s,'transition',{id:s.items[1].id,target:'approved'}))
for(let target of ['approved','applied','interview','offer','accepted','placed']) await act(s,'transition',{id:s.items[0].id,target,evidence:'Started work on 2025-01-03'})
assert.equal(s.items[0].stage,'placed')
await act(s,'erase',{id:s.candidates[0].id})
assert.equal(s.items.length,0)
console.log('Verified')
import {drafts} from './public/outreach.mjs'
const candidate={name:'Test Candidate',email:'test@example.org',consent:true,experience:'Built SQL reports',skills:['SQL'],locations:['US'],target_role:'Engineer',authorization:'authorized',future_sponsorship:false}
const role={listing:'open',verified_at:new Date().toISOString(),id:'j',company:'Example',location:'Chicago, IL',url:'https://company.example/job',country:'US',title:'Engineer',description:'SQL. Send your resume to apply@example.org. Technical support: support@example.org.'}
const packet={stage:'approved',candidate_id:'demo',questions:[],blockers:[],cover_letter:'Example letter',resume:'Example CV'}
const draft=drafts(packet,candidate,role,[]);assert.equal(draft.length,1)
assert.ok(draft[0].href.startsWith('mailto:apply@example.org?'))
assert.equal(drafts({...packet,mailTo:'example'},candidate,role,[]).length,0)
assert.equal(drafts(packet,candidate,{...role,description:'Contact for accommodations: access@example.org'},[]).length,0)
assert.equal(drafts(packet,{...candidate,consent:false},role,[]).length,0)
const sent={...packet,stage:'applied',task:{due:'2026-12-21'},history:[{stage:'applied'}]}
assert.equal(drafts(sent,candidate,role,[],'2026-12-20').length,0)
assert.equal(drafts(sent,candidate,role,[],'2026-12-21').length,1)
assert.equal(drafts(sent,candidate,role,[{candidate_id:'demo',stage:'placed'}],'2026-12-21').length,0)
console.log('Delivery safeguards passed')
