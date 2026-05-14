from __future__ import annotations

from pathlib import Path
from typing import Any, Dict

from backend.app.services.size_predictor import to_legacy_prediction

ROOT_DIR = Path(__file__).resolve().parent
MODEL_PATH = ROOT_DIR / "ml_artifacts" / "size_model.joblib"


def predict(payload: Dict[str, Any]) -> Dict[str, Any]:
    normalized_payload = {
        "gender": payload.get("gender", "Unisex"),
        "category": payload.get("category", "Running"),
        "fit_preference": payload.get("fit_preference", payload.get("preferredFit", "Regular")),
        "foot_length_cm": payload.get("foot_length_cm", payload.get("footLengthCm")),
        "foot_width_cm": payload.get("foot_width_cm", payload.get("footWidthCm")),
        "extra_cm": payload.get("extra_cm", payload.get("extraCm", 1.5)),
    }
    return to_legacy_prediction(normalized_payload, model_path=MODEL_PATH)

