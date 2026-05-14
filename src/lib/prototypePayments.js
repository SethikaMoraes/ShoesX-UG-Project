const STORAGE_KEY = 'shoesx_prototype_payments';

const toAmount = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Number(parsed.toFixed(2)) : 0;
};

const readStore = () => {
  if (typeof window === 'undefined' || !window.localStorage) return {};

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};

    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

const writeStore = (value) => {
  if (typeof window === 'undefined' || !window.localStorage) return;

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Ignore storage errors for the prototype layer.
  }
};

export const savePrototypePayment = (orderId, payload = {}) => {
  const key = String(orderId || '').trim();
  if (!key) return;

  const store = readStore();
  store[key] = {
    method: String(payload.method || '').trim(),
    methodLabel: String(payload.methodLabel || '').trim(),
    cardLast4: String(payload.cardLast4 || '').trim(),
    paypalEmail: String(payload.paypalEmail || '').trim(),
    promoCode: String(payload.promoCode || '').trim(),
    promoLabel: String(payload.promoLabel || '').trim(),
    promoDiscount: toAmount(payload.promoDiscount),
    chargeTotal: toAmount(payload.chargeTotal),
    orderTotal: toAmount(payload.orderTotal),
    createdAt: String(payload.createdAt || new Date().toISOString()).trim(),
  };

  writeStore(store);
};

export const getPrototypePayment = (orderId) => {
  const key = String(orderId || '').trim();
  if (!key) return null;

  const store = readStore();
  const value = store[key];
  if (!value || typeof value !== 'object') return null;

  return {
    method: String(value.method || '').trim(),
    methodLabel: String(value.methodLabel || '').trim(),
    cardLast4: String(value.cardLast4 || '').trim(),
    paypalEmail: String(value.paypalEmail || '').trim(),
    promoCode: String(value.promoCode || '').trim(),
    promoLabel: String(value.promoLabel || '').trim(),
    promoDiscount: toAmount(value.promoDiscount),
    chargeTotal: toAmount(value.chargeTotal),
    orderTotal: toAmount(value.orderTotal),
    createdAt: String(value.createdAt || '').trim(),
  };
};
