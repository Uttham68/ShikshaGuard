"""
app/utils/rule_engine.py
────────────────────────
Fully intervention-aware Samagra Shiksha validation.

Each intervention type has its own check set:
  New_Classrooms → PTR, overcrowding, over-provisioning, land, construction
  Repairs        → structural urgency, repair scope, cost reasonableness
  Sanitation     → toilet types, water source, swachh bharat compliance
  Lab            → electricity, lab type justification, student count
  Digital        → electricity, internet, teacher ICT training, device count

Girls toilet missing = SUPPORTING evidence for sanitation proposals
Girls toilet missing = CRITICAL violation for all other proposals

PTR and classroom density checks ONLY run for New_Classrooms.
"""
import logging
import math
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import List

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from config import INTERVENTION_COST_NORMS, MAX_FUNDING_RATIO
from app.utils.norms import (
    get_eligible_ceiling,
    get_requested_units,
    resolve_school_level,
    safe_float,
    safe_int,
)

log = logging.getLogger(__name__)


@dataclass
class RuleViolation:
    code:     str
    severity: str   # "critical" | "warning" | "info" | "supporting"
    message:  str
    field:    str


@dataclass
class RuleResult:
    verdict:       str
    violations:    List[RuleViolation] = field(default_factory=list)
    score_penalty: float = 0.0
    checks_run:    List[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        return {
            "verdict":       self.verdict,
            "score_penalty": self.score_penalty,
            "checks_run":    self.checks_run,
            "violations": [
                {"code": v.code, "severity": v.severity, "message": v.message, "field": v.field}
                for v in self.violations
            ],
        }


# ─────────────────────────────────────────────────────────────
# INTERVENTION ROUTING
# ─────────────────────────────────────────────────────────────

INTERVENTION_CHECKS = {
    "New_Classrooms": ["common", "ptr", "overcrowding", "over_provisioning", "construction", "girls_toilet_critical"],
    "Repairs":        ["common", "repair_scope", "structural", "girls_toilet_warning"],
    "Sanitation":     ["common", "sanitation_specific", "girls_toilet_supporting"],
    "Lab":            ["common", "electricity_required", "lab_specific", "girls_toilet_critical"],
    "Digital":        ["common", "electricity_required", "digital_specific", "girls_toilet_critical"],
}


def validate(school: dict, proposal: dict, existing_proposals=None) -> RuleResult:
    violations: List[RuleViolation] = []
    penalty = 0.0
    reject = False

    total_students = safe_float(school.get("total_students", 0), 0.0)
    total_tch      = max(safe_float(school.get("total_tch", 1), 1.0), 1.0)
    classrooms     = max(safe_float(school.get("classrooms_total", 1), 1.0), 1.0)

    school_level, ptr_threshold = resolve_school_level(
        school.get("school_level", "primary"), total_students
    )
    ptr = total_students / total_tch

    intervention    = proposal.get("intervention_type", "New_Classrooms")
    dynamic         = proposal.get("dynamic_fields", {}) or {}
    funding_req     = safe_float(proposal.get("funding_requested", 0), 0.0)
    udise_verified  = bool(proposal.get("udise_data_verified", False))
    proposal_letter = proposal.get("proposal_letter", "") or ""

    eligible_norm = get_eligible_ceiling(intervention, proposal, total_students)
    funding_ratio = funding_req / eligible_norm if eligible_norm > 0 else 0.0

    checks_to_run = INTERVENTION_CHECKS.get(intervention, INTERVENTION_CHECKS["New_Classrooms"])

    # ════════════ COMMON CHECKS (all interventions)
    if "common" in checks_to_run:
        # C001: Zero enrollment
        if total_students <= 0:
            violations.append(RuleViolation(
                "C001", "critical",
                "Zero student enrollment — proposal not eligible.",
                "total_students",
            ))
            penalty += 30
            reject = True

        # C004: UDISE not verified
        if not udise_verified:
            violations.append(RuleViolation(
                "C004", "critical",
                "Proposal data not verified against UDISE+ dashboard. "
                "All DBT funding requires UDISE+ verification. Update before resubmitting.",
                "udise_data_verified",
            ))
            penalty += 20
            reject = True

        # C003: Funding massively over ceiling
        if funding_ratio > MAX_FUNDING_RATIO and funding_req > 0:
            violations.append(RuleViolation(
                "C003", "critical",
                f"Funding ₹{funding_req:,.0f} is {funding_ratio:.1f}× the eligible ceiling "
                f"₹{eligible_norm:,.0f}. Exceeds maximum ratio of {MAX_FUNDING_RATIO}×.",
                "funding_requested",
            ))
            penalty += 20
            reject = True

        # W_FUNDING: Funding ratio 1.2–5× (flag range)
        elif 1.2 < funding_ratio <= MAX_FUNDING_RATIO:
            violations.append(RuleViolation(
                "W_FUNDING", "warning",
                f"Funding ₹{funding_req:,.0f} is {funding_ratio:.1f}× eligible ceiling "
                f"₹{eligible_norm:,.0f}. Justification required for amount above norm.",
                "funding_requested",
            ))
            penalty += 10

        # C007: SMC resolution (always evaluated in common checks regardless of funding amount)
        if proposal.get("smc_resolution_attached") is False:
            violations.append(RuleViolation(
                "C007", "critical",
                "SMC resolution not attached — mandatory Samagra Shiksha requirement.",
                "smc_resolution_attached",
            ))
            penalty += 15
            reject = True

        # W010: Previous grant not utilized
        if proposal.get("previous_grant_utilized") is False:
            violations.append(RuleViolation(
                "W010", "warning",
                "Previous year's grant was not fully utilized. "
                "Explain utilization before new funds are sanctioned.",
                "previous_grant_utilized",
            ))
            penalty += 8

    # W_BUDGET_LOW: Unrealistically low budget (applies to all interventions)
    if 0 < funding_req < 5000:
        violations.append(RuleViolation(
            "C_BUDGET", "critical",
            f"Funding request ₹{funding_req:,.0f} is unrealistically low for any "
            f"school infrastructure intervention. Minimum viable budget is ₹5,000. "
            f"Please verify the amount entered.",
            "funding_requested",
        ))
        penalty += 25
        reject = True
    elif funding_req > 0:
        norm = INTERVENTION_COST_NORMS.get(intervention)
        if norm:
            units = min(get_requested_units(intervention, proposal), norm["max_units"])
            min_viable = norm["per_unit"] * units * 0.25  # 25% of SOR = absolute minimum
            if funding_req < min_viable:
                violations.append(RuleViolation(
                    "W_BUDGET_LOW", "warning",
                    f"Budget ₹{funding_req:,.0f} is far below the minimum viable cost for "
                    f"{units} {norm['unit']}(s). Minimum expected: ₹{min_viable:,.0f} "
                    f"(25% of Schedule of Rates). Risk of incomplete construction.",
                    "funding_requested",
                ))
                penalty += 12

    # ════════════ NEW CLASSROOMS CHECKS
    if "ptr" in checks_to_run:
        critical_ptr = ptr_threshold * 1.5
        if ptr > critical_ptr:
            violations.append(RuleViolation(
                "C002", "critical",
                f"PTR {ptr:.1f} exceeds critical limit {critical_ptr:.1f} for {school_level} "
                f"(norm: {ptr_threshold}). Teacher deployment required before construction funding.",
                "ptr",
            ))
            penalty += 25
            reject = True
        elif ptr > ptr_threshold:
            violations.append(RuleViolation(
                "W001", "warning",
                f"PTR {ptr:.1f} exceeds {school_level} norm {ptr_threshold}. "
                f"Include teacher recruitment plan with construction proposal.",
                "ptr",
            ))
            penalty += 10

    if "overcrowding" in checks_to_run:
        spc = total_students / classrooms
        if spc > 50:
            violations.append(RuleViolation(
                "S002", "supporting",
                f"Severe overcrowding: {spc:.0f} students/classroom (max 40). New classroom construction is strongly justified.",
                "students_per_classroom",
            ))
        elif spc > 40:
            violations.append(RuleViolation(
                "S003", "supporting",
                f"Overcrowding: {spc:.0f} students/classroom (recommended max 40). Construction aligns with capacity needs.",
                "students_per_classroom",
            ))

    if "over_provisioning" in checks_to_run:
        classrooms_req = safe_int(
            dynamic.get("classrooms_requested") or proposal.get("classrooms_requested"), 0
        )
        if classrooms_req > 0:
            rooms_needed = max(0, math.ceil(total_students / 40) - int(classrooms))
            excess = classrooms_req - rooms_needed
            if excess > 3:
                violations.append(RuleViolation(
                    "W007", "warning",
                    f"Over-provisioning: school needs ~{rooms_needed:.0f} room(s) but requesting {classrooms_req}. "
                    f"Excess of {excess} rooms for {int(total_students)} students requires justification.",
                    "classrooms_requested",
                ))
                penalty += 10
            # Letter vs form mismatch (match explicit request phrases so existing counts aren't flagged)
            if proposal_letter and classrooms_req > 0:
                matches = re.findall(
                    r"(?:request(?:ing|ed)?|need|construct(?:ion)?(?:\s+of)?|build|add)\s+(\d+)\s+(?:new\s+)?classroom",
                    proposal_letter.lower(),
                )
                mismatches = [int(m) for m in matches if int(m) != classrooms_req]
                if mismatches:
                    violations.append(RuleViolation(
                        "W_FRAUD", "warning",
                        f"Inconsistency: form requests {classrooms_req} classrooms but letter mentions "
                        f"{mismatches[0]}. Possible data entry error or fraudulent submission.",
                        "classrooms_requested",
                    ))
                    penalty += 15

    if "construction" in checks_to_run:
        if not dynamic.get("construction_type"):
            violations.append(RuleViolation(
                "W_CONTYPE", "warning",
                "Construction type not specified (Pucca/Semi-pucca/Prefab). "
                "Required for cost estimation and SOR compliance.",
                "construction_type",
            ))
            penalty += 8

        if not dynamic.get("land_available"):
            violations.append(RuleViolation(
                "W_LAND", "warning",
                "Land availability not confirmed. Construction proposals require "
                "explicit confirmation that land is available.",
                "land_available",
            ))
            penalty += 8
        elif str(dynamic.get("land_available")).strip().lower() == "no":
            violations.append(RuleViolation(
                "C008", "critical",
                "Land not available for construction. Proposal cannot proceed without confirmed land.",
                "land_available",
            ))
            penalty += 20
            reject = True

        classrooms_req_val = safe_int(
            dynamic.get("classrooms_requested") or proposal.get("classrooms_requested"), 0
        )
        if classrooms_req_val <= 0:
            violations.append(RuleViolation(
                "W_NROOMS", "warning",
                "Number of classrooms requested not specified. "
                "Enter the number of new classrooms needed.",
                "classrooms_requested",
            ))
            penalty += 5

    # ════════════ GIRLS TOILET — CRITICAL (construction/lab/digital only)
    if "girls_toilet_critical" in checks_to_run:
        if safe_int(school.get("has_girls_toilet", 1), 1) == 0:
            has_active_sanitation = bool(proposal.get("has_active_sanitation_proposal", False))
            if has_active_sanitation:
                violations.append(RuleViolation(
                    "I_SANITATION_PENDING", "info",
                    "Girls toilet absent — however a sanitation proposal is already active. "
                    "Sanitation concern is being addressed. This proposal can proceed.",
                    "has_girls_toilet",
                ))
            else:
                violations.append(RuleViolation(
                    "C005", "critical",
                    "No functional girls toilet — CRITICAL. Government policy: sanitation before construction. "
                    "Address girls toilet before requesting other infrastructure funds.",
                    "has_girls_toilet",
                ))
                penalty += 20
                reject = True

    # ════════════ GIRLS TOILET — WARNING only (repairs — don't block structural work)
    if "girls_toilet_warning" in checks_to_run:
        if safe_int(school.get("has_girls_toilet", 1), 1) == 0:
            has_active_sanitation = bool(proposal.get("has_active_sanitation_proposal", False))
            if has_active_sanitation:
                violations.append(RuleViolation(
                    "I_SANITATION_PENDING", "info",
                    "Girls toilet absent — a sanitation proposal is already active for this school. "
                    "This repair proposal can proceed in parallel.",
                    "has_girls_toilet",
                ))
            else:
                violations.append(RuleViolation(
                    "W_TOILET", "warning",
                    "No functional girls toilet. While this repair proposal is valid, "
                    "a separate sanitation proposal should be submitted to address this "
                    "mandatory RTE Act requirement.",
                    "has_girls_toilet",
                ))
                penalty += 8

    # ════════════ GIRLS TOILET — SUPPORTING EVIDENCE (sanitation proposals)
    if "girls_toilet_supporting" in checks_to_run:
        if safe_int(school.get("has_girls_toilet", 1), 1) == 0:
            has_girls_toilet_req = bool(dynamic.get("has_girls_toilet", False))
            sanitation_types = dynamic.get("sanitation_type", []) or []
            legacy_has_girls = (
                isinstance(sanitation_types, list)
                and any("girl" in str(s).lower() for s in sanitation_types)
            )
            if has_girls_toilet_req or legacy_has_girls:
                violations.append(RuleViolation(
                    "S001", "supporting",
                    "Girls toilet absent — this proposal correctly addresses that critical gap. "
                    "Priority funding is recommended under RTE Act mandate.",
                    "has_girls_toilet",
                ))
            else:
                violations.append(RuleViolation(
                    "W_SANTYPE", "warning",
                    "Girls toilet absent but proposal does not select Girls Toilet. "
                    "Include Girls Toilet in the sanitation items requested.",
                    "has_girls_toilet",
                ))
                penalty += 10

    # ════════════ SANITATION-SPECIFIC CHECKS
    if "sanitation_specific" in checks_to_run:
        has_girls_toilet   = bool(dynamic.get("has_girls_toilet", False))
        has_boys_toilet    = bool(dynamic.get("has_boys_toilet", False))
        has_handwash       = bool(dynamic.get("has_handwash", False))
        has_drinking_water = bool(dynamic.get("has_drinking_water", False))
        sanitation_types   = dynamic.get("sanitation_type", []) or []
        toilet_seats       = safe_int(dynamic.get("toilet_seats_requested", 0), 0)

        any_items_selected = (
            has_girls_toilet or has_boys_toilet or has_handwash
            or has_drinking_water or bool(sanitation_types)
        )

        if not any_items_selected:
            violations.append(RuleViolation(
                "W_SANTYPE2", "warning",
                "No sanitation items selected. Specify what is being requested "
                "(girls toilet, boys toilet, handwash, drinking water, etc.).",
                "sanitation_items",
            ))
            penalty += 10

        if toilet_seats <= 0 and any_items_selected:
            violations.append(RuleViolation(
                "W_SEATS", "warning",
                "Number of toilet seats/units not specified. Required for cost estimation.",
                "toilet_seats_requested",
            ))
            penalty += 5

        water_avail = str(dynamic.get("water_source_available", "")).strip().lower()
        if water_avail == "no":
            violations.append(RuleViolation(
                "W_WATER", "warning",
                "No water source available. Sanitation infrastructure requires confirmed water connection.",
                "water_source_available",
            ))
            penalty += 12

        if safe_int(school.get("has_ramp", 1), 1) == 0:
            violations.append(RuleViolation(
                "I003", "info",
                "CWSN ramp missing — consider including barrier-free access in this sanitation proposal.",
                "has_ramp",
            ))

    # ════════════ ELECTRICITY REQUIRED (Lab, Digital)
    if "electricity_required" in checks_to_run:
        if safe_int(school.get("has_electricity", 1), 1) == 0:
            violations.append(RuleViolation(
                "C006", "critical",
                f"{intervention} infrastructure requires electricity. "
                f"Power supply must be established before this proposal can proceed.",
                "has_electricity",
            ))
            penalty += 20
            reject = True

    # ════════════ LAB-SPECIFIC CHECKS
    if "lab_specific" in checks_to_run:
        lab_type = str(dynamic.get("lab_type", "") or "").strip()
        if not lab_type:
            violations.append(RuleViolation(
                "W_LAB", "warning",
                "Lab type not specified. Select from: Science, Mathematics, Computer, Language, Geography.",
                "lab_type",
            ))
            penalty += 8

        if lab_type.lower() == "computer" and safe_int(school.get("has_internet", 1), 1) == 0:
            violations.append(RuleViolation(
                "W_INET", "warning",
                "Computer lab requested but school has no internet connection. "
                "Include internet connectivity in the proposal.",
                "has_internet",
            ))
            penalty += 8

        if school_level == "primary" and lab_type in ("Science", "Chemistry", "Physics"):
            violations.append(RuleViolation(
                "W_LABPRI", "warning",
                f"{lab_type} lab unusual for primary level. "
                f"Verify this is appropriate for the school level.",
                "lab_type",
            ))
            penalty += 5

        lab_trained = dynamic.get("lab_teacher_trained", dynamic.get("teacher_ict_trained"))
        if lab_trained is False or str(lab_trained).strip().lower() in ("no", "false", "0"):
            violations.append(RuleViolation(
                "I_LAB_STAFF", "info",
                "Consider pairing lab setup with subject-teacher training for full utilization.",
                "lab_teacher_trained",
            ))

    # ════════════ DIGITAL-SPECIFIC CHECKS
    if "digital_specific" in checks_to_run:
        digital_types = dynamic.get("digital_type", []) or []
        devices_req   = safe_int(dynamic.get("devices_requested", 0), 0)
        ict_trained   = dynamic.get("teacher_ict_trained")

        if not digital_types and devices_req <= 0:
            violations.append(RuleViolation(
                "W_DIGTYPE", "warning",
                "No device types or device count selected. Specify devices requested.",
                "digital_type",
            ))
            penalty += 8

        if devices_req <= 0:
            violations.append(RuleViolation(
                "W_DEVICES", "warning",
                "Number of devices not specified. Required for cost validation.",
                "devices_requested",
            ))
            penalty += 5

        if "teacher_ict_trained" in dynamic and (
            ict_trained is False or str(ict_trained).strip().lower() in ("no", "false", "0")
        ):
            violations.append(RuleViolation(
                "W_ICT", "warning",
                "No ICT-trained teacher. Devices without trained staff will be underutilized. "
                "Include teacher training plan.",
                "teacher_ict_trained",
            ))
            penalty += 8

        if safe_int(school.get("has_internet", 1), 1) == 0 and "Internet Connection" not in digital_types:
            violations.append(RuleViolation(
                "W_INET2", "warning",
                "No internet connection — include internet connectivity in this digital proposal.",
                "has_internet",
            ))
            penalty += 5

    # ════════════ REPAIRS-SPECIFIC CHECKS
    if "repair_scope" in checks_to_run:
        repair_types = dynamic.get("repair_type", []) or []
        repair_scope = str(dynamic.get("repair_scope", "") or "").strip()
        rooms_repair = safe_int(
            dynamic.get("rooms_to_repair") or proposal.get("classrooms_requested"), 0
        )

        if not repair_types and not repair_scope:
            violations.append(RuleViolation(
                "W_REPTYPE", "warning",
                "Repair scope/type not specified. Specify Roof, Walls, Flooring, Electrical, etc.",
                "repair_scope",
            ))
            penalty += 8

        if rooms_repair <= 0:
            violations.append(RuleViolation(
                "W_ROOMS", "warning",
                "Number of rooms to repair not specified.",
                "rooms_to_repair",
            ))
            penalty += 5

    if "structural" in checks_to_run:
        urgency = str(
            dynamic.get("structural_urgency") or dynamic.get("repair_urgency") or ""
        ).strip().lower()
        assessment_done = dynamic.get("structural_assessment_done")
        has_assessment = assessment_done is True or str(assessment_done).strip().lower() in ("yes", "true", "1")
        if any(k in urgency for k in ("major", "high", "critical")) and not has_assessment:
            violations.append(RuleViolation(
                "W_STRUCT", "warning",
                "Major/high-urgency structural repair requested without civil assessment confirmation. "
                "Attach structural engineer assessment before sanction.",
                "structural_assessment_done",
            ))
            penalty += 10

    # ════════════ COMMON INFRASTRUCTURE INFO (all types)
    if safe_int(school.get("has_library", 1), 1) == 0:
        violations.append(RuleViolation(
            "I001", "info",
            "Library absent. Annual grant ₹5,000–₹20,000 available under Samagra Shiksha.",
            "has_library",
        ))
    if safe_int(school.get("has_boundary_wall", 1), 1) == 0:
        violations.append(RuleViolation(
            "I002", "info",
            "Boundary wall absent — required for school safety.",
            "has_boundary_wall",
        ))

    # ════════════ DETERMINE VERDICT
    # Supporting evidence and info never affect verdict
    critical_count = sum(1 for v in violations if v.severity == "critical")
    warning_count  = sum(1 for v in violations if v.severity == "warning")

    if reject or critical_count >= 1:
        verdict = "Reject"
    elif warning_count >= 1:
        verdict = "Flag"
    else:
        verdict = "Accept"

    return RuleResult(
        verdict=verdict,
        violations=violations,
        score_penalty=round(penalty, 2),
        checks_run=checks_to_run,
    )
