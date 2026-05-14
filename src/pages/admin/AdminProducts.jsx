import { useMemo, useState } from 'react';
import { useProducts } from '../../context/ProductsContext';
import {
  formatCurrency,
  generateProductId,
  getProductStockBySize,
  getProductTotalStock,
  normalizeSizeOptions,
} from '../../data/products';

const MODEL_CHOICES = [
  { label: 'Sneaker Model', value: '/models/shoe.glb' },
  { label: 'Formal Model', value: '/models/formal.glb' },
  { label: 'Court Model', value: '/models/court.glb' },
  { label: 'Trail Model', value: '/models/trail.glb' },
];

const buildStockDraft = (sizes, stockBySize = {}) => {
  const normalized = getProductStockBySize({
    sizes: normalizeSizeOptions(sizes),
    stockBySize,
  });

  return Object.fromEntries(
    Object.entries(normalized).map(([size, count]) => [size, String(Number(count) || 0)]),
  );
};

const sanitizeStockDraft = (stockBySize = {}) =>
  Object.fromEntries(
    Object.entries(stockBySize)
      .map(([size, count]) => [String(size).trim(), Math.max(0, Math.round(Number(count) || 0))])
      .filter(([size]) => Boolean(size)),
  );

const compareSizes = (left, right) => {
  const parse = (value) => {
    const text = String(value || '').trim();
    const match = text.match(/^([A-Za-z]+)\s*(\d+(?:\.\d+)?)$/);
    if (!match) {
      return {
        system: text,
        value: Number.POSITIVE_INFINITY,
      };
    }

    return {
      system: match[1].toUpperCase(),
      value: Number(match[2]),
    };
  };

  const leftParsed = parse(left);
  const rightParsed = parse(right);
  if (leftParsed.system !== rightParsed.system) {
    return leftParsed.system.localeCompare(rightParsed.system);
  }
  if (leftParsed.value !== rightParsed.value) {
    return leftParsed.value - rightParsed.value;
  }
  return String(left).localeCompare(String(right));
};

const getStockEntries = (source) =>
  Object.entries(getProductStockBySize(source))
    .map(([size, count]) => ({
      size,
      count: Math.max(0, Number(count) || 0),
    }))
    .sort((left, right) => compareSizes(left.size, right.size));

const getStockBadgeClass = (count) => {
  if (count <= 0) {
    return 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-200';
  }
  if (count <= 2) {
    return 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200';
  }
  return 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:text-emerald-200';
};

const formatUnitsLabel = (count) => `${count} unit${count === 1 ? '' : 's'}`;

const formatStockSummary = (product) => {
  const entries = getStockEntries(product);
  const totalUnits = entries.reduce((sum, entry) => sum + entry.count, 0);
  const soldOutSizes = entries.filter((entry) => entry.count <= 0).length;
  const sizeCount = entries.length;
  if (soldOutSizes > 0) {
    return `${totalUnits} units across ${sizeCount} size${sizeCount === 1 ? '' : 's'} | ${soldOutSizes} sold out`;
  }
  return `${totalUnits} units across ${sizeCount} size${sizeCount === 1 ? '' : 's'}`;
};

function StockBadgeList({ source }) {
  const entries = getStockEntries(source);

  if (entries.length === 0) {
    return (
      <p className="text-xs text-slate-500 dark:text-slate-400">
        No size stock configured.
      </p>
    );
  }

  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {entries.map((entry) => (
        <span
          key={entry.size}
          className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${getStockBadgeClass(entry.count)}`}
        >
          {entry.size}: {formatUnitsLabel(entry.count)}
        </span>
      ))}
    </div>
  );
}

const createEmptyForm = () => ({
  id: '',
  name: '',
  priceNum: '',
  category: 'Running',
  sizes: 'UK 6-11',
  colors: '',
  description: '',
  shortDescription: '',
  image: '',
  imageLinks: [''],
  cardImage: '',
  badge: '',
  stockBySize: buildStockDraft('UK 6-11'),
  modelUrl: '/models/shoe.glb',
});

const parseImageList = (value) =>
  Array.from(
    new Set(
      (Array.isArray(value) ? value : String(value || '').split(/\r?\n|,/))
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );

export default function AdminProducts() {
  const { products, addProduct, updateProduct, deleteProduct, resetProducts } = useProducts();
  const [formMode, setFormMode] = useState('create');
  const [form, setForm] = useState(() => createEmptyForm());
  const [formError, setFormError] = useState('');
  const [isFormOpen, setIsFormOpen] = useState(false);

  const summary = useMemo(() => {
    const totalStockUnits = products.reduce((sum, item) => sum + getProductTotalStock(item), 0);
    const lowStockProducts = products.filter((item) => {
      const stockValues = Object.values(getProductStockBySize(item)).map((value) => Number(value) || 0);
      const totalUnits = stockValues.reduce((sum, value) => sum + value, 0);
      return totalUnits === 0 || stockValues.some((value) => value > 0 && value <= 2);
    }).length;

    return {
      count: products.length,
      totalStockUnits,
      lowStockProducts,
      outOfStockSizes: products.reduce(
        (sum, item) => sum + getStockEntries(item).filter((entry) => entry.count <= 0).length,
        0,
      ),
    };
  }, [products]);

  const formStockEntries = useMemo(
    () =>
      getStockEntries({
        sizes: normalizeSizeOptions(form.sizes),
        stockBySize: form.stockBySize,
      }),
    [form.sizes, form.stockBySize],
  );

  const formStockSummary = useMemo(
    () => ({
      totalUnits: formStockEntries.reduce((sum, entry) => sum + entry.count, 0),
      lowStockSizes: formStockEntries.filter((entry) => entry.count > 0 && entry.count <= 2).length,
      soldOutSizes: formStockEntries.filter((entry) => entry.count <= 0).length,
    }),
    [formStockEntries],
  );

  const updateStockField = (size, nextValue) => {
    setForm((current) => ({
      ...current,
      stockBySize: {
        ...(current.stockBySize || {}),
        [size]: String(Math.max(0, Math.round(Number(nextValue) || 0))),
      },
    }));
  };

  const adjustStockField = (size, delta) => {
    setForm((current) => {
      const currentValue = Number(current.stockBySize?.[size]) || 0;
      return {
        ...current,
        stockBySize: {
          ...(current.stockBySize || {}),
          [size]: String(Math.max(0, currentValue + delta)),
        },
      };
    });
  };

  const beginCreate = () => {
    setFormError('');
    setFormMode('create');
    setForm(createEmptyForm());
    setIsFormOpen(true);
  };

  const beginEdit = (product) => {
    setFormError('');
    setFormMode('edit');
    setIsFormOpen(true);
    const imageList = Array.from(
      new Set([product.image, ...(Array.isArray(product.images) ? product.images : [])].filter(Boolean)),
    );
    const primaryImage = String(product.image || imageList[0] || '').trim();
    const additionalImages = imageList.filter((imageUrl) => String(imageUrl).trim() !== primaryImage);
    setForm({
      id: product.id,
      name: product.name,
      priceNum: String(product.priceNum || ''),
      category: product.category,
      sizes: String(product.sizes || ''),
      colors: (product.colors || []).join(', '),
      description: product.description || '',
      shortDescription: product.shortDescription || '',
      image: primaryImage,
      imageLinks: additionalImages.length > 0 ? additionalImages : [''],
      cardImage: product.cardImage || '',
      badge: product.badge || '',
      stockBySize: buildStockDraft(product.sizeOptions || product.sizes, product.stockBySize),
      modelUrl: product.modelUrl || '/models/shoe.glb',
    });
  };

  const resetForm = () => {
    setFormError('');
    setFormMode('create');
    setForm(createEmptyForm());
    setIsFormOpen(false);
  };

  const inputClass = 'admin-input';

  return (
    <div className="space-y-6">
      <section className="admin-surface">
        <h1 className="text-2xl font-bold sm:text-3xl">Products</h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Manage product catalog entries, size stock, visuals, and 3D models.</p>
      </section>

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <article className="admin-surface p-4">
          <p className="text-xs uppercase tracking-[0.2em] text-slate-500 dark:text-slate-400">Total Products</p>
          <p className="mt-2 text-3xl font-bold">{summary.count}</p>
        </article>
        <article className="admin-surface p-4">
          <p className="text-xs uppercase tracking-[0.2em] text-slate-500 dark:text-slate-400">Total Stock Units</p>
          <p className="mt-2 text-3xl font-bold">{summary.totalStockUnits}</p>
        </article>
        <article className="admin-surface p-4">
          <p className="text-xs uppercase tracking-[0.2em] text-slate-500 dark:text-slate-400">Low Stock Products</p>
          <p className="mt-2 text-3xl font-bold">{summary.lowStockProducts}</p>
        </article>
        <article className="admin-surface p-4">
          <p className="text-xs uppercase tracking-[0.2em] text-slate-500 dark:text-slate-400">Sold Out Sizes</p>
          <p className="mt-2 text-3xl font-bold">{summary.outOfStockSizes}</p>
        </article>
      </section>

      <section>
        <article className="admin-surface">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-semibold">Catalog</h2>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="admin-btn-primary px-3 py-2"
                onClick={beginCreate}
              >
                Add Product
              </button>
              <button
                type="button"
                className="admin-btn-secondary px-3 py-2"
                onClick={async () => {
                  try {
                    await resetProducts();
                  } catch (error) {
                    setFormError(error.message || 'Unable to reset products.');
                  }
                }}
              >
                Reset Defaults
              </button>
            </div>
          </div>

          {formError && !isFormOpen ? <p className="mb-3 text-sm text-rose-600">{formError}</p> : null}

          {products.length === 0 ? (
            <p className="text-sm text-slate-600 dark:text-slate-300">No products available.</p>
          ) : (
            <>
              <div className="space-y-3 md:hidden">
                {products.map((product) => (
                  <article key={product.id} className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/50">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="font-semibold text-slate-900 dark:text-slate-100">{product.name}</p>
                      <span className="rounded-full border border-slate-300 bg-white px-2 py-0.5 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                        {product.category}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center justify-between text-sm">
                      <span className="text-slate-600 dark:text-slate-300">Price</span>
                      <span className="font-semibold text-slate-900 dark:text-slate-100">{formatCurrency(product.priceNum)}</span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-sm">
                      <span className="text-slate-600 dark:text-slate-300">Stock</span>
                      <span className="font-semibold text-slate-900 dark:text-slate-100">{formatStockSummary(product)}</span>
                    </div>
                    <StockBadgeList source={product} />
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        className="admin-btn-secondary px-3 py-2 text-xs"
                        onClick={() => beginEdit(product)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="rounded-xl border border-rose-300 px-3 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-900/25"
                        onClick={async () => {
                          try {
                            await deleteProduct(product.id);
                          } catch (error) {
                            setFormError(error.message || 'Unable to delete product.');
                          }
                        }}
                      >
                        Delete
                      </button>
                    </div>
                  </article>
                ))}
              </div>

              <div className="hidden overflow-x-auto md:block">
                <table className="min-w-[980px] text-left text-sm">
                  <thead>
                    <tr className="bg-cyan-700 text-white dark:bg-cyan-600 dark:text-white">
                      <th className="px-3 py-2 font-semibold">Name</th>
                      <th className="px-3 py-2 font-semibold">Category</th>
                      <th className="px-3 py-2 font-semibold">Price</th>
                      <th className="px-3 py-2 font-semibold">Stock Overview</th>
                      <th className="px-3 py-2 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {products.map((product) => (
                      <tr key={product.id} className="border-b border-slate-100 text-slate-700 dark:border-slate-800 dark:text-slate-200">
                        <td className="px-3 py-2 font-semibold">{product.name}</td>
                        <td className="px-3 py-2">{product.category}</td>
                        <td className="px-3 py-2">{formatCurrency(product.priceNum)}</td>
                        <td className="px-3 py-2">
                          <p className="font-semibold text-slate-900 dark:text-slate-100">{formatStockSummary(product)}</p>
                          <StockBadgeList source={product} />
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex gap-2">
                            <button
                              type="button"
                              className="admin-btn-secondary px-3 py-1 text-xs"
                              onClick={() => beginEdit(product)}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              className="rounded-xl border border-rose-300 px-3 py-1 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-900/25"
                              onClick={async () => {
                                try {
                                  await deleteProduct(product.id);
                                } catch (error) {
                                  setFormError(error.message || 'Unable to delete product.');
                                }
                              }}
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </article>

      {isFormOpen ? (
        <div
          className="fixed inset-0 z-[70] bg-slate-950/55 p-3 sm:p-6"
          onClick={resetForm}
          role="presentation"
        >
          <div className="mx-auto flex min-h-full w-full max-w-4xl items-start justify-center">
            <article
              className="admin-surface max-h-[calc(100vh-1.5rem)] w-full max-w-3xl overflow-y-auto sm:max-h-[calc(100vh-3rem)]"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 className="text-xl font-semibold">{formMode === 'edit' ? 'Edit Product' : 'Add Product'}</h2>
                <button
                  type="button"
                  className="admin-btn-secondary px-3 py-2"
                  onClick={resetForm}
                >
                  Close
                </button>
              </div>

              {formError ? <p className="mb-3 text-sm text-rose-600">{formError}</p> : null}

              <form
                className="grid gap-4"
                onSubmit={async (event) => {
                  event.preventDefault();
                  setFormError('');

                  const imageInput = String(form.image || '').trim();
                  const galleryList = parseImageList(form.imageLinks);
                  if (!imageInput) {
                    setFormError('At least one product image is required.');
                    return;
                  }

                  if (/logo\.png$/i.test(imageInput)) {
                    setFormError('Please provide a product image URL, not the site logo.');
                    return;
                  }

                  const fallbackId = formMode === 'edit' ? form.id : generateProductId(form.name);
                  const payload = {
                    ...form,
                    id: String(form.id || fallbackId),
                    image: imageInput,
                    images: Array.from(new Set([imageInput, ...galleryList])),
                    cardImage: String(form.cardImage || '').trim(),
                    modelUrl: String(form.modelUrl || '/models/shoe.glb').trim(),
                    colors: form.colors,
                    stockBySize: sanitizeStockDraft(form.stockBySize),
                  };

                  try {
                    if (formMode === 'edit') {
                      await updateProduct(form.id, payload);
                    } else {
                      await addProduct(payload);
                    }
                  } catch (error) {
                    setFormError(error.message || 'Unable to save product.');
                    return;
                  }

                  resetForm();
                }}
              >
                <label>
                  <span className="admin-label">Name</span>
                  <input
                    required
                    className={inputClass}
                    value={form.name}
                    onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
                  />
                </label>

                <div className="grid gap-3 sm:grid-cols-2">
                  <label>
                    <span className="admin-label">Price ($)</span>
                    <input
                      className={inputClass}
                      type="number"
                      min="0"
                      required
                      value={form.priceNum}
                      onChange={(event) => setForm((current) => ({ ...current, priceNum: event.target.value }))}
                    />
                  </label>
                  <label>
                    <span className="admin-label">Category</span>
                    <select
                      className={inputClass}
                      value={form.category}
                      onChange={(event) => setForm((current) => ({ ...current, category: event.target.value }))}
                    >
                      <option value="Running">Running</option>
                      <option value="Sport">Sport</option>
                      <option value="Formal">Formal</option>
                      <option value="Sneaker">Sneaker</option>
                    </select>
                  </label>
                </div>

                <label>
                  <span className="admin-label">Sizes (example: UK 6-11)</span>
                  <input
                    className={inputClass}
                    value={form.sizes}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        sizes: event.target.value,
                        stockBySize: buildStockDraft(event.target.value, current.stockBySize),
                      }))
                    }
                  />
                </label>

                <div>
                  <span className="admin-label">Stock by Size</span>
                  {formStockEntries.length === 0 ? (
                    <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                      Add sizes first to manage stock counts.
                    </p>
                  ) : (
                    <>
                      <div className="mt-2 grid gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-3 dark:border-slate-800 dark:bg-slate-950/50">
                        <div>
                          <p className="text-xs uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">Total Units</p>
                          <p className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100">{formStockSummary.totalUnits}</p>
                        </div>
                        <div>
                          <p className="text-xs uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">Low Stock Sizes</p>
                          <p className="mt-2 text-2xl font-bold text-amber-600 dark:text-amber-300">{formStockSummary.lowStockSizes}</p>
                        </div>
                        <div>
                          <p className="text-xs uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">Sold Out Sizes</p>
                          <p className="mt-2 text-2xl font-bold text-rose-600 dark:text-rose-300">{formStockSummary.soldOutSizes}</p>
                        </div>
                      </div>

                      <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        {formStockEntries.map(({ size, count }) => (
                          <div
                            key={size}
                            className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/50"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div>
                                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{size}</p>
                                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                                  {count <= 0 ? 'Sold out' : count <= 2 ? 'Low stock' : 'In stock'}
                                </p>
                              </div>
                              <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${getStockBadgeClass(count)}`}>
                                {formatUnitsLabel(count)}
                              </span>
                            </div>

                            <div className="mt-3 flex items-center gap-2">
                              <button
                                type="button"
                                className="admin-btn-secondary h-10 w-10 px-0"
                                onClick={() => adjustStockField(size, -1)}
                                aria-label={`Decrease stock for ${size}`}
                              >
                                -
                              </button>
                              <input
                                className={`${inputClass} text-center`}
                                type="number"
                                min="0"
                                value={form.stockBySize?.[size] ?? count}
                                onChange={(event) => updateStockField(size, event.target.value)}
                              />
                              <button
                                type="button"
                                className="admin-btn-secondary h-10 w-10 px-0"
                                onClick={() => adjustStockField(size, 1)}
                                aria-label={`Increase stock for ${size}`}
                              >
                                +
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>

                <label>
                  <span className="admin-label">Description</span>
                  <textarea
                    className={`${inputClass} min-h-24`}
                    value={form.description}
                    onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))}
                  />
                </label>

                <label>
                  <span className="admin-label">Image URL</span>
                  <input
                    required
                    className={inputClass}
                    value={form.image}
                    onChange={(event) => setForm((current) => ({ ...current, image: event.target.value }))}
                    placeholder="/assets/your-image.webp"
                  />
                </label>

                <div>
                  <span className="admin-label">Additional Image Links</span>
                  <div className="mt-2 space-y-2">
                    {(form.imageLinks || []).map((imageLink, index) => (
                      <div key={`${form.id || 'new'}-image-link-${index}`} className="flex gap-2">
                        <input
                          className={inputClass}
                          value={imageLink}
                          onChange={(event) =>
                            setForm((current) => ({
                              ...current,
                              imageLinks: (current.imageLinks || []).map((value, valueIndex) =>
                                valueIndex === index ? event.target.value : value,
                              ),
                            }))
                          }
                          placeholder="https://.../photo.jpg"
                        />
                        <button
                          type="button"
                          className="admin-btn-secondary px-3 py-2"
                          onClick={() =>
                            setForm((current) => {
                              const next = (current.imageLinks || []).filter((_, valueIndex) => valueIndex !== index);
                              return {
                                ...current,
                                imageLinks: next.length > 0 ? next : [''],
                              };
                            })
                          }
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="admin-btn-secondary mt-2 px-3 py-2"
                    onClick={() =>
                      setForm((current) => ({
                        ...current,
                        imageLinks: [...(current.imageLinks || []), ''],
                      }))
                    }
                  >
                    Add image link
                  </button>
                </div>

                <label>
                  <span className="admin-label">Card Image URL (optional)</span>
                  <input
                    className={inputClass}
                    value={form.cardImage}
                    onChange={(event) => setForm((current) => ({ ...current, cardImage: event.target.value }))}
                  />
                </label>

                <label>
                  <span className="admin-label">3D Model</span>
                  <select
                    className={inputClass}
                    value={form.modelUrl}
                    onChange={(event) => setForm((current) => ({ ...current, modelUrl: event.target.value }))}
                  >
                    {MODEL_CHOICES.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  <span className="admin-label">Badge</span>
                  <input
                    className={inputClass}
                    value={form.badge}
                    onChange={(event) => setForm((current) => ({ ...current, badge: event.target.value }))}
                  />
                </label>

                <button
                  type="submit"
                  className="admin-btn-primary w-full"
                >
                  {formMode === 'edit' ? 'Save Changes' : 'Create Product'}
                </button>
              </form>
            </article>
          </div>
        </div>
      ) : null}
      </section>
    </div>
  );
}
