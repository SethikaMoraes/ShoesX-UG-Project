import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

const popupStyles = {
  success: {
    icon: CheckCircle2,
    iconClass: 'text-emerald-600 dark:text-emerald-400',
    borderClass: 'border-emerald-200 dark:border-emerald-900/70',
  },
  error: {
    icon: AlertCircle,
    iconClass: 'text-rose-600 dark:text-rose-400',
    borderClass: 'border-rose-200 dark:border-rose-900/70',
  },
  info: {
    icon: Info,
    iconClass: 'text-cyan-600 dark:text-cyan-400',
    borderClass: 'border-cyan-200 dark:border-cyan-900/70',
  },
};

export default function SitePopup({ popup, onClose }) {
  if (!popup) return null;

  const config = popupStyles[popup.variant] || popupStyles.success;
  const Icon = config.icon;

  return (
    <div className="pointer-events-none fixed right-4 top-24 z-[80] w-[min(92vw,24rem)]">
      <div
        className={`pointer-events-auto rounded-2xl border bg-white/95 p-4 shadow-2xl backdrop-blur dark:bg-slate-950/95 ${config.borderClass}`}
        role="status"
        aria-live="polite"
      >
        <div className="flex items-start gap-3">
          <Icon size={20} className={`mt-0.5 shrink-0 ${config.iconClass}`} />
          <div className="min-w-0 flex-1">
            {popup.title ? (
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{popup.title}</p>
            ) : null}
            {popup.message ? (
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{popup.message}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            aria-label="Close notification"
          >
            <X size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}
