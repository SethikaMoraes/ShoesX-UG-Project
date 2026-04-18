import { hasSupabaseConfig, requireSupabase } from '../lib/supabase';

const normalizeNumber = (value, fallback = null) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

export async function saveShoeSizeScan(record) {
  if (!hasSupabaseConfig) return null;
  const client = requireSupabase();

  const payload = {
    user_id: record?.userId || null,
    gender: String(record?.gender || '').trim() || null,
    category: String(record?.category || '').trim() || null,
    fit_preference: String(record?.fitPreference || '').trim() || null,
    scan_mode: String(record?.scanMode || '').trim() || 'manual',
    foot_length_cm: normalizeNumber(record?.footLengthCm),
    foot_width_cm: normalizeNumber(record?.footWidthCm),
    effective_length_cm: normalizeNumber(record?.effectiveLengthCm),
    recommended_uk: normalizeNumber(record?.recommendedUk),
    recommended_eu: normalizeNumber(record?.recommendedEu),
    recommended_us: normalizeNumber(record?.recommendedUs),
    confidence: normalizeNumber(record?.confidence, 0),
    image_path: record?.imagePath || null,
    debug_path: record?.debugPath || null,
  };

  const { data, error } = await client
    .from('shoe_size_scans')
    .insert(payload)
    .select('id')
    .maybeSingle();

  if (error) {
    throw new Error(error.message || 'Unable to save shoe size scan.');
  }

  return data?.id || null;
}

