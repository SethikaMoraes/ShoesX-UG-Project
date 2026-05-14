import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useProducts } from '../context/ProductsContext';
import { ORDER_STATUSES, getOrderById, getUserOrders } from '../lib/firestore';
import { formatCurrency, PRODUCT_IMAGE_PLACEHOLDER } from '../data/products';
import { getPrototypePayment } from '../lib/prototypePayments';

const formatDate = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
};

const getStepIndex = (status) => {
  const normalized = String(status || '').trim().toLowerCase();
  const index = ORDER_STATUSES.findIndex(
    (step) => step.toLowerCase() === normalized,
  );
  return index >= 0 ? index : 0;
};

const OrderTracker = ({ status }) => {
  const activeIndex = getStepIndex(status);

  return (
    <ol className="grid gap-2 sm:grid-cols-5">
      {ORDER_STATUSES.map((step, index) => {
        const reached = index <= activeIndex;
        return (
          <li key={step} className="flex items-center gap-2">
            <span
              className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold ${
                reached
                  ? 'bg-cyan-600 text-white'
                  : 'bg-slate-200 text-slate-500 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {index + 1}
            </span>
            <span
              className={`text-xs sm:text-sm ${
                reached ? 'text-slate-900 dark:text-slate-100' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {step}
            </span>
          </li>
        );
      })}
    </ol>
  );
};

const resolveOrderItemImage = (item, productMap) =>
  String(item?.image || productMap.get(String(item?.productId || ''))?.image || PRODUCT_IMAGE_PLACEHOLDER).trim() ||
  PRODUCT_IMAGE_PLACEHOLDER;

const PrototypePaymentSummary = ({ payment }) => {
  if (!payment) return null;

  return (
    <div className="rounded-2xl border border-cyan-200 bg-cyan-50/80 p-4 text-sm dark:border-cyan-800 dark:bg-cyan-950/30">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-cyan-900 dark:text-cyan-100">Prototype Payment</h3>
          <p className="mt-1 text-xs text-cyan-800/80 dark:text-cyan-200/80">
            Stored locally in this browser for demo tracking.
          </p>
        </div>
        <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-cyan-700 dark:bg-slate-900 dark:text-cyan-200">
          {payment.methodLabel || payment.method || 'Payment'}
        </span>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div>
          <p className="text-xs uppercase tracking-[0.15em] text-cyan-900/70 dark:text-cyan-200/70">Charge</p>
          <p className="mt-1 font-semibold text-slate-900 dark:text-slate-100">{formatCurrency(payment.chargeTotal)}</p>
        </div>
        <div>
          <p className="text-xs uppercase tracking-[0.15em] text-cyan-900/70 dark:text-cyan-200/70">Promo</p>
          <p className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
            {payment.promoCode ? `${payment.promoCode} (-${formatCurrency(payment.promoDiscount)})` : 'No promo used'}
          </p>
        </div>
        <div>
          <p className="text-xs uppercase tracking-[0.15em] text-cyan-900/70 dark:text-cyan-200/70">Reference</p>
          <p className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
            {payment.cardLast4 ? `Card ending in ${payment.cardLast4}` : payment.paypalEmail || 'Prototype wallet'}
          </p>
        </div>
        <div>
          <p className="text-xs uppercase tracking-[0.15em] text-cyan-900/70 dark:text-cyan-200/70">Recorded</p>
          <p className="mt-1 font-semibold text-slate-900 dark:text-slate-100">{formatDate(payment.createdAt)}</p>
        </div>
      </div>

      <p className="mt-3 text-xs text-cyan-900/75 dark:text-cyan-200/75">
        The catalog order total below remains the saved order amount. This prototype block shows the demo payment layer only.
      </p>
    </div>
  );
};

const OrderSummary = ({ order, productMap }) => {
  const prototypePayment = getPrototypePayment(order.orderId);

  return (
    <section className="panel space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Order {order.orderId}</h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Placed on {formatDate(order.createdAt)}</p>
        </div>
        <span className="rounded-full bg-cyan-100 px-3 py-1 text-xs font-semibold text-cyan-700 dark:bg-cyan-900/40 dark:text-cyan-200">
          {order.status}
        </span>
      </div>

      <OrderTracker status={order.status} />
      <PrototypePaymentSummary payment={prototypePayment} />

      <div>
        <h3 className="text-sm font-semibold uppercase tracking-[0.15em] text-slate-500 dark:text-slate-400">
          Items
        </h3>
        <ul className="mt-2 space-y-2">
          {order.items.map((item, index) => (
            <li key={`${item.name}-${index}`} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-800">
              <div className="flex min-w-0 items-center gap-3">
                <img
                  src={resolveOrderItemImage(item, productMap)}
                  alt={item.name}
                  className="h-14 w-14 rounded-xl border border-slate-200 bg-white object-cover p-1 dark:border-slate-800"
                  onError={(event) => {
                    if (event.currentTarget.src.endsWith(PRODUCT_IMAGE_PLACEHOLDER)) return;
                    event.currentTarget.src = PRODUCT_IMAGE_PLACEHOLDER;
                  }}
                />
                <div className="min-w-0">
                  <p className="truncate font-medium text-slate-700 dark:text-slate-300">{item.name}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Qty {Number(item.qty) || 1}
                    {item.size ? ` | ${item.size}` : ''}
                  </p>
                </div>
              </div>
              <span className="font-semibold">{formatCurrency(item.price)}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
        <div className="flex items-center justify-between text-sm">
          <span className="text-slate-600 dark:text-slate-300">Total</span>
          <span className="text-base font-semibold">{formatCurrency(order.total)}</span>
        </div>
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Last updated: {formatDate(order.updatedAt)}</p>
      </div>
    </section>
  );
};

export default function OrderStatus() {
  const { user } = useAuth();
  const { products } = useProducts();
  const [searchParams, setSearchParams] = useSearchParams();

  const [searchOrderId, setSearchOrderId] = useState('');
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [recentOrders, setRecentOrders] = useState([]);
  const [loadingRecent, setLoadingRecent] = useState(false);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const presetOrderId = String(searchParams.get('order') || '').trim();

  const productMap = useMemo(
    () => new Map(products.map((product) => [String(product.id), product])),
    [products],
  );

  useEffect(() => {
    if (!presetOrderId) return;
    setSearchOrderId(presetOrderId);
  }, [presetOrderId]);

  useEffect(() => {
    let active = true;
    if (!user?.uid) {
      setRecentOrders([]);
      return () => {
        active = false;
      };
    }

    const load = async () => {
      setLoadingRecent(true);
      try {
        const orders = await getUserOrders(user.uid, user.email || '');
        if (active) {
          setRecentOrders(orders);
          if (!selectedOrder && orders.length > 0) {
            setSelectedOrder(orders[0]);
          }
        }
      } catch {
        if (active) setRecentOrders([]);
      } finally {
        if (active) setLoadingRecent(false);
      }
    };

    load();
    return () => {
      active = false;
    };
  }, [user?.email, user?.uid]);

  useEffect(() => {
    if (!presetOrderId) return undefined;

    const existing = recentOrders.find((order) => order.orderId === presetOrderId);
    if (existing) {
      setSelectedOrder(existing);
      return undefined;
    }

    let active = true;
    getOrderById(presetOrderId, user?.uid || '', user?.email || '')
      .then((order) => {
        if (active && order) {
          setSelectedOrder(order);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [presetOrderId, recentOrders, user?.email, user?.uid]);

  const orderIds = useMemo(() => recentOrders.map((order) => order.orderId), [recentOrders]);

  const handleSearch = async (event) => {
    event.preventDefault();
    setError('');

    const orderId = String(searchOrderId || '').trim();
    if (!orderId) {
      setError('Please enter a valid order ID.');
      return;
    }

    setSearching(true);
    try {
      const order = await getOrderById(orderId, user?.uid || '', user?.email || '');
      if (!order) {
        setError('Order not found. Please check the ID and try again.');
        setSelectedOrder(null);
        return;
      }

      setSelectedOrder(order);
      setSearchOrderId(order.orderId);
      const next = new URLSearchParams(searchParams);
      next.set('order', order.orderId);
      setSearchParams(next, { replace: true });
    } catch {
      setError('Unable to check order status right now.');
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="panel bg-gradient-to-r from-slate-900 to-cyan-900 text-white">
        <h1 className="text-3xl font-bold">Order Status</h1>
        <p className="mt-2 max-w-3xl text-sm text-cyan-100">
          Track your delivery progress by entering your order ID or selecting a recent order.
        </p>
      </section>

      <section className="panel space-y-4">
        <h2 className="text-xl font-semibold">Track an Order</h2>

        <form className="flex flex-col gap-2 sm:flex-row" onSubmit={handleSearch}>
          <input
            className="input"
            placeholder="Enter Order ID (example: SX-ABC123)"
            value={searchOrderId}
            onChange={(event) => setSearchOrderId(event.target.value)}
          />
          <button type="submit" className="btn-primary sm:w-auto" disabled={searching}>
            {searching ? 'Checking...' : 'Check Status'}
          </button>
        </form>

        {error ? <p className="text-sm text-rose-600">{error}</p> : null}

        {user?.uid ? (
          <div className="space-y-2">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Recent orders for {user.email}
            </p>
            {loadingRecent ? (
              <p className="text-sm text-slate-600 dark:text-slate-300">Loading recent orders...</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {orderIds.length === 0 ? (
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    No recent orders yet.
                  </p>
                ) : (
                  orderIds.map((id) => (
                    <button
                      key={id}
                      type="button"
                      className="btn-secondary"
                      onClick={() => {
                        setSearchOrderId(id);
                        const match = recentOrders.find((order) => order.orderId === id);
                        if (match) setSelectedOrder(match);
                        const next = new URLSearchParams(searchParams);
                        next.set('order', id);
                        setSearchParams(next, { replace: true });
                      }}
                    >
                      {id}
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        ) : (
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Login to see your recent orders automatically.
          </p>
        )}
      </section>

      {selectedOrder ? (
        <OrderSummary order={selectedOrder} productMap={productMap} />
      ) : (
        <section className="panel text-sm text-slate-600 dark:text-slate-300">
          Enter an order ID to view tracking details.
        </section>
      )}
    </div>
  );
}
