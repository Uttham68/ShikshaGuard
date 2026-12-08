"""
app/api/main.py
────────────────
Complete ShikshaGuard FastAPI application.
"""

from contextlib import asynccontextmanager
import logging
import math
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal, Optional

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import joblib
import numpy as np
from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.middleware import SlowAPIMiddleware
from sqlalchemy.orm import Session

from config import (
    ARTIFACTS_DIR,
    CORS_ORIGINS,
    CORS_ORIGIN_REGEX,
    ENV,
    FINAL_DATASET,
    INTERVENTION_COST_NORMS,
    MODEL_ANOMALY,
    MODEL_VALIDATOR,
)
from app.api.auth.auth import get_current_user, require_admin, require_principal
from app.api.limiter import limiter
from app.api.routes.auth_routes import router as auth_router
from app.api.routes.data_routes import (
    ensure_models_trained_bg,
    register_post_train_callback,
    router as data_router,
    start_background_training,
)
from app.api.routes.planning import router as planning_router
from app.database.db import get_db, init_db, seed_schools, seed_users
from app.database.models import Proposal, School, User, ValidationResult
from app.services import validation_service
from app.services.ai_service import estimate_budget, summarize_proposal
from app.services.risk_service import compute_risk_score
from app.services.validation_service import validate_proposal
from app.utils.feature_builder import build_features_from_row
from app.utils.norms import resolve_school_level

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
log = logging.getLogger(__name__)

InterventionType = Literal["New_Classrooms", "Repairs", "Digital", "Sanitation", "Lab"]

# Cached XGBoost forecaster + feature list
_forecaster_model = None
_forecaster_features = None


def _reset_forecaster_cache() -> None:
    global _forecaster_model, _forecaster_features
    _forecaster_model = None
    _forecaster_features = None


register_post_train_callback(_reset_forecaster_cache)


def _load_forecaster():
    global _forecaster_model, _forecaster_features
    if _forecaster_model is None or _forecaster_features is None:
        model_path = ARTIFACTS_DIR / "xgb_forecaster.joblib"
        feat_path  = ARTIFACTS_DIR / "forecaster_features.joblib"
        if not model_path.exists() or not feat_path.exists():
            raise HTTPException(status_code=503, detail="Forecaster model not trained yet.")
        _forecaster_model = joblib.load(model_path)
        _forecaster_features = joblib.load(feat_path)
    return _forecaster_model, _forecaster_features


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Initialise DB and seed schools/users on startup."""
    init_db()
    try:
        seed_schools(force=False)
    except FileNotFoundError:
        log.warning("final_dataset.csv not found — run pipeline first")
    except Exception as e:
        log.warning(f"School seeding skipped: {e}")

    try:
        seed_users(force=False)
    except Exception as e:
        log.warning(f"User seeding skipped: {e}")

    try:
        ensure_models_trained_bg()
    except Exception as e:
        log.warning(f"Startup model check skipped: {e}")

    yield


# ─────────────────────────────────────────────────────────────
# APP INIT
# ─────────────────────────────────────────────────────────────

_docs_enabled = ENV != "production"
app = FastAPI(
    title="ShikshaGuard BAV System — School Infrastructure Validation API",
    version="3.1",
    description="AI-powered Baseline Assessment and Validation for school infrastructure proposals",
    docs_url="/api/docs" if _docs_enabled else None,
    redoc_url="/api/redoc" if _docs_enabled else None,
    openapi_url="/api/openapi.json" if _docs_enabled else None,
    lifespan=lifespan,
)

app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)
app.add_middleware(SlowAPIMiddleware)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_origin_regex=CORS_ORIGIN_REGEX or None,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Bypass-Tunnel-Reminder"],
)

app.include_router(planning_router)
app.include_router(auth_router)
app.include_router(data_router)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    """Return clean error messages without echoing raw user inputs (e.g. passwords)."""
    errors = []
    for error in exc.errors():
        field = " → ".join(str(loc) for loc in error.get("loc", []))
        errors.append({"field": field, "message": error.get("msg", "Invalid value")})
    return JSONResponse(
        status_code=422,
        content={"detail": "Validation error", "errors": errors},
    )


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    """Never expose raw stack traces to clients."""
    log.error(f"Unhandled exception on {request.url}: {exc}", exc_info=True)
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error. Check server logs."},
    )


# ─────────────────────────────────────────────────────────────
# REQUEST / RESPONSE MODELS
# ─────────────────────────────────────────────────────────────

class ProposalRequest(BaseModel):
    school_pseudocode:       str              = Field(..., min_length=1, description="UDISE code")
    principal_name:          str              = Field("")
    school_name:             str              = Field("School", min_length=1)
    intervention_type:       InterventionType = Field(..., description="New_Classrooms/Repairs/Digital/Sanitation/Lab")
    classrooms_requested:    int              = Field(0, ge=0, le=200)
    funding_requested:       float            = Field(..., gt=0, description="Total funding ask in INR")
    funding_recurring:       float            = Field(0, ge=0)
    funding_nonrecurring:    float            = Field(0, ge=0)
    project_start_date:      Optional[str]    = None
    project_end_date:        Optional[str]    = None
    udise_data_verified:     bool             = Field(False)
    smc_resolution_attached: bool             = Field(True)
    previous_grant_utilized: Optional[bool]   = None
    dynamic_fields:          Optional[dict]   = Field(None, description="Intervention-specific fields")
    proposal_letter:         Optional[str]    = Field(None, description="Full proposal letter text")


class ForecastRequest(BaseModel):
    school_pseudocode: Optional[str] = None
    total_students:    float         = Field(..., ge=0)
    total_tch:         float         = Field(1, ge=1)
    classrooms_total:  float         = Field(1, ge=1)
    school_level:      str           = Field("primary")
    years_ahead:       int           = Field(3, ge=1, le=10)


class RiskScoreRequest(BaseModel):
    school_pseudocode:   Optional[str] = None
    total_students:      float         = Field(..., ge=0)
    total_tch:           float         = Field(1, ge=1)
    classrooms_total:    float         = Field(1, ge=1)
    school_level:        str           = Field("primary")
    has_girls_toilet:    int           = Field(1, ge=0, le=1)
    has_ramp:            int           = Field(1, ge=0, le=1)
    has_electricity:     int           = Field(1, ge=0, le=1)
    has_handwash:        int           = Field(1, ge=0, le=1)
    has_boundary_wall:   int           = Field(1, ge=0, le=1)
    infrastructure_gap:  float         = Field(0, ge=0)
    funding_requested:   float         = Field(0, ge=0)
    udise_data_verified: bool          = Field(True)


class BudgetEstimateRequest(BaseModel):
    school_pseudocode: Optional[str]    = None
    intervention_type: InterventionType
    dynamic_fields:    Optional[dict]   = Field(default_factory=dict)
    funding_requested: float            = Field(0, ge=0)


class ValidateByIdRequest(BaseModel):
    proposal_id: int = Field(..., ge=1)


class AdminDecisionRequest(BaseModel):
    decision:   Literal["Accept", "Hold", "Reject"]
    admin_note: Optional[str] = Field(None, max_length=1000)


class AdvancedAnomalyRequest(BaseModel):
    school_pseudocode:    str
    funding_requested:    float            = Field(0, ge=0)
    classrooms_requested: int              = Field(0, ge=0)
    proposal_letter:      Optional[str]    = None
    intervention_type:    InterventionType = Field("New_Classrooms")


# ─────────────────────────────────────────────────────────────
# HELPERS
# ─────────────────────────────────────────────────────────────

def _enforce_school_access(current_user: User, school_pseudocode: Optional[str]) -> str:
    """Enforce that non-admin users can only access their own assigned school."""
    if current_user.role == "admin":
        return (school_pseudocode or "").strip()

    assigned = (current_user.school_pseudocode or "").strip()
    if not assigned:
        raise HTTPException(status_code=403, detail="Principal account has no assigned school.")
    target = (school_pseudocode or "").strip()
    if target and target != assigned:
        raise HTTPException(
            status_code=403,
            detail=f"Access denied. You are registered for school {assigned}.",
        )
    return assigned


def _school_to_dict(school: School) -> dict:
    """Convert SQLAlchemy School object to plain dict for services."""
    return {
        "pseudocode":         school.pseudocode,
        "school_name":        f"School {school.pseudocode}",
        "school_level":       school.school_level,
        "total_students":     school.total_students,
        "total_boys":         school.total_boys,
        "total_girls":        school.total_girls,
        "total_tch":          school.total_tch,
        "regular":            school.regular,
        "contract":           school.contract,
        "classrooms_total":   school.classrooms_total,
        "classrooms_pucca":   school.classrooms_pucca,
        "classrooms_good":    school.classrooms_good,
        "has_girls_toilet":   school.has_girls_toilet,
        "has_boys_toilet":    school.has_boys_toilet,
        "has_ramp":           school.has_ramp,
        "has_library":        school.has_library,
        "has_playground":     school.has_playground,
        "has_electricity":    school.has_electricity,
        "has_internet":       school.has_internet,
        "has_handwash":       school.has_handwash,
        "has_boundary_wall":  school.has_boundary_wall,
        "has_comp_lab":       school.has_comp_lab,
        "ptr":                school.ptr,
        "infrastructure_gap": school.infrastructure_gap,
        "risk_score":         school.risk_score,
        "risk_level":         school.risk_level,
    }


def _school_display_name(school: School, db: Session) -> str:
    proposal = (
        db.query(Proposal.school_name)
        .filter(Proposal.school_pseudocode == school.pseudocode)
        .order_by(Proposal.submitted_at.desc())
        .first()
    )
    if proposal and proposal.school_name:
        return proposal.school_name
    return f"School {school.pseudocode}"


def _get_school_or_404(pseudocode: str, db: Session) -> School:
    school = db.query(School).filter(School.pseudocode == pseudocode).first()
    if not school:
        raise HTTPException(
            status_code=404,
            detail=f"School '{pseudocode}' not found in database. Verify UDISE code.",
        )
    return school


def _upsert_validation_result(db: Session, proposal_id: int, result: dict) -> ValidationResult:
    existing = (
        db.query(ValidationResult)
        .filter(ValidationResult.proposal_id == proposal_id)
        .order_by(ValidationResult.validated_at.desc())
        .first()
    )
    now = datetime.now(timezone.utc)
    if existing:
        existing.verdict             = result["verdict"]
        existing.confidence          = result["confidence"]
        existing.risk_score          = result["risk_score"]
        existing.urgency_score       = result["urgency_score"]
        existing.risk_level          = result["risk_level"]
        existing.is_anomaly          = result["is_anomaly"]
        existing.anomaly_score       = result["anomaly_score"]
        existing.rule_violations     = result["violations"]
        existing.ai_explanation      = result["ai_explanation"]
        existing.feature_importances = result["feature_importances"]
        existing.score_breakdown     = result["score_breakdown"]
        existing.validated_at        = now
        return existing

    db_result = ValidationResult(
        proposal_id=proposal_id,
        verdict=result["verdict"],
        confidence=result["confidence"],
        risk_score=result["risk_score"],
        urgency_score=result["urgency_score"],
        risk_level=result["risk_level"],
        is_anomaly=result["is_anomaly"],
        anomaly_score=result["anomaly_score"],
        rule_violations=result["violations"],
        ai_explanation=result["ai_explanation"],
        feature_importances=result["feature_importances"],
        score_breakdown=result["score_breakdown"],
        validated_at=now,
    )
    db.add(db_result)
    return db_result


# ─────────────────────────────────────────────────────────────
# ENDPOINT 0 — BUDGET ESTIMATION (AI + SOR)
# ─────────────────────────────────────────────────────────────

@app.post("/budget-estimate")
@limiter.limit("30/minute")
def budget_estimate(
    request:      Request,
    req:          BudgetEstimateRequest,
    current_user: User    = Depends(require_principal),
    db:           Session = Depends(get_db),
):
    """AI/SOR-powered budget estimation for a given intervention type and fields."""
    school_code = _enforce_school_access(current_user, req.school_pseudocode)
    school_dict = {}
    if school_code:
        school = db.query(School).filter(School.pseudocode == school_code).first()
        if school:
            school_dict = _school_to_dict(school)

    proposal_data = {
        "intervention_type": req.intervention_type,
        "dynamic_fields":    req.dynamic_fields or {},
        "funding_requested": req.funding_requested,
    }
    return estimate_budget(proposal_data, school_dict)


# ─────────────────────────────────────────────────────────────
# ENDPOINT 1 — HEALTH & MY PROPOSALS
# ─────────────────────────────────────────────────────────────

@app.get("/my-proposals")
def my_proposals(
    db:           Session = Depends(get_db),
    current_user: User    = Depends(require_principal),
):
    """Principal: get their own school's proposals and latest validation results."""
    query = db.query(Proposal)
    if current_user.role != "admin":
        school_code = _enforce_school_access(current_user, current_user.school_pseudocode)
        query = query.filter(Proposal.school_pseudocode == school_code)

    proposals = query.order_by(Proposal.submitted_at.desc()).limit(50).all()

    result = []
    for p in proposals:
        vr = (
            db.query(ValidationResult)
            .filter(ValidationResult.proposal_id == p.id)
            .order_by(ValidationResult.validated_at.desc())
            .first()
        )
        result.append({
            "proposal_id":       p.id,
            "school_pseudocode": p.school_pseudocode,
            "school_name":       p.school_name,
            "intervention_type": p.intervention_type,
            "funding_requested": p.funding_requested,
            "status":            p.status,
            "admin_note":        p.admin_note,
            "decided_at":        p.decided_at.isoformat() if p.decided_at else None,
            "submitted_at":      p.submitted_at.isoformat() if p.submitted_at else None,
            "verdict":           vr.verdict          if vr else None,
            "confidence":        vr.confidence       if vr else None,
            "risk_score":        vr.risk_score       if vr else None,
            "risk_level":        vr.risk_level       if vr else None,
            "is_anomaly":        vr.is_anomaly       if vr else False,
            "ai_explanation":    vr.ai_explanation   if vr else None,
            "rule_violations":   vr.rule_violations  if (vr and vr.rule_violations) else [],
            "validated_at":      vr.validated_at.isoformat() if (vr and vr.validated_at) else None,
        })
    return {"proposals": result, "total": len(result)}


@app.api_route("/", methods=["GET", "HEAD"])
@app.api_route("/health", methods=["GET", "HEAD"])
def health(db: Session = Depends(get_db)):
    models_ready   = MODEL_VALIDATOR.exists() and MODEL_ANOMALY.exists()
    school_count   = db.query(School).count()
    proposal_count = db.query(Proposal).count()

    return {
        "status":              "running",
        "models_loaded":       models_ready,
        "schools_in_db":       school_count,
        "proposals_submitted": proposal_count,
        "timestamp":           datetime.now(timezone.utc).isoformat(),
    }


# ─────────────────────────────────────────────────────────────
# ENDPOINT 2 — TRAIN
# ─────────────────────────────────────────────────────────────

@app.post("/train")
@limiter.limit("2/hour")
def train_models(
    request:          Request,
    background_tasks: BackgroundTasks,
    admin:            User = Depends(require_admin),
):
    """Retrain all models — admin only, rate limited to 2/hour."""
    return start_background_training(background_tasks)


# ─────────────────────────────────────────────────────────────
# ENDPOINT 3 — SUBMIT PROPOSAL
# ─────────────────────────────────────────────────────────────

@app.post("/proposal/submit")
def submit_proposal(
    req:          ProposalRequest,
    current_user: User    = Depends(require_principal),
    db:           Session = Depends(get_db),
):
    """
    Submit a proposal. Generates AI summary if letter provided.
    Principals may only submit proposals for their assigned UDISE school.
    """
    _enforce_school_access(current_user, req.school_pseudocode)
    _get_school_or_404(req.school_pseudocode, db)

    principal_name = (req.principal_name or "").strip() or (current_user.full_name or current_user.username)
    school_name    = (req.school_name or "").strip() or f"School {req.school_pseudocode}"

    ai_summary = None
    if req.proposal_letter:
        try:
            ai_summary = summarize_proposal(
                proposal_letter=req.proposal_letter,
                structured_fields=req.model_dump(),
            )
        except Exception as e:
            log.warning(f"Proposal summary failed: {e}")
            ai_summary = None

    proposal = Proposal(
        school_pseudocode=req.school_pseudocode.strip(),
        principal_name=principal_name,
        school_name=school_name,
        intervention_type=req.intervention_type,
        classrooms_requested=req.classrooms_requested,
        funding_requested=req.funding_requested,
        funding_recurring=req.funding_recurring,
        funding_nonrecurring=req.funding_nonrecurring,
        project_start_date=req.project_start_date,
        project_end_date=req.project_end_date,
        udise_data_verified=req.udise_data_verified,
        smc_resolution_attached=req.smc_resolution_attached,
        previous_grant_utilized=req.previous_grant_utilized,
        proposal_letter=req.proposal_letter,
        dynamic_fields=req.dynamic_fields,
        ai_summary=ai_summary,
        status="Pending",
    )
    db.add(proposal)
    db.commit()
    db.refresh(proposal)

    return {
        "proposal_id": proposal.id,
        "status":      "submitted",
        "school_name": school_name,
        "ai_summary":  ai_summary,
        "message":     "Proposal submitted. Call POST /proposal/validate-by-id with this proposal_id.",
    }


# ─────────────────────────────────────────────────────────────
# ENDPOINT 4 — VALIDATE PROPOSAL
# ─────────────────────────────────────────────────────────────

@app.post("/proposal/validate")
def validate_proposal_endpoint(
    req:          ProposalRequest,
    db:           Session = Depends(get_db),
    current_user: User    = Depends(get_current_user),
):
    """Submit + validate in one atomic transaction."""
    _enforce_school_access(current_user, req.school_pseudocode)
    school = _get_school_or_404(req.school_pseudocode, db)
    school_dict = _school_to_dict(school)

    principal_name = (req.principal_name or "").strip() or (current_user.full_name or current_user.username)
    school_name    = (req.school_name or "").strip() or f"School {req.school_pseudocode}"

    ai_summary = None
    if req.proposal_letter:
        try:
            ai_summary = summarize_proposal(
                proposal_letter=req.proposal_letter,
                structured_fields=req.model_dump(),
            )
        except Exception:
            ai_summary = None

    # Query prior proposals BEFORE inserting current proposal
    existing_sanitation = db.query(Proposal).filter(
        Proposal.school_pseudocode == req.school_pseudocode,
        Proposal.intervention_type == "Sanitation",
        Proposal.status != "Reject",
    ).first()
    existing_proposals_count = db.query(Proposal).filter(
        Proposal.school_pseudocode == req.school_pseudocode
    ).count()

    proposal_dict = {
        "intervention_type":              req.intervention_type,
        "classrooms_requested":           req.classrooms_requested,
        "funding_requested":              req.funding_requested,
        "udise_data_verified":            req.udise_data_verified,
        "dynamic_fields":                 req.dynamic_fields or {},
        "proposal_letter":                req.proposal_letter or "",
        "smc_resolution_attached":        req.smc_resolution_attached,
        "previous_grant_utilized":        req.previous_grant_utilized,
        "has_active_sanitation_proposal": existing_sanitation is not None,
        "existing_proposals_count":       existing_proposals_count,
    }

    try:
        result = validate_proposal(school_dict, proposal_dict, include_ai=True)
    except RuntimeError as e:
        raise HTTPException(status_code=503, detail=str(e))

    proposal_dict["is_anomaly"] = result["is_anomaly"]
    risk = compute_risk_score(school_dict, proposal_dict)
    result["risk_score"]      = risk["risk_score"]
    result["urgency_score"]   = risk["urgency_score"]
    result["risk_level"]      = risk["risk_level"]
    result["score_breakdown"] = risk["breakdown"]
    result["key_metrics"]     = risk["key_metrics"]

    proposal = Proposal(
        school_pseudocode=req.school_pseudocode.strip(),
        principal_name=principal_name,
        school_name=school_name,
        intervention_type=req.intervention_type,
        classrooms_requested=req.classrooms_requested,
        funding_requested=req.funding_requested,
        funding_recurring=req.funding_recurring,
        funding_nonrecurring=req.funding_nonrecurring,
        project_start_date=req.project_start_date,
        project_end_date=req.project_end_date,
        udise_data_verified=req.udise_data_verified,
        smc_resolution_attached=req.smc_resolution_attached,
        previous_grant_utilized=req.previous_grant_utilized,
        proposal_letter=req.proposal_letter,
        dynamic_fields=req.dynamic_fields,
        ai_summary=ai_summary,
        status="Validated",
    )
    try:
        db.add(proposal)
        db.flush()
        _upsert_validation_result(db, proposal.id, result)
        db.commit()
        db.refresh(proposal)
    except Exception:
        db.rollback()
        raise

    return {
        "proposal_id":         proposal.id,
        "proposal_status":     proposal.status,
        "school_pseudocode":   req.school_pseudocode,
        "school_name":         school_name,
        "verdict":             result["verdict"],
        "confidence":          result["confidence"],
        "risk_score":          result["risk_score"],
        "urgency_score":       result["urgency_score"],
        "risk_level":          result["risk_level"],
        "is_anomaly":          result["is_anomaly"],
        "anomaly_score":       result["anomaly_score"],
        "violations":          result["violations"],
        "ai_explanation":      result["ai_explanation"],
        "ai_summary":          ai_summary,
        "ml_probabilities":    result["ml_probabilities"],
        "feature_importances": result["feature_importances"],
        "score_breakdown":     result["score_breakdown"],
        "key_metrics":         result["key_metrics"],
    }


@app.post("/proposal/validate-by-id")
def validate_by_id(
    req:          ValidateByIdRequest,
    current_user: User    = Depends(require_admin),
    db:           Session = Depends(get_db),
):
    """Validate (or re-validate) an already-submitted proposal by its DB id (Admin only)."""
    proposal = db.query(Proposal).filter(Proposal.id == req.proposal_id).first()
    if not proposal:
        raise HTTPException(status_code=404, detail=f"Proposal {req.proposal_id} not found")

    _enforce_school_access(current_user, proposal.school_pseudocode)
    school = _get_school_or_404(proposal.school_pseudocode, db)
    school_dict = _school_to_dict(school)

    existing_sanitation = db.query(Proposal).filter(
        Proposal.school_pseudocode == proposal.school_pseudocode,
        Proposal.intervention_type == "Sanitation",
        Proposal.status != "Reject",
        Proposal.id != proposal.id,
    ).first()
    existing_proposals_count = db.query(Proposal).filter(
        Proposal.school_pseudocode == proposal.school_pseudocode,
        Proposal.id != proposal.id,
    ).count()

    proposal_dict = {
        "intervention_type":              proposal.intervention_type,
        "classrooms_requested":           proposal.classrooms_requested,
        "funding_requested":              proposal.funding_requested,
        "udise_data_verified":            proposal.udise_data_verified,
        "dynamic_fields":                 proposal.dynamic_fields or {},
        "proposal_letter":                proposal.proposal_letter or "",
        "smc_resolution_attached":        True if proposal.smc_resolution_attached is None else proposal.smc_resolution_attached,
        "previous_grant_utilized":        proposal.previous_grant_utilized,
        "has_active_sanitation_proposal": existing_sanitation is not None,
        "existing_proposals_count":       existing_proposals_count,
    }

    try:
        result = validate_proposal(school_dict, proposal_dict, include_ai=True)
    except RuntimeError as e:
        raise HTTPException(status_code=503, detail=str(e))

    proposal_dict["is_anomaly"] = result["is_anomaly"]
    risk = compute_risk_score(school_dict, proposal_dict)
    result["risk_score"]      = risk["risk_score"]
    result["urgency_score"]   = risk["urgency_score"]
    result["risk_level"]      = risk["risk_level"]
    result["score_breakdown"] = risk["breakdown"]
    result["key_metrics"]     = risk["key_metrics"]

    try:
        _upsert_validation_result(db, proposal.id, result)
        if proposal.status not in ("Accept", "Hold", "Reject"):
            proposal.status = "Validated"
        db.commit()
    except Exception:
        db.rollback()
        raise

    return {
        "proposal_id":      proposal.id,
        "proposal_status":  proposal.status,
        "admin_note":       proposal.admin_note,
        "decided_at":       proposal.decided_at.isoformat() if proposal.decided_at else None,
        "verdict":          result["verdict"],
        "confidence":       result["confidence"],
        "risk_score":       result["risk_score"],
        "urgency_score":    result["urgency_score"],
        "risk_level":       result["risk_level"],
        "is_anomaly":       result["is_anomaly"],
        "violations":       result["violations"],
        "ai_explanation":   result["ai_explanation"],
        "ml_probabilities": result["ml_probabilities"],
        "score_breakdown":  result["score_breakdown"],
        "key_metrics":      result["key_metrics"],
    }


@app.put("/proposal/{proposal_id}/decision")
def set_proposal_decision(
    proposal_id:  int,
    req:          AdminDecisionRequest,
    current_user: User    = Depends(require_admin),
    db:           Session = Depends(get_db),
):
    """Administrator: finalize a proposal's official status as Accept, Hold, or Reject."""
    proposal = db.query(Proposal).filter(Proposal.id == proposal_id).first()
    if not proposal:
        raise HTTPException(status_code=404, detail=f"Proposal {proposal_id} not found")

    proposal.status = req.decision
    proposal.admin_note = (req.admin_note or "").strip() or None
    proposal.decided_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(proposal)

    return {
        "proposal_id": proposal.id,
        "status":      proposal.status,
        "admin_note":  proposal.admin_note,
        "decided_at":  proposal.decided_at.isoformat() if proposal.decided_at else None,
        "message":     f"Proposal #{proposal.id} marked as {proposal.status}.",
    }


@app.delete("/proposal/{proposal_id}")
def delete_proposal(
    proposal_id:  int,
    db:           Session = Depends(get_db),
    current_user: User    = Depends(require_admin),
):
    """Delete a proposal and its validation results (Admin only)."""
    proposal = db.query(Proposal).filter(Proposal.id == proposal_id).first()
    if not proposal:
        raise HTTPException(status_code=404, detail=f"Proposal {proposal_id} not found")

    _enforce_school_access(current_user, proposal.school_pseudocode)

    db.query(ValidationResult).filter(ValidationResult.proposal_id == proposal.id).delete()
    db.delete(proposal)
    db.commit()

    return {"deleted": True, "proposal_id": proposal_id}


# ─────────────────────────────────────────────────────────────
# ENDPOINT 4b — ADVANCED ANOMALY DETECTION
# ─────────────────────────────────────────────────────────────

@app.post("/anomaly/advanced")
def advanced_anomaly(
    req:          AdvancedAnomalyRequest,
    current_user: User    = Depends(require_principal),
    db:           Session = Depends(get_db),
):
    """Advanced fraud/anomaly detection beyond ML Isolation Forest."""
    _enforce_school_access(current_user, req.school_pseudocode)
    school = _get_school_or_404(req.school_pseudocode, db)
    flags = []

    total_students = school.total_students or 0
    classrooms     = max(school.classrooms_total or 0, 1)

    # Check 1: requesting excessive additional classrooms relative to current density/capacity
    if req.classrooms_requested > 0 and req.intervention_type == "New_Classrooms":
        spc = total_students / classrooms
        expansion_ratio = req.classrooms_requested / classrooms
        if spc < 30 and expansion_ratio > 0.5:
            flags.append({
                "type":    "SUSPICIOUS",
                "code":    "EXCESS_CLASSROOMS",
                "message": (
                    f"School already has {int(classrooms)} classrooms ({spc:.1f} students/room) "
                    f"yet requests {req.classrooms_requested} additional room(s) "
                    f"({expansion_ratio:.1f}× current capacity)."
                ),
            })

    # Check 2: multiple active proposals for same school & intervention
    existing_proposals = db.query(Proposal).filter(
        Proposal.school_pseudocode == req.school_pseudocode,
        Proposal.intervention_type == req.intervention_type,
        Proposal.status != "Reject",
    ).count()
    if existing_proposals >= 2:
        flags.append({
            "type":    "WARNING",
            "code":    "MULTIPLE_PROPOSALS",
            "message": (
                f"This school already has {existing_proposals} active {req.intervention_type} proposal(s). "
                f"Multiple concurrent requests require additional scrutiny."
            ),
        })

    # Check 3: funding vs SOR cost inflation
    norm = INTERVENTION_COST_NORMS.get(req.intervention_type)
    if norm and req.funding_requested > 0 and req.classrooms_requested > 0:
        expected = norm["per_unit"] * req.classrooms_requested
        ratio = req.funding_requested / expected
        if ratio > 3:
            flags.append({
                "type":    "SUSPICIOUS",
                "code":    "FUNDING_INFLATION",
                "message": (
                    f"Funding request (₹{req.funding_requested:,.0f}) is "
                    f"{ratio:.1f}× the SOR expected cost (₹{expected:,.0f}). Possible cost inflation."
                ),
            })

    # Check 4: letter vs form mismatch
    if req.proposal_letter and req.classrooms_requested > 0:
        matches = re.findall(
            r"(?:request(?:ing|ed)?|need|construct(?:ion)?(?:\s+of)?|build|add)\s+(\d+)\s+(?:new\s+)?classroom",
            req.proposal_letter.lower(),
        )
        mismatches = [int(m) for m in matches if int(m) != req.classrooms_requested]
        if mismatches:
            flags.append({
                "type":    "WARNING",
                "code":    "FORM_LETTER_MISMATCH",
                "message": (
                    f"Form requests {req.classrooms_requested} classrooms but letter "
                    f"mentions {mismatches[0]}. Possible data entry error or inconsistency."
                ),
            })

    # Check 5: ML Isolation Forest via shared validation_service cache
    school_dict = _school_to_dict(school)
    iso_score = 0.0
    try:
        validation_service._load_models()
        X = validation_service._build_model_input({
            **school_dict,
            "funding_requested":    req.funding_requested,
            "classrooms_requested": req.classrooms_requested,
        })
        iso_pred  = validation_service._iso.predict(X)[0]
        iso_score = float(validation_service._iso.decision_function(X)[0])
        if iso_pred == -1:
            flags.append({
                "type":    "ANOMALY",
                "code":    "ML_ANOMALY",
                "message": (
                    f"Isolation Forest flagged this school profile as anomalous "
                    f"(score: {iso_score:.4f}). Statistical outlier in training data."
                ),
            })
    except Exception as e:
        log.warning(f"Isolation Forest check failed in /anomaly/advanced: {e}")

    severity = "CLEAN"
    if any(f["type"] == "SUSPICIOUS" for f in flags):
        severity = "SUSPICIOUS"
    elif any(f["type"] in ("WARNING", "ANOMALY") for f in flags):
        severity = "FLAGGED"

    return {
        "school_pseudocode": req.school_pseudocode,
        "severity":          severity,
        "flag_count":        len(flags),
        "flags":             flags,
        "isolation_score":   round(iso_score, 4),
        "recommendation":    "Manual review recommended." if flags else "No anomalies detected.",
    }


# ─────────────────────────────────────────────────────────────
# ENDPOINT 5 — FORECAST
# ─────────────────────────────────────────────────────────────

@app.post("/forecast")
def forecast(
    req:          ForecastRequest,
    current_user: User    = Depends(require_principal),
    db:           Session = Depends(get_db),
):
    """Forecasts enrollment and infrastructure need for N years ahead."""
    school_code = _enforce_school_access(current_user, req.school_pseudocode)
    forecaster, forecast_features = _load_forecaster()

    school_data = {}
    target_code = req.school_pseudocode or (school_code if current_user.role != "admin" else None)
    if target_code:
        school = db.query(School).filter(School.pseudocode == target_code).first()
        if school:
            school_data = _school_to_dict(school)

    # Request values take precedence over stored school baseline
    row = {
        **school_data,
        "total_students":   req.total_students,
        "total_tch":        req.total_tch,
        "classrooms_total": req.classrooms_total,
        "school_level":     req.school_level,
    }

    all_features = build_features_from_row(row)
    X = np.array([[all_features.get(f, 0.0) for f in forecast_features]])
    base_prediction = float(forecaster.predict(X)[0])

    ANNUAL_GROWTH_RATE = 0.05
    projected_students = [
        {"year": yr, "projected_students": round(req.total_students * ((1 + ANNUAL_GROWTH_RATE) ** yr))}
        for yr in range(1, req.years_ahead + 1)
    ]

    final_year_students = projected_students[-1]["projected_students"]
    _, ptr_threshold = resolve_school_level(req.school_level, final_year_students)
    teachers_needed   = max(0, math.ceil(final_year_students / ptr_threshold) - int(req.total_tch))
    classrooms_needed = max(0, math.ceil(final_year_students / 40) - int(req.classrooms_total))

    return {
        "current_students":     int(req.total_students),
        "model_estimate":       round(base_prediction),
        "projected_enrollment": projected_students,
        "final_year_projection": {
            "year":              req.years_ahead,
            "students":          final_year_students,
            "teachers_needed":   int(teachers_needed),
            "classrooms_needed": int(classrooms_needed),
            "ptr_threshold":     ptr_threshold,
        },
        "assumptions": {
            "annual_growth_rate":       f"{ANNUAL_GROWTH_RATE * 100:.0f}%",
            "target_classroom_density": 40,
        },
    }


# ─────────────────────────────────────────────────────────────
# ENDPOINT 6 — RISK SCORE
# ─────────────────────────────────────────────────────────────

@app.post("/risk-score")
def risk_score_endpoint(
    req:          RiskScoreRequest,
    current_user: User    = Depends(require_principal),
    db:           Session = Depends(get_db),
):
    """Compute risk + urgency score with full breakdown."""
    school_code = _enforce_school_access(current_user, req.school_pseudocode)
    explicit_fields = req.model_dump(exclude_unset=True)

    target_code = req.school_pseudocode or (school_code if current_user.role != "admin" else None)
    if target_code:
        school = db.query(School).filter(School.pseudocode == target_code).first()
        if school:
            school_dict = {**_school_to_dict(school), **explicit_fields}
        else:
            school_dict = req.model_dump()
    else:
        school_dict = req.model_dump()

    proposal_dict = {
        "funding_requested":   req.funding_requested,
        "udise_data_verified": req.udise_data_verified,
    }
    return compute_risk_score(school_dict, proposal_dict)


# ─────────────────────────────────────────────────────────────
# ENDPOINT 7 — SCHOOL BASELINE
# ─────────────────────────────────────────────────────────────

@app.get("/school/{pseudocode}")
def get_school(
    pseudocode:   str,
    db:           Session = Depends(get_db),
    current_user: User    = Depends(get_current_user),
):
    """Return UDISE+ baseline data. Principal can only access their own school."""
    _enforce_school_access(current_user, pseudocode)
    school = _get_school_or_404(pseudocode, db)
    data = _school_to_dict(school)
    data["school_name"] = _school_display_name(school, db)
    return data


# ─────────────────────────────────────────────────────────────
# MODEL VERSIONING
# ─────────────────────────────────────────────────────────────

@app.get("/models/versions")
def list_model_versions(admin: User = Depends(require_admin)):
    """List available model versions for rollback."""
    from app.models.train import list_versions
    return {"versions": list_versions()}


@app.post("/models/rollback/{version_ts}")
def rollback_model(
    version_ts: str,
    admin:      User = Depends(require_admin),
):
    """Rollback all model artifacts to a previous version."""
    from app.models.train import rollback_to
    try:
        rollback_to(version_ts)
        validation_service.reset_models()
        _reset_forecaster_cache()
        return {"status": "success", "rolled_back_to": version_ts}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail=f"Version '{version_ts}' not found")


# ─────────────────────────────────────────────────────────────
# PROPOSALS LIST & DASHBOARD
# ─────────────────────────────────────────────────────────────

@app.get("/proposals")
def list_proposals(
    db:           Session = Depends(get_db),
    current_user: User    = Depends(get_current_user),
    page:         int     = Query(1, ge=1),
    page_size:    int     = Query(20, ge=1, le=100),
):
    """List proposals. Principal sees only their own school's proposals."""
    offset = (page - 1) * page_size
    query = db.query(Proposal)
    if current_user.role != "admin":
        school_code = _enforce_school_access(current_user, current_user.school_pseudocode)
        query = query.filter(Proposal.school_pseudocode == school_code)

    total     = query.count()
    proposals = query.order_by(Proposal.submitted_at.desc()).offset(offset).limit(page_size).all()

    results = []
    for p in proposals:
        result_row = (
            db.query(ValidationResult)
            .filter(ValidationResult.proposal_id == p.id)
            .order_by(ValidationResult.validated_at.desc())
            .first()
        )
        results.append({
            "id":                p.id,
            "school_pseudocode": p.school_pseudocode,
            "school_name":       p.school_name,
            "intervention_type": p.intervention_type,
            "funding_requested": p.funding_requested,
            "status":            p.status,
            "admin_note":        p.admin_note,
            "decided_at":        p.decided_at.isoformat() if p.decided_at else None,
            "verdict":           result_row.verdict       if result_row else None,
            "confidence":        result_row.confidence    if result_row else None,
            "risk_score":        result_row.risk_score    if result_row else None,
            "urgency_score":     result_row.urgency_score if result_row else None,
            "is_anomaly":        result_row.is_anomaly    if result_row else None,
            "submitted_at":      p.submitted_at.strftime("%d/%m/%Y") if p.submitted_at else None,
        })

    return {"total": total, "proposals": results}


@app.get("/dashboard")
def dashboard(
    db:           Session = Depends(get_db),
    current_user: User    = Depends(require_admin),
):
    """Aggregated stats for district-level monitoring dashboard."""
    total_schools   = db.query(School).count()
    total_proposals = db.query(Proposal).count()

    # Keep only the latest ValidationResult per proposal_id
    all_results = db.query(ValidationResult).order_by(ValidationResult.validated_at.desc()).all()
    latest_by_proposal: dict[int, ValidationResult] = {}
    for r in all_results:
        if r.proposal_id not in latest_by_proposal:
            latest_by_proposal[r.proposal_id] = r
    results = list(latest_by_proposal.values())

    verdict_counts = {"Accept": 0, "Flag": 0, "Reject": 0}
    risk_levels    = {"Low": 0, "Medium": 0, "High": 0}
    avg_risk       = 0.0
    avg_confidence = 0.0

    for r in results:
        verdict_counts[r.verdict] = verdict_counts.get(r.verdict, 0) + 1
        risk_levels[r.risk_level] = risk_levels.get(r.risk_level, 0) + 1
        avg_risk       += r.risk_score or 0
        avg_confidence += r.confidence or 0

    n = len(results)
    if n > 0:
        avg_risk       = round(avg_risk / n, 2)
        avg_confidence = round(avg_confidence / n, 4)

    high_risk_schools = (
        db.query(School)
        .order_by(School.risk_score.desc())
        .limit(5)
        .all()
    )

    return {
        "summary": {
            "total_schools":   total_schools,
            "total_proposals": total_proposals,
            "validated":       n,
        },
        "verdicts":    verdict_counts,
        "risk_levels": risk_levels,
        "averages": {
            "risk_score": avg_risk,
            "confidence": avg_confidence,
        },
        "top_risk_schools": [
            {
                "pseudocode":     s.pseudocode,
                "school_name":    _school_display_name(s, db),
                "risk_score":     s.risk_score,
                "risk_level":     s.risk_level,
                "total_students": s.total_students,
                "ptr":            s.ptr,
            }
            for s in high_risk_schools
        ],
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }
