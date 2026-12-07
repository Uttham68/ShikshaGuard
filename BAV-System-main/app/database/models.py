"""
app/database/models.py
───────────────────────
SQLAlchemy ORM table definitions.
Four tables: School, Proposal, ValidationResult, User
"""

from datetime import datetime, timezone
from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
)
from sqlalchemy.orm import declarative_base, relationship

Base = declarative_base()


def _utc_now():
    return datetime.now(timezone.utc)


class School(Base):
    """UDISE+ baseline data per school. Populated from final_dataset.csv."""
    __tablename__ = "schools"

    id                 = Column(Integer, primary_key=True, autoincrement=True)
    pseudocode         = Column(String(20), unique=True, nullable=False, index=True)
    school_level       = Column(String(20), default="primary")
    total_students     = Column(Float, default=0)
    total_boys         = Column(Float, default=0)
    total_girls        = Column(Float, default=0)
    total_tch          = Column(Float, default=0)
    regular            = Column(Float, default=0)
    contract           = Column(Float, default=0)
    classrooms_total   = Column(Float, default=0)
    classrooms_pucca   = Column(Float, default=0)
    classrooms_good    = Column(Float, default=0)
    has_girls_toilet   = Column(Integer, default=0)
    has_boys_toilet    = Column(Integer, default=0)
    has_ramp           = Column(Integer, default=0)
    has_library        = Column(Integer, default=0)
    has_playground     = Column(Integer, default=0)
    has_electricity    = Column(Integer, default=0)
    has_internet       = Column(Integer, default=0)
    has_handwash       = Column(Integer, default=0)
    has_boundary_wall  = Column(Integer, default=0)
    has_comp_lab       = Column(Integer, default=0)
    ptr                = Column(Float, default=0)
    infrastructure_gap = Column(Float, default=0)
    risk_score         = Column(Float, default=0)
    risk_level         = Column(String(10), default="Low")

    __table_args__ = (
        Index("ix_schools_risk_level", "risk_level"),
        Index("ix_schools_level_risk", "school_level", "risk_score"),
    )
    created_at = Column(DateTime, default=_utc_now)

    proposals = relationship("Proposal", back_populates="school")


class Proposal(Base):
    """A school infrastructure funding proposal submitted by a principal."""
    __tablename__ = "proposals"

    id                      = Column(Integer, primary_key=True, autoincrement=True)
    school_pseudocode       = Column(String(20), ForeignKey("schools.pseudocode"), nullable=False)
    principal_name          = Column(String(200), nullable=False)
    school_name             = Column(String(300), nullable=False)
    intervention_type       = Column(String(50), nullable=False)
    classrooms_requested    = Column(Integer, default=0)
    funding_requested       = Column(Float, nullable=False)
    funding_recurring       = Column(Float, default=0)
    funding_nonrecurring    = Column(Float, default=0)
    project_start_date      = Column(String(20), nullable=True)
    project_end_date        = Column(String(20), nullable=True)
    udise_data_verified     = Column(Boolean, default=False)
    smc_resolution_attached = Column(Boolean, default=True)
    previous_grant_utilized = Column(Boolean, nullable=True)
    proposal_letter         = Column(Text, nullable=True)
    ai_summary              = Column(Text, nullable=True)
    dynamic_fields          = Column(JSON, nullable=True)
    status                  = Column(String(20), default="Pending", index=True)
    admin_note              = Column(Text, nullable=True)
    decided_at              = Column(DateTime, nullable=True)

    __table_args__ = (
        Index("ix_proposals_school_type", "school_pseudocode", "intervention_type"),
        Index("ix_proposals_submitted", "submitted_at"),
    )
    submitted_at = Column(DateTime, default=_utc_now)

    school = relationship("School", back_populates="proposals")
    result = relationship(
        "ValidationResult",
        back_populates="proposal",
        uselist=False,
        cascade="all, delete-orphan",
    )


class ValidationResult(Base):
    """ML + rule engine output for a proposal."""
    __tablename__ = "validation_results"

    id                  = Column(Integer, primary_key=True, autoincrement=True)
    proposal_id         = Column(
        Integer,
        ForeignKey("proposals.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    verdict             = Column(String(20), nullable=False)
    confidence          = Column(Float, default=0)
    risk_score          = Column(Float, default=0)
    urgency_score       = Column(Float, default=0)
    risk_level          = Column(String(10), default="Low")
    is_anomaly          = Column(Boolean, default=False)
    anomaly_score       = Column(Float, default=0)
    rule_violations     = Column(JSON, default=list)
    ai_explanation      = Column(Text, nullable=True)
    feature_importances = Column(JSON, default=dict)
    score_breakdown     = Column(JSON, default=dict)
    validated_at        = Column(DateTime, default=_utc_now)

    proposal = relationship("Proposal", back_populates="result")


class User(Base):
    """Authentication user — Admin or Principal."""
    __tablename__ = "users"

    id                = Column(Integer, primary_key=True, autoincrement=True)
    username          = Column(String(100), unique=True, nullable=False, index=True)
    hashed_password   = Column(String(255), nullable=False)
    role              = Column(String(20), nullable=False)
    full_name         = Column(String(200), nullable=True)
    school_pseudocode = Column(
        String(20),
        ForeignKey("schools.pseudocode", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    is_active         = Column(Boolean, default=True)
    last_login        = Column(DateTime, nullable=True)
    created_at        = Column(DateTime, default=_utc_now)
