from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from backend.app.schemas.size_finder import (
    DepthMeasureRequest,
    LegacyPredictResponse,
    RecommendFromScanRequest,
    RecommendFromScanResponse,
    ScanMeasureResponse,
    SizePredictRequest,
    SizePredictResponse,
)
from backend.app.services.depth_adapter import MockDepthMeasurementAdapter
from backend.app.services.scan_measurement import ScanMeasurementError, measure_foot_from_image
from backend.app.services.size_predictor import (
    clear_model_cache,
    load_model,
    predict_size_recommendation,
    to_legacy_prediction,
)

logger = logging.getLogger("shoesx.api")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

PROJECT_ROOT = Path(__file__).resolve().parent
load_dotenv()

DEFAULT_ORIGINS = [
    "http://localhost",
    "http://localhost:3000",
    "http://localhost:5173",
    "http://localhost:5500",
    "http://localhost:5501",
    "http://127.0.0.1",
    "http://127.0.0.1:3000",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:5500",
    "http://127.0.0.1:5501",
]
SCAN_ALLOWED_MIME_TYPES = {"image/jpeg", "image/png", "image/webp"}


def _env_bool(name: str, default: bool = False) -> bool:
    raw = str(os.getenv(name, str(default))).strip().lower()
    return raw in {"1", "true", "yes", "on"}


def _allowed_origins() -> list[str]:
    raw = str(os.getenv("ALLOW_ORIGINS", "")).strip()
    if not raw:
        return DEFAULT_ORIGINS
    return [item.strip() for item in raw.split(",") if item.strip()]


def _max_scan_file_bytes() -> int:
    raw = str(os.getenv("MAX_SCAN_IMAGE_MB", "8")).strip()
    try:
        mb = float(raw or "8")
    except ValueError:
        mb = 8.0
    mb = min(25.0, max(1.0, mb))
    return int(mb * 1024 * 1024)


def _scan_debug_dir() -> Path:
    raw = str(os.getenv("SCAN_DEBUG_DIR", PROJECT_ROOT / "backend" / "debug_scans")).strip()
    return Path(raw).expanduser().resolve()


app = FastAPI(title="ShoesX AI Size API", version="2.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

depth_adapter = MockDepthMeasurementAdapter()


# Search: backend health check - confirms the size model artifact path and depth-scan mode.
@app.get("/health")
def health() -> dict[str, Any]:
    # VIVA-SHOW: Backend health endpoint. Use this to prove FastAPI can see the saved ML model.
    model_path = str(os.getenv("SIZE_MODEL_ARTIFACT_PATH", PROJECT_ROOT / "ml_artifacts" / "size_model.joblib"))
    model_exists = Path(model_path).exists()
    return {
        "status": "ok",
        "modelPath": model_path,
        "modelExists": model_exists,
        "depthModeEnabled": _env_bool("ENABLE_DEPTH_SCAN", False),
    }


# Search: AI size prediction endpoint - direct manual-measurement request into the ML model.
@app.post("/api/size/predict", response_model=SizePredictResponse)
def api_size_predict(payload: SizePredictRequest) -> SizePredictResponse:
    # VIVA-SHOW: Main ML API for manual measurements. FastAPI receives inputs and calls the size model.
    # AI FEATURE: manual measurement prediction API
    # This endpoint exposes the trained size model to the frontend when a user enters
    # foot measurements manually.
    try:
        recommendation = predict_size_recommendation(payload.model_dump())
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=503,
            detail="Size model artifact not found. Run `python backend/ml/train_size_model.py` first.",
        ) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Unexpected error in /api/size/predict")
        raise HTTPException(status_code=500, detail="Prediction failed due to internal server error.") from exc
    return SizePredictResponse(**recommendation)


# Search: legacy AI prediction endpoint - keeps old frontend/product-detail calls working.
@app.post("/predict", response_model=LegacyPredictResponse)
def legacy_predict(payload: SizePredictRequest) -> LegacyPredictResponse:
    try:
        recommendation = to_legacy_prediction(payload.model_dump())
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=503,
            detail="Model artifact not found. Run `python backend/ml/train_size_model.py` before calling /predict.",
        ) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Unexpected error in /predict")
        raise HTTPException(status_code=500, detail="Prediction failed due to internal server error.") from exc
    return LegacyPredictResponse(**recommendation)


# Search: scan measurement endpoint - OpenCV measures foot length/width from an uploaded image.
@app.post("/api/scan/measure", response_model=ScanMeasureResponse)
async def api_scan_measure(
    image: UploadFile = File(...),
    calibration_mode: str = Form(default="aruco"),
    marker_size_cm: float = Form(default=5.0),
    marker_dict: str = Form(default="DICT_4X4_50"),
) -> ScanMeasureResponse:
    # VIVA-SHOW: Computer-vision scan API. This endpoint receives a foot image and measures it with OpenCV.
    content_type = str(image.content_type or "").lower()
    if content_type not in SCAN_ALLOWED_MIME_TYPES:
        raise HTTPException(
            status_code=415,
            detail={
                "code": "unsupported_mime",
                "reason": "Unsupported file type.",
                "instructions": ["Use JPG, PNG, or WEBP images for marker scans."],
            },
        )

    image_bytes = await image.read()
    if len(image_bytes) > _max_scan_file_bytes():
        raise HTTPException(
            status_code=413,
            detail={
                "code": "file_too_large",
                "reason": "Image file is too large.",
                "instructions": ["Reduce image size or quality and retry."],
            },
        )

    try:
        result = measure_foot_from_image(
            image_bytes=image_bytes,
            calibration_mode=calibration_mode,
            marker_size_cm=marker_size_cm,
            marker_dict=marker_dict,
            save_debug=_env_bool("SCAN_DEBUG", False),
            debug_output_dir=_scan_debug_dir(),
        )
    except ScanMeasurementError as exc:
        raise HTTPException(
            status_code=422,
            detail={
                "code": exc.code,
                "reason": exc.reason,
                "instructions": exc.instructions,
            },
        ) from exc
    except Exception as exc:
        logger.exception("Unexpected error in /api/scan/measure")
        raise HTTPException(
            status_code=500,
            detail={
                "code": "scan_internal_error",
                "reason": "Failed to process scan image.",
                "instructions": [
                    "Retry with a new image.",
                    "If the issue persists, use manual measurement fallback.",
                ],
            },
        ) from exc

    return ScanMeasureResponse(
        foot_length_cm=result.foot_length_cm,
        foot_width_cm=result.foot_width_cm,
        scan_mode=result.scan_mode,
        confidence=result.confidence,
        reference_detected=result.reference_detected,
        reference_type=result.reference_type,
        reference_confidence=result.reference_confidence,
        reference_warnings=result.reference_warnings,
        warnings=result.warnings,
        annotated_image_data_uri=result.annotated_image_data_uri,
        annotated_image_url=None,
        debug_info=result.debug_info,
    )


# Search: depth scan endpoint - optional/native depth measurements before size recommendation.
@app.post("/api/scan/depth-measure", response_model=ScanMeasureResponse)
def api_depth_measure(payload: DepthMeasureRequest) -> ScanMeasureResponse:
    # VIVA-SHOW: Depth scan API. This accepts depth/native measurement payloads when enabled.
    if not _env_bool("ENABLE_DEPTH_SCAN", False):
        raise HTTPException(
            status_code=403,
            detail={
                "code": "depth_mode_disabled",
                "reason": "Depth mode is disabled in this deployment.",
                "instructions": [
                    "Enable `ENABLE_DEPTH_SCAN=true` on the backend for native depth integrations.",
                    "Use marker scan or manual mode for browser-only deployments.",
                ],
            },
        )

    try:
        result = depth_adapter.measure(payload.model_dump(exclude_none=True))
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail={
                "code": "invalid_depth_payload",
                "reason": str(exc),
                "instructions": [
                    "Provide extracted measurements from native bridge, or depth metadata with pixel scale.",
                    "Use marker or manual mode if depth data is unavailable.",
                ],
            },
        ) from exc
    except Exception as exc:
        logger.exception("Unexpected error in /api/scan/depth-measure")
        raise HTTPException(status_code=500, detail="Depth measurement failed due to internal error.") from exc

    return ScanMeasureResponse(
        foot_length_cm=result.foot_length_cm,
        foot_width_cm=result.foot_width_cm,
        scan_mode=result.scan_mode,
        confidence=result.confidence,
        reference_detected=False,
        reference_type=None,
        reference_confidence=0.0,
        reference_warnings=[],
        warnings=[],
        annotated_image_data_uri=None,
        annotated_image_url=None,
        debug_info=result.debug_info,
    )


# Search: scan-to-AI recommendation endpoint - measured scan values are passed into the ML predictor.
@app.post("/api/size/recommend-from-scan", response_model=RecommendFromScanResponse)
def api_recommend_from_scan(payload: RecommendFromScanRequest) -> RecommendFromScanResponse:
    # VIVA-SHOW: Scan-to-ML endpoint. Measured foot length/width are passed into the trained recommender.
    # AI FEATURE: scan-assisted recommendation API
    # The scan itself measures length/width using computer vision. The AI part starts here,
    # when those measured values are sent into the trained ML size predictor.
    try:
        recommendation = predict_size_recommendation(
            {
                "gender": payload.gender,
                "category": payload.category,
                "fit_preference": payload.fit_preference,
                "foot_length_cm": payload.foot_length_cm,
                "foot_width_cm": payload.foot_width_cm,
                "extra_cm": payload.extra_cm,
            }
        )
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=503,
            detail="Size model artifact not found. Run `python backend/ml/train_size_model.py` first.",
        ) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Unexpected error in /api/size/recommend-from-scan")
        raise HTTPException(status_code=500, detail="Recommendation failed due to internal server error.") from exc

    scan = ScanMeasureResponse(
        foot_length_cm=payload.foot_length_cm,
        foot_width_cm=payload.foot_width_cm,
        scan_mode=payload.scan_mode,
        confidence=payload.confidence,
        reference_detected=False,
        reference_type=None,
        reference_confidence=0.0,
        reference_warnings=[],
        warnings=[],
        annotated_image_data_uri=None,
        annotated_image_url=None,
        debug_info=None,
    )
    response = RecommendFromScanResponse(
        scan=scan,
        recommendation=SizePredictResponse(**recommendation),
    )
    return response


# Search: model info endpoint - exposes saved artifact metadata for demos and debugging.
@app.get("/api/model-info")
def model_info() -> dict[str, Any]:
    try:
        model = load_model()
        artifact = model.artifact
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Model unavailable: {exc}") from exc

    return {
        "model_version": artifact.get("model_version"),
        "best_model_name": artifact.get("best_model_name"),
        "dataset_source": artifact.get("dataset_source"),
        "trained_at_utc": artifact.get("trained_at_utc"),
        "train_rows": artifact.get("train_rows"),
        "test_rows": artifact.get("test_rows"),
    }


# Search: model reload endpoint - clears cached model and reloads the saved artifact.
@app.post("/api/model/reload")
def reload_model() -> dict[str, str]:
    clear_model_cache()
    model = load_model()
    return {"status": "ok", "model_version": model.version}
