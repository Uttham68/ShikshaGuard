"""
app/services/ai_service.py — Ollama (primary) + OpenRouter (fallback) + rule-based (always)
"""
import json
import logging
import sys
from pathlib import Path
from typing import Optional
import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from config import AI_MODEL, INTERVENTION_COST_NORMS, OPENROUTER_API_KEY, OPENROUTER_URL
from app.utils.norms import get_requested_units, resolve_school_level, safe_float, safe_int

log = logging.getLogger(__name__)
OLLAMA_URL   = "http://localhost:11434/api/chat"
OLLAMA_MODEL = "llama3:latest"


def _call_ollama(system_prompt: str, user_message: str) -> Optional[str]:
    payload = {
        "model": OLLAMA_MODEL,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_message},
        ],
        "stream": False,
        "options": {"temperature": 0.3, "num_predict": 400},
    }
    try:
        with httpx.Client(timeout=httpx.Timeout(10.0)) as c:
            r = c.post(OLLAMA_URL, json=payload)
            r.raise_for_status()
            return r.json()["message"]["content"].strip()
    except httpx.ConnectError:
        log.warning("Ollama not running — falling back to OpenRouter")
        return None
    except Exception as e:
        log.warning(f"Ollama error: {e}")
        return None


def _call_openrouter(system_prompt: str, user_message: str) -> Optional[str]:
    if not OPENROUTER_API_KEY or OPENROUTER_API_KEY == "your_openrouter_key_here":
        return None
    headers = {
        "Authorization": f"Bearer {OPENROUTER_API_KEY}",
        "Content-Type": "application/json",
        "HTTP-Referer": "https://shikshaguard.gov.in",
        "X-Title": "ShikshaGuard",
    }
    payload = {
        "model": AI_MODEL,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_message},
        ],
        "max_tokens": 500,
        "temperature": 0.3,
    }
    try:
        with httpx.Client(timeout=httpx.Timeout(20.0)) as c:
            r = c.post(OPENROUTER_URL, json=payload, headers=headers)
            r.raise_for_status()
            return r.json()["choices"][0]["message"]["content"].strip()
    except Exception as e:
        log.warning(f"OpenRouter error: {e}")
        return None


def _call_ai(system_prompt: str, user_message: str) -> Optional[str]:
    return _call_ollama(system_prompt, user_message) or _call_openrouter(system_prompt, user_message)


def summarize_proposal(proposal_letter: str, structured_fields: dict) -> str:
    if not proposal_letter or len(proposal_letter.strip()) < 50:
        return _build_fallback_summary(structured_fields)
    sys_p = (
        "You are an education ministry official reviewing school infrastructure proposals in India. "
        "Respond in exactly 3 bullet points:\n"
        "• Problem: [issue described]\n"
        "• Ask: [what is requested and amount]\n"
        "• Justification: [evidence provided]\nBe concise. No preamble."
    )
    usr_p = (
        f"School: {structured_fields.get('school_name', '?')}\n"
        f"Intervention: {structured_fields.get('intervention_type', '?')}\n"
        f"Funding: Rs{safe_float(structured_fields.get('funding_requested', 0)):,.0f}\n\n"
        f"Letter:\n{proposal_letter[:2000]}"
    )
    return _call_ai(sys_p, usr_p) or _build_fallback_summary(structured_fields)


def explain_decision(
    verdict: str,
    confidence: float,
    violations: list,
    school_data: dict,
    proposal_data: dict,
) -> str:
    sys_p = (
        "You are an AI assistant for the Samagra Shiksha validation system. "
        "Write a clear official explanation for a funding decision. Be direct. "
        "No sympathy. 3 sentences max. Third person. Reference Samagra Shiksha norms."
    )
    critical = [v for v in violations if v.get("severity") == "critical"]
    warnings = [v for v in violations if v.get("severity") == "warning"]
    vtext = ""
    if critical:
        vtext += "Critical: " + "; ".join(v.get("message", "").rstrip(".") for v in critical[:3]) + ". "
    if warnings:
        vtext += "Warnings: " + "; ".join(v.get("message", "").rstrip(".") for v in warnings[:3]) + "."
    usr_p = (
        f"Decision: {verdict} ({confidence * 100:.0f}% confidence)\n"
        f"School: {school_data.get('school_level', '?')}, "
        f"{safe_float(school_data.get('total_students', 0)):.0f} students, "
        f"PTR {safe_float(school_data.get('ptr', 0)):.1f}\n"
        f"Request: {proposal_data.get('intervention_type', '?')} "
        f"Rs{safe_float(proposal_data.get('funding_requested', 0)):,.0f}\n"
        f"{vtext}\nWrite official explanation."
    )
    result = _call_ai(sys_p, usr_p)
    if result and not result.startswith("AI service"):
        return result
    return generate_rule_based_explanation(verdict, confidence, violations, school_data, proposal_data)


def _attach_budget_flags(estimate: dict, funding_requested: float) -> dict:
    min_est = safe_int(estimate.get("min_estimate", 50000), 50000)
    max_est = max(safe_int(estimate.get("max_estimate", 500000), 500000), min_est)
    rec_est = safe_int(estimate.get("recommended", (min_est + max_est) // 2), (min_est + max_est) // 2)
    req_amt = max(safe_float(funding_requested, 0.0), 0.0)

    return {
        "min_estimate":        min_est,
        "max_estimate":        max_est,
        "recommended":         rec_est,
        "total_expected_cost": rec_est,
        "cost_anomaly":        bool(req_amt > 0 and max_est > 0 and req_amt > max_est * 1.5),
        "fraud_flag":          bool(req_amt > 0 and max_est > 0 and req_amt > max_est * 2.5),
        "reasoning":           str(estimate.get("reasoning", "SOR-based estimate")),
        "currency":            "INR",
        "source":              str(estimate.get("source", "SOR fallback")),
    }


def estimate_budget(proposal_data: dict, school_data: dict) -> dict:
    intervention = proposal_data.get("intervention_type", "")
    dynamic      = proposal_data.get("dynamic_fields", {}) or {}
    funding_req  = safe_float(proposal_data.get("funding_requested", 0), 0.0)

    sys_p = (
        "You are a financial estimator for Indian government school infrastructure. "
        "Return ONLY valid JSON with keys: min_estimate, max_estimate, recommended "
        "(all integers in INR), reasoning (one sentence). No markdown."
    )
    usr_p = (
        f"Intervention: {intervention}\n"
        f"Fields: {json.dumps(dynamic)}\n"
        f"School: {school_data.get('school_level', '?')}, "
        f"{school_data.get('total_students', 0)} students, Delhi SOR 2024-25\n"
        f"Requested: Rs{funding_req:,.0f}\nEstimate realistic budget range."
    )
    result = _call_ai(sys_p, usr_p)
    if result:
        try:
            clean = result.replace("```json", "").replace("```", "").strip()
            parsed = json.loads(clean)
            if (
                isinstance(parsed, dict)
                and all(k in parsed for k in ("min_estimate", "max_estimate", "recommended"))
                and safe_int(parsed["max_estimate"], 0) > 0
            ):
                parsed["source"] = "AI"
                return _attach_budget_flags(parsed, funding_req)
        except Exception:
            pass
    return _sor_fallback_estimate(intervention, dynamic, funding_req)


def _sor_fallback_estimate(intervention: str, dynamic: dict, funding_requested: float = 0.0) -> dict:
    norm = INTERVENTION_COST_NORMS.get(intervention)
    if norm:
        units = min(
            get_requested_units(intervention, {"dynamic_fields": dynamic}),
            norm["max_units"],
        )
        base = norm["per_unit"] * units
        est = {
            "min_estimate": int(base * 0.75),
            "max_estimate": int(base * 1.35),
            "recommended":  int(base),
            "reasoning":    f"SOR: Rs{norm['per_unit']:,}/{norm['unit']} x {units} unit(s)",
            "source":       "SOR fallback",
        }
        return _attach_budget_flags(est, funding_requested)
    return _attach_budget_flags(
        {
            "min_estimate": 50000,
            "max_estimate": 500000,
            "recommended":  100000,
            "reasoning":    "Default estimate",
            "source":       "default",
        },
        funding_requested,
    )


def generate_rule_based_explanation(
    verdict: str,
    confidence: float,
    violations: list,
    school_data: dict = None,
    proposal_data: dict = None,
    is_anomaly: bool = False,
) -> str:
    school_data   = school_data or {}
    proposal_data = proposal_data or {}
    intervention  = proposal_data.get("intervention_type", "")
    lines = []
    conf_pct = f"{confidence * 100:.0f}%"

    supporting = [v for v in violations if v.get("severity") == "supporting"]
    critical   = [v for v in violations if v.get("severity") == "critical"]
    warnings   = [v for v in violations if v.get("severity") == "warning"]

    if verdict == "Reject":
        lines.append(
            f"The {intervention} proposal has been REJECTED ({conf_pct} confidence). "
            f"Critical violations must be resolved before resubmission."
        )
    elif verdict == "Flag":
        if critical or warnings:
            lines.append(
                f"The {intervention} proposal has been FLAGGED for review ({conf_pct} confidence). "
                f"The following issues require clarification."
            )
        elif is_anomaly:
            lines.append(
                f"The {intervention} proposal has been FLAGGED for manual review ({conf_pct} confidence) "
                f"due to statistical anomaly signals despite passing all rule checks."
            )
        else:
            lines.append(
                f"The {intervention} proposal has been FLAGGED for manual review ({conf_pct} confidence) "
                f"by the ML risk/pattern model despite passing all rule checks."
            )
    else:
        lines.append(
            f"The {intervention} proposal has been ACCEPTED ({conf_pct} confidence). "
            f"All Samagra Shiksha criteria have been met."
        )

    if supporting:
        msg = " | ".join(v.get("message", "").rstrip(".") for v in supporting[:2])
        lines.append(f"Supporting evidence: {msg}.")
    if critical:
        msg = " | ".join(v.get("message", "").rstrip(".") for v in critical[:3])
        lines.append(f"Critical issues: {msg}.")
    if warnings:
        msg = " | ".join(v.get("message", "").rstrip(".") for v in warnings[:3])
        lines.append(f"Warnings: {msg}.")

    if intervention == "New_Classrooms":
        total_students = safe_float(school_data.get("total_students", 0), 0.0)
        total_tch      = max(safe_float(school_data.get("total_tch", 1), 1.0), 1.0)
        ptr = safe_float(school_data.get("ptr"), 0.0) or (total_students / total_tch)
        _, thr = resolve_school_level(school_data.get("school_level", "primary"), total_students)
        if ptr > 0:
            status_txt = "within norms" if ptr <= thr else f"exceeds norm {thr}"
            lines.append(f"PTR {ptr:.1f} — {status_txt}.")

    return " ".join(lines)


def _build_fallback_summary(fields: dict) -> str:
    return (
        f"• Problem: Infrastructure improvement needed at {fields.get('school_name', 'the school')}.\n"
        f"• Ask: Rs{safe_float(fields.get('funding_requested', 0)):,.0f} "
        f"for {fields.get('intervention_type', 'infrastructure')} work.\n"
        f"• Justification: Based on structured proposal fields submitted."
    )
