const DEFAULT_API_BASE_URL = 'http://localhost:8000';

const trimTrailingSlash = (value) => String(value || '').replace(/\/+$/, '');
const normalizeText = (value) => String(value || '').trim();

export const FIT_API_BASE_URL = trimTrailingSlash(import.meta.env.VITE_FIT_API_URL || DEFAULT_API_BASE_URL);

const toTitleCase = (value, fallback) => {
  const text = normalizeText(value);
  if (!text) return fallback;
  return text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
};

const parseApiError = async (response, fallbackMessage) => {
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (response.ok) return payload;

  if (typeof payload?.detail === 'string') {
    throw new Error(payload.detail);
  }

  if (payload?.detail?.reason) {
    const instructions = Array.isArray(payload.detail.instructions)
      ? ` ${payload.detail.instructions.join(' ')}`
      : '';
    throw new Error(`${payload.detail.reason}${instructions}`);
  }

  if (Array.isArray(payload?.detail) && payload.detail[0]?.msg) {
    throw new Error(payload.detail[0].msg);
  }

  throw new Error(fallbackMessage);
};

export const normalizeGenderForApi = (value) => {
  const text = normalizeText(value).toLowerCase();
  if (text.startsWith('m')) return 'Male';
  if (text.startsWith('f')) return 'Female';
  return 'Unisex';
};

export const normalizePreferredFitForApi = (value) => {
  const text = normalizeText(value).toLowerCase();
  if (text === 'wide' || text === 'roomy' || text === 'relaxed' || text === 'loose') return 'Wide';
  return 'Regular';
};

export const normalizeCategoryForApi = (value) => {
  const text = normalizeText(value).toLowerCase();
  if (!text) return 'Running';
  if (text.includes('formal') || text.includes('oxford')) return 'Formal';
  if (text.includes('trail') || text.includes('hiking')) return 'Sneaker';
  if (text.includes('run')) return 'Running';
  if (
    text.includes('sport') ||
    text.includes('athlet') ||
    text.includes('court') ||
    text.includes('gym') ||
    text.includes('football') ||
    text.includes('soccer')
  ) {
    return 'Sport';
  }
  if (text.includes('casual') || text.includes('sneaker')) return 'Sneaker';
  return 'Running';
};

export const formatUkSize = (value) => String(value ?? '').replace(/^UK\s*/i, '').trim();

export async function requestSizePrediction(payload) {
  const response = await fetch(`${FIT_API_BASE_URL}/api/size/predict`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      gender: toTitleCase(payload?.gender, 'Unisex'),
      category: toTitleCase(payload?.category, 'Running'),
      fit_preference: toTitleCase(payload?.fit_preference || payload?.preferredFit, 'Regular'),
      foot_length_cm: Number(payload?.foot_length_cm ?? payload?.footLengthCm),
      foot_width_cm: Number(payload?.foot_width_cm ?? payload?.footWidthCm),
      extra_cm: Number(payload?.extra_cm ?? payload?.extraCm ?? 1.5),
    }),
  });

  const parsed = await parseApiError(
    response,
    `Size prediction request failed with status ${response.status}.`,
  );

  return {
    recommended: parsed?.recommended || { uk: null, eu: null, us: null },
    inputsUsed: parsed?.inputs_used || {},
    confidence: Number(parsed?.confidence) || 0,
    sizeBand: parsed?.size_band || null,
    message: parsed?.message || '',
    modelVersion: parsed?.model_version || '',
    debug: parsed?.debug || null,
  };
}

export async function requestMarkerMeasurement({
  imageFile,
  calibrationMode = 'aruco',
  markerSizeCm = 5.0,
  markerDict = 'DICT_4X4_50',
}) {
  const formData = new FormData();
  formData.append('image', imageFile);
  formData.append('calibration_mode', String(calibrationMode));
  formData.append('marker_size_cm', String(markerSizeCm));
  formData.append('marker_dict', String(markerDict));

  const response = await fetch(`${FIT_API_BASE_URL}/api/scan/measure`, {
    method: 'POST',
    body: formData,
  });

  const parsed = await parseApiError(
    response,
    `Scan measurement request failed with status ${response.status}.`,
  );

  return {
    footLengthCm: Number(parsed?.foot_length_cm),
    footWidthCm: Number(parsed?.foot_width_cm),
    scanMode: parsed?.scan_mode || 'marker',
    confidence: Number(parsed?.confidence) || 0,
    referenceDetected: Boolean(parsed?.reference_detected),
    referenceType: parsed?.reference_type || null,
    referenceConfidence: Number(parsed?.reference_confidence) || 0,
    referenceWarnings: Array.isArray(parsed?.reference_warnings) ? parsed.reference_warnings : [],
    warnings: Array.isArray(parsed?.warnings) ? parsed.warnings : [],
    annotatedImageDataUri: parsed?.annotated_image_data_uri || '',
    annotatedImageUrl: parsed?.annotated_image_url || '',
    debugInfo: parsed?.debug_info || null,
  };
}

export async function requestDepthMeasurement(payload) {
  const response = await fetch(`${FIT_API_BASE_URL}/api/scan/depth-measure`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {}),
  });

  const parsed = await parseApiError(
    response,
    `Depth measurement request failed with status ${response.status}.`,
  );

  return {
    footLengthCm: Number(parsed?.foot_length_cm),
    footWidthCm: Number(parsed?.foot_width_cm),
    scanMode: parsed?.scan_mode || 'depth',
    confidence: Number(parsed?.confidence) || 0,
    debugInfo: parsed?.debug_info || null,
  };
}

export async function requestRecommendFromScan(payload) {
  const response = await fetch(`${FIT_API_BASE_URL}/api/size/recommend-from-scan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      gender: toTitleCase(payload?.gender, 'Unisex'),
      category: toTitleCase(payload?.category, 'Running'),
      fit_preference: toTitleCase(payload?.fit_preference || payload?.preferredFit, 'Regular'),
      extra_cm: Number(payload?.extra_cm ?? payload?.extraCm ?? 1.5),
      scan_mode: payload?.scan_mode || payload?.scanMode || 'manual',
      confidence: Number(payload?.confidence ?? 0),
      foot_length_cm: Number(payload?.foot_length_cm ?? payload?.footLengthCm),
      foot_width_cm: Number(payload?.foot_width_cm ?? payload?.footWidthCm),
    }),
  });

  const parsed = await parseApiError(
    response,
    `Recommendation from scan failed with status ${response.status}.`,
  );

  return {
    scan: parsed?.scan || null,
    recommendation: parsed?.recommendation || null,
  };
}

export async function requestFitPrediction(payload) {
  const response = await fetch(`${FIT_API_BASE_URL}/predict`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      gender: normalizeGenderForApi(payload?.gender),
      category: normalizeCategoryForApi(payload?.category || 'Running'),
      preferredFit: normalizePreferredFitForApi(payload?.preferredFit),
      footLengthCm: Number(payload?.footLengthCm),
      footWidthCm: Number(payload?.footWidthCm),
      extraCm: Number(payload?.extraCm ?? 1.5),
    }),
  });

  const parsed = await parseApiError(
    response,
    `Fit prediction request failed with status ${response.status}.`,
  );

  return {
    recommendedSizeUK: formatUkSize(parsed?.recommendedSizeUK),
    confidence: Number(parsed?.confidence) || 0,
    riskLevel: String(parsed?.riskLevel || 'High'),
    recommendedSizeEU: Number(parsed?.recommendedSizeEU) || null,
    recommendedSizeUS: Number(parsed?.recommendedSizeUS) || null,
    sizeBandUK: parsed?.sizeBandUK || null,
    modelVersion: parsed?.modelVersion || '',
  };
}
