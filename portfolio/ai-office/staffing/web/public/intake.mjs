// Deterministic candidate-side drafts. Never submit or infer authorization.
const text = value => typeof value === 'string' ? value.trim() : '';
const emailPattern = /^[^@\s]+@[^@\s]+\.[^@\s]+$/u;
const inUS = country => ['us', 'usa', 'united states', 'united states of america']
  .includes(country.toLowerCase().replaceAll('.', ''));

function items(values) {
  const unique = new Map();
  if (Array.isArray(values)) {
    for (const value of values) {
      const label = text(value).replace(/\s+/gu, ' ');
      const key = label.toLowerCase();
      if (label && !unique.has(key)) unique.set(key, label);
    }
  }
  return [...unique.values()];
}

function mentions(term, source) {
  // Match literal names, including C#, C++, .NET and SQL Server.
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/gu, '\\s+');
  return new RegExp('(?<![\\p{L}\\p{N}_+#])' + escaped + '(?![\\p{L}\\p{N}_+#])', 'iu').test(source);
}

function validURL(value) {
  if (!/^https:\/\//i.test(value) || /[\s\\]/u.test(value)) return false;
  try {
    const url = new URL(value);
    return Boolean(url.hostname && !url.username && !url.password);
  } catch {
    return false;
  }
}

export function profile(data) {
  const result = {};
  for (const key of ['name', 'email', 'target_role', 'experience']) {
    const value = data?.[key];
    if (!text(value) || value.length > (key === 'experience' ? 12000 : 250)) {
      throw new Error('Check candidate ' + key.replace('_', ' '));
    }
    result[key] = value.trim();
  }
  if (!emailPattern.test(result.email)) throw new Error('Check candidate email.');
  for (const key of ['skills', 'locations']) {
    const list = data[key];
    if (!Array.isArray(list) || !list.length || list.length > 80 ||
        list.some(v => !text(v) || text(v).length > 100)) {
      throw new Error('Provide a list of candidate ' + key);
    }
    result[key] = list.map(text);
  }
  const { authorization = 'unknown', future_sponsorship = null } = data;
  if (!['authorized', 'needs_sponsorship', 'opt_pending', 'unknown'].includes(authorization) ||
      (future_sponsorship !== null && typeof future_sponsorship !== 'boolean')) {
    throw new Error('Check sponsorship preferences.');
  }
  const availability = text(data.availability);
  if (availability.length > 300 || (authorization === 'opt_pending' && !availability)) {
    throw new Error('Provide start conditions for pending OPT, up to 300 characters.');
  }
  return { ...result, availability, authorization, future_sponsorship, consent: data.consent === true };
}

export function prepare(candidate, job) {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate) ||
      !job || typeof job !== 'object' || Array.isArray(job)) throw new Error('Check candidate and job.');
  const [name, email, experience, role] = ['name', 'email', 'experience', 'target_role']
    .map(k => text(candidate[k]));
  const [company, title, location, description, country, url] =
    ['company', 'title', 'location', 'description', 'country', 'url'].map(k => text(job[k]));
  const skills = items(candidate.skills);
  const places = items(candidate.locations);
  const questions = [];
  const blockers = [];
  for (const [value, label] of [
    [name, 'candidate name'], [experience, 'candidate experience'], [role, 'target role'],
    [skills.length, 'candidate skills'], [places.length, 'preferred work locations'],
    [company, 'employer'], [title, 'job title'], [description, 'job description'], [country, 'job country'],
  ]) {
    if (!value) questions.push('Provide the ' + label + '.');
  }
  if (!emailPattern.test(email)) questions.push('Provide a valid candidate email address.');
  if (!validURL(url)) questions.push("Provide the employer's HTTPS application link.");
  if (country && !inUS(country)) blockers.push('The listed job country is outside the US search scope.');
  if (job.remote === true) {
    questions.push("Confirm the employer accepts remote work from the candidate's location.");
  } else if (!location) {
    questions.push('Confirm where this job is based.');
  } else if (places.length && !places.some(p => inUS(p) || mentions(p, location) || mentions(location, p))) {
    questions.push('Confirm willingness to work at the listed location.');
  }
  const { authorization, future_sponsorship: future } = candidate;
  if (authorization === 'opt_pending') {
    questions.push('Verify that the employer accepts pending OPT.');
    questions.push('Confirm the employer accepts this start condition — ' + text(candidate.availability));
    if (future === true) questions.push('Verify future H-1B sponsorship for this opening, including new petitions.');
  } else if (!['authorized', 'needs_sponsorship'].includes(authorization)) {
    questions.push('Confirm current US work authorization with the candidate.');
  }
  if (typeof future !== 'boolean') questions.push('Confirm whether future sponsorship is required.');
  if (authorization === 'needs_sponsorship' || future === true) {
    if (job.sponsorship === 'no') blockers.push('The posting excludes sponsorship requested by the candidate.');
    else if (authorization !== 'opt_pending' && job.sponsorship !== 'yes') questions.push('Confirm employer sponsorship availability for this role.');
  }

  const evidence = skills.filter(skill => mentions(skill, title + '\n' + description));
  // Coverage of candidate skills, rounded half to even as in the Python service.
  const percent = skills.length ? 100 * evidence.length / skills.length : 0;
  const score = percent % 2 === 0.5 ? Math.floor(percent) : Math.round(percent);
  if (skills.length && description && !evidence.length) {
    questions.push('No supplied skill appears in the listing. Confirm relevant experience.');
  }
  if (role && title && !mentions(role, title)) {
    questions.push("Confirm that the listed title fits the candidate's target role.");
  }

  const sections = [[name, email].filter(Boolean).join('\n')];
  if (title || role) sections.push('TARGET ROLE\n' + (title || role));
  if (skills.length) {
    const ordered = [...evidence, ...skills.filter(s => !evidence.includes(s))];
    sections.push('SKILLS\n' + ordered.join(', '));
  }
  if (experience) sections.push('EXPERIENCE\n' + experience);
  const letter = [
    company ? 'Dear ' + company + ' hiring team,' : 'Dear hiring team,',
    title ? 'I am applying for the ' + title + ' position.' : 'I am interested in joining your team.',
  ];
  if (evidence.length) letter.push('My skills include ' + evidence.join(', ') + '.');
  if (authorization === 'opt_pending') {
    letter.push('My OPT application is pending. ' + text(candidate.availability) +
      (future === true ? ' I will need future H-1B sponsorship.' : ''));
  } else if (text(candidate.availability)) letter.push(text(candidate.availability));
  letter.push('I would welcome the opportunity to discuss how my experience could contribute to your team. Thank you for your consideration.',
    ('Sincerely,\n' + name).trim());
  return { resume: sections.filter(Boolean).join('\n\n'), cover_letter: letter.join('\n\n'),
    requirements:[...questions], answers:[], questions, evidence, score, blockers };
}
