"""Deterministic candidate-side draft preparation. No external calls or submissions."""

import re
from urllib.parse import urlsplit


def _text(value):
    return value.strip() if isinstance(value, str) else ""


def _items(values):
    if not isinstance(values, list):
        return []
    unique = {}
    for value in values:
        text = " ".join(_text(value).split())
        if text:
            unique.setdefault(text.casefold(), text)
    return list(unique.values())


def _mentions(skill, text):
    # Preserve punctuation in C#, C++, .NET and Node.js. A bare C is not C#.
    term = r"\s+".join(re.escape(part) for part in skill.split())
    return bool(re.search(r"(?<![\w+#])" + term + r"(?![\w+#])", text, re.I))


def _us(country):
    return country.lower().replace(".", "") in {
        "us", "usa", "united states", "united states of america"
    }


def _valid_url(url):
    try:
        parsed = urlsplit(url)
        return bool(parsed.scheme == "https" and parsed.hostname and
                    parsed.username is None and not re.search(r"[\s\\]", url))
    except ValueError:
        return False


def prepare(candidate: dict, job: dict) -> dict:
    """Create drafts and report readiness issues, never infer qualifications or status.

    Score = percentage of distinct supplied candidate skills explicitly mentioned
    by the job. It is a search aid, not a prediction of hiring or eligibility.
    """
    name, email, experience, role = (
        _text(candidate.get(k)) for k in ("name", "email", "experience", "target_role")
    )
    company, title, location, description, country, url = (
        _text(job.get(k)) for k in ("company", "title", "location", "description", "country", "url")
    )
    skills = _items(candidate.get("skills"))
    places = _items(candidate.get("locations"))
    questions = []
    blockers = []
    for value, label in ((name, "candidate name"), (experience, "candidate experience"),
                         (role, "target role"), (skills, "candidate skills"),
                         (places, "preferred work locations"), (company, "employer"),
                         (title, "job title"), (description, "job description"),
                         (country, "job country")):
        if not value:
            questions.append(f"Provide the {label}.")
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        questions.append("Provide a valid candidate email address.")
    if not _valid_url(url):
        questions.append("Provide the employer's HTTPS application link.")
    if country and not _us(country):
        blockers.append("The listed job country is outside the US search scope.")

    if job.get("remote") is True:
        questions.append("Confirm the employer accepts remote work from the candidate's location.")
    elif not location:
        questions.append("Confirm where this job is based.")
    elif places and not any(_us(p) or _mentions(p, location) or
                            _mentions(location, p) for p in places):
        questions.append("Confirm willingness to work at the listed location.")

    authorization = candidate.get("authorization")
    future = candidate.get("future_sponsorship")
    if authorization not in ("authorized", "needs_sponsorship"):
        questions.append("Confirm current US work authorization with the candidate.")
    if not isinstance(future, bool):
        questions.append("Confirm whether future sponsorship is required.")
    if authorization == "needs_sponsorship" or future is True:
        if job.get("sponsorship") == "no":
            blockers.append("The posting excludes sponsorship requested by the candidate.")
        elif job.get("sponsorship") != "yes":
            questions.append("Confirm employer sponsorship availability for this role.")

    posting = title + "\n" + description
    evidence = [skill for skill in skills if _mentions(skill, posting)]
    score = round(100 * len(evidence) / len(skills)) if skills else 0
    if skills and description and not evidence:
        questions.append("No supplied skill appears in the listing. Confirm relevant experience.")
    if role and title and not _mentions(role, title):
        questions.append("Confirm that the listed title fits the candidate's target role.")

    sections = ["\n".join(filter(None, (name, email)))]
    if title or role:
        sections.append("TARGET ROLE\n" + (title or role))
    if skills:
        ordered = evidence + [s for s in skills if s not in evidence]
        sections.append("SKILLS\n" + ", ".join(ordered))
    if experience:
        sections.append("EXPERIENCE\n" + experience)
    letter = [f"Dear {company} hiring team," if company else "Dear hiring team,",
              f"I am applying for the {title} position." if title else
              "I am interested in joining your team."]
    if evidence:
        letter.append("My skills include " + ", ".join(evidence) + ".")
    letter.extend(["I would welcome the opportunity to discuss how my experience "
                   "could contribute to your team. Thank you for your consideration.",
                   ("Sincerely,\n" + name).strip()])
    return {"resume": "\n\n".join(filter(None, sections)), "cover_letter": "\n\n".join(letter),
            "questions": questions, "evidence": evidence, "score": score, "blockers": blockers}
