import { useState } from 'react';
import { ArrowLeft, BadgePercent, ShieldCheck } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useProducts } from '../context/ProductsContext';
import { useSite } from '../context/SiteContext';
import { formatCurrency, PRODUCT_IMAGE_PLACEHOLDER } from '../data/products';
import { createOrder } from '../lib/firestore';
import { savePrototypePayment } from '../lib/prototypePayments';

const PAYMENT_METHODS = [
  {
    id: 'visa',
    label: 'Visa',
    hint: 'Demo card checkout',
    logoSrc: '/assets/payment-logos/visa.svg',
    logoAlt: 'Visa logo',
    logoClassName: 'h-8 w-auto',
  },
  {
    id: 'mastercard',
    label: 'Mastercard',
    hint: 'Demo card checkout',
    logoSrc: '/assets/payment-logos/mastercard.svg',
    logoAlt: 'Mastercard logo',
    logoClassName: 'h-8 w-auto',
  },
  {
    id: 'paypal',
    label: 'PayPal',
    hint: 'Prototype wallet checkout',
    logoSrc: '/assets/payment-logos/paypal.svg',
    logoAlt: 'PayPal logo',
    logoClassName: 'h-7 w-auto',
  },
];

const PROMO_CODES = {
  WELCOME10: {
    label: '10% off prototype payment',
    type: 'percent',
    value: 0.1,
  },
  FIT5: {
    label: '$5 off prototype payment',
    type: 'fixed',
    value: 5,
  },
  STYLE15: {
    label: '15% off prototype payment',
    type: 'percent',
    value: 0.15,
  },
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const normalizePromoCode = (value) => String(value || '').trim().toUpperCase();
const digitsOnly = (value) => String(value || '').replace(/\D/g, '');

const formatCardNumber = (value) =>
  digitsOnly(value)
    .slice(0, 16)
    .replace(/(\d{4})(?=\d)/g, '$1 ');

const formatExpiry = (value) => {
  const digits = digitsOnly(value).slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}/${digits.slice(2)}`;
};

const isValidExpiry = (value) => {
  const [monthText, yearText] = String(value || '').split('/');
  const month = Number(monthText);
  const year = Number(yearText);

  if (!Number.isInteger(month) || !Number.isInteger(year) || month < 1 || month > 12 || yearText?.length !== 2) {
    return false;
  }

  const now = new Date();
  const currentYear = now.getFullYear() % 100;
  const currentMonth = now.getMonth() + 1;
  if (year < currentYear) return false;
  if (year === currentYear && month < currentMonth) return false;
  return true;
};

const getPromoSummary = (code, subtotal) => {
  const normalized = normalizePromoCode(code);
  const promo = PROMO_CODES[normalized];
  if (!promo) return null;

  const rawAmount = promo.type === 'percent' ? subtotal * promo.value : promo.value;
  const amount = Math.max(0, Math.min(Number(subtotal || 0), Number(rawAmount.toFixed(2))));

  return {
    code: normalized,
    label: promo.label,
    amount,
  };
};

const getPaymentValidationError = ({
  method,
  cardName,
  cardNumber,
  cardExpiry,
  cardCvv,
  paypalEmail,
}) => {
  if (method === 'paypal') {
    if (!EMAIL_PATTERN.test(String(paypalEmail || '').trim())) {
      return 'Enter a valid PayPal email before continuing.';
    }
    return '';
  }

  const name = String(cardName || '').trim();
  const digits = digitsOnly(cardNumber);
  const cvv = digitsOnly(cardCvv).slice(0, 4);

  if (!name) return 'Enter the name shown on the card.';
  if (digits.length !== 16) return 'Enter a 16-digit card number.';
  if (method === 'visa' && !digits.startsWith('4')) return 'Visa numbers should start with 4.';
  if (method === 'mastercard' && !/^(5[1-5]|2[2-7])/.test(digits)) {
    return 'Mastercard numbers should start with 5 or 2.';
  }
  if (!isValidExpiry(cardExpiry)) return 'Enter a valid expiry date in MM/YY format.';
  if (cvv.length < 3) return 'Enter a valid security code.';
  return '';
};

const resolveProductImage = (item) =>
  item.product?.image || item.product?.cardImage || item.image || PRODUCT_IMAGE_PLACEHOLDER;

export default function CheckoutPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { cartItems, getCartTotal, clearCart } = useCart();
  const { refreshProducts } = useProducts();
  const { showPopup } = useSite();

  const [paymentMethod, setPaymentMethod] = useState('visa');
  const [cardName, setCardName] = useState('');
  const [cardNumber, setCardNumber] = useState('');
  const [cardExpiry, setCardExpiry] = useState('');
  const [cardCvv, setCardCvv] = useState('');
  const [paypalEmail, setPaypalEmail] = useState('');
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromoCode, setAppliedPromoCode] = useState('');
  const [promoError, setPromoError] = useState('');
  const [checkoutPending, setCheckoutPending] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');

  const orderTotal = getCartTotal();
  const activePromo = getPromoSummary(appliedPromoCode, orderTotal);
  const promoDiscount = activePromo?.amount || 0;
  const prototypeCharge = Math.max(0, Number((orderTotal - promoDiscount).toFixed(2)));
  const hasStockIssue = cartItems.some((item) => item.availableStock <= 0 || item.qty > item.availableStock);
  const promoInputNormalized = normalizePromoCode(promoInput);
  const activeMethod = PAYMENT_METHODS.find((method) => method.id === paymentMethod) || PAYMENT_METHODS[0];

  const handleApplyPromo = () => {
    setCheckoutError('');
    setPromoError('');

    if (!promoInputNormalized) {
      setAppliedPromoCode('');
      setPromoError('Enter a demo promo code first.');
      return;
    }

    const promo = getPromoSummary(promoInputNormalized, orderTotal);
    if (!promo) {
      setAppliedPromoCode('');
      setPromoError('Unknown promo code. Try WELCOME10, FIT5, or STYLE15.');
      return;
    }

    setAppliedPromoCode(promo.code);
  };

  const handleClearPromo = () => {
    setCheckoutError('');
    setPromoError('');
    setPromoInput('');
    setAppliedPromoCode('');
  };

  const handlePlaceOrder = async () => {
    setCheckoutError('');

    if (!user?.uid) {
      setCheckoutError('Please sign in before placing an order.');
      return;
    }

    if (cartItems.length === 0) {
      setCheckoutError('Your cart is empty.');
      return;
    }

    if (hasStockIssue) {
      setCheckoutError('Some items exceed current stock. Update the cart before paying.');
      return;
    }

    if (promoInputNormalized && promoInputNormalized !== appliedPromoCode) {
      setCheckoutError('Apply the promo code before payment, or clear the promo field.');
      return;
    }

    const paymentError = getPaymentValidationError({
      method: paymentMethod,
      cardName,
      cardNumber,
      cardExpiry,
      cardCvv,
      paypalEmail,
    });

    if (paymentError) {
      setCheckoutError(paymentError);
      return;
    }

    setCheckoutPending(true);
    try {
      // Prototype only: simulate a payment approval delay before creating the order.
      await new Promise((resolve) => window.setTimeout(resolve, 850));

      const order = await createOrder({
        userId: user.uid || '',
        userEmail: user.email || '',
        items: cartItems.map((item) => ({
          productId: item.productId,
          name: item.product?.name || item.productId,
          qty: item.qty,
          price: item.unitPrice,
          size: item.size,
          image: resolveProductImage(item),
        })),
        total: orderTotal,
      });

      savePrototypePayment(order.orderId, {
        method: paymentMethod,
        methodLabel: activeMethod.label,
        cardLast4: paymentMethod === 'paypal' ? '' : digitsOnly(cardNumber).slice(-4),
        paypalEmail: paymentMethod === 'paypal' ? paypalEmail.trim() : '',
        promoCode: activePromo?.code || '',
        promoLabel: activePromo?.label || '',
        promoDiscount,
        chargeTotal: prototypeCharge,
        orderTotal,
        createdAt: new Date().toISOString(),
      });

      clearCart();

      showPopup({
        title: 'Payment approved',
        message: `Prototype ${activeMethod.label} payment for ${formatCurrency(prototypeCharge)} approved. Order ${order.orderId} has been placed successfully.`,
      });

      navigate(`/order-status?order=${encodeURIComponent(order.orderId)}`);
    } catch (error) {
      const message = error.message || 'Unable to complete checkout at this time.';
      setCheckoutError(message);
      showPopup({
        title: 'Checkout failed',
        message,
        variant: 'error',
      });
    } finally {
      await refreshProducts().catch(() => {});
      setCheckoutPending(false);
    }
  };

  if (cartItems.length === 0) {
    return (
      <div className="space-y-6">
        <section className="panel bg-gradient-to-r from-slate-900 to-cyan-900 text-white">
          <h1 className="text-3xl font-bold">Payment Gateway</h1>
          <p className="mt-2 max-w-3xl text-sm text-cyan-100">
            Your cart is empty right now. Add products first, then return here to complete the prototype payment flow.
          </p>
        </section>

        <section className="panel text-center">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Browse the catalog and add at least one product before opening checkout.
          </p>
          <Link to="/products" className="btn-primary mt-4 inline-flex">
            Browse products
          </Link>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-3xl border border-slate-200 bg-[radial-gradient(circle_at_top_left,_rgba(34,211,238,0.18),_transparent_38%),linear-gradient(135deg,_#0f172a,_#083344)] p-8 text-white shadow-[0_30px_80px_-45px_rgba(8,145,178,0.85)] dark:border-slate-800">
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.35em] text-cyan-200/90">Secure Prototype</p>
            <h1 className="mt-3 text-3xl font-bold sm:text-4xl">Payment Gateway</h1>
            <p className="mt-3 max-w-2xl text-sm text-cyan-100">
              Complete your prototype checkout on a dedicated payment page with Visa, Mastercard, PayPal, and promo code support.
            </p>
          </div>

          <button
            type="button"
            className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-white/15"
            onClick={() => navigate(-1)}
          >
            <ArrowLeft className="h-4 w-4" />
            Back
          </button>
        </div>
      </section>

      <div className="grid gap-6 xl:grid-cols-[1.3fr_0.9fr]">
        <section className="panel space-y-6">
          <div className="flex items-start gap-3">
            <div className="rounded-2xl bg-cyan-100 p-2 text-cyan-700 dark:bg-cyan-900/40 dark:text-cyan-200">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-2xl font-semibold">Choose payment method</h2>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                This is a prototype gateway. Payment approval is simulated, but the order flow is real inside the app.
              </p>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            {PAYMENT_METHODS.map((method) => {
              const active = paymentMethod === method.id;

              return (
                <button
                  key={method.id}
                  type="button"
                  onClick={() => {
                    setPaymentMethod(method.id);
                    setCheckoutError('');
                  }}
                  className={`rounded-3xl border p-4 text-left transition ${
                    active
                      ? 'border-cyan-600 bg-cyan-50 shadow-sm dark:border-cyan-500 dark:bg-cyan-900/25'
                      : 'border-slate-300 bg-white hover:border-cyan-500 dark:border-slate-700 dark:bg-slate-900'
                  }`}
                >
                  <div className="flex h-16 items-center justify-center rounded-2xl border border-slate-200 bg-white px-4 dark:border-slate-800 dark:bg-slate-950">
                    <img src={method.logoSrc} alt={method.logoAlt} className={method.logoClassName} />
                  </div>
                  <p className="mt-3 font-semibold text-slate-900 dark:text-slate-100">{method.label}</p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{method.hint}</p>
                </button>
              );
            })}
          </div>

          {paymentMethod === 'paypal' ? (
            <label className="block">
              <span className="mb-2 block text-sm font-medium text-slate-700 dark:text-slate-200">PayPal email</span>
              <input
                type="email"
                className="input"
                placeholder="buyer@example.com"
                value={paypalEmail}
                onChange={(event) => setPaypalEmail(event.target.value)}
              />
            </label>
          ) : (
            <div className="space-y-4">
              <label className="block">
                <span className="mb-2 block text-sm font-medium text-slate-700 dark:text-slate-200">Name on card</span>
                <input
                  type="text"
                  className="input"
                  placeholder="Alex Shoes"
                  value={cardName}
                  onChange={(event) => setCardName(event.target.value)}
                />
              </label>

              <label className="block">
                <span className="mb-2 block text-sm font-medium text-slate-700 dark:text-slate-200">Card number</span>
                <input
                  type="text"
                  inputMode="numeric"
                  className="input"
                  placeholder={paymentMethod === 'visa' ? '4111 1111 1111 1111' : '5555 5555 5555 4444'}
                  value={cardNumber}
                  onChange={(event) => setCardNumber(formatCardNumber(event.target.value))}
                />
              </label>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-2 block text-sm font-medium text-slate-700 dark:text-slate-200">Expiry</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    className="input"
                    placeholder="MM/YY"
                    value={cardExpiry}
                    onChange={(event) => setCardExpiry(formatExpiry(event.target.value))}
                  />
                </label>

                <label className="block">
                  <span className="mb-2 block text-sm font-medium text-slate-700 dark:text-slate-200">CVV</span>
                  <input
                    type="password"
                    inputMode="numeric"
                    className="input"
                    placeholder="123"
                    value={cardCvv}
                    onChange={(event) => setCardCvv(digitsOnly(event.target.value).slice(0, 4))}
                  />
                </label>
              </div>
            </div>
          )}

          <div className="rounded-3xl border border-slate-200 bg-slate-50 p-5 dark:border-slate-800 dark:bg-slate-900/70">
            <div className="flex items-center gap-2">
              <BadgePercent className="h-4 w-4 text-cyan-600 dark:text-cyan-300" />
              <h3 className="text-base font-semibold">Promo code</h3>
            </div>

            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                className="input"
                placeholder="Enter promo code"
                value={promoInput}
                onChange={(event) => {
                  setPromoInput(event.target.value.toUpperCase());
                  setPromoError('');
                }}
              />
              <button type="button" className="btn-primary sm:w-auto" onClick={handleApplyPromo}>
                Apply
              </button>
              <button type="button" className="btn-secondary sm:w-auto" onClick={handleClearPromo}>
                Clear
              </button>
            </div>

            <div className="mt-3 flex flex-wrap gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="rounded-full border border-slate-300 bg-white px-3 py-1 font-semibold dark:border-slate-700 dark:bg-slate-950">WELCOME10</span>
              <span className="rounded-full border border-slate-300 bg-white px-3 py-1 font-semibold dark:border-slate-700 dark:bg-slate-950">FIT5</span>
              <span className="rounded-full border border-slate-300 bg-white px-3 py-1 font-semibold dark:border-slate-700 dark:bg-slate-950">STYLE15</span>
            </div>

            {promoError ? <p className="mt-3 text-sm text-rose-600">{promoError}</p> : null}
            {activePromo ? (
              <p className="mt-3 text-sm text-emerald-600">
                {activePromo.code} applied: {activePromo.label} (-{formatCurrency(activePromo.amount)})
              </p>
            ) : null}
          </div>

          {checkoutError ? (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/20 dark:text-rose-200">
              {checkoutError}
            </div>
          ) : null}
        </section>

        <aside className="space-y-4">
          <section className="panel space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-xl font-semibold">Order summary</h2>
              <span className="rounded-full bg-cyan-100 px-3 py-1 text-xs font-semibold text-cyan-700 dark:bg-cyan-900/40 dark:text-cyan-200">
                {cartItems.length} item(s)
              </span>
            </div>

            <div className="space-y-3">
              {cartItems.map((item) => (
                <article key={item.id} className="flex items-center gap-3 rounded-2xl border border-slate-200 p-3 dark:border-slate-800">
                  <img
                    src={resolveProductImage(item)}
                    alt={item.product?.name || item.productId}
                    className="h-16 w-16 rounded-xl border border-slate-200 bg-white object-cover p-1 dark:border-slate-800 dark:bg-slate-950"
                    onError={(event) => {
                      if (event.currentTarget.src.endsWith(PRODUCT_IMAGE_PLACEHOLDER)) return;
                      event.currentTarget.src = PRODUCT_IMAGE_PLACEHOLDER;
                    }}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-slate-900 dark:text-slate-100">{item.product?.name || item.productId}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Qty {item.qty} {item.size ? `| ${item.size}` : ''}
                    </p>
                    {item.availableStock <= 0 || item.qty > item.availableStock ? (
                      <p className="mt-1 text-xs font-medium text-rose-600">Stock needs attention</p>
                    ) : null}
                  </div>
                  <span className="text-sm font-semibold">{formatCurrency(item.lineTotal)}</span>
                </article>
              ))}
            </div>
          </section>

          <section className="panel space-y-3">
            <div className="flex items-center justify-between text-sm text-slate-600 dark:text-slate-300">
              <span>Order total</span>
              <span className="font-semibold text-slate-900 dark:text-slate-100">{formatCurrency(orderTotal)}</span>
            </div>
            <div className="flex items-center justify-between text-sm text-slate-600 dark:text-slate-300">
              <span>Promo discount</span>
              <span className="font-semibold text-emerald-600">-{formatCurrency(promoDiscount)}</span>
            </div>
            <div className="flex items-center justify-between border-t border-slate-200 pt-3 text-sm dark:border-slate-800">
              <span className="font-medium text-slate-700 dark:text-slate-200">Prototype charge</span>
              <span className="text-xl font-semibold text-cyan-700 dark:text-cyan-300">{formatCurrency(prototypeCharge)}</span>
            </div>

            <button
              type="button"
              className="btn-primary mt-2 w-full"
              disabled={checkoutPending || hasStockIssue}
              onClick={handlePlaceOrder}
            >
              {checkoutPending ? 'Processing payment...' : `Pay ${formatCurrency(prototypeCharge)}`}
            </button>

            {hasStockIssue ? (
              <p className="text-sm text-amber-600">
                Some items exceed current stock. Update your cart before payment.
              </p>
            ) : null}

            <p className="rounded-2xl border border-dashed border-cyan-300 bg-cyan-50/70 p-3 text-xs text-cyan-900 dark:border-cyan-800 dark:bg-cyan-950/30 dark:text-cyan-100">
              Prototype note: the payment gateway UI is simulated, while the app still creates a real order record and stores prototype payment details in this browser for order tracking.
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}
