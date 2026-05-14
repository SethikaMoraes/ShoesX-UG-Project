from __future__ import annotations

import argparse
import json
import sys
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict

import joblib
import numpy as np
import pandas as pd
from sklearn.base import clone
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingRegressor, RandomForestRegressor
from sklearn.impute import SimpleImputer
from sklearn.metrics import mean_absolute_error, mean_squared_error
from sklearn.model_selection import train_test_split
from sklearn.multioutput import MultiOutputRegressor
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

# Support direct script execution: `python backend/ml/train_size_model.py`.
if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from backend.app.services.dataset_loader import (
    CATEGORICAL_FEATURES,
    MODEL_FEATURES,
    NUMERIC_FEATURES,
    TARGET_COLUMNS,
    load_size_dataset,
)

# AI FEATURE: Size Recommendation Model - training code
# VIVA-SHOW: ML training file. This builds, compares, evaluates, and saves the shoe-size model.
# This file is where the AI model is created. It trains supervised ML models on tabular
# shoe-size data, compares candidate algorithms, picks the best one, and saves it as a
# joblib artifact that the FastAPI backend later loads for real predictions.

RANDOM_STATE = 42
PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_ARTIFACT_PATH = PROJECT_ROOT / "ml_artifacts" / "size_model.joblib"
DEFAULT_METRICS_PATH = PROJECT_ROOT / "ml_artifacts" / "size_model_metrics.json"
DEFAULT_IMPORTANCE_PATH = PROJECT_ROOT / "ml_artifacts" / "size_model_feature_importance.json"

STEP_BY_TARGET = {
    "target_UK_size": 0.5,
    "target_EU_size": 1.0,
    "target_US_size": 0.5,
}


@dataclass
class TrainArtifacts:
    artifact_path: Path
    metrics_path: Path
    feature_importance_path: Path | None
    model_version: str
    best_model_name: str


def _safe_train_test_split(
    frame: pd.DataFrame,
    test_size: float,
    random_state: int,
    stratify_series: pd.Series | None,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    if stratify_series is None:
        return train_test_split(frame, test_size=test_size, random_state=random_state)
    try:
        return train_test_split(
            frame,
            test_size=test_size,
            random_state=random_state,
            stratify=stratify_series,
        )
    except ValueError:
        return train_test_split(frame, test_size=test_size, random_state=random_state)


#AI preprocessing pipeline - encodes categorical values and scales numeric measurements.
def _build_preprocessor() -> ColumnTransformer:
    # VIVA-SHOW: ML preprocessing. Text values become one-hot features and measurements are scaled.
    categorical_transformer = Pipeline(
        steps=[
            ("imputer", SimpleImputer(strategy="most_frequent")),
            ("encoder", OneHotEncoder(handle_unknown="ignore")),
        ]
    )
    numeric_transformer = Pipeline(
        steps=[
            ("imputer", SimpleImputer(strategy="median")),
            ("scaler", StandardScaler()),
        ]
    )

    return ColumnTransformer(
        transformers=[
            ("cat", categorical_transformer, list(CATEGORICAL_FEATURES)),
            ("num", numeric_transformer, list(NUMERIC_FEATURES)),
        ],
        remainder="drop",
    )


#candidate AI models - compares Random Forest and Histogram Gradient Boosting.
def _build_candidates() -> dict[str, Any]:
    # VIVA-SHOW: Candidate ML algorithms. The training script compares these and keeps the best performer.
    # AI FEATURE: model choices
    # These are the actual ML algorithms tried during training. The saved artifact records
    # which one performed best; in the current artifact, that is Random Forest.
    return {
        "random_forest": MultiOutputRegressor(
            RandomForestRegressor(
                n_estimators=320,
                max_depth=20,
                min_samples_leaf=2,
                random_state=RANDOM_STATE,
                n_jobs=-1,
            )
        ),
        "hist_gradient_boosting": MultiOutputRegressor(
            HistGradientBoostingRegressor(
                max_depth=10,
                learning_rate=0.06,
                max_iter=550,
                random_state=RANDOM_STATE,
            )
        ),
    }


def _snap_predictions(predictions: np.ndarray) -> np.ndarray:
    snapped = predictions.copy()
    for index, target in enumerate(TARGET_COLUMNS):
        step = STEP_BY_TARGET[target]
        snapped[:, index] = np.round(snapped[:, index] / step) * step
    return snapped


#model evaluation - calculates MAE/RMSE and size-match rates for each target size.
def _evaluate_regression(y_true: pd.DataFrame, predictions: np.ndarray) -> dict[str, Any]:
    y_true_np = y_true.to_numpy(dtype=float)
    snapped = _snap_predictions(predictions)

    metrics: dict[str, Any] = {
        "mae": {},
        "rmse": {},
        "exact_match_rate": {},
        "within_0_5_rate": {},
        "within_1_0_rate": {},
    }

    for idx, target in enumerate(TARGET_COLUMNS):
        actual = y_true_np[:, idx]
        predicted = predictions[:, idx]
        snapped_target = snapped[:, idx]

        mae = mean_absolute_error(actual, predicted)
        rmse = np.sqrt(mean_squared_error(actual, predicted))
        exact = np.mean(np.isclose(snapped_target, actual, atol=1e-3))
        within_05 = np.mean(np.abs(predicted - actual) <= 0.5)
        within_10 = np.mean(np.abs(predicted - actual) <= 1.0)

        metrics["mae"][target] = float(mae)
        metrics["rmse"][target] = float(rmse)
        metrics["exact_match_rate"][target] = float(exact)
        metrics["within_0_5_rate"][target] = float(within_05)
        metrics["within_1_0_rate"][target] = float(within_10)

    metrics["summary"] = {
        "mean_mae": float(np.mean(list(metrics["mae"].values()))),
        "mean_rmse": float(np.mean(list(metrics["rmse"].values()))),
        "mean_exact_match_rate": float(np.mean(list(metrics["exact_match_rate"].values()))),
        "mean_within_0_5_rate": float(np.mean(list(metrics["within_0_5_rate"].values()))),
        "mean_within_1_0_rate": float(np.mean(list(metrics["within_1_0_rate"].values()))),
    }
    return metrics


#feature importance output - explains which inputs influence the saved Random Forest model.
def _extract_feature_importance(fitted_pipeline: Pipeline) -> list[dict[str, float]] | None:
    preprocessor = fitted_pipeline.named_steps["preprocessor"]
    regressor = fitted_pipeline.named_steps["regressor"]
    feature_names = preprocessor.get_feature_names_out().tolist()

    if not hasattr(regressor, "estimators_"):
        return None

    estimator_importances = []
    for estimator in regressor.estimators_:
        if not hasattr(estimator, "feature_importances_"):
            return None
        estimator_importances.append(estimator.feature_importances_)

    if not estimator_importances:
        return None

    mean_importance = np.mean(np.vstack(estimator_importances), axis=0)
    order = np.argsort(mean_importance)[::-1]
    return [
        {
            "feature": feature_names[idx],
            "importance": float(mean_importance[idx]),
        }
        for idx in order
    ]


def _build_canonical_triplets(frame: pd.DataFrame) -> list[dict[str, float]]:
    grouped = (
        frame.groupby(list(TARGET_COLUMNS))
        .size()
        .reset_index(name="count")
        .sort_values("count", ascending=False)
    )
    records = grouped.to_dict(orient="records")
    for item in records:
        item["target_UK_size"] = float(item["target_UK_size"])
        item["target_EU_size"] = float(item["target_EU_size"])
        item["target_US_size"] = float(item["target_US_size"])
        item["count"] = int(item["count"])
    return records


def _build_training_reference(frame: pd.DataFrame) -> list[dict[str, Any]]:
    columns = [
        "gender",
        "category",
        "fit_preference",
        "effective_length_cm",
        "foot_width_cm",
        "target_UK_size",
    ]
    references = frame[columns].copy()
    return references.to_dict(orient="records")


#AI training entry point - trains, selects the best model, and saves the joblib artifact.
def train_size_model(
    dataset_path: str | Path | None = None,
    artifact_path: str | Path = DEFAULT_ARTIFACT_PATH,
    metrics_path: str | Path = DEFAULT_METRICS_PATH,
    feature_importance_path: str | Path = DEFAULT_IMPORTANCE_PATH,
    random_state: int = RANDOM_STATE,
    sample_limit: int | None = None,
) -> TrainArtifacts:
    # VIVA-SHOW: Training entry point. Start here to explain dataset loading, splitting, fitting, and saving.
    # AI FEATURE: training pipeline start
    # Start here when explaining how the AI is built: load cleaned data, split it into
    # train/validation/test sets, train candidate models, then save the best pipeline.
    bundle = load_size_dataset(dataset_path)
    frame = bundle.frame.copy()

    if sample_limit and sample_limit > 0 and sample_limit < len(frame):
        frame = frame.sample(n=sample_limit, random_state=random_state).reset_index(drop=True)

    stratify_series = (frame["gender"] + "|" + frame["category"] + "|" + frame["fit_preference"]).astype(str)
    train_frame, temp_frame = _safe_train_test_split(
        frame,
        test_size=0.30,
        random_state=random_state,
        stratify_series=stratify_series,
    )

    temp_stratify = (
        temp_frame["gender"] + "|" + temp_frame["category"] + "|" + temp_frame["fit_preference"]
    ).astype(str)
    val_frame, test_frame = _safe_train_test_split(
        temp_frame,
        test_size=0.50,
        random_state=random_state,
        stratify_series=temp_stratify,
    )

    x_train = train_frame[list(MODEL_FEATURES)]
    y_train = train_frame[list(TARGET_COLUMNS)]
    x_val = val_frame[list(MODEL_FEATURES)]
    y_val = val_frame[list(TARGET_COLUMNS)]
    x_test = test_frame[list(MODEL_FEATURES)]
    y_test = test_frame[list(TARGET_COLUMNS)]

    preprocessor = _build_preprocessor()
    candidates = _build_candidates()

    trained_candidates: dict[str, Pipeline] = {}
    candidate_metrics: dict[str, dict[str, Any]] = {}

    for model_name, model in candidates.items():
        # AI FEATURE: model fitting
        # Each candidate gets the same preprocessing and is trained to predict UK/EU/US sizes.
        pipeline = Pipeline(
            steps=[
                ("preprocessor", clone(preprocessor)),
                ("regressor", clone(model)),
            ]
        )
        pipeline.fit(x_train, y_train)
        predictions = pipeline.predict(x_val)
        metrics = _evaluate_regression(y_val, predictions)
        candidate_metrics[model_name] = metrics
        trained_candidates[model_name] = pipeline

    best_model_name = min(
        candidate_metrics.keys(),
        key=lambda name: candidate_metrics[name]["summary"]["mean_mae"],
    )
    # AI FEATURE: best model selection
    # Lowest validation MAE wins, so the selected model is based on measured performance.

    final_pipeline = trained_candidates[best_model_name]
    combined_train_frame = pd.concat([train_frame, val_frame], ignore_index=True)
    final_pipeline.fit(combined_train_frame[list(MODEL_FEATURES)], combined_train_frame[list(TARGET_COLUMNS)])

    test_predictions = final_pipeline.predict(x_test)
    test_metrics = _evaluate_regression(y_test, test_predictions)

    model_version = f"size-model-{datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')}"
    feature_importance = _extract_feature_importance(final_pipeline)

    #saved model artifact contents - this dictionary becomes ml_artifacts/size_model.joblib.
    artifact = {
        "model_version": model_version,
        "trained_at_utc": datetime.now(timezone.utc).isoformat(),
        "dataset_source": str(bundle.source_path),
        "rows_before_cleaning": bundle.rows_before_cleaning,
        "rows_after_cleaning": bundle.rows_after_cleaning,
        "train_rows": int(len(combined_train_frame)),
        "test_rows": int(len(test_frame)),
        "features": list(MODEL_FEATURES),
        "targets": list(TARGET_COLUMNS),
        "pipeline": final_pipeline,
        "best_model_name": best_model_name,
        "canonical_size_triplets": _build_canonical_triplets(frame),
        "training_reference": _build_training_reference(frame),
        "fit_preferences": sorted(frame["fit_preference"].dropna().astype(str).unique().tolist()),
    }

    artifact_path = Path(artifact_path)
    metrics_path = Path(metrics_path)
    feature_importance_path_obj = Path(feature_importance_path) if feature_importance_path else None

    artifact_path.parent.mkdir(parents=True, exist_ok=True)
    metrics_path.parent.mkdir(parents=True, exist_ok=True)
    if feature_importance_path_obj:
        feature_importance_path_obj.parent.mkdir(parents=True, exist_ok=True)

    joblib.dump(artifact, artifact_path)

    metrics_payload = {
        "model_version": model_version,
        "best_model_name": best_model_name,
        "dataset_source": str(bundle.source_path),
        "splits": {
            "train_rows": int(len(train_frame)),
            "validation_rows": int(len(val_frame)),
            "test_rows": int(len(test_frame)),
            "train_plus_validation_rows": int(len(combined_train_frame)),
        },
        "candidate_validation_metrics": candidate_metrics,
        "test_metrics": test_metrics,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
    }
    metrics_path.write_text(json.dumps(metrics_payload, indent=2), encoding="utf-8")

    if feature_importance_path_obj:
        payload = {
            "model_version": model_version,
            "best_model_name": best_model_name,
            "feature_importance": feature_importance or [],
        }
        feature_importance_path_obj.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    return TrainArtifacts(
        artifact_path=artifact_path,
        metrics_path=metrics_path,
        feature_importance_path=feature_importance_path_obj if feature_importance else None,
        model_version=model_version,
        best_model_name=best_model_name,
    )


def _parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Train ShoesX shoe-size recommendation model.")
    parser.add_argument("--dataset", type=Path, default=None, help="Path to dataset CSV/JSON-compatible CSV.")
    parser.add_argument("--artifact", type=Path, default=DEFAULT_ARTIFACT_PATH, help="Output model artifact path.")
    parser.add_argument("--metrics", type=Path, default=DEFAULT_METRICS_PATH, help="Output metrics JSON path.")
    parser.add_argument(
        "--feature-importance",
        type=Path,
        default=DEFAULT_IMPORTANCE_PATH,
        help="Output feature importance JSON path.",
    )
    parser.add_argument("--sample-limit", type=int, default=None, help="Optional row cap for fast local tests.")
    return parser.parse_args()


def main() -> None:
    args = _parse_args()
    artifacts = train_size_model(
        dataset_path=args.dataset,
        artifact_path=args.artifact,
        metrics_path=args.metrics,
        feature_importance_path=args.feature_importance,
        sample_limit=args.sample_limit,
    )
    print(
        json.dumps(
            {
                "model_version": artifacts.model_version,
                "best_model_name": artifacts.best_model_name,
                "artifact_path": str(artifacts.artifact_path),
                "metrics_path": str(artifacts.metrics_path),
                "feature_importance_path": str(artifacts.feature_importance_path)
                if artifacts.feature_importance_path
                else None,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
