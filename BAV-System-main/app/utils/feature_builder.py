"""
app/utils/feature_builder.py
─────────────────────────────
Builds the exact feature vector used by all ML models.
Called during training (on dataset rows) AND at prediction time
(on a single proposal dict). Same function = no train/serve skew.
"""

import sys
import numpy as np
import pandas as pd
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from app.utils.norms import (
    compute_infra_gap,
    get_grant_norm,
    resolve_school_level,
    safe_float,
)


# ── These are the EXACT features the models are trained on.
# ── Every column here is persisted on the School model and computed identically at serving time.
FEATURE_COLUMNS = [
    "total_students",
    "total_boys",
    "total_girls",
    "total_tch",
    "regular",
    "contract",
    "ptr",
    "ptr_threshold",
    "ptr_violation_severity",
    "students_per_classroom",
    "classrooms_total",
    "classrooms_pucca",
    "classrooms_good",
    "has_girls_toilet",
    "has_boys_toilet",
    "has_ramp",
    "has_library",
    "has_playground",
    "has_electricity",
    "has_internet",
    "has_handwash",
    "has_boundary_wall",
    "has_comp_lab",
    "infrastructure_gap",
    "eligible_grant_norm",
    "contract_ratio",
]


def build_features_from_row(row: dict) -> dict:
    """
    Input:  a dict with raw school fields (from DB, proposal, or CSV row)
    Output: a dict with all engineered features in FEATURE_COLUMNS order

    Safe to call with partial data — missing/NaN/inf fields default to 0.
    """
    r = {k: safe_float(v, 0.0) for k, v in (row or {}).items()}

    total_students = max(r.get("total_students", 0.0), 0.0)
    total_tch      = max(r.get("total_tch", 1.0), 1.0)
    classrooms     = max(r.get("classrooms_total", 1.0), 1.0)
    _, ptr_threshold = resolve_school_level(row.get("school_level", "primary"), total_students)

    # ── PTR
    ptr = total_students / total_tch
    ptr_violation_severity = (ptr - ptr_threshold) / ptr_threshold

    # ── Overcrowding
    students_per_classroom = total_students / classrooms

    # ── Infrastructure gap (mandatory items missing)
    infrastructure_gap = compute_infra_gap(r)

    # ── Grant norm
    eligible_grant_norm = get_grant_norm(total_students)

    # ── Teacher contract ratio
    contract = max(r.get("contract", 0.0), 0.0)
    contract_ratio = min(contract / total_tch, 1.0)

    return {
        "total_students":         total_students,
        "total_boys":             max(r.get("total_boys", 0.0), 0.0),
        "total_girls":            max(r.get("total_girls", 0.0), 0.0),
        "total_tch":              total_tch,
        "regular":                max(r.get("regular", 0.0), 0.0),
        "contract":               contract,
        "ptr":                    round(ptr, 4),
        "ptr_threshold":          float(ptr_threshold),
        "ptr_violation_severity": round(ptr_violation_severity, 4),
        "students_per_classroom": round(students_per_classroom, 4),
        "classrooms_total":       float(classrooms),
        "classrooms_pucca":       max(r.get("classrooms_pucca", 0.0), 0.0),
        "classrooms_good":        max(r.get("classrooms_good", 0.0), 0.0),
        "has_girls_toilet":       r.get("has_girls_toilet", 0.0),
        "has_boys_toilet":        r.get("has_boys_toilet", 0.0),
        "has_ramp":               r.get("has_ramp", 0.0),
        "has_library":            r.get("has_library", 0.0),
        "has_playground":         r.get("has_playground", 0.0),
        "has_electricity":        r.get("has_electricity", 0.0),
        "has_internet":           r.get("has_internet", 0.0),
        "has_handwash":           r.get("has_handwash", 0.0),
        "has_boundary_wall":      r.get("has_boundary_wall", 0.0),
        "has_comp_lab":           r.get("has_comp_lab", 0.0),
        "infrastructure_gap":     float(infrastructure_gap),
        "eligible_grant_norm":    eligible_grant_norm,
        "contract_ratio":         round(contract_ratio, 4),
    }


def build_feature_vector(row: dict) -> np.ndarray:
    """Returns a 1×N numpy array in FEATURE_COLUMNS order. For model inference."""
    features = build_features_from_row(row)
    df = pd.DataFrame(
        [[features.get(col, 0.0) for col in FEATURE_COLUMNS]],
        columns=FEATURE_COLUMNS,
    )
    return df.values


def build_feature_matrix(df: pd.DataFrame) -> pd.DataFrame:
    """Returns a DataFrame with exactly FEATURE_COLUMNS, in order. For training."""
    result = [build_features_from_row(row.to_dict()) for _, row in df.iterrows()]
    return pd.DataFrame(result, columns=FEATURE_COLUMNS)
