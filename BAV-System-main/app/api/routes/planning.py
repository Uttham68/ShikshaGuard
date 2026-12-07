"""
app/api/routes/planning.py
───────────────────────────
Endpoints for state/district planning (Admin) and scenario simulation (Principal/Admin).
"""

import logging
import math
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func
from sqlalchemy.orm import Session

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))

from app.api.auth.auth import require_admin, require_principal
from app.database.db import get_db
from app.database.models import Proposal, School, User, ValidationResult
from app.services.risk_service import compute_risk_score
from app.utils.norms import resolve_school_level
from config import INTERVENTION_COST_NORMS

log = logging.getLogger(__name__)
router = APIRouter(prefix="/planning", tags=["Planning"])


def _batch_school_names(pseudocodes: list[str], db: Session) -> dict[str, str]:
    if not pseudocodes:
        return {}
    rows = (
        db.query(Proposal.school_pseudocode, Proposal.school_name)
        .filter(Proposal.school_pseudocode.in_(pseudocodes))
        .order_by(Proposal.submitted_at.desc())
        .all()
    )
    name_map: dict[str, str] = {}
    for code, name in rows:
        if code not in name_map and name:
            name_map[code] = name
    return name_map


def _aggregate_schools(schools: list) -> dict:
    if not schools:
        return {
            "total_schools":          0,
            "total_students":         0,
            "total_teachers":         0,
            "avg_ptr":                0.0,
            "avg_risk_score":         0.0,
            "avg_infrastructure_gap": 0.0,
            "risk_breakdown": {"High": 0, "Medium": 0, "Low": 0},
            "infrastructure_demand": {
                "classrooms_needed":            0,
                "schools_needing_classrooms":   0,
                "teachers_needed":              0,
                "schools_missing_girls_toilet": 0,
                "schools_missing_boys_toilet":  0,
                "schools_missing_ramp":         0,
                "schools_missing_library":      0,
                "schools_missing_electricity":  0,
                "schools_missing_boundary_wall": 0,
            },
        }

    total          = len(schools)
    high_risk      = sum(1 for s in schools if s.risk_level == "High")
    medium_risk    = sum(1 for s in schools if s.risk_level == "Medium")
    low_risk       = sum(1 for s in schools if s.risk_level == "Low")
    total_students = sum(s.total_students or 0 for s in schools)
    total_teachers = sum(s.total_tch or 0 for s in schools)

    missing_girls_toilet = sum(1 for s in schools if (s.has_girls_toilet  or 0) == 0)
    missing_boys_toilet  = sum(1 for s in schools if (s.has_boys_toilet   or 0) == 0)
    missing_ramp         = sum(1 for s in schools if (s.has_ramp          or 0) == 0)
    missing_library      = sum(1 for s in schools if (s.has_library       or 0) == 0)
    missing_electricity  = sum(1 for s in schools if (s.has_electricity   or 0) == 0)
    missing_boundary     = sum(1 for s in schools if (s.has_boundary_wall or 0) == 0)

    classrooms_needed = 0
    schools_needing_classrooms = 0
    teachers_needed = 0

    for s in schools:
        students = s.total_students or 0
        rooms    = max(s.classrooms_total or 1, 1)
        needed_rooms = max(0, math.ceil(students / 40) - int(rooms))
        classrooms_needed += needed_rooms
        if students / rooms > 40:
            schools_needing_classrooms += 1

        _, threshold = resolve_school_level(s.school_level or "primary", students)
        teachers_needed += max(0, math.ceil(students / threshold) - int(s.total_tch or 0))

    avg_ptr  = sum(s.ptr or 0 for s in schools) / total
    avg_risk = sum(s.risk_score or 0 for s in schools) / total
    avg_gap  = sum(s.infrastructure_gap or 0 for s in schools) / total

    return {
        "total_schools":          total,
        "total_students":         int(total_students),
        "total_teachers":         int(total_teachers),
        "avg_ptr":                round(avg_ptr, 2),
        "avg_risk_score":         round(avg_risk, 2),
        "avg_infrastructure_gap": round(avg_gap, 2),
        "risk_breakdown": {
            "High":   high_risk,
            "Medium": medium_risk,
            "Low":    low_risk,
        },
        "infrastructure_demand": {
            "classrooms_needed":             int(classrooms_needed),
            "schools_needing_classrooms":    int(schools_needing_classrooms),
            "teachers_needed":               int(teachers_needed),
            "schools_missing_girls_toilet":  missing_girls_toilet,
            "schools_missing_boys_toilet":   missing_boys_toilet,
            "schools_missing_ramp":          missing_ramp,
            "schools_missing_library":       missing_library,
            "schools_missing_electricity":   missing_electricity,
            "schools_missing_boundary_wall": missing_boundary,
        },
    }


# ─────────────────────────────────────────────────────────────
# 1. STATE SUMMARY
# ─────────────────────────────────────────────────────────────

@router.get("/state-summary")
def state_summary(
    admin: User    = Depends(require_admin),
    db:    Session = Depends(get_db),
):
    """State-level aggregated overview of all schools."""
    schools = db.query(School).all()
    agg = _aggregate_schools(schools)

    total_proposals = db.query(Proposal).count()
    total_validated = db.query(func.count(func.distinct(ValidationResult.proposal_id))).scalar() or 0
    pending         = db.query(Proposal).filter(Proposal.status == "Pending").count()

    demand = agg.get("infrastructure_demand", {})
    risk_b = agg.get("risk_breakdown", {})

    return {
        "level":        "state",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "schools":      agg,
        "proposals": {
            "total":     total_proposals,
            "validated": total_validated,
            "pending":   pending,
        },
        "headline": (
            f"{agg.get('total_schools', 0)} schools tracked. "
            f"{demand.get('classrooms_needed', 0)} classrooms needed. "
            f"{risk_b.get('High', 0)} high-risk schools require immediate action."
        ),
    }


# ─────────────────────────────────────────────────────────────
# 2. GAP ANALYSIS — INFRASTRUCTURE DEMAND
# ─────────────────────────────────────────────────────────────

@router.get("/gap-analysis")
def gap_analysis(
    level: Optional[str] = Query(None, description="primary / upper_primary / secondary"),
    admin: User          = Depends(require_admin),
    db:    Session       = Depends(get_db),
):
    """District-wide infrastructure gap estimation."""
    query = db.query(School)
    if level:
        query = query.filter(School.school_level == level)
    schools = query.all()

    agg    = _aggregate_schools(schools)
    demand = agg.get("infrastructure_demand", {})

    classroom_cost = demand.get("classrooms_needed", 0) * INTERVENTION_COST_NORMS["New_Classrooms"]["per_unit"]
    toilet_cost    = demand.get("schools_missing_girls_toilet", 0) * INTERVENTION_COST_NORMS["Sanitation"]["per_unit"]

    return {
        "filter_level":  level or "all",
        "total_schools": agg.get("total_schools", 0),
        "demand":        demand,
        "estimated_cost": {
            "classroom_construction": classroom_cost,
            "sanitation":             toilet_cost,
            "total_estimated":        classroom_cost + toilet_cost,
            "currency":               "INR",
            "note":                   "Based on Samagra Shiksha Schedule of Rates",
        },
        "top_gaps": _rank_gaps(demand),
    }


def _rank_gaps(demand: dict) -> list:
    """Return gaps sorted by number of schools affected."""
    items = [
        {
            "item":             "Classrooms",
            "schools_affected": demand.get("schools_needing_classrooms", 0),
            "units_needed":     demand.get("classrooms_needed", 0),
            "priority":         1,
        },
        {"item": "Girls Toilets", "schools_affected": demand.get("schools_missing_girls_toilet", 0),  "priority": 2},
        {"item": "Boys Toilets",  "schools_affected": demand.get("schools_missing_boys_toilet", 0),   "priority": 3},
        {"item": "CWSN Ramps",    "schools_affected": demand.get("schools_missing_ramp", 0),          "priority": 4},
        {"item": "Electricity",   "schools_affected": demand.get("schools_missing_electricity", 0),   "priority": 5},
        {"item": "Library",       "schools_affected": demand.get("schools_missing_library", 0),       "priority": 6},
        {"item": "Boundary Wall", "schools_affected": demand.get("schools_missing_boundary_wall", 0), "priority": 7},
    ]
    return sorted(items, key=lambda x: x["schools_affected"], reverse=True)


# ─────────────────────────────────────────────────────────────
# 3. PRIORITIZATION ENGINE
# ─────────────────────────────────────────────────────────────

@router.get("/prioritize")
def prioritize_schools(
    top_n:    int             = Query(20, ge=1, le=100),
    level:    Optional[str]   = Query(None),
    min_risk: Optional[float] = Query(None, ge=0, le=100),
    admin:    User            = Depends(require_admin),
    db:       Session         = Depends(get_db),
):
    """Rank schools by combined urgency + risk score."""
    query = db.query(School)
    if level:
        query = query.filter(School.school_level == level)
    if min_risk is not None:
        query = query.filter(School.risk_score >= min_risk)

    schools = query.all()

    ranked = []
    for s in schools:
        students = s.total_students or 0
        spc = students / max(s.classrooms_total or 1, 1)
        ptr = s.ptr or 0
        _, threshold = resolve_school_level(s.school_level or "primary", students)

        urgency = 0
        if (s.has_girls_toilet or 0) == 0: urgency += 30
        if (s.has_ramp or 0) == 0:         urgency += 15
        if (s.has_electricity or 0) == 0:  urgency += 15
        if ptr > threshold * 1.5:          urgency += 30
        elif ptr > threshold:              urgency += 15
        if spc > 55:                       urgency += 20
        elif spc > 45:                     urgency += 10

        gap_score = (s.infrastructure_gap or 0) / 6 * 100
        priority_score = (
            (s.risk_score or 0) * 0.4
            + min(urgency, 100) * 0.4
            + gap_score * 0.2
        )

        ranked.append((
            priority_score,
            s,
            ptr,
            threshold,
            spc,
            min(urgency, 100),
        ))

    ranked.sort(key=lambda x: x[0], reverse=True)
    top_slice = ranked[:top_n]
    name_map = _batch_school_names([s.pseudocode for _, s, *_ in top_slice], db)

    top_priority = []
    for i, (priority_score, s, ptr, threshold, spc, urg) in enumerate(top_slice, 1):
        top_priority.append({
            "rank":               i,
            "pseudocode":         s.pseudocode,
            "school_name":        name_map.get(s.pseudocode, f"School {s.pseudocode}"),
            "school_level":       s.school_level,
            "total_students":     int(s.total_students or 0),
            "ptr":                round(ptr, 2),
            "ptr_status":         "CRITICAL" if ptr > threshold * 1.5 else ("HIGH" if ptr > threshold else "OK"),
            "students_per_room":  round(spc, 1),
            "risk_score":         s.risk_score,
            "risk_level":         s.risk_level,
            "urgency_score":      urg,
            "priority_score":     round(priority_score, 2),
            "infrastructure_gap": s.infrastructure_gap,
            "missing_items":      _missing_items(s),
        })

    return {
        "total_schools_ranked": len(ranked),
        "showing":              len(top_priority),
        "top_priority":         top_priority,
        "generated_at":         datetime.now(timezone.utc).isoformat(),
    }


def _missing_items(s: School) -> list:
    items = []
    if (s.has_girls_toilet  or 0) == 0: items.append("Girls toilet")
    if (s.has_boys_toilet   or 0) == 0: items.append("Boys toilet")
    if (s.has_ramp          or 0) == 0: items.append("CWSN ramp")
    if (s.has_library       or 0) == 0: items.append("Library")
    if (s.has_electricity   or 0) == 0: items.append("Electricity")
    if (s.has_boundary_wall or 0) == 0: items.append("Boundary wall")
    return items


# ─────────────────────────────────────────────────────────────
# 4. CONTINUOUS MONITORING ALERTS
# ─────────────────────────────────────────────────────────────

@router.get("/alerts")
def get_alerts(
    admin: User    = Depends(require_admin),
    db:    Session = Depends(get_db),
):
    """Auto-generated alerts for continuous monitoring."""
    alerts  = []
    schools = db.query(School).all()

    critical_ptr = [
        s for s in schools
        if (s.ptr or 0) > resolve_school_level(s.school_level or "primary", s.total_students or 0)[1] * 1.5
    ]
    if critical_ptr:
        alerts.append({
            "type":    "CRITICAL",
            "code":    "PTR_CRITICAL",
            "message": f"{len(critical_ptr)} schools have PTR exceeding 1.5× the norm — immediate teacher deployment required.",
            "count":   len(critical_ptr),
            "schools": [s.pseudocode for s in critical_ptr[:5]],
        })

    no_toilet = [s for s in schools if (s.has_girls_toilet or 0) == 0]
    if no_toilet:
        alerts.append({
            "type":    "CRITICAL",
            "code":    "SANITATION_MISSING",
            "message": f"{len(no_toilet)} schools have no functional girls toilet — mandatory RTE requirement.",
            "count":   len(no_toilet),
            "schools": [s.pseudocode for s in no_toilet[:5]],
        })

    high_risk = [s for s in schools if s.risk_level == "High"]
    submitted_codes = {code for (code,) in db.query(Proposal.school_pseudocode).distinct().all()}
    unactioned = [s for s in high_risk if s.pseudocode not in submitted_codes]
    if unactioned:
        alerts.append({
            "type":    "WARNING",
            "code":    "HIGH_RISK_NO_PROPOSAL",
            "message": f"{len(unactioned)} high-risk schools have not submitted any proposal.",
            "count":   len(unactioned),
            "schools": [s.pseudocode for s in unactioned[:5]],
        })

    dup_query = (
        db.query(Proposal.school_pseudocode, Proposal.intervention_type, func.count(Proposal.id).label("cnt"))
        .filter(Proposal.status != "Reject")
        .group_by(Proposal.school_pseudocode, Proposal.intervention_type)
        .having(func.count(Proposal.id) > 1)
        .all()
    )
    dup_schools = list({row.school_pseudocode for row in dup_query})
    if dup_schools:
        alerts.append({
            "type":    "WARNING",
            "code":    "DUPLICATE_PROPOSALS",
            "message": f"{len(dup_schools)} schools have multiple active proposals for the same intervention — review for duplication.",
            "count":   len(dup_schools),
            "schools": dup_schools[:5],
        })

    return {
        "alert_count":  len(alerts),
        "critical":     sum(1 for a in alerts if a["type"] == "CRITICAL"),
        "warnings":     sum(1 for a in alerts if a["type"] == "WARNING"),
        "alerts":       alerts,
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }


@router.get("/issue-schools/{issue_code}")
def issue_schools(
    issue_code: str,
    admin:      User    = Depends(require_admin),
    db:         Session = Depends(get_db),
):
    """List all schools affected by a dashboard alert category."""
    schools = db.query(School).all()
    code = issue_code.upper()

    if code == "PTR_CRITICAL":
        affected = [
            s for s in schools
            if (s.ptr or 0) > resolve_school_level(s.school_level or "primary", s.total_students or 0)[1] * 1.5
        ]
        title = "Critical PTR"
        description = "Schools where pupil-teacher ratio exceeds 1.5x the norm."
    elif code == "SANITATION_MISSING":
        affected = [s for s in schools if (s.has_girls_toilet or 0) == 0]
        title = "Sanitation Missing"
        description = "Schools without a functional girls toilet."
    elif code == "HIGH_RISK_NO_PROPOSAL":
        submitted_codes = {c for (c,) in db.query(Proposal.school_pseudocode).distinct().all()}
        affected = [
            s for s in schools
            if s.risk_level == "High" and s.pseudocode not in submitted_codes
        ]
        title = "High Risk Without Proposal"
        description = "High-risk schools that have not submitted a proposal."
    elif code == "DUPLICATE_PROPOSALS":
        dup_codes = list({
            row.school_pseudocode
            for row in (
                db.query(Proposal.school_pseudocode, Proposal.intervention_type, func.count(Proposal.id).label("cnt"))
                .filter(Proposal.status != "Reject")
                .group_by(Proposal.school_pseudocode, Proposal.intervention_type)
                .having(func.count(Proposal.id) > 1)
                .all()
            )
        })
        affected = db.query(School).filter(School.pseudocode.in_(dup_codes)).all() if dup_codes else []
        title = "Duplicate Proposals"
        description = "Schools with multiple active proposals for the same intervention."
    else:
        affected = []
        title = issue_code
        description = "No matching issue category was found."

    name_map = _batch_school_names([s.pseudocode for s in affected], db)

    return {
        "code":        code,
        "title":       title,
        "description": description,
        "count":       len(affected),
        "schools": [
            {
                "pseudocode":       s.pseudocode,
                "school_name":      name_map.get(s.pseudocode, f"School {s.pseudocode}"),
                "school_level":     s.school_level,
                "risk_score":       round(s.risk_score or 0, 2),
                "risk_level":       s.risk_level,
                "ptr":              round(s.ptr or 0, 2),
                "total_students":   int(s.total_students or 0),
                "classrooms_total": int(s.classrooms_total or 0),
                "missing_items":    _missing_items(s),
            }
            for s in affected
        ],
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }


# ─────────────────────────────────────────────────────────────
# 5. SCENARIO SIMULATION
# ─────────────────────────────────────────────────────────────

@router.post("/simulate")
def simulate_scenario(
    school_pseudocode: str,
    classrooms_to_add: int  = Query(0, ge=0),
    teachers_to_add:   int  = Query(0, ge=0),
    intervention_type: str  = Query("New_Classrooms"),
    devices_to_add:    int  = Query(0, ge=0),
    current_user:      User = Depends(require_principal),
    db:                Session = Depends(get_db),
):
    """Intervention-aware scenario simulation."""
    if current_user.role != "admin":
        if not current_user.school_pseudocode or current_user.school_pseudocode != school_pseudocode:
            raise HTTPException(status_code=403, detail="Access denied: you can only simulate for your own school.")

    school = db.query(School).filter(School.pseudocode == school_pseudocode).first()
    if not school:
        raise HTTPException(status_code=404, detail=f"School {school_pseudocode} not found")

    total_students   = school.total_students or 0
    _, threshold     = resolve_school_level(school.school_level or "primary", total_students)
    current_teachers = max(school.total_tch or 1, 1)

    db_classrooms = school.classrooms_total or 0
    if db_classrooms <= 0 and total_students > 0:
        current_rooms = max(round(total_students / 40), 1)
    else:
        current_rooms = max(db_classrooms, 1)

    # Repairs restore existing capacity — classroom count does not increase
    effective_rooms_added = 0 if intervention_type == "Repairs" else classrooms_to_add
    new_rooms    = current_rooms + effective_rooms_added
    new_teachers = current_teachers + teachers_to_add

    before_spc = total_students / current_rooms
    after_spc  = total_students / max(new_rooms, 1)
    before_ptr = school.ptr or (total_students / current_teachers)
    after_ptr  = total_students / max(new_teachers, 1)

    RECOMMENDED_SPC = 40
    if after_spc <= RECOMMENDED_SPC:
        room_impact = "Optimal — at or below recommended limit"
        room_status = "RESOLVED"
    elif after_spc <= 45:
        room_impact = f"Improved but still above recommended limit ({after_spc:.1f} > {RECOMMENDED_SPC})"
        room_status = "PARTIAL"
    else:
        room_impact = f"Still overcrowded ({after_spc:.1f} students/room — limit is {RECOMMENDED_SPC})"
        room_status = "INSUFFICIENT"

    if after_ptr <= threshold:
        ptr_impact = f"PTR normalized ({after_ptr:.1f} ≤ {threshold})"
        ptr_status = "RESOLVED"
    elif after_ptr <= threshold * 1.2:
        ptr_impact = f"PTR improved but slightly above norm ({after_ptr:.1f} vs {threshold})"
        ptr_status = "PARTIAL"
    else:
        ptr_impact = f"PTR still elevated ({after_ptr:.1f} vs norm {threshold})"
        ptr_status = "INSUFFICIENT"

    after_girls_toilet = school.has_girls_toilet
    after_infra_gap    = school.infrastructure_gap or 0
    sanitation_units   = classrooms_to_add
    if intervention_type == "Sanitation" and sanitation_units > 0:
        if (school.has_girls_toilet or 0) == 0:
            after_girls_toilet = 1
            after_infra_gap    = max(0, after_infra_gap - 1)

    proposal_ctx = {"intervention_type": intervention_type}
    before_risk = compute_risk_score(
        {
            "total_students":     total_students,
            "total_tch":          current_teachers,
            "classrooms_total":   current_rooms,
            "classrooms_good":    school.classrooms_good,
            "school_level":       school.school_level,
            "has_girls_toilet":   school.has_girls_toilet,
            "has_boys_toilet":    school.has_boys_toilet,
            "has_ramp":           school.has_ramp,
            "has_electricity":    school.has_electricity,
            "has_internet":       school.has_internet,
            "has_handwash":       school.has_handwash,
            "has_boundary_wall":  school.has_boundary_wall,
            "infrastructure_gap": school.infrastructure_gap,
        },
        proposal_ctx,
    )
    after_risk = compute_risk_score(
        {
            "total_students":     total_students,
            "total_tch":          new_teachers,
            "classrooms_total":   new_rooms,
            "classrooms_good":    school.classrooms_good,
            "school_level":       school.school_level,
            "has_girls_toilet":   after_girls_toilet,
            "has_boys_toilet":    school.has_boys_toilet,
            "has_ramp":           school.has_ramp,
            "has_electricity":    school.has_electricity,
            "has_internet":       school.has_internet,
            "has_handwash":       school.has_handwash,
            "has_boundary_wall":  school.has_boundary_wall,
            "infrastructure_gap": after_infra_gap,
        },
        proposal_ctx,
    )

    risk_delta     = before_risk["risk_score"] - after_risk["risk_score"]
    overall_status = "HIGH_IMPACT" if risk_delta > 15 else ("MODERATE_IMPACT" if risk_delta > 5 else "LOW_IMPACT")

    impact = {
        "risk_reduction": round(risk_delta, 2),
        "overall_status": overall_status,
        "recommendation": _simulate_recommendation(room_status, ptr_status, school, intervention_type),
    }

    applied_devices = devices_to_add if devices_to_add > 0 else (classrooms_to_add if intervention_type == "Digital" else 0)

    if intervention_type == "New_Classrooms":
        impact.update({
            "simulation_label": "classrooms added",
            "simulation_note":  None,
            "classroom_status": room_status,
            "classroom_detail": room_impact,
            "ptr_status":       ptr_status,
            "ptr_detail":       ptr_impact,
        })
    elif intervention_type == "Repairs":
        impact.update({
            "simulation_label": "rooms repaired",
            "simulation_note":  "Repairs restore existing capacity — room count unchanged.",
            "classroom_status": room_status,
            "classroom_detail": room_impact,
            "ptr_status":       ptr_status,
            "ptr_detail":       ptr_impact,
        })
    elif intervention_type == "Sanitation":
        missing_girls = (school.has_girls_toilet or 0) == 0
        missing_boys  = (school.has_boys_toilet or 0) == 0
        resolved      = (not missing_girls) or (sanitation_units > 0)
        impact.update({
            "simulation_label":    "sanitation units installed",
            "simulation_note":     "Sanitation proposals improve health outcomes and RTE compliance.",
            "girls_toilet_before": "Missing" if missing_girls else "Present",
            "girls_toilet_after":  "Present" if resolved else "Missing",
            "boys_toilet_before":  "Missing" if missing_boys else "Present",
            "boys_toilet_after":   "Present" if (not missing_boys or sanitation_units > 0) else "Missing",
            "infra_gap_before":    int(school.infrastructure_gap or 0),
            "infra_gap_after":     int(after_infra_gap),
            "toilet_status":       "RESOLVED" if (missing_girls and sanitation_units > 0) else ("ALREADY_MET" if not missing_girls else "PENDING"),
            "toilet_detail": (
                "Girls toilet gap resolved — RTE requirement will be met."
                if (missing_girls and sanitation_units > 0)
                else ("Girls toilet missing — add sanitation units to resolve." if missing_girls else "Girls toilet already present. Proposal improves additional sanitation items.")
            ),
        })
    elif intervention_type == "Digital":
        current_devices = int(school.has_comp_lab or 0) * 10
        after_devices   = current_devices + applied_devices
        devices_per_student_before = round(current_devices / max(total_students, 1) * 100, 1)
        devices_per_student_after  = round(after_devices / max(total_students, 1) * 100, 1)
        has_ict  = bool(school.has_comp_lab)
        has_elec = bool(school.has_electricity)
        ict_readiness_before = "Ready" if (has_ict and has_elec) else ("Partial" if has_elec else "Not Ready")
        ict_readiness_after  = "Ready" if has_elec else "Not Ready"
        impact.update({
            "simulation_label":       "devices deployed",
            "simulation_note":        "Digital proposals improve learning outcomes, not room density.",
            "devices_before":         current_devices,
            "devices_after":          after_devices,
            "device_coverage_before": f"{devices_per_student_before}%",
            "device_coverage_after":  f"{devices_per_student_after}%",
            "ict_readiness_before":   ict_readiness_before,
            "ict_readiness_after":    ict_readiness_after,
            "electricity_available":  "Yes" if has_elec else "No — must be resolved first",
            "digital_status":         "RESOLVED" if has_elec else "BLOCKED",
            "digital_detail": (
                f"Device coverage improves from {devices_per_student_before}% to {devices_per_student_after}% of students. "
                f"ICT readiness: {ict_readiness_before} → {ict_readiness_after}."
                if has_elec else
                "Electricity not available — digital infrastructure cannot function without power."
            ),
        })
    elif intervention_type == "Lab":
        impact.update({
            "simulation_label": "lab constructed",
            "simulation_note":  "Lab improves learning infrastructure. PTR and risk are key readiness indicators.",
            "ptr_status":       ptr_status,
            "ptr_detail":       ptr_impact,
        })
    else:
        impact.update({
            "simulation_label": "units added",
            "simulation_note":  None,
            "classroom_status": room_status,
            "classroom_detail": room_impact,
            "ptr_status":       ptr_status,
            "ptr_detail":       ptr_impact,
        })

    return {
        "school_pseudocode": school_pseudocode,
        "school_level":      school.school_level,
        "intervention_type": intervention_type,
        "changes_applied": {
            "classrooms_added": effective_rooms_added,
            "teachers_added":   teachers_to_add,
            "devices_added":    applied_devices,
        },
        "before": {
            "classrooms":        int(current_rooms),
            "teachers":          int(current_teachers),
            "ptr":               round(before_ptr, 2),
            "students_per_room": round(before_spc, 2),
            "risk_score":        before_risk["risk_score"],
            "risk_level":        before_risk["risk_level"],
        },
        "after": {
            "classrooms":        int(new_rooms),
            "teachers":          int(new_teachers),
            "ptr":               round(after_ptr, 2),
            "students_per_room": round(after_spc, 2),
            "risk_score":        after_risk["risk_score"],
            "risk_level":        after_risk["risk_level"],
        },
        "impact": impact,
    }


def _simulate_recommendation(
    room_status: str,
    ptr_status: str,
    school: School,
    intervention_type: str = "New_Classrooms",
) -> str:
    if intervention_type == "Sanitation":
        parts = ["Sanitation proposal — address girls toilet, boys toilet, and handwash as priority."]
        if (school.has_girls_toilet or 0) == 0:
            parts.append("Girls toilet absent — RTE mandatory, prioritize above all other requests.")
        return " ".join(parts)
    if intervention_type in ("Lab", "Digital"):
        return f"{intervention_type} proposal — ensure electricity and teacher training are in place."
    parts = []
    if room_status == "RESOLVED" and ptr_status == "RESOLVED":
        parts.append("Proposal fully resolves identified infrastructure gaps. Recommend approval.")
    elif room_status == "PARTIAL":
        parts.append("Classroom addition improves but does not fully resolve overcrowding. Consider requesting additional rooms.")
    elif room_status == "INSUFFICIENT":
        parts.append("Proposed classrooms are insufficient to address overcrowding. Revise upward.")
    if (school.has_girls_toilet or 0) == 0:
        parts.append("Girls toilet must be constructed before classroom expansion — sanitation is priority.")
    return " ".join(parts) if parts else "Review proposal against current norms."
