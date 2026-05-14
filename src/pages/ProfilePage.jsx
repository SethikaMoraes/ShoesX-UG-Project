import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useProducts } from '../context/ProductsContext';
import { PRODUCT_IMAGE_PLACEHOLDER } from '../data/products';
import { getUserInquiryUpdates, getUserOrders } from '../lib/firestore';
import { getUserProfile, saveUserProfile } from '../services/firestoreProfile';

const emptyAccountForm = {
  username: '',
  email: '',
  password: '',
  confirmPassword: '',
};

const emptyDeliveryForm = {
  phone: '',
  addressLine1: '',
  addressLine2: '',
  city: '',
  postalCode: '',
  country: '',
  notes: '',
};

const REQUIRED_DELIVERY_FIELDS = [
  { key: 'phone', label: 'Phone' },
  { key: 'addressLine1', label: 'Address' },
  { key: 'city', label: 'City' },
  { key: 'postalCode', label: 'Postal code' },
  { key: 'country', label: 'Country' },
];

const formatCurrency = (value) => `$${Number(value || 0).toFixed(2)}`;

const formatDate = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
};

const normalizeDeliveryForm = (value = {}) => ({
  phone: String(value.phone || ''),
  addressLine1: String(value.addressLine1 || ''),
  addressLine2: String(value.addressLine2 || ''),
  city: String(value.city || ''),
  postalCode: String(value.postalCode || ''),
  country: String(value.country || ''),
  notes: String(value.notes || ''),
});

const getSupportStatusClass = (status) => {
  const normalized = String(status || '').trim().toLowerCase();
  if (normalized === 'replied' || normalized === 'approved') {
    return 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-900/30 dark:text-emerald-300';
  }
  if (normalized === 'in_review' || normalized === 'pending' || normalized === 'new') {
    return 'border-cyan-300 bg-cyan-50 text-cyan-700 dark:border-cyan-900 dark:bg-cyan-900/30 dark:text-cyan-300';
  }
  if (normalized === 'rejected') {
    return 'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-900/30 dark:text-rose-300';
  }
  return 'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200';
};

const formatSupportStatus = (status) => String(status || '').replace(/_/g, ' ') || 'new';

const resolveOrderPreviewImage = (order, productMap) => {
  const firstItem = Array.isArray(order?.items) ? order.items[0] : null;
  const product = productMap.get(String(firstItem?.productId || ''));
  return String(firstItem?.image || product?.image || product?.cardImage || PRODUCT_IMAGE_PLACEHOLDER).trim() || PRODUCT_IMAGE_PLACEHOLDER;
};

export default function ProfilePage() {
  const { user, role, loading, authError, updateAccount } = useAuth();
  const { products } = useProducts();

  const [accountForm, setAccountForm] = useState(emptyAccountForm);
  const [deliveryForm, setDeliveryForm] = useState(emptyDeliveryForm);
  const [showEditAccount, setShowEditAccount] = useState(false);
  const [showEditDelivery, setShowEditDelivery] = useState(false);
  const [recentPurchases, setRecentPurchases] = useState([]);
  const [supportUpdates, setSupportUpdates] = useState([]);
  const [accountMessage, setAccountMessage] = useState('');
  const [deliveryMessage, setDeliveryMessage] = useState('');
  const [error, setError] = useState('');
  const [savingAccount, setSavingAccount] = useState(false);
  const [savingDelivery, setSavingDelivery] = useState(false);

  const productMap = useMemo(
    () => new Map(products.map((product) => [String(product.id), product])),
    [products],
  );

  const missingDeliveryFields = useMemo(
    () =>
      REQUIRED_DELIVERY_FIELDS.filter(({ key }) => !String(deliveryForm[key] || '').trim()).map(
        ({ label }) => label,
      ),
    [deliveryForm],
  );

  useEffect(() => {
    let active = true;

    if (!user) {
      setAccountForm(emptyAccountForm);
      setDeliveryForm(emptyDeliveryForm);
      setRecentPurchases([]);
      setSupportUpdates([]);
      setShowEditAccount(false);
      setShowEditDelivery(false);
      return () => {
        active = false;
      };
    }

    setAccountForm({
      username: user.displayName || '',
      email: user.email || '',
      password: '',
      confirmPassword: '',
    });

    const loadProfileData = async () => {
      try {
        const [profileResult, ordersResult, updatesResult] = await Promise.allSettled([
          getUserProfile(user.uid),
          getUserOrders(user.uid, user.email || ''),
          getUserInquiryUpdates(user.uid, user.email || ''),
        ]);

        if (!active) return;

        if (profileResult.status === 'fulfilled' && profileResult.value) {
          setAccountForm((current) => ({
            ...current,
            username: profileResult.value.username || current.username,
            email: profileResult.value.email || current.email,
          }));
          setDeliveryForm(normalizeDeliveryForm(profileResult.value.deliveryInfo));
        } else {
          setDeliveryForm(emptyDeliveryForm);
        }

        setRecentPurchases(ordersResult.status === 'fulfilled' ? ordersResult.value : []);
        setSupportUpdates(updatesResult.status === 'fulfilled' ? updatesResult.value : []);
      } catch {
        if (!active) return;
        setRecentPurchases([]);
        setSupportUpdates([]);
      }
    };

    loadProfileData();
    return () => {
      active = false;
    };
  }, [user]);

  const handleSaveAccount = async (event) => {
    event.preventDefault();
    if (!user) return;

    setError('');
    setAccountMessage('');

    const username = accountForm.username.trim();
    const email = accountForm.email.trim();
    const password = accountForm.password;
    const confirmPassword = accountForm.confirmPassword;

    if (!username || !email) {
      setError('Username and email are required.');
      return;
    }

    if (password && password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    if (password && password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSavingAccount(true);
    try {
      await updateAccount({
        displayName: username,
        email,
        password: password || undefined,
      });

      await saveUserProfile(user.uid, {
        email,
        username,
        role,
        deliveryInfo: deliveryForm,
      });

      setAccountForm((current) => ({
        ...current,
        password: '',
        confirmPassword: '',
      }));
      setAccountMessage('Account details updated successfully.');
      setShowEditAccount(false);
    } catch (saveError) {
      setError(saveError.message || 'Failed to update account.');
    } finally {
      setSavingAccount(false);
    }
  };

  const handleSaveDelivery = async (event) => {
    event.preventDefault();
    if (!user) return;

    setError('');
    setDeliveryMessage('');

    if (missingDeliveryFields.length > 0) {
      setError(`Complete the required delivery fields: ${missingDeliveryFields.join(', ')}.`);
      return;
    }

    setSavingDelivery(true);
    try {
      await saveUserProfile(user.uid, {
        email: accountForm.email || user.email || '',
        username: accountForm.username || user.displayName || '',
        role,
        deliveryInfo: deliveryForm,
      });

      setDeliveryMessage('Delivery details saved.');
      setShowEditDelivery(false);
    } catch (saveError) {
      setError(saveError.message || 'Failed to save delivery details.');
    } finally {
      setSavingDelivery(false);
    }
  };

  if (loading) {
    return (
      <section className="panel">
        <p className="text-sm text-slate-600 dark:text-slate-300">Checking authentication...</p>
      </section>
    );
  }

  if (!user) {
    return (
      <section className="panel">
        <h1 className="text-2xl font-bold">Profile</h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
          Please login or sign up to manage your profile.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <section className="panel bg-gradient-to-r from-slate-900 to-cyan-900 text-white">
        <h1 className="text-3xl font-bold">Profile</h1>
        <p className="mt-2 text-sm text-cyan-100">Manage your account details, delivery information, and support updates.</p>
      </section>

      {(accountMessage || deliveryMessage || error || authError) ? (
        <section className="panel space-y-2">
          {accountMessage ? <p className="text-sm text-emerald-600">{accountMessage}</p> : null}
          {deliveryMessage ? <p className="text-sm text-emerald-600">{deliveryMessage}</p> : null}
          {error ? <p className="text-sm text-rose-600">{error}</p> : null}
          {authError ? <p className="text-sm text-rose-600">{authError}</p> : null}
        </section>
      ) : null}

      <section className="panel space-y-3">
        <h2 className="text-xl font-semibold">User Profile</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <p className="label">Username</p>
            <p className="text-base font-medium text-slate-900 dark:text-slate-100">{accountForm.username || user.displayName || '-'}</p>
          </div>
          <div>
            <p className="label">Email</p>
            <p className="text-base font-medium text-slate-900 dark:text-slate-100">{accountForm.email || user.email || '-'}</p>
          </div>
        </div>
        <div>
          <span className="label">Role</span>
          <div className="mt-1">
            <span
              className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-[0.15em] ${
                role === 'admin'
                  ? 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/40 dark:text-cyan-200'
                  : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
              }`}
            >
              {role || 'user'}
            </span>
          </div>
        </div>
      </section>

      <section className="panel space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold">Delivery Details</h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
              Keep these details complete so your next order can be delivered without follow-up.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-[0.15em] ${
                missingDeliveryFields.length === 0
                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                  : 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'
              }`}
            >
              {missingDeliveryFields.length === 0 ? 'Complete' : 'Missing info'}
            </span>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setShowEditDelivery((current) => !current);
                setError('');
                setDeliveryMessage('');
              }}
            >
              {showEditDelivery ? 'Close' : 'Edit Delivery'}
            </button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <p className="label">Phone</p>
            <p className="text-sm text-slate-700 dark:text-slate-300">{deliveryForm.phone || '-'}</p>
          </div>
          <div>
            <p className="label">Country</p>
            <p className="text-sm text-slate-700 dark:text-slate-300">{deliveryForm.country || '-'}</p>
          </div>
          <div>
            <p className="label">Address</p>
            <p className="text-sm text-slate-700 dark:text-slate-300">
              {deliveryForm.addressLine1 || '-'}
              {deliveryForm.addressLine2 ? `, ${deliveryForm.addressLine2}` : ''}
            </p>
          </div>
          <div>
            <p className="label">City / Postal Code</p>
            <p className="text-sm text-slate-700 dark:text-slate-300">
              {[deliveryForm.city, deliveryForm.postalCode].filter(Boolean).join(', ') || '-'}
            </p>
          </div>
        </div>

        {missingDeliveryFields.length > 0 ? (
          <p className="text-sm text-amber-700 dark:text-amber-300">
            Required before delivery: {missingDeliveryFields.join(', ')}.
          </p>
        ) : null}

        {showEditDelivery ? (
          <form className="grid gap-4 md:grid-cols-2" onSubmit={handleSaveDelivery}>
            <label>
              <span className="label">Phone</span>
              <input
                className="input"
                value={deliveryForm.phone}
                onChange={(event) => setDeliveryForm((current) => ({ ...current, phone: event.target.value }))}
                required
              />
            </label>

            <label>
              <span className="label">Country</span>
              <input
                className="input"
                value={deliveryForm.country}
                onChange={(event) => setDeliveryForm((current) => ({ ...current, country: event.target.value }))}
                required
              />
            </label>

            <label className="md:col-span-2">
              <span className="label">Address Line 1</span>
              <input
                className="input"
                value={deliveryForm.addressLine1}
                onChange={(event) => setDeliveryForm((current) => ({ ...current, addressLine1: event.target.value }))}
                required
              />
            </label>

            <label className="md:col-span-2">
              <span className="label">Address Line 2 (optional)</span>
              <input
                className="input"
                value={deliveryForm.addressLine2}
                onChange={(event) => setDeliveryForm((current) => ({ ...current, addressLine2: event.target.value }))}
              />
            </label>

            <label>
              <span className="label">City</span>
              <input
                className="input"
                value={deliveryForm.city}
                onChange={(event) => setDeliveryForm((current) => ({ ...current, city: event.target.value }))}
                required
              />
            </label>

            <label>
              <span className="label">Postal Code</span>
              <input
                className="input"
                value={deliveryForm.postalCode}
                onChange={(event) => setDeliveryForm((current) => ({ ...current, postalCode: event.target.value }))}
                required
              />
            </label>

            <label className="md:col-span-2">
              <span className="label">Delivery Notes (optional)</span>
              <textarea
                className="input min-h-24"
                value={deliveryForm.notes}
                onChange={(event) => setDeliveryForm((current) => ({ ...current, notes: event.target.value }))}
                placeholder="Gate code, landmark, or delivery instructions"
              />
            </label>

            <div className="md:col-span-2">
              <button type="submit" className="btn-primary" disabled={savingDelivery}>
                {savingDelivery ? 'Saving...' : 'Save Delivery Details'}
              </button>
            </div>
          </form>
        ) : null}
      </section>

      <section className="panel space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">Recent Purchases</h2>
          <Link to="/order-status" className="btn-secondary">
            Open Order Status
          </Link>
        </div>

        {recentPurchases.length === 0 ? (
          <p className="text-sm text-slate-600 dark:text-slate-300">No purchases available yet.</p>
        ) : (
          <div className="space-y-3">
            {recentPurchases.map((order) => {
              const firstItem = Array.isArray(order.items) ? order.items[0] : null;
              const extraCount = Math.max(0, (order.items?.length || 0) - 1);
              return (
                <article key={order.id || order.orderId} className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                  <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                    <div className="flex items-center gap-4">
                      <img
                        src={resolveOrderPreviewImage(order, productMap)}
                        alt={firstItem?.name || 'Order preview'}
                        className="h-16 w-16 rounded-2xl border border-slate-200 bg-white object-cover p-1 dark:border-slate-800"
                        onError={(event) => {
                          if (event.currentTarget.src.endsWith(PRODUCT_IMAGE_PLACEHOLDER)) return;
                          event.currentTarget.src = PRODUCT_IMAGE_PLACEHOLDER;
                        }}
                      />
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-slate-100">{order.orderId || order.id}</p>
                        <p className="text-sm text-slate-600 dark:text-slate-300">Placed on {formatDate(order.createdAt)}</p>
                        <p className="text-sm text-slate-600 dark:text-slate-300">
                          {firstItem?.name || 'Order item'}
                          {firstItem?.size ? ` | ${firstItem.size}` : ''}
                          {extraCount > 0 ? ` + ${extraCount} more item${extraCount === 1 ? '' : 's'}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 md:justify-end">
                      <span className="rounded-full bg-cyan-100 px-3 py-1 text-xs font-semibold text-cyan-700 dark:bg-cyan-900/40 dark:text-cyan-200">
                        {order.status}
                      </span>
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">{formatCurrency(order.total)}</span>
                      <Link to={`/order-status?order=${encodeURIComponent(order.orderId || order.id)}`} className="btn-secondary">
                        View Order Status
                      </Link>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="panel space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold">Support & Custom Orders</h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
              Track replies for customer support requests and custom order submissions.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to="/faq" className="btn-secondary">
              FAQ
            </Link>
            <Link to="/contact" className="btn-secondary">
              Contact Support
            </Link>
            <Link to="/custom-order" className="btn-primary">
              New Custom Order
            </Link>
          </div>
        </div>

        {supportUpdates.length === 0 ? (
          <p className="text-sm text-slate-600 dark:text-slate-300">
            No support or custom order requests yet.
          </p>
        ) : (
          <div className="space-y-3">
            {supportUpdates.map((update) => (
              <article key={`${update.type}-${update.id}`} className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-cyan-700 dark:text-cyan-300">
                      {update.type === 'custom_order' ? 'Custom Order' : 'Customer Support'}
                    </p>
                    <h3 className="mt-1 text-lg font-semibold text-slate-900 dark:text-slate-100">{update.subject}</h3>
                  </div>
                  <span className={`rounded-full border px-3 py-1 text-xs font-semibold uppercase ${getSupportStatusClass(update.status)}`}>
                    {formatSupportStatus(update.status)}
                  </span>
                </div>

                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  Submitted {formatDate(update.createdAt)} | Updated {formatDate(update.updatedAt)}
                </p>

                <p className="mt-3 whitespace-pre-wrap text-sm text-slate-700 dark:text-slate-300">{update.message || 'No message provided.'}</p>

                {update.meta?.size || update.meta?.deliveryTimeline ? (
                  <div className="mt-3 grid gap-2 text-xs text-slate-600 dark:text-slate-300 sm:grid-cols-2">
                    {update.meta?.size ? <p><span className="font-semibold">Size:</span> {update.meta.size}</p> : null}
                    {update.meta?.deliveryTimeline ? <p><span className="font-semibold">Timeline:</span> {update.meta.deliveryTimeline}</p> : null}
                  </div>
                ) : null}

                {update.adminReply ? (
                  <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900/60">
                    <p className="text-xs font-semibold uppercase tracking-[0.15em] text-slate-500 dark:text-slate-400">Latest Update</p>
                    <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700 dark:text-slate-300">{update.adminReply}</p>
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="panel space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">Edit Account Details</h2>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setShowEditAccount((current) => !current);
              setError('');
              setAccountMessage('');
            }}
          >
            {showEditAccount ? 'Close' : 'Edit Account'}
          </button>
        </div>

        {showEditAccount ? (
          <form className="space-y-4" onSubmit={handleSaveAccount}>
            <div className="grid gap-3 sm:grid-cols-2">
              <label>
                <span className="label">Username</span>
                <input
                  className="input"
                  value={accountForm.username}
                  onChange={(event) =>
                    setAccountForm((current) => ({ ...current, username: event.target.value }))
                  }
                  required
                />
              </label>

              <label>
                <span className="label">Email</span>
                <input
                  type="email"
                  className="input"
                  value={accountForm.email}
                  onChange={(event) =>
                    setAccountForm((current) => ({ ...current, email: event.target.value }))
                  }
                  required
                />
              </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label>
                <span className="label">New Password</span>
                <input
                  type="password"
                  className="input"
                  value={accountForm.password}
                  onChange={(event) =>
                    setAccountForm((current) => ({ ...current, password: event.target.value }))
                  }
                  placeholder="Leave blank to keep current password"
                />
              </label>

              <label>
                <span className="label">Confirm New Password</span>
                <input
                  type="password"
                  className="input"
                  value={accountForm.confirmPassword}
                  onChange={(event) =>
                    setAccountForm((current) => ({ ...current, confirmPassword: event.target.value }))
                  }
                  placeholder="Repeat new password"
                />
              </label>
            </div>

            <button type="submit" className="btn-primary" disabled={savingAccount}>
              {savingAccount ? 'Saving...' : 'Save Changes'}
            </button>
          </form>
        ) : null}
      </section>
    </div>
  );
}
