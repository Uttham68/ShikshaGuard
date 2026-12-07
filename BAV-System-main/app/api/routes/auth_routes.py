"""
app/api/routes/auth_routes.py
──────────────────────────────
Authentication & user/school management endpoints.
"""

import logging
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.security import OAuth2PasswordRequestForm
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))
from app.api.auth.auth import (
    MAX_BCRYPT_BYTES,
    create_token,
    get_current_user,
    hash_password,
    require_admin,
    verify_password,
)
from app.api.limiter import limiter
from app.database.db import get_db
from app.database.models import Proposal, School, User
from app.services.risk_service import compute_risk_score
from app.utils.norms import compute_infra_gap, resolve_school_level, safe_float
from config import PTR_THRESHOLDS

log = logging.getLogger(__name__)
router = APIRouter(prefix="/auth", tags=["Authentication"])


def _validate_password_value(v: str) -> str:
    if len(v) < 6:
        raise ValueError("Password must be at least 6 characters")
    if len(v.encode("utf-8")) > MAX_BCRYPT_BYTES:
        raise ValueError(f"Password must not exceed {MAX_BCRYPT_BYTES} bytes")
    return v


def _strip_non_empty(v: str, label: str, min_len: int = 1) -> str:
    s = (v or "").strip()
    if len(s) < min_len:
        raise ValueError(f"{label} must be at least {min_len} character(s)")
    return s


# ── Request models
class RegisterRequest(BaseModel):
    username:          str
    password:          str
    full_name:         Optional[str] = None
    school_pseudocode: Optional[str] = None
    role:              Literal["admin", "principal"] = "principal"

    @field_validator("username")
    @classmethod
    def _clean_username(cls, v: str) -> str:
        return _strip_non_empty(v, "Username", 3)

    @field_validator("password")
    @classmethod
    def _check_password(cls, v: str) -> str:
        return _validate_password_value(v)

    @field_validator("full_name", "school_pseudocode")
    @classmethod
    def _strip_opt(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        s = v.strip()
        return s or None


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password:     str

    @field_validator("new_password")
    @classmethod
    def _check_new_pw(cls, v: str) -> str:
        return _validate_password_value(v)


class RegisterPrincipalRequest(BaseModel):
    full_name:         str
    school_pseudocode: str
    username:          str
    password:          str

    @field_validator("full_name")
    @classmethod
    def _clean_full_name(cls, v: str) -> str:
        return _strip_non_empty(v, "Full name", 1)

    @field_validator("school_pseudocode")
    @classmethod
    def _clean_udise(cls, v: str) -> str:
        return _strip_non_empty(v, "School UDISE code", 1)

    @field_validator("username")
    @classmethod
    def _clean_username(cls, v: str) -> str:
        return _strip_non_empty(v, "Username", 3)

    @field_validator("password")
    @classmethod
    def _check_password(cls, v: str) -> str:
        return _validate_password_value(v)


class UpdateUserRequest(BaseModel):
    full_name: Optional[str] = None
    username:  Optional[str] = None

    @field_validator("username")
    @classmethod
    def _clean_username(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        return _strip_non_empty(v, "Username", 3)

    @field_validator("full_name")
    @classmethod
    def _clean_full_name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        s = v.strip()
        return s or None


class SetupAdminRequest(BaseModel):
    full_name: str
    username:  str
    password:  str

    @field_validator("full_name")
    @classmethod
    def _clean_full_name(cls, v: str) -> str:
        return _strip_non_empty(v, "Full name", 1)

    @field_validator("username")
    @classmethod
    def _clean_username(cls, v: str) -> str:
        return _strip_non_empty(v, "Username", 3)

    @field_validator("password")
    @classmethod
    def _check_password(cls, v: str) -> str:
        return _validate_password_value(v)


class UpdateMyProfileRequest(BaseModel):
    full_name:        Optional[str] = None
    username:         Optional[str] = None
    current_password: Optional[str] = None

    @field_validator("username")
    @classmethod
    def _clean_username(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        return _strip_non_empty(v, "Username", 3)

    @field_validator("full_name")
    @classmethod
    def _clean_full_name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        s = v.strip()
        return s or None


class SchoolUpdateRequest(BaseModel):
    school_level:      Optional[Literal["primary", "upper_primary", "secondary", "composite"]] = None
    total_students:    Optional[float] = Field(None, ge=0)
    total_boys:        Optional[float] = Field(None, ge=0)
    total_girls:       Optional[float] = Field(None, ge=0)
    total_tch:         Optional[float] = Field(None, ge=1)
    regular:           Optional[float] = Field(None, ge=0)
    contract:          Optional[float] = Field(None, ge=0)
    classrooms_total:  Optional[float] = Field(None, ge=1)
    classrooms_pucca:  Optional[float] = Field(None, ge=0)
    classrooms_good:   Optional[float] = Field(None, ge=0)
    has_girls_toilet:  Optional[int]   = Field(None, ge=0, le=1)
    has_boys_toilet:   Optional[int]   = Field(None, ge=0, le=1)
    has_ramp:          Optional[int]   = Field(None, ge=0, le=1)
    has_library:       Optional[int]   = Field(None, ge=0, le=1)
    has_playground:    Optional[int]   = Field(None, ge=0, le=1)
    has_electricity:   Optional[int]   = Field(None, ge=0, le=1)
    has_internet:      Optional[int]   = Field(None, ge=0, le=1)
    has_handwash:      Optional[int]   = Field(None, ge=0, le=1)
    has_boundary_wall: Optional[int]   = Field(None, ge=0, le=1)
    has_comp_lab:      Optional[int]   = Field(None, ge=0, le=1)


# ─────────────────────────────────────────────────────────────
# LOGIN
# ─────────────────────────────────────────────────────────────

@router.post("/login")
@limiter.limit("10/minute")
def login(
    request: Request,
    form: OAuth2PasswordRequestForm = Depends(),
    db:   Session = Depends(get_db),
):
    username = (form.username or "").strip()
    user = db.query(User).filter(User.username == username).first()

    if not user or not verify_password(form.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username or password",
        )

    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is deactivated. Contact administrator.",
        )

    user.last_login = datetime.now(timezone.utc)
    db.commit()

    token = create_token({
        "sub":               user.username,
        "role":              user.role,
        "school_pseudocode": user.school_pseudocode,
    })

    return {
        "access_token":      token,
        "token_type":        "bearer",
        "role":              user.role,
        "username":          user.username,
        "full_name":         user.full_name,
        "school_pseudocode": user.school_pseudocode,
    }


# ─────────────────────────────────────────────────────────────
# CURRENT USER PROFILE
# ─────────────────────────────────────────────────────────────

@router.get("/me")
def get_profile(
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    result = {
        "id":                current_user.id,
        "username":          current_user.username,
        "role":              current_user.role,
        "full_name":         current_user.full_name,
        "school_pseudocode": current_user.school_pseudocode,
        "is_active":         current_user.is_active,
        "last_login":        current_user.last_login.isoformat() if current_user.last_login else None,
    }

    if current_user.role == "principal" and current_user.school_pseudocode:
        school = db.query(School).filter(
            School.pseudocode == current_user.school_pseudocode
        ).first()
        if school:
            latest_prop = (
                db.query(Proposal.school_name)
                .filter(Proposal.school_pseudocode == school.pseudocode)
                .order_by(Proposal.submitted_at.desc())
                .first()
            )
            school_name = (
                latest_prop.school_name
                if (latest_prop and latest_prop.school_name)
                else f"School {school.pseudocode}"
            )
            total_students = safe_float(school.total_students, 0.0)
            classrooms_total = max(safe_float(school.classrooms_total, 0.0), 1.0)
            students_per_classroom = round(total_students / classrooms_total, 1)
            level_key, _ = resolve_school_level(school.school_level, total_students)
            ptr_threshold = PTR_THRESHOLDS.get(level_key, 35)
            ptr_val = safe_float(school.ptr, 0.0)

            risk_items = []
            if ptr_val > ptr_threshold:
                risk_items.append({
                    "code": "PTR_BREACH",
                    "severity": "critical" if ptr_val > ptr_threshold * 1.5 else "warning",
                    "title": f"Pupil-Teacher Ratio ({ptr_val:.1f}:1) exceeds norm ({ptr_threshold}:1)",
                    "detail": (
                        f"Current staffing ({int(safe_float(school.total_tch, 0))} teachers for "
                        f"{int(total_students)} students) breaches the Samagra Shiksha norm for {level_key} schools."
                    ),
                    "recommended_intervention": "Staffing / Teacher Allocation",
                })
            if students_per_classroom > 40:
                risk_items.append({
                    "code": "CLASSROOM_OVERCROWDING",
                    "severity": "critical" if students_per_classroom > 55 else "warning",
                    "title": f"Classroom crowding ({students_per_classroom:.1f} students/room > 40)",
                    "detail": (
                        f"Only {int(safe_float(school.classrooms_total, 0))} total classrooms are available for "
                        f"{int(total_students)} enrolled students."
                    ),
                    "recommended_intervention": "New_Classrooms",
                })
            if int(safe_float(school.has_girls_toilet, 0)) == 0:
                risk_items.append({
                    "code": "MISSING_GIRLS_TOILET",
                    "severity": "critical",
                    "title": "Girls Toilet Facility Missing (RTE Act Mandate)",
                    "detail": "Separate functional girls sanitation is a mandatory RTE compliance requirement.",
                    "recommended_intervention": "Sanitation",
                })
            if int(safe_float(school.has_boys_toilet, 0)) == 0:
                risk_items.append({
                    "code": "MISSING_BOYS_TOILET",
                    "severity": "warning",
                    "title": "Boys Toilet Facility Missing",
                    "detail": "Separate functional boys toilet block is missing in UDISE+ baseline.",
                    "recommended_intervention": "Sanitation",
                })
            if int(safe_float(school.has_handwash, 0)) == 0:
                risk_items.append({
                    "code": "MISSING_HANDWASH",
                    "severity": "warning",
                    "title": "Handwash Stations Not Available",
                    "detail": "Dedicated handwashing points near sanitation blocks are absent.",
                    "recommended_intervention": "Sanitation",
                })
            if int(safe_float(school.has_electricity, 0)) == 0:
                risk_items.append({
                    "code": "MISSING_ELECTRICITY",
                    "severity": "critical",
                    "title": "No Grid Electricity Connection",
                    "detail": "School lacks functional electricity required for lighting, ventilation, and ICT labs.",
                    "recommended_intervention": "Repairs",
                })
            if int(safe_float(school.has_ramp, 0)) == 0:
                risk_items.append({
                    "code": "MISSING_RAMP",
                    "severity": "warning",
                    "title": "Barrier-Free Ramp Access Missing",
                    "detail": "Accessible ramp infrastructure for CwSN (Children with Special Needs) is absent.",
                    "recommended_intervention": "Repairs",
                })
            if int(safe_float(school.has_boundary_wall, 0)) == 0:
                risk_items.append({
                    "code": "MISSING_BOUNDARY_WALL",
                    "severity": "warning",
                    "title": "Campus Boundary Wall Missing",
                    "detail": "Perimeter fencing/boundary wall is unverified or absent.",
                    "recommended_intervention": "Repairs",
                })
            if int(safe_float(school.has_internet, 0)) == 0:
                risk_items.append({
                    "code": "MISSING_INTERNET",
                    "severity": "warning",
                    "title": "Broadband / Internet Connectivity Missing",
                    "detail": "Digital connectivity required for smart classrooms and UDISE+ sync is absent.",
                    "recommended_intervention": "Digital",
                })

            result["school"] = {
                "pseudocode":             school.pseudocode,
                "school_name":            school_name,
                "school_level":           school.school_level,
                "total_students":         school.total_students,
                "total_boys":             school.total_boys,
                "total_girls":            school.total_girls,
                "total_tch":              school.total_tch,
                "regular":                school.regular,
                "contract":               school.contract,
                "classrooms_total":       school.classrooms_total,
                "classrooms_pucca":       school.classrooms_pucca,
                "classrooms_good":        school.classrooms_good,
                "students_per_classroom": students_per_classroom,
                "ptr":                    school.ptr,
                "ptr_threshold":          ptr_threshold,
                "risk_score":             school.risk_score,
                "risk_level":             school.risk_level,
                "infrastructure_gap":     school.infrastructure_gap,
                "has_girls_toilet":       school.has_girls_toilet,
                "has_boys_toilet":        school.has_boys_toilet,
                "has_handwash":           school.has_handwash,
                "has_ramp":               school.has_ramp,
                "has_electricity":        school.has_electricity,
                "has_internet":           school.has_internet,
                "has_library":            school.has_library,
                "has_playground":         school.has_playground,
                "has_boundary_wall":      school.has_boundary_wall,
                "has_comp_lab":           school.has_comp_lab,
                "risk_items":             risk_items,
            }

    return result


@router.get("/setup-status")
def get_setup_status(db: Session = Depends(get_db)):
    """Check whether at least one administrator account is already configured."""
    has_admin = db.query(User).filter(User.role == "admin").count() > 0
    return {"has_admin": has_admin}


@router.post("/setup-admin")
@limiter.limit("5/hour")
def setup_initial_admin(
    request: Request,
    req:     SetupAdminRequest,
    db:      Session = Depends(get_db),
):
    """
    One-time initial administrator setup endpoint.
    Disabled automatically as soon as an admin account exists in the database.
    """
    if db.query(User).filter(User.role == "admin").count() > 0:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator account is already configured.",
        )

    if db.query(User).filter(User.username == req.username).first():
        raise HTTPException(status_code=400, detail=f"Username '{req.username}' already exists")

    admin_user = User(
        username=req.username,
        hashed_password=hash_password(req.password),
        role="admin",
        full_name=req.full_name,
        school_pseudocode=None,
        is_active=True,
        last_login=datetime.now(timezone.utc),
    )
    try:
        db.add(admin_user)
        db.commit()
        db.refresh(admin_user)
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=400, detail="Could not create initial administrator account")

    token = create_token({
        "sub":               admin_user.username,
        "role":              admin_user.role,
        "school_pseudocode": admin_user.school_pseudocode,
    })

    return {
        "access_token":      token,
        "token_type":        "bearer",
        "role":              admin_user.role,
        "username":          admin_user.username,
        "full_name":         admin_user.full_name,
        "school_pseudocode": admin_user.school_pseudocode,
    }


@router.put("/me")
def update_my_profile(
    req:          UpdateMyProfileRequest,
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    """
    Update current authenticated user's display name and/or username.
    Changing username requires confirming current_password and returns a refreshed JWT.
    """
    if req.full_name is not None:
        current_user.full_name = req.full_name

    if req.username is not None and req.username != current_user.username:
        if not req.current_password or not verify_password(req.current_password, current_user.hashed_password):
            raise HTTPException(
                status_code=400,
                detail="Current password is required and must be correct to change your username.",
            )
        if db.query(User).filter(User.username == req.username, User.id != current_user.id).first():
            raise HTTPException(status_code=400, detail=f"Username '{req.username}' already exists")
        current_user.username = req.username

    try:
        db.commit()
        db.refresh(current_user)
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=400, detail="Could not update profile")

    token = create_token({
        "sub":               current_user.username,
        "role":              current_user.role,
        "school_pseudocode": current_user.school_pseudocode,
    })

    return {
        "message":           "Profile updated successfully",
        "access_token":      token,
        "token_type":        "bearer",
        "role":              current_user.role,
        "username":          current_user.username,
        "full_name":         current_user.full_name,
        "school_pseudocode": current_user.school_pseudocode,
    }


# ─────────────────────────────────────────────────────────────
# CHANGE PASSWORD
# ─────────────────────────────────────────────────────────────

@router.post("/change-password")
def change_password(
    req:          ChangePasswordRequest,
    current_user: User    = Depends(get_current_user),
    db:           Session = Depends(get_db),
):
    if not verify_password(req.current_password, current_user.hashed_password):
        raise HTTPException(status_code=400, detail="Current password is incorrect")

    current_user.hashed_password = hash_password(req.new_password)
    db.commit()
    return {"message": "Password changed successfully"}


# ─────────────────────────────────────────────────────────────
# ADMIN — REGISTER NEW USER
# ─────────────────────────────────────────────────────────────

@router.post("/register")
def register_user(
    req:   RegisterRequest,
    admin: User    = Depends(require_admin),
    db:    Session = Depends(get_db),
):
    if db.query(User).filter(User.username == req.username).first():
        raise HTTPException(status_code=400, detail=f"Username '{req.username}' already exists")

    if req.role == "principal":
        if not req.school_pseudocode:
            raise HTTPException(
                status_code=400,
                detail="school_pseudocode is required for principal role",
            )
        school = db.query(School).filter(School.pseudocode == req.school_pseudocode).first()
        if not school:
            raise HTTPException(
                status_code=404,
                detail=f"School '{req.school_pseudocode}' not found in database",
            )

    user = User(
        username=req.username,
        hashed_password=hash_password(req.password),
        role=req.role,
        full_name=req.full_name,
        school_pseudocode=req.school_pseudocode if req.role == "principal" else None,
        is_active=True,
    )
    try:
        db.add(user)
        db.commit()
        db.refresh(user)
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=400, detail=f"Username '{req.username}' already exists")

    return {
        "message":           "User created successfully",
        "id":                user.id,
        "username":          user.username,
        "role":              user.role,
        "school_pseudocode": user.school_pseudocode,
    }


# ─────────────────────────────────────────────────────────────
# PRINCIPAL SELF-REGISTRATION
# ─────────────────────────────────────────────────────────────

@router.post("/register-principal")
@limiter.limit("5/hour")
def register_principal(
    request: Request,
    req: RegisterPrincipalRequest,
    db:  Session = Depends(get_db),
):
    """
    Self-service principal registration for an unclaimed school.
    Rejects if an active principal already exists for that school UDISE code.
    """
    if db.query(User).filter(User.username == req.username).first():
        raise HTTPException(status_code=400, detail=f"Username '{req.username}' already exists")

    school = db.query(School).filter(School.pseudocode == req.school_pseudocode).first()
    if not school:
        raise HTTPException(
            status_code=404,
            detail=f"School UDISE '{req.school_pseudocode}' not found in database. Please verify your UDISE code.",
        )

    existing_principal = db.query(User).filter(
        User.school_pseudocode == req.school_pseudocode,
        User.role == "principal",
        User.is_active == True,
    ).first()
    if existing_principal:
        raise HTTPException(
            status_code=409,
            detail=(
                f"An active principal account already exists for school '{req.school_pseudocode}'. "
                f"Contact an administrator to manage access."
            ),
        )

    user = User(
        username=req.username,
        hashed_password=hash_password(req.password),
        role="principal",
        full_name=req.full_name,
        school_pseudocode=req.school_pseudocode,
        is_active=True,
    )
    try:
        db.add(user)
        db.commit()
        db.refresh(user)
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=400, detail="Could not create principal account")

    return {
        "message":           "Principal account created successfully. Your UDISE is now locked.",
        "id":                user.id,
        "username":          user.username,
        "full_name":         user.full_name,
        "school_pseudocode": user.school_pseudocode,
        "role":              "principal",
    }


# ─────────────────────────────────────────────────────────────
# ADMIN — LIST / MANAGE USERS
# ─────────────────────────────────────────────────────────────

@router.get("/users")
def list_users(
    limit:  int  = Query(500, ge=1, le=1000),
    offset: int  = Query(0, ge=0),
    admin:  User = Depends(require_admin),
    db:     Session = Depends(get_db),
):
    users = db.query(User).order_by(User.id.asc()).offset(offset).limit(limit).all()
    return [
        {
            "id":                u.id,
            "username":          u.username,
            "role":              u.role,
            "full_name":         u.full_name,
            "school_pseudocode": u.school_pseudocode,
            "is_active":         u.is_active,
            "last_login":        u.last_login.isoformat() if u.last_login else None,
            "created_at":        u.created_at.isoformat() if u.created_at else None,
        }
        for u in users
    ]


@router.put("/users/{user_id}/toggle")
def toggle_user(
    user_id: int,
    admin:   User    = Depends(require_admin),
    db:      Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    if user.id == admin.id:
        raise HTTPException(status_code=400, detail="Cannot deactivate your own account")

    user.is_active = not user.is_active
    db.commit()

    return {
        "message":   f"User {'activated' if user.is_active else 'deactivated'}",
        "username":  user.username,
        "is_active": user.is_active,
    }


@router.get("/users/{user_id}")
def get_user(
    user_id: int,
    admin:   User    = Depends(require_admin),
    db:      Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    result = {
        "id":                user.id,
        "username":          user.username,
        "role":              user.role,
        "full_name":         user.full_name,
        "school_pseudocode": user.school_pseudocode,
        "is_active":         user.is_active,
        "created_at":        user.created_at.isoformat() if user.created_at else None,
    }

    if user.role == "principal" and user.school_pseudocode:
        school = db.query(School).filter(
            School.pseudocode == user.school_pseudocode
        ).first()
        if school:
            result["school"] = {
                "pseudocode":         school.pseudocode,
                "school_level":       school.school_level,
                "total_students":     school.total_students,
                "total_tch":          school.total_tch,
                "ptr":                school.ptr,
                "risk_score":         school.risk_score,
                "risk_level":         school.risk_level,
                "infrastructure_gap": school.infrastructure_gap,
            }

    return result


@router.get("/users/udise/{udise}")
def get_principal_by_udise(
    udise: str,
    admin: User    = Depends(require_admin),
    db:    Session = Depends(get_db),
):
    clean_udise = udise.strip()
    user = db.query(User).filter(
        User.school_pseudocode == clean_udise,
        User.role == "principal",
    ).first()

    if not user:
        raise HTTPException(status_code=404, detail=f"Principal with UDISE '{clean_udise}' not found")

    result = {
        "id":                user.id,
        "username":          user.username,
        "role":              user.role,
        "full_name":         user.full_name,
        "school_pseudocode": user.school_pseudocode,
        "is_active":         user.is_active,
        "created_at":        user.created_at.isoformat() if user.created_at else None,
    }

    school = db.query(School).filter(School.pseudocode == clean_udise).first()
    if school:
        result["school"] = {
            "pseudocode":         school.pseudocode,
            "school_level":       school.school_level,
            "total_students":     school.total_students,
            "total_tch":          school.total_tch,
            "ptr":                school.ptr,
            "risk_score":         school.risk_score,
            "risk_level":         school.risk_level,
            "infrastructure_gap": school.infrastructure_gap,
        }

    return result


@router.put("/users/{user_id}")
def update_user(
    user_id: int,
    req:     UpdateUserRequest,
    admin:   User    = Depends(require_admin),
    db:      Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    if req.full_name is not None:
        user.full_name = req.full_name

    if req.username is not None and req.username != user.username:
        if db.query(User).filter(User.username == req.username).first():
            raise HTTPException(status_code=400, detail=f"Username '{req.username}' already exists")
        user.username = req.username

    db.commit()
    db.refresh(user)

    return {
        "message":   "User updated successfully",
        "id":        user.id,
        "username":  user.username,
        "full_name": user.full_name,
    }


@router.delete("/users/{user_id}")
def delete_user(
    user_id: int,
    admin:   User    = Depends(require_admin),
    db:      Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    if user.id == admin.id:
        raise HTTPException(status_code=400, detail="Cannot delete your own account")

    username = user.username
    db.delete(user)
    db.commit()

    return {"message": f"User '{username}' deleted successfully"}


# ─────────────────────────────────────────────────────────────
# SCHOOL MANAGEMENT ENDPOINTS
# ─────────────────────────────────────────────────────────────

@router.get("/schools")
def list_schools(
    limit:  int  = Query(100, ge=1, le=500),
    offset: int  = Query(0, ge=0),
    admin:  User = Depends(require_admin),
    db:     Session = Depends(get_db),
):
    schools = db.query(School).order_by(School.id.asc()).offset(offset).limit(limit).all()
    return [
        {
            "pseudocode":         s.pseudocode,
            "school_level":       s.school_level,
            "total_students":     s.total_students,
            "total_tch":          s.total_tch,
            "ptr":                s.ptr,
            "risk_score":         s.risk_score,
            "risk_level":         s.risk_level,
            "infrastructure_gap": s.infrastructure_gap,
        }
        for s in schools
    ]


@router.get("/schools/{pseudocode}")
def get_school(
    pseudocode: str,
    admin:      User    = Depends(require_admin),
    db:         Session = Depends(get_db),
):
    school = db.query(School).filter(School.pseudocode == pseudocode).first()
    if not school:
        raise HTTPException(status_code=404, detail=f"School with UDISE '{pseudocode}' not found")

    return {
        "pseudocode":         school.pseudocode,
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
        "risk_score":         school.risk_score,
        "risk_level":         school.risk_level,
        "infrastructure_gap": school.infrastructure_gap,
    }


@router.put("/schools/{pseudocode}")
def update_school(
    pseudocode: str,
    req:        SchoolUpdateRequest,
    admin:      User    = Depends(require_admin),
    db:         Session = Depends(get_db),
):
    school = db.query(School).filter(School.pseudocode == pseudocode).first()
    if not school:
        raise HTTPException(status_code=404, detail=f"School with UDISE '{pseudocode}' not found")

    for field, value in req.model_dump(exclude_unset=True).items():
        if value is not None:
            setattr(school, field, value)

    # Recompute derived school metrics so analytics stay consistent
    school_dict = {
        "pseudocode":        school.pseudocode,
        "school_level":      school.school_level,
        "total_students":    safe_float(school.total_students, 0.0),
        "total_tch":         max(safe_float(school.total_tch, 1.0), 1.0),
        "classrooms_total":  max(safe_float(school.classrooms_total, 1.0), 1.0),
        "classrooms_good":   safe_float(school.classrooms_good, 0.0),
        "has_girls_toilet":  school.has_girls_toilet,
        "has_boys_toilet":   school.has_boys_toilet,
        "has_ramp":          school.has_ramp,
        "has_library":       school.has_library,
        "has_electricity":   school.has_electricity,
        "has_internet":      school.has_internet,
        "has_handwash":      school.has_handwash,
        "has_boundary_wall": school.has_boundary_wall,
    }
    _, _ = resolve_school_level(school.school_level, school_dict["total_students"])
    school.ptr = round(school_dict["total_students"] / school_dict["total_tch"], 2)
    school.infrastructure_gap = float(compute_infra_gap(school_dict))
    school_dict["infrastructure_gap"] = school.infrastructure_gap
    risk = compute_risk_score(school_dict, {"intervention_type": "New_Classrooms"})
    school.risk_score = risk["risk_score"]
    school.risk_level = risk["risk_level"]

    db.commit()
    db.refresh(school)

    return {
        "message":            "School updated successfully",
        "pseudocode":         school.pseudocode,
        "school_level":       school.school_level,
        "total_students":     school.total_students,
        "total_tch":          school.total_tch,
        "classrooms_total":   school.classrooms_total,
        "ptr":                school.ptr,
        "infrastructure_gap": school.infrastructure_gap,
        "risk_score":         school.risk_score,
        "risk_level":         school.risk_level,
    }
