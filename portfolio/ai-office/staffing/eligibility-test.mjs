import test from 'node:test'
import assert from 'node:assert/strict'

for (const root of ['cloud','web/public']) {
  const {act} = await import('./'+root+'/desk.mjs')
  const {drafts} = await import('./'+root+'/outreach.mjs')
  const candidate = {name:'Synthetic Applicant',email:'qa@example.org',target_role:'Engineer',
    experience:'Built SQL reports',skills:['SQL'],locations:['US'],consent:true,
    authorization:'opt_pending',availability:'After graduation and OPT approval',future_sponsorship:true}
  async function setup() {
    const s = {candidates:[],jobs:[],items:[],boards:[],revision:0}
    await act(s,'candidate',candidate)
    await act(s,'job',{company:'Sample',location:'Chicago, IL',title:'Engineer',
      url:'https://example.org/job',description:'SQL. Send resume to apply@example.org'})
    const [x]=s.items, [j]=s.jobs, [c]=s.candidates
    const refresh=description=>act(s,'listing',{id:j.id,status:'open',description,evidence:'Test listing'})
    await refresh(j.description)
    const answer=(question,evidence,status='confirmed',extra={})=>act(s,'verify',
      {id:x.id,question,evidence,status,source:'Recruiter email',...extra})
    const advance=target=>act(s,'transition',{id:x.id,target,evidence:'Test receipt'})
    return {x,c,j,s,answer,advance,refresh}
  }
  test(root+' partial, missing, duplicate and legacy evidence', async ()=>{
    const {x,s,answer,advance,c,j}=await setup()
    const [opt,start,visa]=x.questions
    assert.equal(x.questions.length,3)
    await assert.rejects(act(s,'verify',{id:x.id,note:'Everything verified'}))
    for (const extra of [{source:' '},{evidence:''},{status:'yes'},{question:'fake'}])
      await assert.rejects(answer(start,'June start','confirmed',extra))
    await answer(start,'June start')
    assert.deepEqual(x.questions,[opt,visa])
    assert.equal(x.answers[0].source,'Recruiter email')
    assert.ok(Date.parse(x.answers[0].at))
    await assert.rejects(answer(visa,' june   START '))
    x.questions=[]
    await assert.rejects(advance('approved'))
    delete x.answers
    delete x.requirements
    x.questions=[]
    x.stage='approved'
    assert.deepEqual(drafts(x,c,j,s.items),[])
    await assert.rejects(advance('applied'))
    c.consent=false
    await assert.rejects(answer(opt,'OPT accepted','confirmed',{target:'withdrawn'}))
  })
  test(root+' retains case-specific questions across verification', async ()=>{
    const {x,answer,advance}=await setup()
    x.questions.push('Confirm commute policy.')
    for (const q of x.requirements)await answer(q,'Confirmed — '+q)
    assert.deepEqual(x.questions,['Confirm commute policy.'])
    await assert.rejects(advance('approved'))
    await answer('Confirm commute policy.','Employer permits relocation')
    await advance('approved')
  })
  test(root+' profile changes retire evidence and remove approval', async ()=>{
    const {x,answer,advance,s,c}=await setup()
    for (const q of x.requirements)await answer(q,'Confirmed — '+q)
    await advance('approved')
    await act(s,'candidate',{...c,availability:'Next winter after OPT approval'})
    assert.equal(x.stage,'prepared')
    assert.equal(x.answers.length,0)
    assert.ok(x.questions.some(q=>q.includes('Next winter')))
    await assert.rejects(advance('approved'))
  })
  test(root+' conflict stops queued mail and requires explicit resolution', async ()=>{
    const {x,answer,advance,refresh,j}=await setup()
    for(const q of x.requirements)await answer(q,'Yes — '+q)
    await advance('approved')
    x.mailTo='apply@example.org'
    const visa=x.requirements.at(-1)
    await answer(visa,'No petitions','denied')
    assert.equal(x.stage,'prepared')
    assert.equal(x.mailTo,undefined)
    assert.deepEqual(x.questions,[visa])
    await answer(visa,'New petitions allowed')
    await assert.rejects(advance('approved'))
    await answer(visa,'HR clarified eligibility','confirmed',{resolve:true})
    await advance('approved')
    await refresh(j.description)
    assert.equal(x.stage,'approved')
    await refresh(j.description+' New conditions.')
    assert.equal(x.answers.length,0)
    assert.ok(x.history.some(h=>h.evidence==='No petitions'))
    await assert.rejects(advance('approved'))
  })
}
