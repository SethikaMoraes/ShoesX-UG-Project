from __future__ import annotations

import numpy as np

from backend.app.services.dataset_loader import (
    DATASET_REQUIRED_COLUMNS,
    load_size_dataset,
    resolve_dataset_path,
)


#test dataset preparation - verifies effective length is derived from foot length plus allowance.
def test_dataset_loader_recomputes_effective_length() -> None:
    dataset_path = resolve_dataset_path()
    bundle = load_size_dataset(dataset_path)

    assert bundle.rows_after_cleaning > 1000
    assert bundle.rows_before_cleaning >= bundle.rows_after_cleaning

    frame = bundle.frame
    for column in DATASET_REQUIRED_COLUMNS:
        assert column in frame.columns
    assert "effective_length_cm" in frame.columns

    recomputed = frame["foot_length_cm"] + frame["extra_cm"]
    assert np.allclose(frame["effective_length_cm"], recomputed, atol=1e-8)
