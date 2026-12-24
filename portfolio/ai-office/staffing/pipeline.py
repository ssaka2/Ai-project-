"""Deterministic agency workflow. No stage performs external actions.

The caller authenticates the operator, supplies the candidate's current
consent, and persists the returned snapshot. Pass a trusted ISO timestamp
when writing events. A due date is a reminder, never permission to act.
"""
from datetime import datetime, timedelta, date
from copy import deepcopy
import re

STAGES = ("matched", "prepared", "approved", "applied", "interview",
          "offer", "accepted", "placed", "rejected", "withdrawn")

TRANSITIONS = {
    "matched": ("prepared", "withdrawn"),
    "prepared": ("approved", "withdrawn"),
    "approved": ("applied", "prepared", "withdrawn"),
    "applied": ("applied", "interview", "offer", "rejected", "withdrawn"),
    "interview": ("interview", "offer", "rejected", "withdrawn"),
    "offer": ("accepted", "rejected", "withdrawn"),
    "accepted": ("placed", "rejected", "withdrawn"),
    "placed": (),
    "rejected": (),
    "withdrawn": (),
}

_EVIDENCE = {
    "applied": "Record the external submission receipt, confirmation ID or confirmation message.",
    "offer": "Record the employer's offer confirmation.",
    "accepted": "Record the candidate's acceptance confirmation.",
    "placed": "Confirm the actual first day with 'Started work on YYYY-MM-DD'.",
}

# Delays count weekdays after the event and do not account for holidays.
_TASKS = {
    "matched": ("Resume", "Prepare a tailored résumé and cover letter from verified experience.", 0),
    "prepared": ("QA", "Check accuracy and collect candidate approval for this job and packet.", 0),
    "approved": ("Applications", "Confirm consent, submit through the employer portal and save the receipt.", 0),
    "applied": ("Follow-up", "Check for a reply and draft a follow-up if the employer permits it.", 5),
    "interview": ("Interview", "Confirm the interview schedule and prepare role-specific practice questions.", 0),
    "offer": ("Offers", "Compare the written offer with candidate preferences and request a decision.", 0),
    "accepted": ("Onboarding", "Confirm onboarding and wait for evidence that work actually started.", 1),
    "placed": ("Retention", "Check in with the candidate after the first week.", 5),
    "rejected": ("Learning", "Review explicit feedback, record verified gaps and refine the next matches.", 1),
    "withdrawn": ("Archive", "Stop outreach and archive this application.", None),
}


def _stage(item):
    if not isinstance(item, dict) or item.get("stage") not in STAGES:
        raise ValueError("Unknown application stage.")
    return item["stage"]


def _date(value):
    try:
        return datetime.fromisoformat(value).date()
    except (TypeError, ValueError):
        raise ValueError("Expected an ISO date or timestamp.") from None


def transition(item: dict, target: str, note: str, evidence: str, consent: bool,
               *, timestamp: str | None = None) -> dict:
    """Validate and record one operator-reported event without modifying item."""
    stage = _stage(item)
    if target not in TRANSITIONS[stage]:
        raise ValueError(f"Cannot move from {stage} to {target}.")
    if not isinstance(note, str) or not isinstance(evidence, str):
        raise ValueError("Note and evidence must be text.")
    note, evidence = note.strip(), evidence.strip()
    if target in ("approved", "applied"):
        if consent is not True:
            raise ValueError("Current candidate consent is required for this application.")
        if item.get("blockers") or item.get("questions"):
            raise ValueError("Resolve blockers and outstanding questions before approval or submission.")
    if target in _EVIDENCE and evidence.casefold() in ("", "-", "none", "unknown", "n/a", "pending"):
        raise ValueError(_EVIDENCE[target])
    if stage == target == "applied" and not note:
        raise ValueError("Describe the follow-up in the note.")
    if timestamp is not None:
        _date(timestamp)
    result = deepcopy(item)
    if target == "placed":
        match = re.fullmatch(r"Started work on (\d{4}-\d{2}-\d{2})\.?", evidence, re.I)
        if not match:
            raise ValueError(_EVIDENCE["placed"])
        try:
            start = date.fromisoformat(match[1])
        except ValueError:
            raise ValueError("Enter a valid first day of work.") from None
        if timestamp is not None and start > _date(timestamp):
            raise ValueError("A future start date cannot establish placement.")
        result["started_on"] = start.isoformat()
    if timestamp is not None:
        result["updated_at"] = timestamp
    result.update(stage=target, note=note, evidence=evidence)
    history = result.setdefault("history", [])
    if not isinstance(history, list):
        raise ValueError("Application history must be a list.")
    history.append({"from": stage, "to": target, "stage": target, "note": note,
                    "evidence": evidence, "at": timestamp or ""})
    return result


def next_task(item: dict) -> dict:
    """Return a suggested owner, action and ISO weekday based on updated_at."""
    stage = _stage(item)
    agent, action, delay = _TASKS[stage]
    if stage in ("matched", "prepared", "approved") and (item.get("questions") or item.get("blockers")):
        agent, action, delay = "Intake", "Resolve the flagged requirements with the candidate and recheck the match.", 0
    elif stage == "rejected" and not (item.get("note") or item.get("evidence")):
        action = "Record the reason as unknown. Review the match without inferring why the employer declined."
    due = ""
    if delay is not None and item.get("updated_at"):
        day = _date(item["updated_at"])
        while delay or day.weekday() >= 5:
            day += timedelta(days=1)
            if day.weekday() < 5 and delay:
                delay -= 1
        due = day.isoformat()
    return {"agent": agent, "action": action, "due": due}
