from __future__ import annotations

from typing import Any, Literal, Optional

from pydantic import AliasChoices, BaseModel, ConfigDict, Field, field_validator


def _normalize_text(value: str, fallback: str) -> str:
    text = str(value or "").strip()
    return text.title() if text else fallback


#AI prediction request model - validates manual foot measurements before inference.
class SizePredictRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="ignore")

    gender: str = Field(default="Unisex")
    category: str = Field(default="Running")
    fit_preference: str = Field(
        default="Regular",
        validation_alias=AliasChoices("fit_preference", "preferredFit"),
    )
    foot_length_cm: float = Field(validation_alias=AliasChoices("foot_length_cm", "footLengthCm"))
    foot_width_cm: float = Field(validation_alias=AliasChoices("foot_width_cm", "footWidthCm"))
    extra_cm: float = Field(default=1.5, validation_alias=AliasChoices("extra_cm", "allowance_cm", "extraCm"))

    @field_validator("gender", mode="before")
    @classmethod
    def validate_gender(cls, value: str) -> str:
        return _normalize_text(value, "Unisex")

    @field_validator("category", mode="before")
    @classmethod
    def validate_category(cls, value: str) -> str:
        return _normalize_text(value, "Running")

    @field_validator("fit_preference", mode="before")
    @classmethod
    def validate_fit_preference(cls, value: str) -> str:
        text = _normalize_text(value, "Regular")
        synonyms = {
            "Snug": "Regular",
            "Tight": "Regular",
            "Roomy": "Wide",
            "Loose": "Wide",
        }
        return synonyms.get(text, text)

    @field_validator("foot_length_cm")
    @classmethod
    def validate_foot_length(cls, value: float) -> float:
        if value < 10 or value > 40:
            raise ValueError("foot_length_cm must be between 10 and 40 cm.")
        return value

    @field_validator("foot_width_cm")
    @classmethod
    def validate_foot_width(cls, value: float) -> float:
        if value < 5 or value > 20:
            raise ValueError("foot_width_cm must be between 5 and 20 cm.")
        return value

    @field_validator("extra_cm")
    @classmethod
    def validate_extra(cls, value: float) -> float:
        if value < 0 or value > 5:
            raise ValueError("extra_cm must be between 0 and 5 cm.")
        return value


class RecommendedSizeSet(BaseModel):
    uk: float
    eu: float
    us: float


class InputsUsed(BaseModel):
    foot_length_cm: float
    foot_width_cm: float
    extra_cm: float
    effective_length_cm: float


class SizeBand(BaseModel):
    min_uk: float
    max_uk: float


#AI prediction response model - shape returned by the size recommendation endpoint.
class SizePredictResponse(BaseModel):
    recommended: RecommendedSizeSet
    inputs_used: InputsUsed
    confidence: float
    size_band: SizeBand
    message: str
    model_version: str
    debug: Optional[dict[str, Any]] = None


class LegacyPredictResponse(BaseModel):
    recommendedSizeUK: str
    confidence: float
    riskLevel: Literal["Low", "Medium", "High"]
    recommendedSizeEU: Optional[float] = None
    recommendedSizeUS: Optional[float] = None
    sizeBandUK: Optional[SizeBand] = None
    modelVersion: Optional[str] = None


#scan measurement response model - output from marker/depth/manual measurement flows.
class ScanMeasureResponse(BaseModel):
    foot_length_cm: float
    foot_width_cm: float
    scan_mode: Literal["marker", "depth", "manual"]
    confidence: float
    reference_detected: bool = False
    reference_type: Optional[Literal["aruco", "a4"]] = None
    reference_confidence: float = 0.0
    reference_warnings: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    annotated_image_data_uri: Optional[str] = None
    annotated_image_url: Optional[str] = None
    debug_info: Optional[dict[str, Any]] = None


class DepthExtractedMeasurements(BaseModel):
    foot_length_cm: float
    foot_width_cm: float
    confidence: float = 0.82


class DepthMeasureRequest(BaseModel):
    model_config = ConfigDict(extra="allow")
    extracted_measurements: Optional[DepthExtractedMeasurements] = None
    metadata: Optional[dict[str, Any]] = None
    confidence: float = 0.74


#scan-to-AI request model - scan measurements plus user preferences for recommendation.
class RecommendFromScanRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="ignore")

    gender: str = "Unisex"
    category: str = "Running"
    fit_preference: str = Field(
        default="Regular",
        validation_alias=AliasChoices("fit_preference", "preferredFit"),
    )
    extra_cm: float = Field(default=1.5, validation_alias=AliasChoices("extra_cm", "allowance_cm", "extraCm"))
    scan_mode: Literal["marker", "depth", "manual"]
    confidence: float = 0.0
    foot_length_cm: float = Field(validation_alias=AliasChoices("foot_length_cm", "footLengthCm"))
    foot_width_cm: float = Field(validation_alias=AliasChoices("foot_width_cm", "footWidthCm"))

    @field_validator("gender", mode="before")
    @classmethod
    def normalize_gender(cls, value: str) -> str:
        return _normalize_text(value, "Unisex")

    @field_validator("category", mode="before")
    @classmethod
    def normalize_category(cls, value: str) -> str:
        return _normalize_text(value, "Running")

    @field_validator("fit_preference", mode="before")
    @classmethod
    def normalize_fit(cls, value: str) -> str:
        text = _normalize_text(value, "Regular")
        return {"Roomy": "Wide", "Loose": "Wide", "Snug": "Regular", "Tight": "Regular"}.get(text, text)

    @field_validator("foot_length_cm")
    @classmethod
    def validate_foot_length(cls, value: float) -> float:
        if value < 10 or value > 40:
            raise ValueError("foot_length_cm must be between 10 and 40 cm.")
        return value

    @field_validator("foot_width_cm")
    @classmethod
    def validate_foot_width(cls, value: float) -> float:
        if value < 5 or value > 20:
            raise ValueError("foot_width_cm must be between 5 and 20 cm.")
        return value


class RecommendFromScanResponse(BaseModel):
    scan: ScanMeasureResponse
    recommendation: SizePredictResponse
