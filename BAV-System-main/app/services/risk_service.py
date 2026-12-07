"""
app/services/risk_service.py
─────────────────────────────
Intervention-aware risk + urgency scoring.

New_Classrooms : PTR + overcrowding + infra gap + funding + anomaly
Sanitation     : proposal/compliance risk + baseline sanitation urgency
Lab/Digital    : electricity + internet + funding + anomaly
Repairs        : structural urgency + classroom condition + infra gap + funding
"""
import logging
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from config import RISK_WEIGHTS
from app.utils.norms import (
    compute_infra_gap,
    get_eligible_ceiling,
    resolve_school_level,
    safe_float,
    safe_int,
)

log = logging.getLogger(__name__)


def compute_risk_score(school: dict, proposal: dict = None) -> dict:
    proposal = proposal or {}
    dynamic = proposal.get("dynamic_fields", {}) or {}
    intervention = proposal.get("intervention_type", "New_Classrooms")

    total_students = max(safe_float(school.get("total_students", 0), 0.0), 0.0)
    total_tch      = max(safe_float(school.get("total_tch", 1), 1.0), 1.0)
    classrooms     = max(safe_float(school.get("classrooms_total", 1), 1.0), 1.0)

    school_level, ptr_threshold = resolve_school_level(
        school.get("school_level", "primary"), total_students
    )

    ptr          = total_students / total_tch
    ptr_severity = max((ptr - ptr_threshold) / ptr_threshold, 0.0)
    spc          = total_students / classrooms

    if school.get("infrastructure_gap") is None:
        infra_gap = float(compute_infra_gap(school))
    else:
        infra_gap = max(safe_float(school.get("infrastructure_gap"), 0.0), 0.0)

    eligible_norm  = get_eligible_ceiling(intervention, proposal, total_students)
    funding_req    = max(safe_float(proposal.get("funding_requested", eligible_norm), eligible_norm), 0.0)
    funding_ratio  = funding_req / eligible_norm if eligible_norm > 0 else 1.0
    funding_excess = max(funding_ratio - 1.0, 0.0)

    anomaly_flag = float(safe_int(proposal.get("is_anomaly", school.get("is_anomaly", 0)), 0))
    udise_ok     = bool(proposal.get("udise_data_verified", True))
    compliance_penalty = 0 if udise_ok else RISK_WEIGHTS["udise_compliance"]

    # ── Intervention-specific scoring
    if intervention == "New_Classrooms":
        ptr_comp     = min(ptr_severity * 40, 40)
        infra_comp   = min((infra_gap / 6) * 20, 20)
        fund_comp    = min((funding_excess / 4) * 20, 20)
        overcrowd    = min(max((spc - 40) / 40 * 15, 0), 15)
        anomaly_comp = anomaly_flag * 5
        risk_score   = ptr_comp + infra_comp + fund_comp + overcrowd + anomaly_comp + compliance_penalty

        urgency = 0
        if safe_int(school.get("has_girls_toilet", 1), 1) == 0: urgency += 20
        if safe_int(school.get("has_ramp", 1), 1) == 0:         urgency += 15
        if safe_int(school.get("has_electricity", 1), 1) == 0:  urgency += 15
        if ptr > ptr_threshold * 1.5:                           urgency += 30
        elif ptr > ptr_threshold:                               urgency += 15
        if spc > 55:                                            urgency += 20
        elif spc > 45:                                          urgency += 10

        breakdown = {
            "ptr_component":      round(ptr_comp, 2),
            "infra_component":    round(infra_comp, 2),
            "funding_component":  round(fund_comp, 2),
            "overcrowding":       round(overcrowd, 2),
            "anomaly_component":  round(anomaly_comp, 2),
            "compliance_penalty": round(compliance_penalty, 2),
        }

    elif intervention == "Sanitation":
        # Separate baseline sanitation urgency (need) from proposal risk
        missing_girls = 1 if safe_int(school.get("has_girls_toilet", 1), 1) == 0 else 0
        missing_boys  = 1 if safe_int(school.get("has_boys_toilet", 1), 1) == 0 else 0
        missing_wash  = 1 if safe_int(school.get("has_handwash", 1), 1) == 0 else 0
        missing_ramp  = 1 if safe_int(school.get("has_ramp", 1), 1) == 0 else 0

        urgency = missing_girls * 30 + missing_boys * 20 + missing_wash * 15 + missing_ramp * 10
        if missing_girls:
            urgency += 20  # RTE priority boost

        # Proposal risk: baseline deficit contributes moderately (max 35) unless financial/compliance/anomaly risks exist
        deficit_comp = missing_girls * 15 + missing_boys * 10 + missing_wash * 5 + missing_ramp * 5
        fund_comp    = min((funding_excess / 4) * 25, 25)
        anomaly_comp = anomaly_flag * 15
        risk_score   = min(deficit_comp + fund_comp + anomaly_comp + compliance_penalty, 100)

        breakdown = {
            "missing_girls_toilet": missing_girls * 15,
            "missing_boys_toilet":  missing_boys * 10,
            "missing_handwash":     missing_wash * 5,
            "missing_ramp":         missing_ramp * 5,
            "funding_component":    round(fund_comp, 2),
            "anomaly_component":    round(anomaly_comp, 2),
            "compliance_penalty":   round(compliance_penalty, 2),
        }

    elif intervention in ("Lab", "Digital"):
        elec_missing = 1 if safe_int(school.get("has_electricity", 1), 1) == 0 else 0
        inet_missing = 1 if safe_int(school.get("has_internet", 1), 1) == 0 else 0
        elec_comp    = elec_missing * 40
        inet_comp    = inet_missing * 15 if intervention == "Digital" else 0
        fund_comp    = min((funding_excess / 4) * 20, 20)
        anomaly_comp = anomaly_flag * 5
        risk_score   = min(elec_comp + inet_comp + fund_comp + anomaly_comp + compliance_penalty, 100)

        urgency = 0
        if safe_int(school.get("has_girls_toilet", 1), 1) == 0: urgency += 25
        if elec_missing:                                        urgency += 30

        breakdown = {
            "electricity_missing": elec_comp,
            "internet_missing":    inet_comp,
            "funding_component":   round(fund_comp, 2),
            "anomaly_component":   round(anomaly_comp, 2),
            "compliance_penalty":  round(compliance_penalty, 2),
        }

    elif intervention == "Repairs":
        # Repairs risk: infra gap + classroom condition + structural urgency + funding + anomaly
        classrooms_good = min(max(safe_float(school.get("classrooms_good", classrooms), classrooms), 0.0), classrooms)
        poor_ratio      = max(0.0, 1.0 - (classrooms_good / classrooms))
        condition_comp  = round(poor_ratio * 20, 2)

        urgency_str = str(
            dynamic.get("structural_urgency") or dynamic.get("repair_urgency") or "medium"
        ).strip().lower()
        if any(k in urgency_str for k in ("critical", "major")):
            struct_comp = 25.0
        elif "high" in urgency_str:
            struct_comp = 15.0
        else:
            struct_comp = 5.0

        infra_comp   = min((infra_gap / 6) * 20, 20)
        fund_comp    = min((funding_excess / 4) * 20, 20)
        anomaly_comp = anomaly_flag * 5
        risk_score   = min(
            infra_comp + condition_comp + struct_comp + fund_comp + anomaly_comp + compliance_penalty,
            100,
        )

        urgency = struct_comp + poor_ratio * 25
        if safe_int(school.get("has_girls_toilet", 1), 1) == 0: urgency += 25
        if infra_gap >= 3:                                      urgency += 25

        breakdown = {
            "infra_component":     round(infra_comp, 2),
            "classroom_condition": round(condition_comp, 2),
            "structural_urgency":  round(struct_comp, 2),
            "funding_component":   round(fund_comp, 2),
            "anomaly_component":   round(anomaly_comp, 2),
            "compliance_penalty":  round(compliance_penalty, 2),
        }

    else:
        ptr_comp     = min(ptr_severity * 25, 25)
        infra_comp   = min((infra_gap / 6) * 20, 20)
        fund_comp    = min((funding_excess / 4) * 25, 25)
        anomaly_comp = anomaly_flag * 15
        risk_score   = ptr_comp + infra_comp + fund_comp + anomaly_comp + compliance_penalty
        urgency      = min(ptr_severity * 50 + infra_gap * 10, 100)
        breakdown    = {
            "ptr_component":      round(ptr_comp, 2),
            "infra_component":    round(infra_comp, 2),
            "funding_component":  round(fund_comp, 2),
            "anomaly_component":  round(anomaly_comp, 2),
            "compliance_penalty": round(compliance_penalty, 2),
        }

    risk_score    = round(min(max(risk_score, 0.0), 100.0), 2)
    urgency_score = round(min(max(urgency, 0.0), 100.0), 2)
    risk_level    = "High" if risk_score >= 70 else "Medium" if risk_score >= 30 else "Low"

    return {
        "risk_score":    risk_score,
        "urgency_score": urgency_score,
        "risk_level":    risk_level,
        "breakdown":     breakdown,
        "key_metrics": {
            "ptr":                    round(ptr, 2),
            "ptr_threshold":          ptr_threshold,
            "students_per_classroom": round(spc, 2),
            "infrastructure_gap":     infra_gap,
            "funding_ratio":          round(funding_ratio, 2),
            "eligible_grant_norm":    eligible_norm,
            "school_level_used":      school_level,
        },
    }
