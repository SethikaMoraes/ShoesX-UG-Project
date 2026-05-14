import { normalizeCategory, SHOP_CATEGORY_OPTIONS } from '../constants/shopFilters';

export default function FiltersSidebar({ selectedCategory, onCategoryChange }) {
  const selectedCategoryKey = normalizeCategory(selectedCategory);

  return (
    <aside className="w-full border-r border-slate-200 pr-6 dark:border-slate-800">
      <div className="mb-5">
        <p className="text-3xl font-medium">Categories</p>
      </div>

      <div className="max-h-[560px] overflow-y-auto pr-2">
        <ul className="space-y-2">
          {SHOP_CATEGORY_OPTIONS.map((category) => (
            <li key={category}>
              <button
                type="button"
                onClick={() => onCategoryChange(category)}
                className={`block text-left text-xl transition ${
                  selectedCategoryKey === normalizeCategory(category)
                    ? 'font-semibold text-slate-900 dark:text-slate-100'
                    : 'text-slate-700 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100'
                }`}
              >
                {category}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}
