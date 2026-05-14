import { requestDepthMeasurement } from './fitPredictApi';

const depthFeatureEnabled =
  String(import.meta.env.VITE_ENABLE_DEPTH_SCAN || '').toLowerCase() === 'true';

const DEPTH_ADAPTER_KEYS = [
  '__SHOESX_DEPTH_ADAPTER__',
  'ShoesXDepthBridge',
  'DepthScannerBridge',
  'depthScannerBridge',
];

const SUPPORT_UNAVAILABLE_DEFAULT =
  'This device/browser does not support depth scanning for foot measurement.';

const toFiniteNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const clamp01 = (value, fallback = 0.8) => {
  const parsed = toFiniteNumber(value);
  if (parsed === null) return fallback;
  return Math.min(0.99, Math.max(0, parsed));
};

const callFirst = async (adapter, methodNames, ...args) => {
  for (const methodName of methodNames) {
    if (typeof adapter?.[methodName] === 'function') {
      return adapter[methodName](...args);
    }
  }
  return null;
};

// Search: depth scan frontend bridge - finds native browser/app adapters for depth measurement.
const resolveDepthAdapter = () => {
  // VIVA-SHOW: Optional depth integration point. A mobile/native wrapper can expose one of these bridge objects.
  if (typeof window === 'undefined') return null;
  for (const key of DEPTH_ADAPTER_KEYS) {
    const adapter = window[key];
    if (adapter && typeof adapter === 'object') {
      return { adapter, adapterKey: key };
    }
  }
  return null;
};

const hasCaptureMethod = (adapter) =>
  ['captureMeasurement', 'captureDepthMeasurement', 'scan', 'getMeasurement', 'readMeasurement'].some(
    (name) => typeof adapter?.[name] === 'function',
  );

const normalizeSupportResult = (value) => {
  if (typeof value === 'boolean') return { supported: value, reason: '' };
  if (value && typeof value === 'object') {
    return {
      supported: Boolean(value.supported),
      reason: String(value.reason || ''),
    };
  }
  return { supported: true, reason: '' };
};

const normalizeCapturedMeasurement = (value) => {
  if (!value || typeof value !== 'object') return null;

  const footLengthCm = toFiniteNumber(value.foot_length_cm ?? value.footLengthCm);
  const footWidthCm = toFiniteNumber(value.foot_width_cm ?? value.footWidthCm);
  const confidence = clamp01(value.confidence, 0.82);

  const metadata =
    value.metadata && typeof value.metadata === 'object'
      ? value.metadata
      : value.depth_metadata && typeof value.depth_metadata === 'object'
        ? value.depth_metadata
        : null;

  const hasMeasurement = footLengthCm !== null && footWidthCm !== null;
  if (!hasMeasurement && !metadata) return null;

  return {
    extractedMeasurements: hasMeasurement
      ? {
          foot_length_cm: footLengthCm,
          foot_width_cm: footWidthCm,
          confidence,
        }
      : null,
    metadata,
    confidence,
  };
};

// Search: depth support check - tells the Fit Assurance page whether depth scan can run.
export const getDepthSupportDetails = async (options = {}) => {
  const { featureEnabled = depthFeatureEnabled } = options;
  if (!featureEnabled) {
    return {
      supported: false,
      reason: 'Depth scan is disabled for this deployment.',
      adapter: null,
      adapterKey: '',
    };
  }

  const resolved = resolveDepthAdapter();
  if (!resolved) {
    return {
      supported: false,
      reason: SUPPORT_UNAVAILABLE_DEFAULT,
      adapter: null,
      adapterKey: '',
    };
  }

  const { adapter, adapterKey } = resolved;

  const supportProbe = await callFirst(adapter, ['isDepthSupported', 'isSupported']);
  const normalizedSupport = normalizeSupportResult(supportProbe);
  if (!normalizedSupport.supported) {
    return {
      supported: false,
      reason: normalizedSupport.reason || SUPPORT_UNAVAILABLE_DEFAULT,
      adapter: null,
      adapterKey: '',
    };
  }

  if (!hasCaptureMethod(adapter)) {
    return {
      supported: false,
      reason: SUPPORT_UNAVAILABLE_DEFAULT,
      adapter: null,
      adapterKey: '',
    };
  }

  return {
    supported: true,
    reason: '',
    adapter,
    adapterKey,
  };
};

export const isDepthSupported = async (options = {}) => {
  const result = await getDepthSupportDetails(options);
  return result.supported;
};

export const getDepthSupportReason = async (options = {}) => {
  const result = await getDepthSupportDetails(options);
  return result.reason;
};

export const startDepthScan = async (options = {}) => {
  const support = await getDepthSupportDetails(options);
  if (!support.supported || !support.adapter) {
    throw new Error(support.reason || SUPPORT_UNAVAILABLE_DEFAULT);
  }

  await callFirst(support.adapter, ['startDepthScan', 'startScan', 'start'], {
    preview: true,
    ...options,
  });
};

export const stopDepthScan = async (options = {}) => {
  const support = await getDepthSupportDetails(options);
  if (!support.supported || !support.adapter) return;
  await callFirst(support.adapter, ['stopDepthScan', 'stopScan', 'stop']);
};

// Search: depth capture - asks the native adapter for a foot measurement payload.
export const captureDepthScan = async (options = {}) => {
  const support = await getDepthSupportDetails(options);
  if (!support.supported || !support.adapter) {
    throw new Error(support.reason || SUPPORT_UNAVAILABLE_DEFAULT);
  }

  const raw = await callFirst(
    support.adapter,
    ['captureMeasurement', 'captureDepthMeasurement', 'scan', 'getMeasurement', 'readMeasurement'],
    options,
  );
  const normalized = normalizeCapturedMeasurement(raw);
  if (!normalized) {
    throw new Error('Depth scan could not capture a valid measurement.');
  }
  return normalized;
};

// Search: submit depth measurement - forwards depth values to the FastAPI backend.
export const submitDepthMeasurement = async ({
  extractedMeasurements,
  metadata,
  confidence,
} = {}) => {
  // VIVA-SHOW: Depth measurements become backend API data here before the ML recommendation step.
  const payload = {};
  if (extractedMeasurements) {
    payload.extracted_measurements = {
      foot_length_cm: Number(extractedMeasurements.foot_length_cm),
      foot_width_cm: Number(extractedMeasurements.foot_width_cm),
      confidence: clamp01(extractedMeasurements.confidence ?? confidence, 0.82),
    };
  }
  if (metadata && typeof metadata === 'object') {
    payload.metadata = metadata;
  }
  if (confidence !== undefined) {
    payload.confidence = clamp01(confidence, 0.82);
  }
  return requestDepthMeasurement(payload);
};
