"""
app/database/db.py
───────────────────
SQLite / SQLAlchemy setup, session management, and school/user seeding.
"""

import logging
import sys
from contextlib import contextmanager
from pathlib import Path

import pandas as pd
from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import sessionmaker

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from config import DATABASE_URL, FINAL_DATASET
from app.database.models import Base, School

log = logging.getLogger(__name__)

_is_sqlite = DATABASE_URL.startswith("sqlite")
_engine_kwargs = (
    {"connect_args": {"check_same_thread": False}}
    if _is_sqlite
    else {"pool_pre_ping": True, "pool_recycle": 300}
)
engine = create_engine(
    DATABASE_URL,
    echo=False,
    **_engine_kwargs,
)

if _is_sqlite:
    @event.listens_for(engine, "connect")
    def _set_sqlite_pragma(dbapi_conn, _connection_record):
        cursor = dbapi_conn.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def init_db() -> None:
    """Create all tables and apply idempotent schema migrations. Safe to call repeatedly."""
    Base.metadata.create_all(bind=engine)

    bool_default = "BOOLEAN DEFAULT 1" if _is_sqlite else "BOOLEAN DEFAULT TRUE"
    dt_type = "DATETIME" if _is_sqlite else "TIMESTAMP"

    with engine.begin() as conn:
        cols = {c["name"] for c in inspect(conn).get_columns("proposals")}
        if "smc_resolution_attached" not in cols:
            conn.execute(text(f"ALTER TABLE proposals ADD COLUMN smc_resolution_attached {bool_default}"))
        if "previous_grant_utilized" not in cols:
            conn.execute(text("ALTER TABLE proposals ADD COLUMN previous_grant_utilized BOOLEAN"))
        if "admin_note" not in cols:
            conn.execute(text("ALTER TABLE proposals ADD COLUMN admin_note TEXT"))
        if "decided_at" not in cols:
            conn.execute(text(f"ALTER TABLE proposals ADD COLUMN decided_at {dt_type}"))

        # Deduplicate historical validation_results rows, keeping only the latest per proposal_id
        conn.execute(
            text(
                "DELETE FROM validation_results "
                "WHERE id NOT IN ("
                "  SELECT MAX(id) FROM validation_results GROUP BY proposal_id"
                ")"
            )
        )
    log.info("Database tables initialised")


@contextmanager
def get_db_context():
    """Use in non-FastAPI code (scripts, tests)."""
    db = SessionLocal()
    try:
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def get_db():
    """FastAPI dependency — yields a DB session per request with rollback safety."""
    db = SessionLocal()
    try:
        yield db
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


# ─────────────────────────────────────────────────────────────
# SEED SCHOOLS FROM CSV
# ─────────────────────────────────────────────────────────────

SCHOOL_COLUMNS = [
    "pseudocode", "school_level", "total_students", "total_boys", "total_girls",
    "total_tch", "regular", "contract", "classrooms_total", "classrooms_pucca",
    "classrooms_good", "has_girls_toilet", "has_boys_toilet", "has_ramp",
    "has_library", "has_playground", "has_electricity", "has_internet",
    "has_handwash", "has_boundary_wall", "has_comp_lab", "ptr",
    "infrastructure_gap", "risk_score", "risk_level",
]


def seed_schools(force: bool = False) -> int:
    """
    Load schools from final_dataset.csv into the DB via upsert.
    Skips if already seeded (unless force=True).
    Returns number of schools inserted/updated.
    """
    if not FINAL_DATASET.exists():
        raise FileNotFoundError(
            "Run pipeline first: python app/data/pipeline.py"
        )

    with get_db_context() as db:
        existing_count = db.query(School).count()
        if existing_count > 0 and not force:
            log.info(f"Schools already seeded ({existing_count} records). Skipping.")
            return 0

        df = pd.read_csv(FINAL_DATASET)
        available = [c for c in SCHOOL_COLUMNS if c in df.columns]
        df = df[available].copy()
        df["pseudocode"] = df["pseudocode"].astype(str).str.strip()
        df = df.drop_duplicates(subset=["pseudocode"], keep="last")

        for col in df.columns:
            if pd.api.types.is_numeric_dtype(df[col]):
                df[col] = df[col].fillna(0)
            else:
                df[col] = df[col].fillna("unknown")

        existing_map = {s.pseudocode: s for s in db.query(School).all()}
        to_insert = []
        updated = 0

        for _, row in df.iterrows():
            data = {
                k: (row[k].item() if hasattr(row[k], "item") else row[k])
                for k in available
            }
            code = data["pseudocode"]
            if code in existing_map:
                obj = existing_map[code]
                for k, v in data.items():
                    if k != "pseudocode":
                        setattr(obj, k, v)
                updated += 1
            else:
                to_insert.append(School(**data))

        if to_insert:
            db.bulk_save_objects(to_insert)

        log.info(f"Seeded schools: {len(to_insert)} inserted, {updated} updated")
        return len(to_insert) + updated


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    init_db()
    n = seed_schools(force=True)
    print(f"Done. {n} schools processed in database.")


def seed_users(force: bool = False) -> None:
    """
    Seed default admin from environment config.
    Safe to call multiple times — skips if already seeded.
    """
    from app.api.auth import hash_password
    from app.database.models import User
    from config import DEFAULT_ADMIN_PASSWORD, DEFAULT_ADMIN_USERNAME

    with get_db_context() as db:
        if db.query(User).count() > 0 and not force:
            log.info("Users already seeded. Skipping.")
            return

        if force:
            db.query(User).delete()

        if DEFAULT_ADMIN_PASSWORD:
            admin = User(
                username=DEFAULT_ADMIN_USERNAME,
                hashed_password=hash_password(DEFAULT_ADMIN_PASSWORD),
                role="admin",
                full_name="System Administrator",
                school_pseudocode=None,
                is_active=True,
            )
            db.add(admin)
            log.info(f"Seeded admin user: {DEFAULT_ADMIN_USERNAME}")
        else:
            log.warning(
                "DEFAULT_ADMIN_PASSWORD not set in environment. "
                "No admin user seeded. Set it in .env to create the initial admin."
            )
