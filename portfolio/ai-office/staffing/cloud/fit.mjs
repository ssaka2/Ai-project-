// The vocabulary only affects technology coverage. Other skills can still
// appear in the model input and the existing literal skill evidence.
const names = [
  'ASP.NET Core','ASP.NET','C#','.NET','SQL Server','T-SQL','Entity Framework Core',
  'Entity Framework','VB.NET','Blazor','Azure','PowerShell','C++','JavaScript',
  'TypeScript','Java','Spring Boot','Kotlin','Android','Swift','iOS','Python',
  'Django','FastAPI','Ruby','Rails','Rust','Golang','PHP','Scala','React Native',
  'React','Angular','Vue','Node.js','PostgreSQL','MySQL','SQL','Oracle','MongoDB',
  'Redis','Kafka','AWS','GCP','Docker','Kubernetes','Terraform','Spark','PyTorch'
]
const aliases = new Map([
  ...names.map(name=>[name.toLowerCase(),name]),
  ['c sharp','C#'], ['csharp','C#'], ['dotnet','.NET'], ['mssql','SQL Server'],
  ['ms sql server','SQL Server'], ['ef core','Entity Framework Core'],
  ['nodejs','Node.js'], ['postgres','PostgreSQL']
])
// Match the longest term once. SQL Server is not two votes for the same skill.
const terms = [...aliases.keys()].sort((a,b)=>b.length-a.length)
  .map(s=>s.replace(/[.+]/g,'\\$&')).join('|')
const tech = new RegExp('(?<![\\p{L}\\p{N}_+#])(?:'+terms+')(?![\\p{L}\\p{N}_+#])','giu')
// A waiver applies to the adjoining technology list, not the entire
// sentence. Keep "Java required" in "Java required, but no prior Python
// experience required". Filter before selecting model excerpts as well.
const group=new RegExp(tech.source+'(?:(?: (?:and|or) | *[,/] *(?:(?:and|or) )?)'+tech.source+')*','giu')
const waivedBefore=/\b(?:no|without|not(?: (?:require|need))?|(?:do|does)n['’]t (?:require|need)) (?:(?:any|prior|previous|professional|hands-on|working) )*(?:(?:experience|knowledge|proficiency|background|familiarity) (?:with|in|of|using) )?$/i
const waivedAfter=/^ (?:(?:experience|knowledge|background|skills?) )?(?:(?:(?:is|are) )?not|(?:is|are)n['’]t) (?:required|necessary|needed|mandatory)\b/i
function removeWaivers(text,excluded){
  return text.replace(group,(value,index)=>{
    const before=text.slice(Math.max(0,index-120),index)
    const after=text.slice(index+value.length,index+value.length+80)
    if(!waivedBefore.test(before) && !waivedAfter.test(after))return value
    if(excluded)for(const term of stack(value))excluded.add(term)
    return ''
  })
}
function stack(text){
  return new Set(Array.from(text.matchAll(tech),m=>aliases.get(m[0].toLowerCase())))
}

// Board normalization collapses line breaks. Recognize headings within a
// single line, and scan the entire stored description before budgeting.
const headings=/\b(minimum qualifications|required qualifications|basic qualifications|preferred (?:qualifications|skills)|nice[- ]to[- ]have|bonus points|what you(?:'|’)ll (?:do|bring|need)|what we(?:'|’)re looking for|what we offer|about the role|job description|who you are|technical skills|must have|tech stack|requirements|qualifications|responsibilities|benefits|about us|equal opportunity employer)\b\s*:?/gi
const duration=/\b\d{1,2}(?:\s*(?:[-–]|to)\s*\d{1,2})?\+?\s*(?:years?|yrs?)\b/i
const level=/\b(?:intern(?:ship)?|entry[- ]level|new grad(?:uate)?|junior|mid[- ]level|senior|staff|principal|lead)\b/i
const bodyLevel=/\b(?:entry[- ]level|new grad(?:uate)?|mid[- ]level|(?:senior|junior|principal|staff|lead)(?= (?:software |backend |web )?(?:engineer|developer)\b))\b/i
const clean=(text="")=>text.replace(/https?:\/\/\S+|[^\s@]{1,100}@\S+|\b\d{3}[-. ]\d{3}[-. ]\d{4}\b/gi,' ').replace(/\s+/g,' ').trim()
const list=values=>[...new Set(values)].join(', ')
const modelText=parts=>parts.filter(Boolean).join('\n').slice(0,900)

export function candidateContext(c){
  const supplied=(c.skills||[]).map(label=>removeWaivers(clean(label)))
  const skills=stack(supplied.join(', '))
  const experience=clean(c.experience)
  const years=experience.match(duration)?.[0]
  // Extract technical names and durations without sending the experience
  // narrative, contact fields or work authorization to the model.
  const role=clean(c.target_role)
  // For long lists, reserve space for entries from both ends even when
  // a skill is outside the technology vocabulary.
  const highlights=list([...skills,...stack(removeWaivers(experience)),...supplied.slice(-2),...supplied])
  return {input:modelText([role.slice(0,140),role.match(level)?.[0],years,highlights]),skills,years}
}

export function vacancyContext(job){
  const excluded=new Set()
  const title=removeWaivers(clean(job.title),excluded)
  const weights=new Map([...stack(title)].map(t=>[t,2]))
  const passages=[]
  let priority=2, seniority=title.match(level)?.[0]
  const sections=removeWaivers(clean(job.description),excluded).split(headings)
  for(const [index,part] of sections.entries()){
    if(index%2){
      // Some feeds flatten the entire posting beneath one About us heading.
      if(/^about us$/i.test(part) && index===sections.length-2)priority=2
      else if(/^(?:benefits|about us|what we offer|equal opportunity employer)/i.test(part))priority=0
      else if(/^(?:preferred|nice|bonus)/i.test(part))priority=1
      else priority=3
      continue
    }
    for(const sentence of part.split(/(?<=[.!?;])\s+|•/)){
      const text=sentence.trim()
      if(!text || (!priority && !/\b(?:must|required|experience with)\b/i.test(text)))continue
      const tools=stack(text)
      const optional=priority===1 || /\b(?:preferred|nice to have|bonus|optional)\b/i.test(text)
      const weight=optional?1:2
      for(const term of tools)weights.set(term,Math.max(weight,weights.get(term)||0))
      seniority??=text.match(bodyLevel)?.[0]
      const time=text.match(duration)
      const years=time && (priority===3 || tools.size || /\b(?:experience|minimum|at least|required)\b/i.test(text)) ?
        time[0] : undefined
      const anchor=text.search(tech)
      const start=Math.max(0,(anchor>=0 ? anchor : time?.index??0)-60)
      const action=/\b(build|design|develop|maintain|implement|experience|must|required)\b/i.test(text)
      const rank=priority+Math.min(4,tools.size)*3+(years?4:0)+(action?2:0)
      passages.push({text:text.slice(start,start+175),rank,years,optional})
    }
  }
  passages.sort((a,b)=>b.rank-a.rank)
  const years=(passages.find(p=>p.years && !p.optional) || passages.find(p=>p.years))?.years
  const excerpts=[...new Set(passages.map(p=>p.text))].slice(0,3)
  const skills=[...weights.keys()].sort((a,b)=>weights.get(b)-weights.get(a))
  return {input:modelText([title.slice(0,140),seniority,years,list(skills),...excerpts]),weights,seniority,years,excluded}
}

// Years inform the embedding, but time on one tool and overall tenure may
// differ. Never use them as an eligibility rule or infer missing experience.
export function explainFit(candidate,job,item){
  const matched=[],other=[]
  let earned=0,possible=0
  for(const [term,weight] of job.weights){
    possible+=weight
    if(candidate.skills.has(term)){matched.push(term);earned+=weight}
    else other.push(term)
  }
  const coverage=possible?Math.round(100*earned/possible):null
  // One matched tool could otherwise earn all 60 technical points.
  // Share those points with the overlap across the profile in this case.
  const singleMatch=job.weights.size===1 && matched.length===1
  let overlap=item.score
  if((singleMatch || !possible) && job.excluded.size && item.evidence?.length){
    const kept=item.evidence.filter(label=>![...stack(label)].some(term=>job.excluded.has(term) && !job.weights.has(term)))
    overlap=Math.round(item.score*kept.length/item.evidence.length)
  }
  const technical=singleMatch ? (coverage+overlap)/2 : (coverage??overlap)
  const score=Math.round((6*technical+4*item.semantic)/10)
  return {score,coverage,overlap,singleMatch,matched,other,seniority:job.seniority,years:job.years,profileYears:candidate.years}
}
