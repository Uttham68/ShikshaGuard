"""
app/utils/norms.py
──────────────────
Shared parsing helpers, Samagra Shiksha norm lookups, unit extraction,
and infrastructure gap calculations used across ML features, rules,
risk scoring, planning, and AI budget estimation.
"""

import math
from typing import Any

from config import (
    COMPOSITE_GRANT_MULTIPLIER,
    GRANT_NORMS,
    INTERVENTION_COST_NORMS,
    PTR_THRESHOLDS,
)

MANDATORY_INFRA_KEYS = (
    "has_girls_toilet",
    "has_boys_toilet",
    "has_ramp",
    "has_electricity",
    "has_handwash",
    "has_boundary_wall",
)


def safe_float(val: Any, default: float = 0.0) -> float:
    """Safely convert numeric values, strings, or booleans; return default on None/NaN/inf."""
    if val is None or isinstance(val, bool):
        return float(int(val)) if isinstance(val, bool) else float(default)
    if isinstance(val, (int, float)):
        f = float(val)
        return f if math.isfinite(f) else float(default)
    if isinstance(val, str):
        s = val.strip()
        if not s:
            return float(default)
        try:
            f = float(s)
            return f if math.isfinite(f) else float(default)
        except ValueError:
            return float(default)
    return float(default)


def safe_int(val: Any, default: int = 0) -> int:
    """Safely convert numeric values or numeric strings to int."""
    return int(round(safe_float(val, float(default))))


def resolve_school_level(school_level: Any, total_students: float) -> tuple[str, int]:
    """
    Normalize school_level and apply composite upgrade for large primary schools (>1000).
    Returns (normalized_level, ptr_threshold).
    """
    level = str(school_level or "primary").strip().lower()
    if level == "primary" and safe_float(total_students) > 1000:
        level = "composite"
    if level not in PTR_THRESHOLDS:
        level = "primary" if level == "" else level
    return level, int(PTR_THRESHOLDS.get(level, 35))


def get_grant_norm(total_students: float) -> float:
    """Lookup Samagra Shiksha composite school grant based on enrollment."""
    students = max(safe_float(total_students), 0.0)
    for threshold, amount in GRANT_NORMS:
        if students <= threshold:
            return float(amount)
    return float(GRANT_NORMS[-1][1])


def get_requested_units(intervention_type: str, proposal: dict) -> int:
    """
    Extract requested unit count explicitly by intervention_type so unrelated
    zero-initialized dynamic_fields keys never shadow the active intervention unit.
    """
    dynamic = (proposal or {}).get("dynamic_fields", {}) or {}
    fallback_rooms = safe_int((proposal or {}).get("classrooms_requested"), 0)

    if intervention_type == "New_Classrooms":
        units = safe_int(dynamic.get("classrooms_requested"), 0) or fallback_rooms or 1
        return max(units, 1)

    if intervention_type == "Repairs":
        units = safe_int(dynamic.get("rooms_to_repair"), 0) or fallback_rooms or 1
        return max(units, 1)

    if intervention_type == "Sanitation":
        seats = safe_int(dynamic.get("toilet_seats_requested"), 0) or fallback_rooms
        if seats <= 0:
            return 1
        # Schedule of Rates unit is toilet_block (~2-4 seats per block)
        return max(1, math.ceil(seats / 2))

    if intervention_type == "Lab":
        units = safe_int(dynamic.get("labs_requested"), 0) or fallback_rooms or 1
        return max(units, 1)

    if intervention_type == "Digital":
        devices = safe_int(dynamic.get("devices_requested"), 0) or fallback_rooms
        if devices <= 0:
            return 1
        # Schedule of Rates unit is an ICT/Smart-Class unit (~10 devices per unit)
        return max(1, math.ceil(devices / 10))

    return max(fallback_rooms, 1)


def get_eligible_ceiling(
    intervention_type: str, proposal: dict, total_students: float
) -> float:
    """Return SOR ceiling for known interventions or composite grant fallback."""
    norm = INTERVENTION_COST_NORMS.get(intervention_type)
    if norm:
        units = min(get_requested_units(intervention_type, proposal), norm["max_units"])
        return float(norm["per_unit"] * units)
    return float(get_grant_norm(total_students) * COMPOSITE_GRANT_MULTIPLIER)


def compute_infra_gap(school: dict) -> int:
    """Count missing mandatory infrastructure flags (0..6)."""
    return sum(1 for key in MANDATORY_INFRA_KEYS if safe_int(school.get(key, 0), 0) == 0)
