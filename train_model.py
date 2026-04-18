from __future__ import annotations

import json

from backend.ml.train_size_model import (
    DEFAULT_ARTIFACT_PATH,
    DEFAULT_IMPORTANCE_PATH,
    DEFAULT_METRICS_PATH,
    train_size_model,
)


def main() -> None:
    artifacts = train_size_model(
        artifact_path=DEFAULT_ARTIFACT_PATH,
        metrics_path=DEFAULT_METRICS_PATH,
        feature_importance_path=DEFAULT_IMPORTANCE_PATH,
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

