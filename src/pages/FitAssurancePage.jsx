import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useSite } from '../context/SiteContext';
import {
  normalizeCategoryForApi,
  normalizeGenderForApi,
  normalizePreferredFitForApi,
  requestMarkerMeasurement,
  requestRecommendFromScan,
} from '../lib/fitPredictApi';
import {
  captureDepthScan,
  getDepthSupportDetails,
  getDepthSupportReason,
  isDepthSupported,
  startDepthScan,
  stopDepthScan,
  submitDepthMeasurement,
} from '../lib/depthScanAdapter';
import { getUserMeasurements, saveUserMeasurements } from '../services/firestoreProfile';
import { saveShoeSizeScan } from '../services/shoeSizeScansService';

const STEP_LABELS = ['Preferences', 'Mode', 'Capture', 'Review', 'Result'];
const depthEnabled = String(import.meta.env.VITE_ENABLE_DEPTH_SCAN || '').toLowerCase() === 'true';
const depthDebugEnabled =
  String(import.meta.env.VITE_ENABLE_DEPTH_DEBUG || '').toLowerCase() === 'true' ||
  import.meta.env.DEV;
const markerInstructions = [
  'Place your foot flat on the floor.',
  'Place one full A4 sheet or a printed marker next to your foot.',
  'Keep the full reference visible.',
  'Capture from directly above.',
  'Show only a small area above the ankle.',
];

const formatNum = (value, digits = 2) => {
  const number = Number(value);
  return Number.isFinite(number) ? number.toFixed(digits) : '-';
};

export default function FitAssurancePage() {
  const { user, hasSupabaseConfig } = useAuth();
  const { measurements, saveMeasurements } = useSite();

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);

  const [step, setStep] = useState(1);
  const [preferences, setPreferences] = useState({
    gender: 'Male',
    category: 'Running',
    fitPreference: 'Regular',
  });
  const [scanMode, setScanMode] = useState('marker');
  const [extraCm, setExtraCm] = useState('1.5');

  const [cameraOn, setCameraOn] = useState(false);
  const [scanFile, setScanFile] = useState(null);
  const [scanPreview, setScanPreview] = useState('');
  const [scanError, setScanError] = useState('');
  const [scanBusy, setScanBusy] = useState(false);

  const [manualLength, setManualLength] = useState('');
  const [manualWidth, setManualWidth] = useState('');
  const [simulatedDepthLength, setSimulatedDepthLength] = useState('');
  const [simulatedDepthWidth, setSimulatedDepthWidth] = useState('');
  const [depthSupportStatus, setDepthSupportStatus] = useState('idle');
  const [depthSupportReason, setDepthSupportReason] = useState('');
  const [depthAdapterKey, setDepthAdapterKey] = useState('');
  const [depthScanStatus, setDepthScanStatus] = useState('Not started.');
  const [depthPreviewActive, setDepthPreviewActive] = useState(false);
  const [depthConfidence, setDepthConfidence] = useState(null);

  const [measurement, setMeasurement] = useState(null);
  const [recommendation, setRecommendation] = useState(null);
  const [recommendBusy, setRecommendBusy] = useState(false);
  const [recommendError, setRecommendError] = useState('');
  const [saveNotice, setSaveNotice] = useState('');

  const shopLink = useMemo(() => {
    const params = new URLSearchParams();
    if (preferences.category) params.set('category', preferences.category);
    if (recommendation?.recommended?.uk) params.set('size', `UK ${recommendation.recommended.uk}`);
    return `/products?${params.toString()}`;
  }, [preferences.category, recommendation?.recommended?.uk]);

  useEffect(() => {
    if (!measurements) return;
    setManualLength(measurements.length ? String(measurements.length) : '');
    setManualWidth(measurements.width ? String(measurements.width) : '');
    setPreferences((current) => ({
      ...current,
      gender: measurements.gender || current.gender,
      category: measurements.category || current.category,
      fitPreference: measurements.preferredFit || current.fitPreference,
    }));
  }, [measurements]);

  useEffect(() => {
    let active = true;
    if (!user?.uid || !hasSupabaseConfig) return () => {};

    getUserMeasurements(user.uid)
      .then((remote) => {
        if (!active || !remote) return;
        setManualLength(remote.length ? String(remote.length) : '');
        setManualWidth(remote.width ? String(remote.width) : '');
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [hasSupabaseConfig, user?.uid]);

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
      if (scanPreview?.startsWith('blob:')) {
        URL.revokeObjectURL(scanPreview);
      }
    };
  }, [scanPreview]);

  useEffect(() => {
    let active = true;
    if (step !== 3 || scanMode !== 'depth') return () => {};

    setScanError('');
    setDepthSupportStatus('checking');
    setDepthSupportReason('');
    setDepthAdapterKey('');
    setDepthScanStatus('Checking device support...');
    setDepthPreviewActive(false);
    setDepthConfidence(null);

    const probeDepthSupport = async () => {
      try {
        const [supported, reason, details] = await Promise.all([
          isDepthSupported({ featureEnabled: depthEnabled }),
          getDepthSupportReason({ featureEnabled: depthEnabled }),
          getDepthSupportDetails({ featureEnabled: depthEnabled }),
        ]);
        if (!active) return;

        if (supported && details.supported) {
          setDepthSupportStatus('supported');
          setDepthAdapterKey(details.adapterKey || 'native-adapter');
          setDepthScanStatus('Depth support available. Start scan to capture measurements.');
          return;
        }

        setDepthSupportStatus('unsupported');
        setDepthSupportReason(
          reason || details.reason || 'Depth scan is not available on this device.',
        );
        setDepthScanStatus('Depth scan unavailable.');
      } catch (error) {
        if (!active) return;
        setDepthSupportStatus('unsupported');
        setDepthSupportReason(error?.message || 'Depth scan is not available on this device.');
        setDepthScanStatus('Depth scan unavailable.');
      }
    };

    probeDepthSupport();

    return () => {
      active = false;
      stopDepthScan({ featureEnabled: depthEnabled }).catch(() => {});
    };
  }, [scanMode, step]);

  const resetScanArtifacts = () => {
    setMeasurement(null);
    setRecommendation(null);
    setRecommendError('');
    setSaveNotice('');
    setScanError('');
  };

  const loadScanFile = (file) => {
    if (!file) return;
    if (scanPreview?.startsWith('blob:')) {
      URL.revokeObjectURL(scanPreview);
    }
    setScanFile(file);
    setScanPreview(URL.createObjectURL(file));
    resetScanArtifacts();
  };

  const startCamera = async () => {
    setScanError('');
    try {
      // VIVA-SHOW: Browser camera external API. This opens the phone/laptop camera for foot scanning.
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraOn(true);
    } catch (error) {
      setScanError(error?.message || 'Unable to access camera.');
    }
  };

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setCameraOn(false);
  };

  const captureFrame = async () => {
    if (!videoRef.current || !canvasRef.current) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    if (!blob) return;
    loadScanFile(new File([blob], `foot-scan-${Date.now()}.jpg`, { type: 'image/jpeg' }));
  };

  //marker scan flow - uploads the captured image and stores measured length/width.
  const runMarkerScan = async () => {
    if (!scanFile) {
      setScanError('Capture or upload a foot image first.');
      return;
    }

    setScanBusy(true);
    setScanError('');
    try {
      // VIVA-SHOW: Marker scan flow. The captured/uploaded image goes to FastAPI, then OpenCV measures it.
      const result = await requestMarkerMeasurement({
        imageFile: scanFile,
        calibrationMode: 'auto',
      });
      setMeasurement({
        footLengthCm: result.footLengthCm,
        footWidthCm: result.footWidthCm,
        scanMode: 'marker',
        confidence: result.confidence,
        referenceDetected: result.referenceDetected,
        referenceType: result.referenceType,
        referenceConfidence: result.referenceConfidence,
        referenceWarnings: result.referenceWarnings || [],
        warnings: result.warnings || [],
        annotatedImageDataUri: result.annotatedImageDataUri || '',
        annotatedImageUrl: result.annotatedImageUrl || '',
        debugInfo: result.debugInfo || null,
      });
      setStep(4);
    } catch (error) {
      setScanError(error?.message || 'Marker scan failed.');
    } finally {
      setScanBusy(false);
    }
  };
  // Search: depth scan flow - asks the depth adapter for measurements before recommendation.
  const runDepthScan = async () => {
    setScanBusy(true);
    setScanError('');
    setDepthScanStatus('Starting depth scan...');
    setDepthConfidence(null);
    try {
      // VIVA-SHOW: Depth scan flow. A native/browser bridge captures depth measurements before ML prediction.
      await startDepthScan({ featureEnabled: depthEnabled });
      setDepthPreviewActive(true);
      setDepthScanStatus('Capturing depth measurement...');
      const captured = await captureDepthScan({ featureEnabled: depthEnabled });
      setDepthScanStatus('Processing captured data...');
      const result = await submitDepthMeasurement({
        extractedMeasurements: captured.extractedMeasurements,
        metadata: captured.metadata,
        confidence: captured.confidence,
      });
      setMeasurement({
        footLengthCm: result.footLengthCm,
        footWidthCm: result.footWidthCm,
        scanMode: 'depth',
        confidence: result.confidence,
        referenceDetected: false,
        referenceType: null,
        referenceConfidence: 0,
        referenceWarnings: [],
        warnings: [],
        annotatedImageDataUri: '',
        annotatedImageUrl: '',
        debugInfo: result.debugInfo || null,
      });
      setDepthConfidence(result.confidence);
      setDepthScanStatus('Depth scan complete. Review your measurements, then continue.');
    } catch (error) {
      setScanError(error?.message || 'Depth scan failed.');
      setDepthScanStatus('Depth scan failed. Check lighting and retry.');
    } finally {
      await stopDepthScan({ featureEnabled: depthEnabled }).catch(() => {});
      setDepthPreviewActive(false);
      setScanBusy(false);
    }
  };

  //simulated depth flow - developer/demo path for testing depth measurements.
  const runSimulatedDepthScan = async () => {
    const length = Number(simulatedDepthLength);
    const width = Number(simulatedDepthWidth);
    if (!Number.isFinite(length) || length < 10 || length > 40) {
      setScanError('Simulated depth length must be between 10 and 40 cm.');
      return;
    }
    if (!Number.isFinite(width) || width < 5 || width > 20) {
      setScanError('Simulated depth width must be between 5 and 20 cm.');
      return;
    }

    setScanBusy(true);
    setScanError('');
    setDepthScanStatus('Submitting simulated depth measurement...');
    try {
      const result = await submitDepthMeasurement({
        extractedMeasurements: {
          foot_length_cm: length,
          foot_width_cm: width,
          confidence: 0.82,
        },
        confidence: 0.82,
      });
      setMeasurement({
        footLengthCm: result.footLengthCm,
        footWidthCm: result.footWidthCm,
        scanMode: 'depth',
        confidence: result.confidence,
        referenceDetected: false,
        referenceType: null,
        referenceConfidence: 0,
        referenceWarnings: [],
        warnings: [],
        annotatedImageDataUri: '',
        annotatedImageUrl: '',
        debugInfo: result.debugInfo || null,
      });
      setDepthConfidence(result.confidence);
      setDepthScanStatus('Simulated depth measurement ready for review.');
    } catch (error) {
      setScanError(error?.message || 'Simulated depth submission failed.');
      setDepthScanStatus('Unable to use simulated depth values.');
    } finally {
      setScanBusy(false);
    }
  };

  //manual measurement flow - fallback when camera/depth scan is unavailable.
  const useManual = () => {
    const length = Number(manualLength);
    const width = Number(manualWidth);
    if (!Number.isFinite(length) || length < 10 || length > 40) {
      setScanError('Manual foot length must be between 10 and 40 cm.');
      return;
    }
    if (!Number.isFinite(width) || width < 5 || width > 20) {
      setScanError('Manual foot width must be between 5 and 20 cm.');
      return;
    }
    setMeasurement({
      footLengthCm: length,
      footWidthCm: width,
      scanMode: 'manual',
      confidence: 0.55,
      referenceDetected: false,
      referenceType: null,
      referenceConfidence: 0,
      referenceWarnings: [],
      warnings: [],
      annotatedImageDataUri: '',
      annotatedImageUrl: '',
      debugInfo: null,
    });
    setScanError('');
    setStep(4);
  };

  //AI recommendation flow - sends final measurements to the ML size predictor.
  const getRecommendation = async () => {
    // VIVA-SHOW: Fit Assurance result button. This turns manual/marker/depth measurements into an AI size.
    // AI FEATURE: Fit Assurance recommendation button
    // This is the frontend action that turns foot measurements into an AI size recommendation.
    // The model itself runs in FastAPI; this page sends the inputs and displays the result.
    if (!measurement) {
      setRecommendError('No measurement available.');
      return;
    }

    setRecommendBusy(true);
    setRecommendError('');
    setSaveNotice('');
    try {
      const result = await requestRecommendFromScan({
        gender: normalizeGenderForApi(preferences.gender),
        category: normalizeCategoryForApi(preferences.category),
        preferredFit: normalizePreferredFitForApi(preferences.fitPreference),
        footLengthCm: measurement.footLengthCm,
        footWidthCm: measurement.footWidthCm,
        extraCm: Number(extraCm),
        scanMode: measurement.scanMode,
        confidence: measurement.confidence,
      });
      const prediction = result?.recommendation;
      if (!prediction) throw new Error('Recommendation API returned no prediction.');
      setRecommendation(prediction);
      setStep(5);

      const localMeasurement = {
        gender: preferences.gender,
        category: preferences.category,
        preferredFit: preferences.fitPreference,
        length: measurement.footLengthCm,
        width: measurement.footWidthCm,
      };
      saveMeasurements(localMeasurement);

      if (hasSupabaseConfig && user?.uid) {
        await saveUserMeasurements(user.uid, localMeasurement).catch(() => {});
      }

      await saveShoeSizeScan({
        userId: user?.uid || null,
        gender: preferences.gender,
        category: preferences.category,
        fitPreference: preferences.fitPreference,
        scanMode: measurement.scanMode,
        footLengthCm: measurement.footLengthCm,
        footWidthCm: measurement.footWidthCm,
        effectiveLengthCm: Number(measurement.footLengthCm) + Number(extraCm || 1.5),
        recommendedUk: prediction?.recommended?.uk,
        recommendedEu: prediction?.recommended?.eu,
        recommendedUs: prediction?.recommended?.us,
        confidence: prediction?.confidence,
        debugPath: measurement?.debugInfo?.contour_overlay_path || null,
      }).catch(() => {});

      setSaveNotice('Recommendation generated and synced.');
    } catch (error) {
      setRecommendError(error?.message || 'Failed to generate recommendation.');
    } finally {
      setRecommendBusy(false);
    }
  };

  const selectScanMode = (mode) => {
    setScanMode(mode);
    setScanError('');
    setDepthScanStatus('Not started.');
    setDepthConfidence(null);
    setMeasurement((current) => (current?.scanMode === mode ? current : null));
  };

  const canContinueFromCapture =
    Boolean(measurement) &&
    measurement.scanMode === scanMode &&
    Number.isFinite(Number(measurement.footLengthCm)) &&
    Number.isFinite(Number(measurement.footWidthCm));

  const markerAnnotatedImage =
    measurement?.annotatedImageDataUri || measurement?.annotatedImageUrl || '';
  const measurementWarnings = Array.isArray(measurement?.warnings) ? measurement.warnings : [];
  const lowScanConfidence =
    measurement?.scanMode === 'marker' &&
    Number(measurement?.confidence || 0) < 0.35;

  const retakeMarkerScan = () => {
    resetScanArtifacts();
    selectScanMode('marker');
    setStep(3);
  };

  const switchToManualFromReview = () => {
    resetScanArtifacts();
    selectScanMode('manual');
    setStep(3);
  };

  const confidence = Math.round(
    Number(recommendation?.confidence || measurement?.confidence || 0) * 100,
  );

  return (
    <div className="space-y-6">
      <section className="panel space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-bold">AI Size Finder</h1>
          <span className="rounded-full border border-cyan-400/70 bg-cyan-50 px-3 py-1 text-xs font-semibold text-cyan-700 dark:bg-cyan-900/30 dark:text-cyan-200">
            Confidence {Number.isFinite(confidence) ? confidence : 0}%
          </span>
        </div>
        <div className="grid gap-2 sm:grid-cols-5">
          {STEP_LABELS.map((label, index) => (
            <div
              key={label}
              className={`rounded-xl border px-3 py-2 text-sm ${
                index + 1 === step
                  ? 'border-cyan-500 bg-cyan-50 text-cyan-700 dark:bg-cyan-900/40 dark:text-cyan-200'
                  : index + 1 < step
                    ? 'border-emerald-400 bg-emerald-50 text-emerald-700 dark:border-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-200'
                    : 'border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300'
              }`}
            >
              <span className="font-semibold">{index + 1}.</span> {label}
            </div>
          ))}
        </div>
      </section>

      {step === 1 ? (
        <section className="panel space-y-4">
          <h2 className="text-xl font-semibold">Step 1: Preferences</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <label>
              <span className="label">Gender</span>
              <select
                className="input"
                value={preferences.gender}
                onChange={(e) => setPreferences((current) => ({ ...current, gender: e.target.value }))}
              >
                <option>Male</option>
                <option>Female</option>
                <option>Unisex</option>
              </select>
            </label>
            <label>
              <span className="label">Category</span>
              <select
                className="input"
                value={preferences.category}
                onChange={(e) => setPreferences((current) => ({ ...current, category: e.target.value }))}
              >
                <option>Running</option>
                <option>Sport</option>
                <option>Formal</option>
                <option>Sneaker</option>
              </select>
            </label>
            <label>
              <span className="label">Fit Preference</span>
              <select
                className="input"
                value={preferences.fitPreference}
                onChange={(e) =>
                  setPreferences((current) => ({ ...current, fitPreference: e.target.value }))
                }
              >
                <option>Regular</option>
                <option>Wide</option>
              </select>
            </label>
          </div>
          <div className="flex justify-end">
            <button className="btn-primary" onClick={() => setStep(2)}>
              Select Scan Mode
            </button>
          </div>
        </section>
      ) : null}

      {step === 2 ? (
        <section className="panel space-y-4">
          <h2 className="text-xl font-semibold">Step 2: Mode</h2>
          <div className="grid gap-3 md:grid-cols-3">
            {['marker', 'depth', 'manual'].map((mode) => {
              const title =
                mode === 'marker' ? 'Camera Marker' : mode === 'depth' ? 'Depth Scan' : 'Manual';
              const description =
                mode === 'marker'
                  ? 'Use camera + printed marker or full A4 reference.'
                  : mode === 'depth'
                    ? 'Use device depth sensor when available.'
                    : 'Enter your measurements directly.';
              return (
                <button
                  key={mode}
                  onClick={() => selectScanMode(mode)}
                  className={`rounded-xl border p-4 text-left ${
                    scanMode === mode
                      ? 'border-cyan-500 bg-cyan-50 dark:bg-cyan-900/30'
                      : 'border-slate-300 dark:border-slate-700'
                  }`}
                >
                  <p className="font-semibold">{title}</p>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{description}</p>
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between">
            <button className="btn-secondary" onClick={() => setStep(1)}>
              Back
            </button>
            <button className="btn-primary" onClick={() => setStep(3)}>
              Go to Capture
            </button>
          </div>
        </section>
      ) : null}

      {step === 3 ? (
        <section className="panel space-y-4">
          <h2 className="text-xl font-semibold">Step 3: Capture/Input</h2>
          {scanMode === 'marker' ? (
            <div className="space-y-4">
              <div className="grid gap-4 lg:grid-cols-[1.05fr,0.95fr]">
                <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/30">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Best capture setup
                  </p>
                  <ul className="mt-3 space-y-2 text-sm text-slate-600 dark:text-slate-300">
                    {markerInstructions.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-2xl border border-cyan-200 bg-cyan-50/60 p-4 dark:border-cyan-900 dark:bg-cyan-950/20">
                  <p className="text-sm font-semibold text-cyan-900 dark:text-cyan-100">
                    Arrangement guide
                  </p>
                  <div className="mt-3 rounded-2xl border border-cyan-200/80 bg-white/90 p-4 dark:border-cyan-800 dark:bg-slate-950/60">
                    <div className="relative mx-auto h-64 max-w-sm rounded-2xl border border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-900">
                      <div className="absolute inset-x-10 bottom-6 h-40 rounded-[2rem] border-4 border-slate-900/80 bg-amber-900/60 dark:border-slate-100/80" />
                      <div className="absolute left-4 top-8 h-40 w-24 rounded-lg border-4 border-dashed border-cyan-500 bg-white" />
                      <div className="absolute right-4 top-8 h-20 w-24 rounded-lg border-4 border-dashed border-slate-400 bg-white" />
                      <div className="absolute inset-x-14 top-4 rounded-full bg-slate-950/75 px-3 py-1 text-center text-[11px] font-semibold text-white dark:bg-slate-100/85 dark:text-slate-900">
                        Camera directly above
                      </div>
                      <div className="absolute left-3 bottom-3 rounded-full bg-white/95 px-2 py-1 text-[11px] font-semibold text-cyan-700 shadow">
                        Reference in frame
                      </div>
                    </div>
                    <p className="mt-3 text-xs text-slate-600 dark:text-slate-300">
                      Keep the full foot and reference visible in the same frame.
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid gap-3 lg:grid-cols-2">
                <div className="space-y-2">
                  <video
                    ref={videoRef}
                    className="h-64 w-full rounded-xl border border-slate-300 bg-slate-100 object-cover dark:border-slate-700 dark:bg-slate-800"
                    autoPlay
                    muted
                    playsInline
                  />
                  <canvas ref={canvasRef} className="hidden" />
                  <div className="flex gap-2">
                    {!cameraOn ? (
                      <button className="btn-secondary" onClick={startCamera}>
                        Start Camera
                      </button>
                    ) : (
                      <>
                        <button className="btn-secondary" onClick={captureFrame}>
                          Capture
                        </button>
                        <button className="btn-secondary" onClick={stopCamera}>
                          Stop
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <input
                    className="input"
                    type="file"
                    accept="image/*"
                    onChange={(e) => {
                      const [file] = Array.from(e.target.files || []);
                      loadScanFile(file);
                    }}
                  />
                  {scanPreview ? (
                    <img
                      src={scanPreview}
                      alt="Scan preview"
                      className="h-64 w-full rounded-xl border border-slate-300 object-cover dark:border-slate-700"
                    />
                  ) : (
                    <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-slate-300 text-sm text-slate-500 dark:border-slate-700">
                      Preview
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button className="btn-primary" disabled={scanBusy} onClick={runMarkerScan}>
                  {scanBusy ? 'Processing Scan...' : 'Run Marker Scan'}
                </button>
                <button className="btn-secondary" onClick={() => selectScanMode('manual')}>
                  Use Manual Entry
                </button>
              </div>
            </div>
          ) : null}

          {scanMode === 'depth' ? (
            <div className="space-y-4">
              {depthSupportStatus === 'checking' ? (
                <div className="rounded-xl border border-slate-300 p-4 dark:border-slate-700">
                  <h3 className="text-lg font-semibold">Depth Scan</h3>
                  <div className="mt-2 flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
                    <span className="inline-flex h-2.5 w-2.5 animate-pulse rounded-full bg-cyan-500" />
                    Checking device support...
                  </div>
                </div>
              ) : null}

              {depthSupportStatus === 'supported' ? (
                <div className="space-y-4 rounded-xl border border-slate-300 p-4 dark:border-slate-700">
                  <h3 className="text-lg font-semibold">Depth Scan</h3>
                  <ul className="space-y-1 text-sm text-slate-600 dark:text-slate-300">
                    <li>Hold phone above foot.</li>
                    <li>Keep foot flat on the floor.</li>
                    <li>Move slowly until measurement stabilizes.</li>
                  </ul>
                  <div className="h-64 w-full rounded-xl border border-dashed border-cyan-300 bg-cyan-50/40 p-3 dark:border-cyan-700 dark:bg-cyan-900/20">
                    <p className="text-sm font-medium text-cyan-800 dark:text-cyan-200">
                      {depthPreviewActive ? 'Depth preview active' : 'Depth preview area'}
                    </p>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                      {depthPreviewActive
                        ? 'Keep the full foot in frame until capture completes.'
                        : 'Preview is provided by native depth adapter when available.'}
                    </p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                      <p className="label">Support</p>
                      <p className="font-semibold text-emerald-600 dark:text-emerald-400">Available</p>
                    </div>
                    <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                      <p className="label">Scan Status</p>
                      <p className="text-sm font-semibold">{depthScanStatus}</p>
                    </div>
                    <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                      <p className="label">Confidence</p>
                      <p className="font-semibold">
                        {depthConfidence !== null
                          ? `${Math.round(Number(depthConfidence) * 100)}%`
                          : 'Not captured'}
                      </p>
                    </div>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Adapter: <span className="font-medium">{depthAdapterKey || 'native'}</span>
                  </p>
                  <button className="btn-primary" disabled={scanBusy} onClick={runDepthScan}>
                    {scanBusy ? 'Scanning...' : 'Start Scan'}
                  </button>
                </div>
              ) : null}

              {depthSupportStatus === 'unsupported' ? (
                <div className="space-y-3 rounded-xl border border-slate-300 p-4 dark:border-slate-700">
                  <h3 className="text-lg font-semibold">Depth Scan Unavailable</h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    Depth scan is not available on this device.
                  </p>
                  {depthSupportReason ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">{depthSupportReason}</p>
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    <button className="btn-secondary" onClick={() => selectScanMode('marker')}>
                      Use Marker Scan
                    </button>
                    <button className="btn-secondary" onClick={() => selectScanMode('manual')}>
                      Enter Measurements Manually
                    </button>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Depth scan is available only on supported devices or native wrappers.
                  </p>
                </div>
              ) : null}

              {depthDebugEnabled ? (
                <div className="space-y-3 rounded-xl border border-dashed border-amber-400 p-4">
                  <h4 className="font-semibold text-amber-800 dark:text-amber-300">
                    Developer Simulation
                  </h4>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label>
                      <span className="label">Simulated Depth Length (cm)</span>
                      <input
                        className="input"
                        type="number"
                        value={simulatedDepthLength}
                        onChange={(e) => setSimulatedDepthLength(e.target.value)}
                      />
                    </label>
                    <label>
                      <span className="label">Simulated Depth Width (cm)</span>
                      <input
                        className="input"
                        type="number"
                        value={simulatedDepthWidth}
                        onChange={(e) => setSimulatedDepthWidth(e.target.value)}
                      />
                    </label>
                  </div>
                  <button className="btn-secondary" disabled={scanBusy} onClick={runSimulatedDepthScan}>
                    {scanBusy ? 'Submitting...' : 'Submit Simulated Depth Payload'}
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {scanMode === 'manual' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <label>
                <span className="label">Manual Length (cm)</span>
                <input
                  className="input"
                  type="number"
                  value={manualLength}
                  onChange={(e) => setManualLength(e.target.value)}
                />
              </label>
              <label>
                <span className="label">Manual Width (cm)</span>
                <input
                  className="input"
                  type="number"
                  value={manualWidth}
                  onChange={(e) => setManualWidth(e.target.value)}
                />
              </label>
              <div className="sm:col-span-2">
                <button className="btn-primary" onClick={useManual}>
                  Use Manual Measurements
                </button>
              </div>
            </div>
          ) : null}

          {scanError ? <p className="text-sm text-rose-600">{scanError}</p> : null}
          <div className="flex items-center justify-between">
            <button className="btn-secondary" onClick={() => setStep(2)}>
              Back
            </button>
            <button
              className="btn-primary"
              disabled={!canContinueFromCapture}
              onClick={() => setStep(4)}
            >
              Review Measurement
            </button>
          </div>
        </section>
      ) : null}
      {step === 4 ? (
        <section className="panel space-y-4">
          <h2 className="text-xl font-semibold">Step 4: Review</h2>
          {measurement ? (
            <>
              {measurement.scanMode === 'marker' ? (
                <div className="space-y-3">
                  <h3 className="text-lg font-semibold">Review your scan</h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    Check whether heel, toe, length line, and width line are aligned with your foot before continuing.
                  </p>
                  {markerAnnotatedImage ? (
                    <img
                      src={markerAnnotatedImage}
                      alt="Annotated foot scan with measurement lines"
                      className="max-h-[28rem] w-full rounded-xl border border-slate-300 object-contain dark:border-slate-700"
                    />
                  ) : (
                    <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-slate-300 text-sm text-slate-500 dark:border-slate-700">
                      Annotated preview unavailable for this scan. Retake for a clearer result.
                    </div>
                  )}
                </div>
              ) : null}

              <div
                className={`grid gap-3 ${
                  measurement.scanMode === 'marker' ? 'sm:grid-cols-5' : 'sm:grid-cols-4'
                }`}
              >
                <div>
                  <p className="label">Mode</p>
                  <p className="font-semibold capitalize">{measurement.scanMode}</p>
                </div>
                <div>
                  <p className="label">Length</p>
                  <p className="font-semibold">{formatNum(measurement.footLengthCm)} cm</p>
                </div>
                <div>
                  <p className="label">Width</p>
                  <p className="font-semibold">{formatNum(measurement.footWidthCm)} cm</p>
                </div>
                <div>
                  <p className="label">Confidence</p>
                  <p className="font-semibold">
                    {Math.round(Number(measurement.confidence || 0) * 100)}%
                  </p>
                </div>
                {measurement.scanMode === 'marker' ? (
                  <div>
                    <p className="label">Reference</p>
                    <p className="font-semibold uppercase">{measurement.referenceType || '-'}</p>
                  </div>
                ) : null}
              </div>

              {measurementWarnings.length ? (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-100">
                  <p className="font-semibold">Scan quality warnings</p>
                  <ul className="mt-2 list-disc pl-5">
                    {measurementWarnings.map((warning, index) => (
                      <li key={`${warning}-${index}`}>{warning}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {lowScanConfidence ? (
                <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-700 dark:bg-rose-900/20 dark:text-rose-200">
                  This scan may be inaccurate. Please retake the image with less lower leg visible and keep the camera directly above the foot.
                </div>
              ) : null}

              {measurement.scanMode === 'marker' ? (
                <div className="rounded-xl border border-slate-200 p-3 text-sm text-slate-700 dark:border-slate-800 dark:text-slate-300">
                  <p className="font-medium">Rescan tips</p>
                  <p>
                    Keep the full reference visible. Show only a small area above the ankle.
                  </p>
                  <p>
                    Avoid shadows and blur. Keep the full reference visible and capture from directly above.
                  </p>
                </div>
              ) : null}

              <label className="block max-w-xs">
                <span className="label">Allowance / Extra (cm)</span>
                <input
                  className="input"
                  type="number"
                  value={extraCm}
                  onChange={(e) => setExtraCm(e.target.value)}
                />
              </label>
              {recommendError ? <p className="text-sm text-rose-600">{recommendError}</p> : null}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2">
                  <button className="btn-secondary" onClick={() => setStep(3)}>
                    Back
                  </button>
                  {measurement.scanMode === 'marker' ? (
                    <>
                      <button className="btn-secondary" onClick={retakeMarkerScan}>
                        Retake Scan
                      </button>
                      <button className="btn-secondary" onClick={switchToManualFromReview}>
                        Switch to Manual Entry
                      </button>
                    </>
                  ) : null}
                </div>
                <button
                  className="btn-primary"
                  disabled={recommendBusy || lowScanConfidence}
                  onClick={getRecommendation}
                >
                  {recommendBusy
                    ? 'Predicting...'
                    : lowScanConfidence
                      ? 'Retake Required'
                      : 'Get Recommendation'}
                </button>
              </div>
            </>
          ) : (
            <p className="text-sm text-slate-600 dark:text-slate-300">No measurement yet.</p>
          )}
        </section>
      ) : null}

      {step === 5 ? (
        <section className="panel space-y-4">
          <h2 className="text-xl font-semibold">Step 5: Result</h2>
          {recommendation ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                  <p className="label">UK</p>
                  <p className="text-xl font-bold text-cyan-700 dark:text-cyan-300">
                    {recommendation.recommended?.uk ?? '-'}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                  <p className="label">EU</p>
                  <p className="text-xl font-bold">{recommendation.recommended?.eu ?? '-'}</p>
                </div>
                <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                  <p className="label">US</p>
                  <p className="text-xl font-bold">{recommendation.recommended?.us ?? '-'}</p>
                </div>
                <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                  <p className="label">Confidence</p>
                  <p className="text-xl font-bold">
                    {Math.round(Number(recommendation.confidence || 0) * 100)}%
                  </p>
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 p-3 text-sm text-slate-700 dark:border-slate-800 dark:text-slate-300">
                <p>
                  Length: {formatNum(recommendation.inputs_used?.foot_length_cm || recommendation.inputsUsed?.foot_length_cm)} cm
                </p>
                <p>
                  Width: {formatNum(recommendation.inputs_used?.foot_width_cm || recommendation.inputsUsed?.foot_width_cm)} cm
                </p>
                <p>
                  Effective Length: {formatNum(recommendation.inputs_used?.effective_length_cm || recommendation.inputsUsed?.effective_length_cm)} cm
                </p>
                <p>Message: {recommendation.message}</p>
              </div>
              {saveNotice ? <p className="text-sm text-emerald-600">{saveNotice}</p> : null}
              <div className="flex flex-wrap gap-2">
                <Link className="btn-primary" to={shopLink}>
                  Shop Matching Products
                </Link>
                <button
                  className="btn-secondary"
                  onClick={() => {
                    setStep(1);
                    setMeasurement(null);
                    setRecommendation(null);
                  }}
                >
                  Start New Scan
                </button>
              </div>
            </>
          ) : (
            <p className="text-sm text-slate-600 dark:text-slate-300">No recommendation yet.</p>
          )}
        </section>
      ) : null}
    </div>
  );
}
