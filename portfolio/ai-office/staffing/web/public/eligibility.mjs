import {prepare} from './intake.mjs'

const valid = value => typeof value === 'string' && value.trim().length > 0 &&
  value.length <= 1000 && !/^(?:-|none|unknown|n\/a|pending)$/i.test(value.trim())
const key = text => text.trim().replace(/\s+/g,' ').toLowerCase()

// Rebuild from current requirements. Legacy notes and cached question lists
// cannot establish eligibility. Listing and profile edits retire active answers.
export function review(item, candidate, job) {
  const {questions, blockers} = prepare(candidate, job)
  // Preserve additional case-specific QA, even after the first answer is saved.
  for (const q of [...(item.requirements || []), ...(item.questions || [])]) {
    if (!questions.includes(q)) questions.push(q)
  }
  return {requirements:questions, questions:unanswered(questions, item.answers), blockers}
}

export function unanswered(questions, answers = []) {
  return questions.filter(question => {
    const a = answers.find(v => v.question === question)
    return a?.status !== 'confirmed' || a.response !== 'confirmed' || !valid(a.source) || !valid(a.evidence) ||
      !Number.isFinite(Date.parse(a.at)) || Date.parse(a.at) > Date.now() ||
      answers.some(b => b !== a && (b.question === question ||
        (valid(b.evidence) && key(b.evidence) === key(a.evidence))))
  })
}

export function eligible(item, candidate, job) {
  const {questions, blockers} = review(item, candidate, job)
  return candidate.consent === true && !questions.length && !blockers.length
}

export function recordAnswer(item, candidate, job, data, at) {
  const {question, status, source, evidence} = data
  const {requirements, blockers} = review(item, candidate, job)
  if (!candidate.consent || !['prepared','approved'].includes(item.stage) ||
      candidate.authorization === 'unknown' || typeof candidate.future_sponsorship !== 'boolean' ||
      blockers.length || !requirements.includes(question) ||
      !['confirmed','denied','uncertain'].includes(status) || !valid(source) || !valid(evidence))
    throw Error('Select one current question and provide its status, source and evidence.')
  const answers = item.answers || []
  const prior = answers.find(a => a.question === question)
  if (answers.some(a => a.question !== question && key(a.evidence) === key(evidence)))
    throw Error('Provide distinct evidence for each question.')
  const conflict = prior && (prior.status === 'conflict' ||
    (['confirmed','denied'].includes(prior.status) && prior.status !== status))
  const resolving = prior?.status === 'conflict' && data.resolve === true && status !== 'uncertain'
  if (resolving && item.history.some(h => h.question === question && key(h.evidence) === key(evidence)))
    throw Error('Provide new evidence to resolve the conflict.')
  const answer = {question, source:source.trim(), evidence:evidence.trim(), at,
    response:status, status:conflict && !resolving ? 'conflict' : status}
  item.answers = [...answers.filter(a => a !== prior), answer]
  Object.assign(item, review(item, candidate, job))
  if (item.mailTo) {
    delete item.mailTo
    item.mailStatus = 'stopped'
  }
  item.stage = 'prepared'
  item.updated_at = at
  item.history.push({...answer, stage:item.stage,
    note:[question, status, answer.source, resolving ? 'Conflict resolved' : conflict ? 'Conflict' : ''].filter(Boolean).join(' · ')})
}
