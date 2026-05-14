from __future__ import annotations

import base64
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import cv2
import numpy as np


class ScanConfig:
    MIN_FOOT_AREA_RATIO = 0.015
    MIN_REFERENCE_AREA_RATIO = 0.030

    MIN_FOOT_LENGTH_CM = 18.0
    MAX_FOOT_LENGTH_CM = 33.5
    MIN_FOOT_WIDTH_CM = 6.5
    MAX_FOOT_WIDTH_CM = 14.5
    MIN_WIDTH_LENGTH_RATIO = 0.24
    MAX_WIDTH_LENGTH_RATIO = 0.55

    MIN_FOOT_LENGTH_CM_HARD = 10.0
    MAX_FOOT_LENGTH_CM_HARD = 38.0
    MIN_FOOT_WIDTH_CM_HARD = 4.5
    MAX_FOOT_WIDTH_CM_HARD = 18.5
    MIN_WIDTH_LENGTH_RATIO_HARD = 0.18
    MAX_WIDTH_LENGTH_RATIO_HARD = 0.62

    WIDTH_SCAN_START_RATIO = 0.10
    WIDTH_SCAN_END_RATIO = 0.90
    WIDTH_SCAN_SAMPLES = 16

    GOOD_CONFIDENCE_THRESHOLD = 0.80
    USABLE_CONFIDENCE_THRESHOLD = 0.60

    PREVIEW_MAX_LONG_SIDE = 1400
    PREVIEW_JPEG_QUALITY = 90

    A4_SHORT_CM = 21.0
    A4_LONG_CM = 29.7


class ScanMeasurementError(RuntimeError):
    def __init__(self, reason: str, instructions: list[str] | None = None, code: str = "scan_failed"):
        super().__init__(reason)
        self.reason = reason
        self.instructions = instructions or []
        self.code = code


@dataclass
class ReferenceDetectionResult:
    reference_type: str
    confidence: float
    warnings: list[str]
    px_per_cm: float
    polygon: np.ndarray
    meta: dict[str, Any]


@dataclass
class ScanMeasurementResult:
    foot_length_cm: float
    foot_width_cm: float
    scan_mode: str
    confidence: float
    warnings: list[str]
    annotated_image_data_uri: str | None
    reference_detected: bool
    reference_type: str | None
    reference_confidence: float
    reference_warnings: list[str]
    debug_info: dict[str, Any]


__all__ = [
    "ReferenceDetectionResult",
    "ScanConfig",
    "ScanMeasurementError",
    "ScanMeasurementResult",
    "measure_foot_from_image",
]


def _clip(value: float, lower: float = 0.0, upper: float = 1.0) -> float:
    return float(max(lower, min(upper, value)))


def _range_score(value: float, preferred_min: float, preferred_max: float, hard_min: float, hard_max: float) -> float:
    if value < hard_min or value > hard_max:
        return 0.0
    if preferred_min <= value <= preferred_max:
        return 1.0
    if value < preferred_min:
        span = max(preferred_min - hard_min, 1e-6)
        return _clip((value - hard_min) / span)
    span = max(hard_max - preferred_max, 1e-6)
    return _clip((hard_max - value) / span)


def _decode_image(image_bytes: bytes) -> np.ndarray:
    if not image_bytes:
        raise ScanMeasurementError(
            "Uploaded image is empty.",
            instructions=[
                "Capture a clear photo of your foot and reference.",
                "Use manual entry if camera scan is unavailable.",
            ],
            code="empty_image",
        )

    array = np.frombuffer(image_bytes, dtype=np.uint8)
    image = cv2.imdecode(array, cv2.IMREAD_COLOR)
    if image is None:
        raise ScanMeasurementError(
            "Could not decode image file.",
            instructions=["Use JPG, PNG, or WEBP format and retry."],
            code="invalid_image",
        )
    return image


def _aruco_detector(dict_name: str):
    if not hasattr(cv2, "aruco"):
        raise ScanMeasurementError(
            "OpenCV ArUco module is unavailable on the server.",
            instructions=["Install `opencv-contrib-python-headless` and restart the API."],
            code="aruco_unavailable",
        )
    dictionary_id = getattr(cv2.aruco, dict_name, cv2.aruco.DICT_4X4_50)
    dictionary = cv2.aruco.getPredefinedDictionary(dictionary_id)
    if hasattr(cv2.aruco, "ArucoDetector"):
        return cv2.aruco.ArucoDetector(dictionary, cv2.aruco.DetectorParameters())
    return dictionary


def _estimate_blur_score(image: np.ndarray) -> tuple[float, float]:
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    variance = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    score = _clip(variance / 180.0)
    return variance, score


def _estimate_shadow_score(image: np.ndarray) -> tuple[float, float]:
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    bright_threshold = max(180, int(np.percentile(gray, 65)))
    background_ratio = float(np.mean(gray >= bright_threshold))
    shadow_ratio = float(np.mean(gray < max(85, bright_threshold - 95)))
    lighting_score = _clip(0.68 * background_ratio + 0.32 * (1.0 - shadow_ratio))
    return shadow_ratio, lighting_score


def _marker_quality(corner: np.ndarray, image_area: float) -> tuple[float, dict[str, float]]:
    sides = np.linalg.norm(corner - np.roll(corner, -1, axis=0), axis=1)
    side_ratio = float(np.max(sides) / max(np.min(sides), 1e-6))
    square_score = _clip(1.0 - abs(side_ratio - 1.0) / 0.45)
    area_ratio = float(cv2.contourArea(corner.astype(np.float32)) / max(image_area, 1.0))
    visibility_score = _clip(area_ratio / 0.0045)
    quality = _clip(square_score * 0.70 + visibility_score * 0.30)
    return quality, {
        "square_score": float(square_score),
        "visibility_score": float(visibility_score),
        "area_ratio": float(area_ratio),
    }


# Search: ArUco reference detection - finds printed marker and calculates pixels-per-centimeter.
def _detect_aruco_scale(
    image: np.ndarray,
    *,
    marker_size_cm: float,
    marker_dict: str,
) -> tuple[float, np.ndarray, dict[str, Any]]:
    # VIVA-SHOW: OpenCV marker detection. The printed marker gives the real-world pixel-to-cm scale.
    detector_or_dictionary = _aruco_detector(marker_dict)
    if hasattr(detector_or_dictionary, "detectMarkers"):
        corners, ids, _ = detector_or_dictionary.detectMarkers(image)
    else:
        params = cv2.aruco.DetectorParameters_create()
        corners, ids, _ = cv2.aruco.detectMarkers(image, detector_or_dictionary, parameters=params)

    if ids is None or not len(ids):
        raise ScanMeasurementError(
            "No ArUco marker detected in the image.",
            instructions=[
                "Place a printed marker next to the foot.",
                "Keep the full marker visible.",
                "Capture from directly above with good lighting.",
            ],
            code="aruco_not_found",
        )

    image_area = float(image.shape[0] * image.shape[1])
    best_index = 0
    best_quality = -1.0
    best_breakdown: dict[str, float] = {}

    for index, marker_corner in enumerate(corners):
        quality, breakdown = _marker_quality(marker_corner[0].astype(np.float32), image_area)
        if quality > best_quality:
            best_index = index
            best_quality = quality
            best_breakdown = breakdown

    best_corner = corners[best_index][0].astype(np.float32)
    sides = np.linalg.norm(best_corner - np.roll(best_corner, -1, axis=0), axis=1)
    px_per_cm = float(np.mean(sides) / max(marker_size_cm, 1e-6))

    return px_per_cm, best_corner, {
        "quality": float(best_quality),
        "marker_id": int(ids.flatten()[best_index]),
        "side_lengths_px": [float(value) for value in sides],
        **best_breakdown,
    }


def _evaluate_sheet_candidate(contour: np.ndarray, gray: np.ndarray, image_area: float) -> tuple[float, np.ndarray, dict[str, float]] | None:
    rect = cv2.minAreaRect(contour)
    width, height = rect[1]
    if width < 10 or height < 10:
        return None

    long_side = float(max(width, height))
    short_side = float(min(width, height))
    rect_area = long_side * short_side
    if rect_area <= image_area * ScanConfig.MIN_REFERENCE_AREA_RATIO:
        return None

    contour_area = float(cv2.contourArea(contour))
    polygon = cv2.boxPoints(rect).astype(np.float32)
    area_ratio = rect_area / max(image_area, 1.0)
    aspect_ratio = long_side / max(short_side, 1e-6)
    expected_aspect = ScanConfig.A4_LONG_CM / ScanConfig.A4_SHORT_CM
    aspect_score = _clip(1.0 - abs(aspect_ratio - expected_aspect) / 0.60)
    fill_ratio = _clip(contour_area / max(rect_area, 1e-6))

    mask = np.zeros_like(gray)
    cv2.drawContours(mask, [polygon.astype(np.int32)], -1, 255, thickness=-1)
    brightness = float(cv2.mean(gray, mask=mask)[0] / 255.0)
    brightness_score = _clip((brightness - 0.72) / 0.18)
    area_score = _clip(area_ratio / 0.08)

    score = _clip(0.40 * aspect_score + 0.22 * fill_ratio + 0.20 * brightness_score + 0.18 * area_score)
    breakdown = {
        "score": float(score),
        "aspect_ratio": float(aspect_ratio),
        "aspect_score": float(aspect_score),
        "fill_ratio": float(fill_ratio),
        "brightness": float(brightness),
        "brightness_score": float(brightness_score),
        "area_ratio": float(area_ratio),
        "area_score": float(area_score),
        "long_side_px": float(long_side),
        "short_side_px": float(short_side),
    }
    return score, polygon, breakdown


#A4 reference detection - uses a visible sheet of paper as the measurement scale.
def _detect_reference_sheet_scale(image: np.ndarray) -> tuple[float, np.ndarray, dict[str, Any]]:
    # VIVA-SHOW: A4 fallback measurement. If no marker is used, the app can estimate scale from paper size.
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    blurred = cv2.GaussianBlur(gray, (5, 5), 0)
    image_area = float(image.shape[0] * image.shape[1])
    candidate_contours: list[np.ndarray] = []

    edges = cv2.Canny(blurred, 35, 110)
    edges = cv2.dilate(edges, np.ones((3, 3), dtype=np.uint8), iterations=2)
    edges = cv2.morphologyEx(edges, cv2.MORPH_CLOSE, np.ones((7, 7), dtype=np.uint8), iterations=2)
    edge_contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    candidate_contours.extend(edge_contours)

    bright_threshold = max(235, int(np.percentile(gray, 88)) - 6)
    _, bright_mask = cv2.threshold(gray, bright_threshold, 255, cv2.THRESH_BINARY)
    bright_mask = cv2.morphologyEx(bright_mask, cv2.MORPH_CLOSE, np.ones((11, 11), dtype=np.uint8), iterations=2)
    bright_mask = cv2.morphologyEx(bright_mask, cv2.MORPH_OPEN, np.ones((7, 7), dtype=np.uint8), iterations=1)
    bright_contours, _ = cv2.findContours(bright_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    candidate_contours.extend(bright_contours)

    best_polygon: np.ndarray | None = None
    best_score = -1.0
    best_meta: dict[str, float] = {}

    for contour in candidate_contours:
        evaluation = _evaluate_sheet_candidate(contour, gray, image_area)
        if evaluation is None:
            continue
        score, polygon, meta = evaluation
        if score > best_score:
            best_score = score
            best_polygon = polygon
            best_meta = meta

    if best_polygon is None or best_score < 0.32 or float(best_meta.get("aspect_score", 0.0)) < 0.15:
        raise ScanMeasurementError(
            "No usable reference detected in the image.",
            instructions=[
                "Place one full A4 sheet or a printed marker next to the foot.",
                "Keep the full reference visible and avoid shadows.",
                "For best results, use a printed marker for scale.",
            ],
            code="reference_not_found",
        )

    side_lengths = np.linalg.norm(best_polygon - np.roll(best_polygon, -1, axis=0), axis=1)
    long_side = float(max(side_lengths))
    short_side = float(min(side_lengths))
    px_per_cm = float(np.mean([short_side / ScanConfig.A4_SHORT_CM, long_side / ScanConfig.A4_LONG_CM]))

    return px_per_cm, best_polygon, {
        **best_meta,
        "reference_ratio": float(best_meta.get("aspect_ratio", 0.0)),
        "reference_fill_ratio": float(best_meta.get("fill_ratio", 0.0)),
        "reference_quality": float(best_score),
    }


#foot segmentation - builds the mask used to isolate the foot from the background.
def _segment_foot_mask(image: np.ndarray) -> np.ndarray:
    # VIVA-SHOW: OpenCV foot segmentation. This separates the foot from the background before measuring.
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    blurred = cv2.GaussianBlur(gray, (5, 5), 0)
    _, otsu_inv = cv2.threshold(blurred, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)

    dark_threshold = min(165, int(np.percentile(gray, 42)))
    _, dark_inv = cv2.threshold(gray, dark_threshold, 255, cv2.THRESH_BINARY_INV)

    hsv = cv2.cvtColor(image, cv2.COLOR_BGR2HSV)
    saturation = hsv[:, :, 1]
    sat_mask = cv2.inRange(saturation, 28, 255)

    ycrcb = cv2.cvtColor(image, cv2.COLOR_BGR2YCrCb)
    skin_mask = cv2.inRange(ycrcb, (0, 128, 112), (255, 180, 170))

    mask = cv2.bitwise_or(otsu_inv, cv2.bitwise_and(dark_inv, sat_mask))
    mask = cv2.bitwise_or(mask, cv2.bitwise_and(dark_inv, skin_mask))
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((11, 11), dtype=np.uint8), iterations=2)
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((7, 7), dtype=np.uint8), iterations=1)
    return mask


def _mask_from_polygon(shape: tuple[int, int], polygon: np.ndarray) -> np.ndarray:
    mask = np.zeros(shape, dtype=np.uint8)
    cv2.drawContours(mask, [polygon.astype(np.int32)], -1, 255, thickness=-1)
    return mask


def _select_foot_contour(mask: np.ndarray, reference_polygon: np.ndarray | None = None) -> np.ndarray:
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    image_area = float(mask.shape[0] * mask.shape[1])
    reference_mask = _mask_from_polygon(mask.shape, reference_polygon) if reference_polygon is not None else None

    best_contour: np.ndarray | None = None
    best_score = -1.0

    for contour in contours:
        area = float(cv2.contourArea(contour))
        if area < image_area * ScanConfig.MIN_FOOT_AREA_RATIO:
            continue

        x, y, width, height = cv2.boundingRect(contour)
        if width < 25 or height < 25:
            continue

        rect = cv2.minAreaRect(contour)
        side_a, side_b = rect[1]
        long_side = max(side_a, side_b)
        short_side = max(min(side_a, side_b), 1e-6)
        elongation = float(long_side / short_side)
        elongation_score = _clip((elongation - 1.1) / 2.8)
        area_score = _clip((area / image_area) / 0.08)
        overlap_penalty = 0.0

        if reference_mask is not None:
            contour_mask = np.zeros_like(mask)
            cv2.drawContours(contour_mask, [contour], -1, 255, thickness=-1)
            overlap = cv2.bitwise_and(contour_mask, reference_mask)
            overlap_ratio = float(np.count_nonzero(overlap) / max(np.count_nonzero(contour_mask), 1))
            if overlap_ratio > 0.80:
                continue
            overlap_penalty = overlap_ratio * 0.5

        score = area_score * 0.70 + elongation_score * 0.30 - overlap_penalty
        if score > best_score:
            best_score = score
            best_contour = contour

    if best_contour is None:
        raise ScanMeasurementError(
            "Foot contour could not be detected.",
            instructions=[
                "Place your foot flat on the floor.",
                "Use a plain background with good lighting.",
                "Keep the full foot visible.",
            ],
            code="foot_not_detected",
        )

    return best_contour


def _point_distance(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.linalg.norm(a.astype(np.float32) - b.astype(np.float32)))


def _slice_width(points: np.ndarray, heel: np.ndarray, axis: np.ndarray, ortho: np.ndarray) -> dict[str, Any] | None:
    rel = points - heel.reshape(1, 2)
    proj = rel @ axis
    length_px = float(np.max(proj))
    if length_px <= 1:
        return None

    start = length_px * ScanConfig.WIDTH_SCAN_START_RATIO
    end = length_px * ScanConfig.WIDTH_SCAN_END_RATIO
    tolerance = max(4.0, length_px * 0.016)

    best: dict[str, Any] | None = None
    for target in np.linspace(start, end, ScanConfig.WIDTH_SCAN_SAMPLES):
        band = np.abs(proj - target) <= tolerance
        band_points = points[band]
        if len(band_points) < 8:
            continue
        band_cross = (band_points - heel.reshape(1, 2)) @ ortho
        cross_min = float(np.min(band_cross))
        cross_max = float(np.max(band_cross))
        width_px = cross_max - cross_min
        if width_px <= 1:
            continue
        point_a = heel + axis * target + ortho * cross_min
        point_b = heel + axis * target + ortho * cross_max
        candidate = {
            "width_px": float(width_px),
            "line": (point_a.astype(np.float32), point_b.astype(np.float32)),
            "band_ratio": float(target / max(length_px, 1e-6)),
            "length_px": float(length_px),
        }
        if best is None or width_px > best["width_px"]:
            best = candidate
    return best


#foot geometry measurement - calculates heel-to-toe length and forefoot width.
def _measure_foot_geometry(contour: np.ndarray, px_per_cm: float) -> dict[str, Any]:
    # VIVA-SHOW: Foot geometry measurement. This calculates heel-to-toe length and widest forefoot width.
    points = contour.reshape(-1, 2).astype(np.float32)
    if len(points) < 12:
        raise ScanMeasurementError("Detected contour is too small for measurement.", code="measurement_failed")

    mean = np.mean(points, axis=0)
    centered = points - mean
    _, _, vt = np.linalg.svd(centered, full_matrices=False)
    axis = vt[0].astype(np.float32)

    projections = centered @ axis
    first = points[int(np.argmin(projections))]
    second = points[int(np.argmax(projections))]

    heel = first.astype(np.float32)
    toe = second.astype(np.float32)
    if abs(float(first[1] - second[1])) >= abs(float(first[0] - second[0])):
        if first[1] < second[1]:
            toe = first.astype(np.float32)
            heel = second.astype(np.float32)
    else:
        if first[0] < second[0]:
            toe = first.astype(np.float32)
            heel = second.astype(np.float32)

    direction = toe - heel
    norm = float(np.linalg.norm(direction))
    if norm <= 1:
        raise ScanMeasurementError("Could not measure foot geometry.", code="measurement_failed")
    direction = direction / norm
    ortho = np.array([-direction[1], direction[0]], dtype=np.float32)
    width_info = _slice_width(points, heel, direction, ortho)
    if width_info is None:
        raise ScanMeasurementError("Could not measure foot geometry.", code="measurement_failed")

    foot_length_cm = float(norm / max(px_per_cm, 1e-6))
    foot_width_cm = float(width_info["width_px"] / max(px_per_cm, 1e-6))
    width_length_ratio = float(foot_width_cm / max(foot_length_cm, 1e-6))

    return {
        "heel_point": heel,
        "toe_point": toe,
        "length_line": (heel, toe),
        "width_line": width_info["line"],
        "foot_length_cm": foot_length_cm,
        "foot_width_cm": foot_width_cm,
        "length_px": float(norm),
        "width_px": float(width_info["width_px"]),
        "width_length_ratio": width_length_ratio,
        "width_band_ratio": float(width_info["band_ratio"]),
    }

#scan confidence scoring - combines reference quality, blur, lighting, and foot shape checks.
def _build_quality(
    measurement: dict[str, Any],
    reference: ReferenceDetectionResult,
    blur_score: float,
    shadow_score: float,
) -> tuple[float, list[str], dict[str, Any]]:
    warnings = list(reference.warnings)

    length_score = _range_score(
        measurement["foot_length_cm"],
        ScanConfig.MIN_FOOT_LENGTH_CM,
        ScanConfig.MAX_FOOT_LENGTH_CM,
        ScanConfig.MIN_FOOT_LENGTH_CM_HARD,
        ScanConfig.MAX_FOOT_LENGTH_CM_HARD,
    )
    width_score = _range_score(
        measurement["foot_width_cm"],
        ScanConfig.MIN_FOOT_WIDTH_CM,
        ScanConfig.MAX_FOOT_WIDTH_CM,
        ScanConfig.MIN_FOOT_WIDTH_CM_HARD,
        ScanConfig.MAX_FOOT_WIDTH_CM_HARD,
    )
    ratio_score = _range_score(
        measurement["width_length_ratio"],
        ScanConfig.MIN_WIDTH_LENGTH_RATIO,
        ScanConfig.MAX_WIDTH_LENGTH_RATIO,
        ScanConfig.MIN_WIDTH_LENGTH_RATIO_HARD,
        ScanConfig.MAX_WIDTH_LENGTH_RATIO_HARD,
    )
    geometry_score = float(np.mean([length_score, width_score, ratio_score]))

    if blur_score < 0.38:
        warnings.append("Image appears blurry. Keep the phone steady and improve lighting.")
    if shadow_score < 0.46:
        warnings.append("Lighting/shadows are reducing measurement confidence.")
    if width_score < 0.55:
        warnings.append(
            "Measured foot width is outside expected range. Ensure the full foot is visible. Use manual entry if needed."
        )
    if length_score < 0.55:
        warnings.append("Measured foot length is outside expected range. Retake the scan from directly above.")
    if ratio_score < 0.55:
        warnings.append("The measured foot shape looks unusual. Retake the scan with the full foot visible.")

    confidence = _clip(
        0.34 * reference.confidence
        + 0.18 * blur_score
        + 0.16 * shadow_score
        + 0.32 * geometry_score
    )

    if confidence < ScanConfig.GOOD_CONFIDENCE_THRESHOLD:
        warnings.append("Retake the scan for the most reliable result.")

    quality = {
        "blur_score": float(blur_score),
        "shadow_score": float(shadow_score),
        "length_score": float(length_score),
        "width_score": float(width_score),
        "ratio_score": float(ratio_score),
        "geometry_score": float(geometry_score),
    }
    return confidence, warnings, quality


def _scale_preview_image(image: np.ndarray) -> np.ndarray:
    height, width = image.shape[:2]
    long_side = max(height, width)
    if long_side <= ScanConfig.PREVIEW_MAX_LONG_SIDE:
        return image
    scale = ScanConfig.PREVIEW_MAX_LONG_SIDE / float(long_side)
    return cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)


def _put_label(image: np.ndarray, text: str, anchor: tuple[int, int], color: tuple[int, int, int]) -> None:
    font = cv2.FONT_HERSHEY_SIMPLEX
    scale = 0.78
    thickness = 2
    (text_width, text_height), baseline = cv2.getTextSize(text, font, scale, thickness)
    x = max(8, int(anchor[0]))
    y = max(text_height + 10, int(anchor[1]))
    cv2.rectangle(
        image,
        (x - 6, y - text_height - 8),
        (x + text_width + 6, y + baseline + 4),
        (28, 28, 28),
        thickness=-1,
    )
    cv2.putText(image, text, (x, y), font, scale, color, thickness, cv2.LINE_AA)


def _render_annotated_preview(
    image: np.ndarray,
    contour: np.ndarray,
    reference: ReferenceDetectionResult,
    measurement: dict[str, Any],
    confidence: float,
    warnings: list[str],
) -> np.ndarray:
    preview = image.copy()

    cv2.polylines(preview, [contour.astype(np.int32)], True, (110, 245, 110), 4, cv2.LINE_AA)
    cv2.polylines(preview, [reference.polygon.astype(np.int32)], True, (0, 255, 255), 3, cv2.LINE_AA)

    heel = tuple(np.round(measurement["heel_point"]).astype(int))
    toe = tuple(np.round(measurement["toe_point"]).astype(int))
    width_a = tuple(np.round(measurement["width_line"][0]).astype(int))
    width_b = tuple(np.round(measurement["width_line"][1]).astype(int))

    cv2.circle(preview, heel, 7, (0, 0, 255), -1, cv2.LINE_AA)
    cv2.circle(preview, toe, 7, (0, 0, 255), -1, cv2.LINE_AA)
    cv2.line(preview, heel, toe, (255, 153, 0), 5, cv2.LINE_AA)
    cv2.line(preview, width_a, width_b, (255, 0, 255), 5, cv2.LINE_AA)

    _put_label(preview, f"Confidence: {round(confidence * 100)}%", (20, 36), (255, 255, 255))
    _put_label(preview, "Heel", (heel[0] + 10, heel[1] - 8), (255, 255, 255))
    _put_label(preview, "Longest toe", (toe[0] + 10, toe[1] - 8), (255, 255, 255))

    length_mid = ((heel[0] + toe[0]) // 2, (heel[1] + toe[1]) // 2)
    width_mid = ((width_a[0] + width_b[0]) // 2, (width_a[1] + width_b[1]) // 2)
    _put_label(preview, f"Length: {measurement['foot_length_cm']:.2f} cm", (length_mid[0] + 10, length_mid[1] - 12), (255, 255, 255))
    _put_label(preview, f"Width: {measurement['foot_width_cm']:.2f} cm", (width_mid[0] + 10, width_mid[1] - 12), (255, 255, 255))

    ref_anchor = tuple(np.round(reference.polygon[0]).astype(int))
    reference_text = "Reference detected" if reference.reference_type == "a4" else "Marker detected"
    _put_label(preview, reference_text, (ref_anchor[0] + 10, ref_anchor[1] - 8), (255, 255, 0))

    if warnings:
        warning = warnings[0]
        _put_label(preview, warning[:90], (16, preview.shape[0] - 24), (240, 240, 240))

    return _scale_preview_image(preview)


def _encode_preview_data_uri(preview: np.ndarray) -> str | None:
    ok, encoded = cv2.imencode(
        ".jpg",
        preview,
        [int(cv2.IMWRITE_JPEG_QUALITY), ScanConfig.PREVIEW_JPEG_QUALITY],
    )
    if not ok:
        return None
    payload = base64.b64encode(encoded.tobytes()).decode("ascii")
    return f"data:image/jpeg;base64,{payload}"


def _save_debug_artifacts(preview: np.ndarray, mask: np.ndarray, output_dir: Path | None) -> dict[str, str]:
    if output_dir is None:
        return {}
    output_dir.mkdir(parents=True, exist_ok=True)
    token = uuid.uuid4().hex
    preview_path = output_dir / f"scan-overlay-{token}.jpg"
    mask_path = output_dir / f"scan-mask-{token}.png"
    cv2.imwrite(str(preview_path), preview)
    cv2.imwrite(str(mask_path), mask)
    return {
        "contour_overlay_path": str(preview_path),
        "mask_path": str(mask_path),
    }


#scan measurement main flow - decodes image, finds reference, measures foot, returns preview.
def measure_foot_from_image(
    *,
    image_bytes: bytes,
    calibration_mode: str = "aruco",
    marker_size_cm: float = 5.0,
    marker_dict: str = "DICT_4X4_50",
    save_debug: bool = False,
    debug_output_dir: Path | None = None,
) -> ScanMeasurementResult:
    image = _decode_image(image_bytes)
    blur_variance, blur_score = _estimate_blur_score(image)
    shadow_ratio, shadow_score = _estimate_shadow_score(image)

    mode = str(calibration_mode or "aruco").strip().lower()
    reference: ReferenceDetectionResult | None = None
    reference_errors: list[ScanMeasurementError] = []

    if mode in {"aruco", "auto", "marker"}:
        try:
            px_per_cm, polygon, meta = _detect_aruco_scale(
                image,
                marker_size_cm=marker_size_cm,
                marker_dict=marker_dict,
            )
            reference = ReferenceDetectionResult(
                reference_type="aruco",
                confidence=float(meta.get("quality", 0.0)),
                warnings=[],
                px_per_cm=px_per_cm,
                polygon=polygon,
                meta=meta,
            )
        except ScanMeasurementError as exc:
            reference_errors.append(exc)
            if mode == "aruco":
                raise

    if reference is None and mode in {"auto", "a4", "marker"}:
        try:
            px_per_cm, polygon, meta = _detect_reference_sheet_scale(image)
            warnings: list[str] = []
            if float(meta.get("reference_quality", 0.0)) < 0.55:
                warnings.append("Reference sheet detection is weak. A printed marker gives more reliable scale.")
            reference = ReferenceDetectionResult(
                reference_type="a4",
                confidence=float(meta.get("reference_quality", 0.0)),
                warnings=warnings,
                px_per_cm=px_per_cm,
                polygon=polygon,
                meta=meta,
            )
        except ScanMeasurementError as exc:
            reference_errors.append(exc)
            if mode == "a4":
                raise

    if reference is None:
        last_error = reference_errors[-1] if reference_errors else None
        raise ScanMeasurementError(
            last_error.reason if last_error else "No usable reference detected in the image.",
            instructions=(
                last_error.instructions
                if last_error
                else [
                    "Place one full A4 sheet or a printed marker next to the foot.",
                    "Keep the full reference visible and avoid shadows.",
                    "For best results, use a printed marker for scale.",
                ]
            ),
            code=last_error.code if last_error else "reference_not_found",
        )

    foot_mask = _segment_foot_mask(image)
    contour = _select_foot_contour(foot_mask, None if reference.reference_type == "a4" else reference.polygon)
    measurement = _measure_foot_geometry(contour, reference.px_per_cm)
    confidence, warnings, quality = _build_quality(measurement, reference, blur_score, shadow_score)

    preview = _render_annotated_preview(image, contour, reference, measurement, confidence, warnings)
    preview_data_uri = _encode_preview_data_uri(preview)
    debug_paths = _save_debug_artifacts(preview, foot_mask, debug_output_dir if save_debug else None)

    debug_info: dict[str, Any] = {
        "reference": {
            "type": reference.reference_type,
            "confidence": float(reference.confidence),
            **reference.meta,
        },
        "measurement": {
            "length_px": float(measurement["length_px"]),
            "width_px": float(measurement["width_px"]),
            "width_length_ratio": float(measurement["width_length_ratio"]),
            "width_band_ratio": float(measurement["width_band_ratio"]),
        },
        "quality": {
            **quality,
            "blur_variance": float(blur_variance),
            "shadow_ratio": float(shadow_ratio),
            "good_threshold": ScanConfig.GOOD_CONFIDENCE_THRESHOLD,
            "usable_threshold": ScanConfig.USABLE_CONFIDENCE_THRESHOLD,
        },
        **debug_paths,
    }

    return ScanMeasurementResult(
        foot_length_cm=float(measurement["foot_length_cm"]),
        foot_width_cm=float(measurement["foot_width_cm"]),
        scan_mode="marker",
        confidence=float(confidence),
        warnings=warnings,
        annotated_image_data_uri=preview_data_uri,
        reference_detected=True,
        reference_type=reference.reference_type,
        reference_confidence=float(reference.confidence),
        reference_warnings=reference.warnings,
        debug_info=debug_info,
    )
