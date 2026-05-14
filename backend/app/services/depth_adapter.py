from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any, Dict


@dataclass
class DepthMeasurementResult:
    foot_length_cm: float
    foot_width_cm: float
    scan_mode: str
    confidence: float
    debug_info: dict[str, Any]


class DepthMeasurementAdapter(ABC):
    @abstractmethod
    def measure(self, payload: dict[str, Any]) -> DepthMeasurementResult:
        raise NotImplementedError


def _validate_measurements(foot_length_cm: float, foot_width_cm: float) -> None:
    if foot_length_cm < 10.0 or foot_length_cm > 40.0:
        raise ValueError("Depth payload foot length must be between 10 and 40 cm.")
    if foot_width_cm < 5.0 or foot_width_cm > 20.0:
        raise ValueError("Depth payload foot width must be between 5 and 20 cm.")


#depth measurement adapter - placeholder bridge for native/browser depth scan data.
class MockDepthMeasurementAdapter(DepthMeasurementAdapter):
    """
    Default adapter for browser/web deployments where native depth APIs are unavailable.
    Accepts either:
    1) `extracted_measurements` from a native bridge
    2) depth metadata (`heel_to_toe_px`, `forefoot_width_px`, `px_per_cm`).
    """

    def measure(self, payload: dict[str, Any]) -> DepthMeasurementResult:
        # VIVA-SHOW: Depth measurement adapter. It accepts native depth values or converts pixel metadata to cm.
        # Search: depth scan measurement - accepts extracted values or converts pixel metadata to cm.
        extracted = payload.get("extracted_measurements") or {}
        if extracted:
            foot_length_cm = float(extracted.get("foot_length_cm", 0))
            foot_width_cm = float(extracted.get("foot_width_cm", 0))
            confidence = float(extracted.get("confidence", payload.get("confidence", 0.82)))
            _validate_measurements(foot_length_cm, foot_width_cm)
            return DepthMeasurementResult(
                foot_length_cm=foot_length_cm,
                foot_width_cm=foot_width_cm,
                scan_mode="depth",
                confidence=max(0.0, min(0.99, confidence)),
                debug_info={"adapter": "mock", "source": "extracted_measurements"},
            )

        metadata = payload.get("metadata") or {}
        heel_to_toe_px = float(metadata.get("heel_to_toe_px", 0))
        forefoot_width_px = float(metadata.get("forefoot_width_px", 0))
        px_per_cm = float(metadata.get("px_per_cm", 0))
        cm_per_px = float(metadata.get("cm_per_px", 0))

        if px_per_cm <= 0 and cm_per_px > 0:
            px_per_cm = 1.0 / cm_per_px

        if heel_to_toe_px <= 0 or forefoot_width_px <= 0 or px_per_cm <= 0:
            raise ValueError(
                "Depth payload must contain `extracted_measurements` or metadata "
                "with heel_to_toe_px, forefoot_width_px and px_per_cm/cm_per_px."
            )

        foot_length_cm = heel_to_toe_px / px_per_cm
        foot_width_cm = forefoot_width_px / px_per_cm
        _validate_measurements(foot_length_cm, foot_width_cm)

        base_confidence = float(payload.get("confidence", 0.74))
        confidence = max(0.0, min(0.95, base_confidence))

        return DepthMeasurementResult(
            foot_length_cm=float(round(foot_length_cm, 3)),
            foot_width_cm=float(round(foot_width_cm, 3)),
            scan_mode="depth",
            confidence=confidence,
            debug_info={
                "adapter": "mock",
                "source": "metadata",
                "px_per_cm": px_per_cm,
            },
        )
