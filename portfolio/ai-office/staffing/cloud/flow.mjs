import {unanswered} from './eligibility.mjs'
// Pure workflow decisions. The caller owns authentication, consent checks and storage.
export function verified(job) {
  const age = Date.now() - Date.parse(job.verified_at);
  return job.listing === 'open' && age >= 0 && age < 86400000;
}

export const TRANSITIONS = {
  matched: ['prepared', 'withdrawn'],
  prepared: ['approved', 'withdrawn'],
  approved: ['applied', 'prepared', 'withdrawn'],
  applied: ['applied', 'interview', 'offer', 'rejected', 'withdrawn'],
  interview: ['interview', 'offer', 'rejected', 'withdrawn'],
  offer: ['accepted', 'rejected', 'withdrawn'],
  accepted: ['placed', 'rejected', 'withdrawn'],
  placed: [], rejected: [], withdrawn: []
};

const requirements = {
  applied: 'Record the external submission receipt, confirmation ID or confirmation message.',
  offer: "Record the employer's offer confirmation.",
  accepted: "Record the candidate's acceptance confirmation.",
  placed: "Confirm the actual first day with 'Started work on YYYY-MM-DD'."
};

// Delays count weekdays following the last event. Holidays are not excluded.
const tasks = {
  matched: ['Resume', 'Prepare a tailored résumé and cover letter from verified experience.', 0],
  prepared: ['QA', 'Check accuracy and collect candidate approval for this job and packet.', 0],
  approved: ['Applications', 'Confirm consent, submit through the employer portal and save the receipt.', 0],
  applied: ['Follow-up', 'Check for a reply and draft a follow-up if the employer permits it.', 5],
  interview: ['Interview', 'Confirm the interview schedule and prepare role-specific practice questions.', 0],
  offer: ['Offers', 'Compare the written offer with candidate preferences and request a decision.', 0],
  accepted: ['Onboarding', 'Confirm onboarding and wait for evidence that work actually started.', 1],
  placed: ['Retention', 'Check in with the candidate after the first week.', 5],
  rejected: ['Learning', 'Review explicit feedback, record verified gaps and refine the next matches.', 1],
  withdrawn: ['Archive', 'Stop outreach and archive this application.', null]
};

function stageOf(item) {
  if (typeof item?.stage !== 'string' || !Object.hasOwn(TRANSITIONS, item.stage)) {
    throw new Error('Unknown application stage.');
  }
  return item.stage;
}

function dayOf(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value)
      || !Number.isFinite(Date.parse(value))) throw new Error('Expected an ISO date or timestamp.');
  const day = value.slice(0, 10);
  if (new Date(day).toISOString().slice(0, 10) !== day) throw new Error('Invalid calendar date.');
  return day;
}

function blocked(item) {
  return !Array.isArray(item.requirements) || !Array.isArray(item.answers) ||
    unanswered(item.requirements, item.answers).length > 0 ||
    Boolean(item.questions?.length || item.blockers?.length);
}

export function transition(item, target, note, evidence, consent, timestamp) {
  const stage = stageOf(item);
  if (!TRANSITIONS[stage].includes(target)) throw new Error('Invalid transition from ' + stage + '.');
  if (typeof note !== 'string' || typeof evidence !== 'string') throw new Error('Note and evidence must be text.');
  note = note.trim();
  evidence = evidence.trim();
  if (target === 'approved' || target === 'applied') {
    if (consent !== true) throw new Error('Current candidate consent is required for this application.');
    if (blocked(item)) throw new Error('Resolve blockers and outstanding questions before approval or submission.');
  }
  if (requirements[target] && /^(?:|-|none|unknown|n\/a|pending)$/i.test(evidence)) {
    throw new Error(requirements[target]);
  }
  if (stage === 'applied' && target === 'applied' && !note) throw new Error('Describe the follow-up in the note.');
  const today = dayOf(timestamp);
  const result = structuredClone(item);
  if (target === 'placed') {
    const match = /^Started work on (\d{4}-\d{2}-\d{2})\.?$/i.exec(evidence);
    if (!match) throw new Error(requirements.placed);
    const start = dayOf(match[1]);
    if (start > today) throw new Error('A future start date cannot establish placement.');
    result.started_on = start;
  }
  result.history ??= [];
  if (!Array.isArray(result.history)) throw new Error('Application history must be a list.');
  result.history.push({from: stage, to: target, stage: target, note, evidence, at: timestamp});
  result.stage = target;
  result.updated_at = timestamp;
  result.note = note;
  return result;
}

export function nextTask(item) {
  const stage = stageOf(item);
  let [agent, action, delay] = tasks[stage];
  if (['matched', 'prepared', 'approved'].includes(stage) && blocked(item)) {
    agent = 'Intake';
    action = 'Resolve the flagged requirements with the candidate and recheck the match.';
  } else if (stage === 'rejected' && !item.note && !item.history?.at(-1)?.evidence) {
    action = 'Record the reason as unknown. Review the match without inferring why the employer declined.';
  }
  let due = '';
  if (delay !== null && item.updated_at) {
    const day = new Date(dayOf(item.updated_at));
    const weekend = () => [0, 6].includes(day.getUTCDay());
    while (delay || weekend()) {
      day.setUTCDate(day.getUTCDate() + 1);
      if (delay && !weekend()) delay--;
    }
    due = day.toISOString().slice(0, 10);
  }
  return {agent, action, due};
}
