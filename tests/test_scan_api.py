from __future__ import annotations

import cv2
import numpy as np
from fastapi.testclient import TestClient

from main import app


client = TestClient(app)


#test scan image builder - creates a fake foot photo with an ArUco reference marker.
def _build_synthetic_scan_image() -> bytes:
    canvas = np.full((900, 1200, 3), 232, dtype=np.uint8)

    if not hasattr(cv2, "aruco"):
        raise RuntimeError("OpenCV aruco module is required for this test.")

    dictionary = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50)
    marker = cv2.aruco.generateImageMarker(dictionary, 23, 180)
    marker_bgr = cv2.cvtColor(marker, cv2.COLOR_GRAY2BGR)
    canvas[650:830, 80:260] = marker_bgr

    cv2.ellipse(canvas, (760, 500), (250, 105), -7, 0, 360, (45, 45, 45), -1)
    cv2.ellipse(canvas, (710, 455), (95, 35), -8, 0, 360, (65, 65, 65), -1)

    ok, encoded = cv2.imencode(".jpg", canvas)
    if not ok:
        raise RuntimeError("Failed to encode synthetic scan image.")
    return encoded.tobytes()


#test A4 scan image builder - creates a fake foot photo with an A4 sheet reference.
def _build_reference_sheet_scan_image() -> bytes:
    canvas = np.full((1200, 1000, 3), 224, dtype=np.uint8)

    sheet = np.array(
        [
            [90, 200],
            [410, 200],
            [410, 670],
            [90, 670],
        ],
        dtype=np.int32,
    )
    cv2.fillConvexPoly(canvas, sheet, (248, 248, 248))
    cv2.polylines(canvas, [sheet], True, (236, 236, 236), 4)

    cv2.ellipse(canvas, (650, 620), (92, 255), -2, 0, 360, (42, 48, 56), -1)
    cv2.ellipse(canvas, (620, 365), (70, 52), -8, 0, 360, (48, 55, 64), -1)
    cv2.ellipse(canvas, (672, 356), (34, 62), -3, 0, 360, (48, 55, 64), -1)
    cv2.ellipse(canvas, (718, 372), (28, 54), 6, 0, 360, (48, 55, 64), -1)
    cv2.ellipse(canvas, (758, 402), (24, 43), 10, 0, 360, (48, 55, 64), -1)

    ok, encoded = cv2.imencode(".jpg", canvas)
    if not ok:
        raise RuntimeError("Failed to encode synthetic reference-sheet scan image.")
    return encoded.tobytes()

#test bad scan image builder - creates a foot image with no usable scale reference.
def _build_no_reference_scan_image() -> bytes:
    canvas = np.full((1100, 900, 3), 222, dtype=np.uint8)
    cv2.ellipse(canvas, (490, 560), (90, 260), -2, 0, 360, (44, 52, 60), -1)
    cv2.ellipse(canvas, (458, 305), (72, 58), -7, 0, 360, (48, 56, 64), -1)
    cv2.ellipse(canvas, (512, 298), (32, 60), -2, 0, 360, (48, 56, 64), -1)

    ok, encoded = cv2.imencode(".jpg", canvas)
    if not ok:
        raise RuntimeError("Failed to encode synthetic no-reference scan image.")
    return encoded.tobytes()


#test marker scan API - verifies ArUco reference detection and measured foot dimensions.
def test_scan_measure_happy_path() -> None:
    image_bytes = _build_synthetic_scan_image()
    response = client.post(
        "/api/scan/measure",
        files={"image": ("synthetic.jpg", image_bytes, "image/jpeg")},
        data={"calibration_mode": "aruco", "marker_size_cm": "5.0"},
    )

    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["scan_mode"] == "marker"
    assert payload["reference_detected"] is True
    assert payload["reference_type"] == "aruco"
    assert payload["reference_confidence"] > 0
    assert payload["foot_length_cm"] > 10
    assert payload["foot_width_cm"] > 5
    assert 0 <= payload["confidence"] <= 1


#test A4 scan API - verifies paper-sheet reference detection works in auto mode.
def test_scan_measure_reference_sheet_happy_path() -> None:
    image_bytes = _build_reference_sheet_scan_image()
    response = client.post(
        "/api/scan/measure",
        files={"image": ("reference.jpg", image_bytes, "image/jpeg")},
        data={"calibration_mode": "auto", "marker_size_cm": "5.0"},
    )

    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["scan_mode"] == "marker"
    assert payload["reference_detected"] is True
    assert payload["reference_type"] == "a4"
    assert payload["reference_confidence"] > 0
    assert payload["foot_length_cm"] > 10
    assert payload["foot_width_cm"] > 5

#test API validation errors - checks invalid image type and impossible foot length.
def test_scan_measure_validation_errors() -> None:
    mime_response = client.post(
        "/api/scan/measure",
        files={"image": ("not-image.txt", b"invalid", "text/plain")},
        data={"calibration_mode": "aruco", "marker_size_cm": "5.0"},
    )
    assert mime_response.status_code == 415

    prediction_validation_response = client.post(
        "/api/size/predict",
        json={
            "gender": "Male",
            "category": "Running",
            "fit_preference": "Regular",
            "foot_length_cm": 5,
            "foot_width_cm": 10,
            "extra_cm": 1.5,
        },
    )
    assert prediction_validation_response.status_code == 422


#test scan failure message - confirms no-reference photos return helpful instructions.
def test_scan_measure_reference_failure_message() -> None:
    image_bytes = _build_no_reference_scan_image()
    response = client.post(
        "/api/scan/measure",
        files={"image": ("no-reference.jpg", image_bytes, "image/jpeg")},
        data={"calibration_mode": "auto", "marker_size_cm": "5.0"},
    )

    assert response.status_code == 422, response.text
    payload = response.json()
    detail = payload["detail"]
    assert detail["reason"] != "No valid A4-like reference sheet detected."
    assert "printed marker" in " ".join(detail["instructions"]).lower()
