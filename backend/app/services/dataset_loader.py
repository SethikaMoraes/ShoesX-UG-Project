from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Iterable, Sequence

import numpy as np
import pandas as pd

PROJECT_ROOT = Path(__file__).resolve().parents[3]
WORKSPACE_ROOT = PROJECT_ROOT.parent

DATASET_REQUIRED_COLUMNS = (
    "gender",
    "category",
    "fit_preference",
    "foot_length_cm",
    "foot_width_cm",
    "extra_cm",
    "target_UK_size",
    "target_EU_size",
    "target_US_size",
)

CATEGORICAL_FEATURES = ("gender", "category", "fit_preference")
NUMERIC_FEATURES = ("foot_length_cm", "foot_width_cm", "extra_cm", "effective_length_cm")
MODEL_FEATURES = CATEGORICAL_FEATURES + NUMERIC_FEATURES
TARGET_COLUMNS = ("target_UK_size", "target_EU_size", "target_US_size")

_COLUMN_ALIASES = {
    "gender": "gender",
    "category": "category",
    "fit_preference": "fit_preference",
    "preferredFit": "fit_preference",
    "foot_length_cm": "foot_length_cm",
    "footLengthCm": "foot_length_cm",
    "foot_width_cm": "foot_width_cm",
    "footWidthCm": "foot_width_cm",
    "extra_cm": "extra_cm",
    "allowance_cm": "extra_cm",
    "target_UK_size": "target_UK_size",
    "targetUK": "target_UK_size",
    "target_EU_size": "target_EU_size",
    "targetEU": "target_EU_size",
    "target_US_size": "target_US_size",
    "targetUS": "target_US_size",
}


@dataclass
class DatasetBundle:
    frame: pd.DataFrame
    source_path: Path
    rows_before_cleaning: int
    rows_after_cleaning: int


def _candidate_dataset_paths() -> list[Path]:
    return [
        WORKSPACE_ROOT / "DataSet" / "dataset.csv",
        PROJECT_ROOT / "DataSet" / "dataset.csv",
        PROJECT_ROOT / "ml" / "data" / "footwear_size_dataset.csv",
        PROJECT_ROOT / "footwear_dataset.csv",
    ]


def resolve_dataset_path(dataset_path: str | Path | None = None) -> Path:
    if dataset_path:
        path = Path(dataset_path).expanduser().resolve()
        if not path.exists():
            raise FileNotFoundError(f"Dataset file not found at: {path}")
        return path

    for candidate in _candidate_dataset_paths():
        resolved = candidate.resolve()
        if resolved.exists():
            return resolved

    searched = "\n".join(str(item) for item in _candidate_dataset_paths())
    raise FileNotFoundError(f"Could not locate a dataset. Checked:\n{searched}")


def _normalize_text(value: object, fallback: str = "Unknown") -> str:
    text = str(value or "").strip()
    return text.title() if text else fallback


def _drop_outliers(frame: pd.DataFrame, columns: Sequence[str], quantile: float = 0.005) -> pd.DataFrame:
    cleaned = frame.copy()
    for column in columns:
        low = float(cleaned[column].quantile(quantile))
        high = float(cleaned[column].quantile(1 - quantile))
        cleaned = cleaned[(cleaned[column] >= low) & (cleaned[column] <= high)]
    return cleaned


def _assert_columns(frame: pd.DataFrame, required: Iterable[str]) -> None:
    missing = [column for column in required if column not in frame.columns]
    if missing:
        raise ValueError(f"Dataset is missing required columns: {missing}")


def load_size_dataset(dataset_path: str | Path | None = None) -> DatasetBundle:
    source_path = resolve_dataset_path(dataset_path)
    frame = pd.read_csv(source_path)
    rows_before_cleaning = int(len(frame))

    renamed = frame.rename(columns={key: value for key, value in _COLUMN_ALIASES.items() if key in frame.columns})
    if "extra_cm" not in renamed.columns:
        renamed["extra_cm"] = 1.5

    _assert_columns(renamed, DATASET_REQUIRED_COLUMNS)

    cleaned = renamed[list(DATASET_REQUIRED_COLUMNS)].copy()
    cleaned["gender"] = cleaned["gender"].map(lambda value: _normalize_text(value, "Unisex"))
    cleaned["category"] = cleaned["category"].map(lambda value: _normalize_text(value, "Running"))
    cleaned["fit_preference"] = cleaned["fit_preference"].map(lambda value: _normalize_text(value, "Regular"))

    numeric_columns = [
        "foot_length_cm",
        "foot_width_cm",
        "extra_cm",
        "target_UK_size",
        "target_EU_size",
        "target_US_size",
    ]
    for column in numeric_columns:
        cleaned[column] = pd.to_numeric(cleaned[column], errors="coerce")

    cleaned = cleaned.dropna(subset=numeric_columns)

    # Practical shoe measurement bounds.
    cleaned = cleaned[(cleaned["foot_length_cm"] >= 15.0) & (cleaned["foot_length_cm"] <= 35.0)]
    cleaned = cleaned[(cleaned["foot_width_cm"] >= 6.0) & (cleaned["foot_width_cm"] <= 15.0)]
    cleaned = cleaned[(cleaned["extra_cm"] >= 0.0) & (cleaned["extra_cm"] <= 5.0)]

    # Recompute from canonical formula and ignore legacy typo column `effectivwe_length_cm`.
    cleaned["effective_length_cm"] = cleaned["foot_length_cm"] + cleaned["extra_cm"]
    cleaned = _drop_outliers(cleaned, ["foot_length_cm", "foot_width_cm", "effective_length_cm"])

    cleaned = cleaned.replace([np.inf, -np.inf], np.nan).dropna()
    cleaned = cleaned.reset_index(drop=True)

    if cleaned.empty:
        raise ValueError("No valid rows remain after dataset cleaning.")

    rows_after_cleaning = int(len(cleaned))
    return DatasetBundle(
        frame=cleaned,
        source_path=source_path,
        rows_before_cleaning=rows_before_cleaning,
        rows_after_cleaning=rows_after_cleaning,
    )

