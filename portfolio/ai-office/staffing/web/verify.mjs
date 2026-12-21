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
