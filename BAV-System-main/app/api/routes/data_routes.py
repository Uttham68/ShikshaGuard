"""
app/api/routes/data_routes.py
──────────────────────────────
Dataset upload, training status, and model retraining endpoints (Admin only).
"""

import io
import logging
import os
import subprocess
import sys
import tempfile
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Optional

import joblib
import numpy as np
import pandas as pd
from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, Query, Request, UploadFile

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))
from config import (
    ARTIFACTS_DIR,
    BASE_DIR,
    FINAL_DATASET,
    MIN_TRAINING_SAMPLES,
    MODEL_ANOMALY,
    MODEL_FEATURES,
    MODEL_FORECASTER,
    MODEL_VALIDATOR,
)
from app.api.auth.auth import require_admin
from app.api.limiter import limiter
from app.database.db import seed_schools
from app.database.models import User
from app.services import validation_service

log = logging.getLogger(__name__)
router = APIRouter(prefix="/data", tags=["Dataset"])

MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB

REQUIRED_COLUMNS = {
    "pseudocode", "total_students", "total_tch",
    "school_level", "has_girls_toilet", "has_electricity",
    "infrastructure_gap", "risk_score", "validation_label",
}

KNOWN_COLUMNS = {
    "pseudocode", "school_level", "total_students", "total_boys", "total_girls",
    "students_primary", "students_upper_primary", "students_secondary",
    "total_tch", "regular", "contract", "classrooms_total", "classrooms_pucca",
    "classrooms_good", "has_girls_toilet", "has_boys_toilet", "has_ramp",
    "has_library", "has_playground", "has_electricity", "has_internet",
    "has_handwash", "has_boundary_wall", "has_comp_lab", "ptr",
    "infrastructure_gap", "risk_score", "risk_level", "validation_label",
    "urgency_score", "ptr_violation_severity", "students_per_classroom",
    "eligible_grant_norm", "funding_ratio", "qualified_teacher_ratio",
    "contract_ratio", "growth_rate",
}


# ─────────────────────────────────────────────────────────────
# UPLOAD
# ─────────────────────────────────────────────────────────────

@router.post("/upload")
async def upload_dataset(
    background_tasks: BackgroundTasks,
    file:             UploadFile = File(...),
    admin:            User       = Depends(require_admin),
):
    """
    Upload a CSV dataset. Validates required columns, deduplicates on pseudocode,
    persists known columns atomically, and triggers school DB upsert in background.
    """
    filename = (file.filename or "").strip()
    if not filename or not filename.lower().endswith(".csv"):
        raise HTTPException(status_code=400, detail="Only CSV files are accepted.")

    content = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="CSV file exceeds maximum size limit of 10 MB.")

    try:
        df_new = pd.read_csv(io.BytesIO(content))
    except Exception:
        raise HTTPException(status_code=400, detail="Could not parse CSV file. Verify encoding and delimiter.")

    df_new.columns = df_new.columns.str.strip().str.lower()

    uploaded_cols   = set(df_new.columns)
    missing_req     = REQUIRED_COLUMNS - uploaded_cols
    unknown_cols    = uploaded_cols - KNOWN_COLUMNS
    recognised_cols = uploaded_cols & KNOWN_COLUMNS

    if missing_req:
        raise HTTPException(
            status_code=422,
            detail={
                "error":        "Missing required columns",
                "missing":      sorted(missing_req),
                "you_uploaded": sorted(uploaded_cols),
                "required":     sorted(REQUIRED_COLUMNS),
                "hint":         "Ensure CSV includes all required columns from the template.",
            },
        )

    # Filter out unknown columns and deduplicate inside uploaded file
    ordered_known = [c for c in df_new.columns if c in KNOWN_COLUMNS]
    df_clean = df_new[ordered_known].copy()
    df_clean["pseudocode"] = df_clean["pseudocode"].astype(str).str.strip()
    df_clean = df_clean.drop_duplicates(subset=["pseudocode"], keep="last")

    existing_rows = 0
    if FINAL_DATASET.exists():
        df_existing   = pd.read_csv(FINAL_DATASET)
        existing_rows = len(df_existing)
        existing_codes = set(df_existing["pseudocode"].astype(str).str.strip())
        new_only = df_clean[~df_clean["pseudocode"].isin(existing_codes)]
        duplicate_count = len(df_new) - len(new_only)
        df_merged = pd.concat([df_existing, new_only], ignore_index=True)
    else:
        new_only        = df_clean
        duplicate_count = len(df_new) - len(df_clean)
        df_merged       = df_clean

    # Atomic write to FINAL_DATASET
    FINAL_DATASET.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(
        mode="w", suffix=".csv", dir=FINAL_DATASET.parent, delete=False, encoding="utf-8", newline=""
    ) as tmp:
        tmp_path = Path(tmp.name)
        df_merged.to_csv(tmp, index=False)
    os.replace(tmp_path, FINAL_DATASET)

    background_tasks.add_task(_reseed_schools_bg)

    return {
        "status":               "success",
        "filename":             filename,
        "rows_in_upload":       len(df_new),
        "rows_appended":        len(new_only),
        "rows_duplicate":       duplicate_count,
        "total_rows_now":       len(df_merged),
        "existing_rows_before": existing_rows,
        "columns_recognised":   sorted(recognised_cols),
        "columns_unknown":      sorted(unknown_cols),
        "message": (
            f"Appended {len(new_only)} new schools. "
            f"{duplicate_count} duplicates skipped. "
            f"Dataset now has {len(df_merged)} schools. "
            f"Run POST /data/retrain to update models."
        ),
        "uploaded_at": datetime.now(timezone.utc).isoformat(),
    }


def _reseed_schools_bg():
    try:
        seed_schools(force=True)
        log.info("Schools reseeded after dataset upload")
    except Exception as e:
        log.error(f"Background reseed failed: {e}", exc_info=True)


# ─────────────────────────────────────────────────────────────
# RETRAIN (shared lock & runner used by /data/retrain and /train)
# ─────────────────────────────────────────────────────────────

_training_lock = threading.Lock()
_training_state = {
    "status":       "idle",  # idle | running | completed | failed
    "started_at":   None,
    "completed_at": None,
    "message":      "",
    "log_tail":     "",
}
_post_train_callbacks: list[Callable[[], None]] = []


def register_post_train_callback(cb: Callable[[], None]) -> None:
    if cb not in _post_train_callbacks:
        _post_train_callbacks.append(cb)


def start_background_training(background_tasks: BackgroundTasks) -> dict:
    if not FINAL_DATASET.exists():
        raise HTTPException(
            status_code=400,
            detail="No dataset found. Upload a dataset first via POST /data/upload",
        )

    row_count = len(pd.read_csv(FINAL_DATASET))
    if row_count < MIN_TRAINING_SAMPLES:
        raise HTTPException(
            status_code=400,
            detail=f"Dataset too small ({row_count} rows). Need at least {MIN_TRAINING_SAMPLES} rows.",
        )

    with _training_lock:
        if _training_state["status"] == "running":
            return {
                "status":     "already_running",
                "message":    "Training is already in progress. Poll GET /data/training-status.",
                "started_at": _training_state["started_at"],
            }

        started = datetime.now(timezone.utc).isoformat()
        _training_state.update({
            "status":       "running",
            "started_at":   started,
            "completed_at": None,
            "message":      f"Training started on {row_count} rows...",
            "log_tail":     "",
        })

    background_tasks.add_task(_run_training_bg)

    return {
        "status":       "training_started",
        "dataset_rows": row_count,
        "message":      "Training started. Poll GET /data/training-status for progress.",
        "started_at":   started,
    }


def ensure_models_trained_bg() -> bool:
    """
    Start background training on server boot when any required ML artifact is missing
    (for example, on ephemeral cloud hosts where app/models/artifacts is gitignored).
    Returns True if background training was launched.
    """
    artifacts_ready = (
        MODEL_VALIDATOR.exists()
        and MODEL_ANOMALY.exists()
        and MODEL_FORECASTER.exists()
    )
    if artifacts_ready or not FINAL_DATASET.exists():
        return False

    try:
        row_count = len(pd.read_csv(FINAL_DATASET))
    except Exception:
        log.warning("Could not inspect final_dataset.csv for startup training", exc_info=True)
        return False

    if row_count < MIN_TRAINING_SAMPLES:
        return False

    with _training_lock:
        if _training_state["status"] == "running":
            return False
        _training_state.update({
            "status":       "running",
            "started_at":   datetime.now(timezone.utc).isoformat(),
            "completed_at": None,
            "message":      f"Startup auto-training started on {row_count} rows...",
            "log_tail":     "",
        })

    threading.Thread(target=_run_training_bg, daemon=True).start()
    log.info("Startup background model training triggered (missing artifacts detected)")
    return True


@router.get("/training-status")
def training_status(admin: User = Depends(require_admin)):
    """Poll this endpoint to check training progress."""
    with _training_lock:
        return dict(_training_state)


@router.post("/retrain")
@limiter.limit("4/hour")
def retrain_models(
    request: Request,
    background_tasks: BackgroundTasks,
    admin:            User = Depends(require_admin),
):
    """Retrain all ML models on current final_dataset.csv. Runs in background."""
    return start_background_training(background_tasks)


def _run_training_bg():
    train_script = BASE_DIR / "app" / "models" / "train.py"
    try:
        result = subprocess.run(
            [sys.executable, str(train_script)],
            cwd=str(BASE_DIR),
            capture_output=True,
            text=True,
            timeout=300,
        )
        if result.returncode == 0:
            validation_service.reset_models()
            for cb in _post_train_callbacks:
                try:
                    cb()
                except Exception:
                    log.warning("Post-train cache reset callback failed", exc_info=True)

            accuracy_line = ""
            for line in result.stdout.splitlines():
                if "accuracy" in line.lower() or "cv" in line.lower():
                    accuracy_line = line.strip()
                    break

            with _training_lock:
                _training_state.update({
                    "status":       "completed",
                    "completed_at": datetime.now(timezone.utc).isoformat(),
                    "message":      f"Training completed successfully. {accuracy_line}".strip(),
                    "log_tail":     result.stdout[-1200:],
                })
            log.info("Background training complete and model caches invalidated")
        else:
            with _training_lock:
                _training_state.update({
                    "status":       "failed",
                    "completed_at": datetime.now(timezone.utc).isoformat(),
                    "message":      "Training failed. Check server logs for details.",
                    "log_tail":     (result.stderr or result.stdout)[-1200:],
                })
            log.error(f"Training failed: {result.stderr[-500:]}")
    except subprocess.TimeoutExpired:
        with _training_lock:
            _training_state.update({
                "status":       "failed",
                "completed_at": datetime.now(timezone.utc).isoformat(),
                "message":      "Training timed out after 5 minutes.",
                "log_tail":     "",
            })
    except Exception:
        log.error("Training background error", exc_info=True)
        with _training_lock:
            _training_state.update({
                "status":       "failed",
                "completed_at": datetime.now(timezone.utc).isoformat(),
                "message":      "Training failed due to an internal error.",
                "log_tail":     "",
            })


# ─────────────────────────────────────────────────────────────
# STATS
# ─────────────────────────────────────────────────────────────

@router.get("/stats")
def dataset_stats(admin: User = Depends(require_admin)):
    """Dataset and model statistics for admin view."""
    stats = {
        "dataset":       None,
        "models":        {},
        "artifacts_dir": ARTIFACTS_DIR.name,
    }

    if FINAL_DATASET.exists():
        df = pd.read_csv(FINAL_DATASET)
        label_dist = df["validation_label"].value_counts().to_dict() if "validation_label" in df.columns else {}
        risk_dist  = df["risk_level"].value_counts().to_dict() if "risk_level" in df.columns else {}
        stats["dataset"] = {
            "filename":           FINAL_DATASET.name,
            "rows":               len(df),
            "columns":            list(df.columns),
            "label_distribution": label_dist,
            "risk_distribution":  risk_dist,
            "last_modified": datetime.fromtimestamp(
                FINAL_DATASET.stat().st_mtime, tz=timezone.utc
            ).isoformat(),
        }

    for name, path in [
        ("validator", MODEL_VALIDATOR),
        ("anomaly",   MODEL_ANOMALY),
        ("features",  MODEL_FEATURES),
    ]:
        if path.exists():
            try:
                obj = joblib.load(path)
                info = {
                    "exists": True,
                    "last_modified": datetime.fromtimestamp(
                        path.stat().st_mtime, tz=timezone.utc
                    ).isoformat(),
                }
                if name == "features":
                    info["feature_count"] = len(obj)
                elif hasattr(obj, "n_features_in_"):
                    info["n_features"]   = int(obj.n_features_in_)
                    info["n_estimators"] = getattr(obj, "n_estimators", None)
                stats["models"][name] = info
            except Exception as e:
                log.warning(f"Could not inspect model {name}: {e}")
                stats["models"][name] = {"exists": True, "error": "Failed to load model artifact"}
        else:
            stats["models"][name] = {"exists": False}

    return stats


# ─────────────────────────────────────────────────────────────
# PREVIEW
# ─────────────────────────────────────────────────────────────

@router.get("/preview")
def preview_dataset(
    n:     int  = Query(10, ge=1, le=500),
    admin: User = Depends(require_admin),
):
    """Return first N rows of current dataset as JSON."""
    if not FINAL_DATASET.exists():
        raise HTTPException(status_code=404, detail="No dataset found.")

    df = pd.read_csv(FINAL_DATASET, nrows=n)
    df = df.replace([np.inf, -np.inf], np.nan).fillna(0)
    return {
        "rows":    len(df),
        "columns": list(df.columns),
        "data":    df.to_dict(orient="records"),
    }


# ─────────────────────────────────────────────────────────────
# DOWNLOAD TEMPLATE
# ─────────────────────────────────────────────────────────────

@router.get("/template")
def download_template(admin: User = Depends(require_admin)):
    """Return required column schema and example row as JSON template."""
    return {
        "required_columns": sorted(REQUIRED_COLUMNS),
        "all_known_columns": sorted(KNOWN_COLUMNS),
        "example_row": {
            "pseudocode":         "1234567890123",
            "total_students":     250,
            "total_tch":          8,
            "school_level":       "primary",
            "has_girls_toilet":   1,
            "has_boys_toilet":    1,
            "has_electricity":    1,
            "has_ramp":           0,
            "has_library":        1,
            "has_boundary_wall":  1,
            "has_handwash":       1,
            "classrooms_total":   6,
            "infrastructure_gap": 1,
            "risk_score":         25.0,
            "risk_level":         "Low",
            "validation_label":   "Flag",
        },
        "validation_label_values": ["Accept", "Flag", "Reject"],
        "school_level_values":     ["primary", "upper_primary", "secondary", "composite"],
        "boolean_columns_encoding": "1 = Yes/Available, 0 = No/Missing",
    }
