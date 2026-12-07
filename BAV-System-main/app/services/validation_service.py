"""
app/services/validation_service.py
───────────────────────────────────
Always uses the feature list that the model was TRAINED on (feature_names.joblib)
and keeps ML inference, rule checks, confidence calibration, and explanations aligned.
"""
import logging
import sys
from pathlib import Path
import joblib
import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from config import MODEL_ANOMALY, MODEL_FEATURES, MODEL_LABEL_ENC, MODEL_VALIDATOR
from app.services.ai_service import explain_decision, generate_rule_based_explanation
from app.utils.feature_builder import build_features_from_row
from app.utils.rule_engine import validate as rule_validate

log = logging.getLogger(__name__)
_clf = _iso = _le = None
_model_feature_cols = None


def reset_models() -> None:
    """Invalidate cached validation models so updated/rolled-back artifacts reload."""
    global _clf, _iso, _le, _model_feature_cols
    _clf = None
    _iso = None
    _le = None
    _model_feature_cols = None


def _load_models():
    global _clf, _iso, _le, _model_feature_cols
    if _clf is None:
        if not MODEL_VALIDATOR.exists():
            raise RuntimeError(
                f"Model not found: {MODEL_VALIDATOR}\n"
                f"Run: python app/models/train.py"
            )
        _clf = joblib.load(MODEL_VALIDATOR)
        _iso = joblib.load(MODEL_ANOMALY)
        _le  = joblib.load(MODEL_LABEL_ENC)

        if MODEL_FEATURES.exists():
            _model_feature_cols = joblib.load(MODEL_FEATURES)
            log.info(f"Model expects {len(_model_feature_cols)} features: {_model_feature_cols}")
        else:
            n = getattr(_clf, "n_features_in_", 26)
            from app.utils.feature_builder import FEATURE_COLUMNS
            _model_feature_cols = FEATURE_COLUMNS[:n]
            log.warning(
                f"feature_names.joblib not found — using first {n} features. "
                f"Re-run: python app/models/train.py"
            )
        log.info("Validation models loaded")


def _build_model_input(combined: dict) -> pd.DataFrame:
    """Build feature DataFrame using EXACTLY the features the model was trained on."""
    features = build_features_from_row(combined)
    row = {col: features.get(col, 0.0) for col in _model_feature_cols}
    return pd.DataFrame([row], columns=_model_feature_cols)


def validate_proposal(school: dict, proposal: dict, include_ai: bool = True) -> dict:
    _load_models()

    # Step 1: Rule engine
    rule_result = rule_validate(school, proposal)

    # Step 2: Build feature vector matching model's training features
    combined = {}
    for d in [school, proposal]:
        for k, v in d.items():
            if isinstance(v, (int, float, bool, str)) or v is None:
                combined[k] = v
    combined["dynamic_fields"] = proposal.get("dynamic_fields", {}) or {}

    X = _build_model_input(combined)

    # Step 3: ML classifier
    ml_pred_encoded = _clf.predict(X)[0]
    ml_pred_label   = _le.inverse_transform([ml_pred_encoded])[0]
    ml_probas       = _clf.predict_proba(X)[0]
    proba_dict      = {cls: round(float(p), 4) for cls, p in zip(_le.classes_, ml_probas)}

    # Step 4: Anomaly detection
    anomaly_pred  = _iso.predict(X)[0]
    anomaly_score = float(_iso.decision_function(X)[0])
    is_anomaly    = bool(anomaly_pred == -1)

    intervention = proposal.get("intervention_type", "New_Classrooms")

    # Step 5: Merge verdict
    final_verdict = _merge_verdict(
        rule_result.verdict,
        ml_pred_label,
        ml_probas,
        _le.classes_,
        is_anomaly,
        rule_result.violations,
        intervention_type=intervention,
    )

    # Step 6: Feature importances (top 5)
    feature_importances = _get_top_features()

    # Step 7: Calibrate confidence BEFORE generating explanation
    boosted_confidence = _boost_confidence(
        final_verdict=final_verdict,
        ml_probas=ml_probas,
        classes=_le.classes_,
        rule_verdict=rule_result.verdict,
        ml_verdict=ml_pred_label,
        violations=rule_result.violations,
        is_anomaly=is_anomaly,
    )

    # Step 8: AI / rule-based explanation
    violations_list = rule_result.to_dict()["violations"]
    ai_explanation = generate_rule_based_explanation(
        final_verdict,
        boosted_confidence,
        violations_list,
        school,
        proposal,
        is_anomaly=is_anomaly,
    )
    if include_ai:
        try:
            ai_resp = explain_decision(
                final_verdict, boosted_confidence, violations_list, school, proposal
            )
            if ai_resp and not ai_resp.startswith("AI service"):
                ai_explanation = ai_resp
        except Exception as e:
            log.warning(f"AI explanation failed: {e}")

    return {
        "verdict":             final_verdict,
        "confidence":          round(boosted_confidence, 4),
        "ml_prediction":       ml_pred_label,
        "ml_probabilities":    proba_dict,
        "rule_verdict":        rule_result.verdict,
        "is_anomaly":          is_anomaly,
        "anomaly_detected":    is_anomaly,
        "anomaly_score":       round(anomaly_score, 4),
        "violations":          violations_list,
        "score_penalty":       rule_result.score_penalty,
        "checks_run":          rule_result.checks_run,
        "ai_explanation":      ai_explanation,
        "feature_importances": feature_importances,
    }


def _merge_verdict(
    rule_verdict,
    ml_verdict,
    ml_probas,
    classes,
    is_anomaly,
    violations,
    intervention_type: str = "",
) -> str:
    reject_idx = list(classes).index("Reject") if "Reject" in classes else -1
    flag_idx   = list(classes).index("Flag")   if "Flag"   in classes else -1

    reject_prob = float(ml_probas[reject_idx]) if reject_idx >= 0 else 0.0
    flag_prob   = float(ml_probas[flag_idx])   if flag_idx   >= 0 else 0.0

    def get_sev(v):
        if hasattr(v, "severity"):
            return v.severity
        if isinstance(v, dict):
            return v.get("severity", "")
        return ""

    has_critical   = any(get_sev(v) == "critical"   for v in violations)
    has_warnings   = any(get_sev(v) == "warning"    for v in violations)
    has_supporting = any(get_sev(v) == "supporting" for v in violations)
    has_violations = has_critical or has_warnings

    # Rule engine is authoritative for Reject
    if rule_verdict == "Reject":
        return "Reject"
    if reject_prob > 0.75 and has_violations:
        return "Reject"
    if rule_verdict == "Flag":
        return "Flag"
    if is_anomaly:
        return "Flag"

    # Remedial interventions (or proposals with supporting evidence & zero rule violations)
    # should not be overridden to Flag solely by baseline school-level ML flags.
    if rule_verdict == "Accept" and not has_violations:
        if has_supporting or intervention_type in ("Sanitation", "Repairs", "Lab", "Digital"):
            return "Accept"

    if ml_verdict == "Flag" and flag_prob > 0.4:
        return "Flag"
    if reject_prob > 0.5 and has_violations:
        return "Flag"
    return "Accept"


def _boost_confidence(
    final_verdict: str,
    ml_probas,
    classes,
    rule_verdict: str,
    ml_verdict: str,
    violations: list,
    is_anomaly: bool = False,
) -> float:
    """
    Calibrate confidence anchored to the final verdict rather than an unrelated ML class.
    """
    def get_sev(v):
        if hasattr(v, "severity"):
            return v.severity
        if isinstance(v, dict):
            return v.get("severity", "")
        return ""

    critical_count   = sum(1 for v in violations if get_sev(v) == "critical")
    warning_count    = sum(1 for v in violations if get_sev(v) == "warning")
    supporting_count = sum(1 for v in violations if get_sev(v) == "supporting")

    class_list = list(classes)
    verdict_prob = (
        float(ml_probas[class_list.index(final_verdict)])
        if final_verdict in class_list
        else float(np.max(ml_probas))
    )

    # Rule-driven Rejects have deterministic policy certainty
    if final_verdict == "Reject" and rule_verdict == "Reject":
        base = max(verdict_prob, 0.85)
        conf = base + min(critical_count, 3) * 0.04
        return round(min(max(conf, 0.50), 0.97), 4)

    # Anomaly-driven Flag
    if final_verdict == "Flag" and is_anomaly and rule_verdict != "Flag":
        conf = max(verdict_prob, 0.72)
        return round(min(max(conf, 0.50), 0.95), 4)

    # Clean remedial Accept (rules passed with supporting evidence)
    if final_verdict == "Accept" and rule_verdict == "Accept" and not is_anomaly:
        if ml_verdict == "Accept":
            conf = verdict_prob + 0.08 + (0.04 if supporting_count > 0 else 0.0)
        elif supporting_count > 0:
            conf = max(verdict_prob, 0.76) + 0.04
        else:
            conf = max(verdict_prob, 0.68)
        return round(min(max(conf, 0.55), 0.97), 4)

    conf = verdict_prob
    if rule_verdict == ml_verdict:
        conf += 0.12
    else:
        conf -= 0.05

    if warning_count >= 2:
        conf += 0.06
    elif warning_count == 1:
        conf += 0.03

    return round(min(max(conf, 0.50), 0.97), 4)


def _get_top_features() -> dict:
    try:
        importances = _clf.feature_importances_
        top_idx = np.argsort(importances)[::-1][:5]
        return {
            _model_feature_cols[i]: round(float(importances[i]), 4)
            for i in top_idx
            if i < len(_model_feature_cols)
        }
    except Exception as e:
        log.warning(f"_get_top_features failed: {e}")
        return {}
