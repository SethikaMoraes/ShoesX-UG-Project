# ShoesX Size Model Training

This model trains on the tabular shoe dataset and predicts a consistent UK/EU/US recommendation.

## Data contract

- Input source: `DataSet/dataset.csv` (or explicit `--dataset` path)
- Required fields:
  - `gender`
  - `category`
  - `fit_preference`
  - `foot_length_cm`
  - `foot_width_cm`
  - `extra_cm`
  - `target_UK_size`
  - `target_EU_size`
  - `target_US_size`

`effective_length_cm` is always recomputed as:

`effective_length_cm = foot_length_cm + extra_cm`

The misspelled source column `effectivwe_length_cm` is intentionally ignored in production logic.

## Train

```bash
python backend/ml/train_size_model.py
```

Optional:

```bash
python backend/ml/train_size_model.py --dataset ../DataSet/dataset.csv --artifact ml_artifacts/size_model.joblib
```

## Artifacts

- `ml_artifacts/size_model.joblib`
- `ml_artifacts/size_model_metrics.json`
- `ml_artifacts/size_model_feature_importance.json` (available when supported by chosen model)

## Inference

`POST /api/size/predict` and `POST /api/size/recommend-from-scan` load the artifact from:

- `SIZE_MODEL_ARTIFACT_PATH` if set
- otherwise `ml_artifacts/size_model.joblib`

