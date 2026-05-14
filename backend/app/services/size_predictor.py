from __future__ import annotations

import math
import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict

import joblib
import numpy as np
import pandas as pd

from backend.app.services.dataset_loader import MODEL_FEATURES, TARGET_COLUMNS

PROJECT_ROOT = Path(__file__).resolve().parents[3]
# AI FEATURE: Size Recommendation Model - saved model file
# VIVA-SHOW: Runtime ML artifact. This is the saved scikit-learn pipeline FastAPI loads for predictions.
# This is the trained AI artifact used at runtime. It contains the preprocessing pipeline,
# the selected regressor, model version, training references, and valid size triplets.
# Search: current AI model artifact - saved scikit-learn pipeline loaded for predictions.
DEFAULT_MODEL_ARTIFACT_PATH = PROJECT_ROOT / "ml_artifacts" / "size_model.joblib"


# Search: loaded AI model wrapper - keeps the artifact, pipeline, and model version together.
@dataclass
class LoadedModel:
    artifact: dict[str, Any]
    model_path: Path

    @property
    def version(self) -> str:
        return str(self.artifact.get("model_version", "unknown"))

    @property
    def pipeline(self):
        return self.artifact["pipeline"]


def _normalize_text(value: object, fallback: str) -> str:
    text = str(value or "").strip()
    return text.title() if text else fallback


# Search: model artifact path resolver - supports env override or default ml_artifacts file.
def _resolve_artifact_path(model_path: str | Path | None = None) -> Path:
    if model_path:
        return Path(model_path).expanduser().resolve()
    env_path = str(os.getenv("SIZE_MODEL_ARTIFACT_PATH", "")).strip()
    if env_path:
        return Path(env_path).expanduser().resolve()
    return DEFAULT_MODEL_ARTIFACT_PATH


# Search: AI model load - reads the joblib artifact and caches it for repeated API calls.
@lru_cache(maxsize=8)
def _load_model_cached(path_key: str) -> LoadedModel:
    # VIVA-SHOW: The trained model is loaded from disk here and cached for fast repeated API calls.
    path = Path(path_key)
    if not path.exists():
        raise FileNotFoundError(
            f"Model artifact not found at {path}. Train it with "
            "`python backend/ml/train_size_model.py`."
        )

    artifact = joblib.load(path)
    if "pipeline" not in artifact:
        raise ValueError(f"Invalid model artifact at {path}. Missing `pipeline`.")
    return LoadedModel(artifact=artifact, model_path=path)


def load_model(model_path: str | Path | None = None) -> LoadedModel:
    path = _resolve_artifact_path(model_path)
    return _load_model_cached(str(path))


def clear_model_cache() -> None:
    _load_model_cached.cache_clear()


# Search: model input builder - converts request payload into the exact feature row used by training.
def _to_model_row(payload: dict[str, Any]) -> dict[str, Any]:
    # AI FEATURE: model inputs
    # The API request is converted into the same seven features used during training:
    # gender, category, fit preference, length, width, extra allowance, and effective length.
    foot_length = float(payload["foot_length_cm"])
    foot_width = float(payload["foot_width_cm"])
    extra_cm = float(payload.get("extra_cm", 1.5))

    return {
        "gender": _normalize_text(payload.get("gender"), "Unisex"),
        "category": _normalize_text(payload.get("category"), "Running"),
        "fit_preference": _normalize_text(payload.get("fit_preference"), "Regular"),
        "foot_length_cm": foot_length,
        "foot_width_cm": foot_width,
        "extra_cm": extra_cm,
        "effective_length_cm": foot_length + extra_cm,
    }


# Search: canonical size snapping - maps raw numeric model output to known UK/EU/US size triplets.
def _nearest_canonical_triplet(
    raw_prediction: np.ndarray,
    canonical_triplets: list[dict[str, Any]],
) -> tuple[dict[str, float], float, float]:
    if not canonical_triplets:
        fallback = {
            "target_UK_size": float(raw_prediction[0]),
            "target_EU_size": float(raw_prediction[1]),
            "target_US_size": float(raw_prediction[2]),
        }
        return fallback, 0.0, 1.0

    weighted_distances = []
    for row in canonical_triplets:
        uk = float(row["target_UK_size"])
        eu = float(row["target_EU_size"])
        us = float(row["target_US_size"])
        distance = math.sqrt(
            ((raw_prediction[0] - uk) ** 2) * 1.6
            + ((raw_prediction[1] - eu) ** 2) * 0.8
            + ((raw_prediction[2] - us) ** 2) * 1.2
        )
        weighted_distances.append((distance, {"target_UK_size": uk, "target_EU_size": eu, "target_US_size": us}))

    weighted_distances.sort(key=lambda item: item[0])
    nearest_distance = float(weighted_distances[0][0])
    second_distance = float(weighted_distances[1][0]) if len(weighted_distances) > 1 else nearest_distance + 1.0
    margin = max(0.0, min(1.0, (second_distance - nearest_distance) / max(second_distance, 1e-6)))
    return weighted_distances[0][1], nearest_distance, margin


# Search: confidence calculation - estimates how reliable the recommended size is.
def _confidence_from_reference(
    row: dict[str, Any],
    recommended_uk: float,
    raw_nearest_distance: float,
    margin: float,
    references: list[dict[str, Any]],
) -> tuple[float, dict[str, float]]:
    if not references:
        baseline = max(0.35, 0.95 - raw_nearest_distance * 0.2)
        return float(min(0.99, baseline)), {"density_score": 0.5, "margin_score": margin, "triplet_score": 0.5}

    gender = row["gender"].lower()
    category = row["category"].lower()
    fit_preference = row["fit_preference"].lower()
    target_effective = float(row["effective_length_cm"])
    target_width = float(row["foot_width_cm"])

    filtered = [
        item
        for item in references
        if str(item.get("gender", "")).lower() == gender
        and str(item.get("category", "")).lower() == category
        and str(item.get("fit_preference", "")).lower() == fit_preference
    ]
    pool = filtered if filtered else references

    scored = []
    for item in pool:
        length = float(item.get("effective_length_cm", 0.0))
        width = float(item.get("foot_width_cm", 0.0))
        distance = math.sqrt((target_effective - length) ** 2 + ((target_width - width) ** 2) * 1.25)
        scored.append((distance, float(item.get("target_UK_size", recommended_uk))))

    scored.sort(key=lambda entry: entry[0])
    nearest = scored[:25] if len(scored) > 25 else scored

    nearest_distances = [item[0] for item in nearest]
    median_distance = float(np.median(nearest_distances)) if nearest_distances else 2.5
    density_score = math.exp(-median_distance / 1.9)

    neighbor_sizes = [item[1] for item in nearest]
    if neighbor_sizes:
        nearest_size_distance = float(np.mean([abs(size - recommended_uk) for size in neighbor_sizes]))
    else:
        nearest_size_distance = 1.0
    stability_score = math.exp(-nearest_size_distance / 1.1)
    triplet_score = math.exp(-raw_nearest_distance / 1.25)

    confidence = 0.14 + (0.46 * triplet_score) + (0.25 * density_score) + (0.15 * stability_score) + (0.12 * margin)
    confidence = float(min(0.99, max(0.30, confidence)))

    return confidence, {
        "density_score": float(density_score),
        "stability_score": float(stability_score),
        "triplet_score": float(triplet_score),
        "margin_score": float(margin),
    }


def _size_band(recommended_uk: float, references: list[dict[str, Any]], row: dict[str, Any]) -> dict[str, float]:
    if not references:
        return {
            "min_uk": float(round((recommended_uk - 0.5) * 2) / 2),
            "max_uk": float(round((recommended_uk + 0.5) * 2) / 2),
        }

    target_effective = float(row["effective_length_cm"])
    target_width = float(row["foot_width_cm"])

    scored = []
    for item in references:
        distance = math.sqrt(
            (target_effective - float(item.get("effective_length_cm", 0.0))) ** 2
            + ((target_width - float(item.get("foot_width_cm", 0.0))) ** 2) * 1.25
        )
        scored.append((distance, float(item.get("target_UK_size", recommended_uk))))
    scored.sort(key=lambda entry: entry[0])
    nearest_sizes = [size for _, size in scored[:30]]

    if not nearest_sizes:
        return {
            "min_uk": float(round((recommended_uk - 0.5) * 2) / 2),
            "max_uk": float(round((recommended_uk + 0.5) * 2) / 2),
        }

    min_uk = float(np.quantile(nearest_sizes, 0.2))
    max_uk = float(np.quantile(nearest_sizes, 0.8))
    min_uk = float(round(min_uk * 2) / 2)
    max_uk = float(round(max_uk * 2) / 2)
    if max_uk < min_uk:
        min_uk, max_uk = max_uk, min_uk
    if abs(max_uk - min_uk) < 0.5:
        min_uk = float(round((recommended_uk - 0.5) * 2) / 2)
        max_uk = float(round((recommended_uk + 0.5) * 2) / 2)
    return {"min_uk": min_uk, "max_uk": max_uk}


def _round_size(value: float, step: float) -> float:
    return float(round(value / step) * step)


# Search: AI model inference - main function that predicts UK/EU/US size and confidence.
def predict_size_recommendation(
    payload: dict[str, Any],
    model_path: str | Path | None = None,
) -> dict[str, Any]:
    # VIVA-SHOW: Core ML prediction function. Show this when asked where the AI actually predicts sizes.
    # AI FEATURE: model prediction flow
    # This is the best place to show "where the AI is used". It loads the saved model,
    # builds a feature row, calls pipeline.predict(), snaps the result to real shoe sizes,
    # and returns the recommendation with confidence.
    loaded = load_model(model_path)
    model_row = _to_model_row(payload)
    frame = pd.DataFrame([[model_row[column] for column in MODEL_FEATURES]], columns=list(MODEL_FEATURES))
    # VIVA-SHOW: This is the actual scikit-learn pipeline.predict call.
    # AI FEATURE: actual prediction call
    # The trained scikit-learn pipeline produces raw UK/EU/US numeric size predictions here.
    raw_prediction = np.asarray(loaded.pipeline.predict(frame))[0].astype(float)

    canonical_triplets = loaded.artifact.get("canonical_size_triplets", [])
    # AI FEATURE: practical size correction
    # Raw regression values are adjusted to the nearest known UK/EU/US size combination.
    recommended_triplet, nearest_distance, margin = _nearest_canonical_triplet(raw_prediction, canonical_triplets)

    references = loaded.artifact.get("training_reference", [])
    # AI FEATURE: confidence score
    # Confidence is calculated from how close and stable the prediction is compared with
    # nearby training examples and valid size triplets.
    confidence, confidence_breakdown = _confidence_from_reference(
        model_row,
        recommended_triplet["target_UK_size"],
        nearest_distance,
        margin,
        references,
    )
    size_band = _size_band(recommended_triplet["target_UK_size"], references, model_row)

    recommended_uk = _round_size(float(recommended_triplet["target_UK_size"]), 0.5)
    recommended_eu = _round_size(float(recommended_triplet["target_EU_size"]), 1.0)
    recommended_us = _round_size(float(recommended_triplet["target_US_size"]), 0.5)

    message = f"Recommended size: UK {recommended_uk:g}"
    if confidence < 0.60:
        message = (
            f"Borderline fit between UK {size_band['min_uk']:g} and UK {size_band['max_uk']:g}. "
            f"Start with UK {recommended_uk:g}."
        )

    return {
        "recommended": {
            "uk": recommended_uk,
            "eu": recommended_eu,
            "us": recommended_us,
        },
        "inputs_used": {
            "foot_length_cm": float(model_row["foot_length_cm"]),
            "foot_width_cm": float(model_row["foot_width_cm"]),
            "extra_cm": float(model_row["extra_cm"]),
            "effective_length_cm": float(model_row["effective_length_cm"]),
        },
        "confidence": float(round(confidence, 4)),
        "size_band": size_band,
        "message": message,
        "model_version": loaded.version,
        "debug": {
            "raw_prediction": {
                "uk": float(round(raw_prediction[0], 4)),
                "eu": float(round(raw_prediction[1], 4)),
                "us": float(round(raw_prediction[2], 4)),
            },
            "confidence_breakdown": confidence_breakdown,
            "nearest_triplet_distance": float(round(nearest_distance, 6)),
        },
    }


def confidence_to_risk(confidence: float) -> str:
    if confidence >= 0.86:
        return "Low"
    if confidence >= 0.70:
        return "Medium"
    return "High"


# Search: legacy prediction adapter - converts the new model output to the older frontend response shape.
def to_legacy_prediction(
    payload: dict[str, Any],
    model_path: str | Path | None = None,
) -> dict[str, Any]:
    result = predict_size_recommendation(payload, model_path=model_path)
    return {
        "recommendedSizeUK": f"{result['recommended']['uk']:g}",
        "confidence": float(result["confidence"]),
        "riskLevel": confidence_to_risk(float(result["confidence"])),
        "recommendedSizeEU": result["recommended"]["eu"],
        "recommendedSizeUS": result["recommended"]["us"],
        "sizeBandUK": result["size_band"],
        "modelVersion": result.get("model_version", "unknown"),
    }
