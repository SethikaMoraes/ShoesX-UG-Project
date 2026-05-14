from __future__ import annotations

from pathlib import Path

from backend.app.services.dataset_loader import resolve_dataset_path
from backend.app.services.size_predictor import clear_model_cache, predict_size_recommendation
from backend.ml.train_size_model import train_size_model


#test AI training/inference pipeline - proves the model can train and then predict sizes.
def test_training_and_inference_pipeline(tmp_path: Path) -> None:
    # AI FEATURE: test proof
    # This test trains a temporary model artifact and immediately uses it for prediction,
    # proving that the AI training and inference path works end to end.
    dataset_path = resolve_dataset_path()
    artifact_path = tmp_path / "size_model.joblib"
    metrics_path = tmp_path / "size_metrics.json"
    importance_path = tmp_path / "feature_importance.json"

    artifacts = train_size_model(
        dataset_path=dataset_path,
        artifact_path=artifact_path,
        metrics_path=metrics_path,
        feature_importance_path=importance_path,
        sample_limit=2800,
    )

    assert artifacts.best_model_name in {"random_forest", "hist_gradient_boosting"}
    assert artifact_path.exists()
    assert metrics_path.exists()

    clear_model_cache()
    prediction = predict_size_recommendation(
        {
            "gender": "Male",
            "category": "Running",
            "fit_preference": "Regular",
            "foot_length_cm": 27.1,
            "foot_width_cm": 10.2,
            "extra_cm": 1.5,
        },
        model_path=artifact_path,
    )

    assert prediction["recommended"]["uk"] > 0
    assert prediction["recommended"]["eu"] > 0
    assert prediction["recommended"]["us"] > 0
    assert 0 <= prediction["confidence"] <= 1
    assert prediction["size_band"]["min_uk"] <= prediction["size_band"]["max_uk"]
