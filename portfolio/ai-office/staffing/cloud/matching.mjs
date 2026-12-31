import {invalidateMatch} from './desk.mjs'
import {candidateContext,vacancyContext,explainFit} from './fit.mjs'

const version='gte-small:2:'
const maxCases=8, maxCalls=12
export const workspaceLimit=5500000
const timeout=Error('AI time budget used')

// Key the complete source fields, not just the abridged model input. Cache
// each digest once per request. Board cursors and verification times may move.
async function digest(fields){
  const bytes=new TextEncoder().encode(JSON.stringify(fields))
  const hash=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(hash,0,12),n=>n.toString(16).padStart(2,'0')).join('')
}
function memoize(fn){
  const cache=new Map()
  return value=>{
    if(!cache.has(value))cache.set(value,fn(value))
    return cache.get(value)
  }
}

// Reads project the explanation from current data. Neither model inputs,
// vectors nor duplicate description fragments are stored in desk_data.
async function inspect(state,display){
  const candidates=new Map(state.candidates.map(c=>[c.id,c]))
  const jobs=new Map(state.jobs.map(j=>[j.id,j]))
  const placed=new Set(state.items.filter(i=>['accepted','placed'].includes(i.stage)).map(i=>i.candidate_id))
  const profile=memoize(candidateContext), vacancy=memoize(vacancyContext)
  const left=memoize(c=>digest([c.target_role,c.skills,c.experience]))
  const right=memoize(j=>digest([j.title,j.description]))
  const keyFor=async(c,j)=>version+(await left(c))+(await right(j))
  const queues=new Map()
  for(const item of state.items){
    const c=candidates.get(item.candidate_id), j=jobs.get(item.job_id)
    if(c?.consent!==true || c.demo || !j?.description || j.demo || j.listing==='closed' ||
       placed.has(c.id) || !['prepared','approved'].includes(item.stage)){
      invalidateMatch(item)
      continue
    }
    if(Number.isInteger(item.semantic) && item.semantic>=0 && item.semantic<=100 &&
       item.semanticKey && item.semanticKey===await keyFor(c,j)){
      if(display)item.fit=explainFit(profile(c),vacancy(j),item)
    }else{
      delete item.semantic
      delete item.semanticKey
      if(item.stage==='prepared'){
        if(display)item.fitPending=true
        else {
          if(!queues.has(c))queues.set(c,[])
          queues.get(c).push({item,c,j})
        }
      }
    }
    if(display){
      delete item.semanticKey
      delete item.semanticRetry
    }
  }
  return {queues,profile,vacancy,keyFor}
}

export async function showMatches(state){
  await inspect(state,true)
  delete state.matchOffset
}

function cosine(a,b){
  if(!a?.length || a.length!==b?.length)throw Error('Invalid embedding length')
  let dot=0,aa=0,bb=0
  for(let i=0;i<a.length;i++){
    if(!Number.isFinite(a[i]) || !Number.isFinite(b[i]))throw Error('Invalid embedding')
    dot+=a[i]*b[i]
    aa+=a[i]**2
    bb+=b[i]**2
  }
  const score=Math.round(100*dot/Math.sqrt(aa*bb))
  if(!Number.isFinite(score))throw Error('Invalid similarity')
  return Math.max(0,Math.min(100,score))
}

export async function probe(embed){
  return 'Embedding test '+cosine(await embed('C# .NET developer'),await embed('Software engineer C#'))
}

export async function scoreBatch(state,embed,deadline){
  const {queues,profile,vacancy,keyFor}=await inspect(state,false)
  const groups=[...queues.values()]
  const total=groups.reduce((n,g)=>n+g.length,0)
  if(!total)return 'No pending AI comparisons'
  // A cache entry adds under 120 JSON characters. Leave room for the
  // rotation offset too, so optional scoring cannot discard a board sync.
  if(JSON.stringify(state).length+120*maxCases+64>workspaceLimit)
    return 'AI deferred near workspace limit · '+total+' pending'
  // Highest overlap first within each candidate. Rotate across profiles and
  // put failed pairs behind untouched work, including on the next scan.
  for(const group of groups)group.sort((a,b)=>
    (a.item.semanticRetry||0)-(b.item.semanticRetry||0) || b.item.score-a.item.score)
  let offset=(state.matchOffset||0)%groups.length
  let attempted=0, scored=0, calls=0, expired=false
  const vectors=new Map()
  async function vector(text){
    if(vectors.has(text))return vectors.get(text)
    const ms=deadline-Date.now()
    if(ms<=0)throw timeout
    let timer
    calls++
    try{
      const value=await Promise.race([embed(text),new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(timeout),ms)
      })])
      if(Date.now()>=deadline)throw timeout
      vectors.set(text,value)
      return value
    }finally{clearTimeout(timer)}
  }
  while(attempted<Math.min(maxCases,total)){
    if(Date.now()>=deadline){expired=true;break}
    const group=groups[offset]
    offset=(offset+1)%groups.length
    if(!group.length)continue
    const {item,c,j}=group.shift()
    const a=profile(c).input, b=vacancy(j).input
    if(calls+Number(!vectors.has(a))+Number(!vectors.has(b))>maxCalls)break
    state.matchOffset=offset
    attempted++
    try{
      const score=cosine(await vector(a),await vector(b))
      item.semanticKey=await keyFor(c,j)
      item.semantic=score
      delete item.semanticRetry
      scored++
    }catch(error){
      item.semanticRetry=Date.now()
      // A timed-out model call may still be finishing. Do not start another.
      if(error===timeout){expired=true;break}
    }
  }
  return scored+' AI comparisons · '+(total-scored)+' pending'+
    (attempted>scored?' · '+(attempted-scored)+' deferred':'')+(expired?' · AI time limit':'')
}
