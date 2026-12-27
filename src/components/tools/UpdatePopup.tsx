import { ArrowUpCircle, X } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useT } from '@/i18n';

export interface UpdatePopupProps {
  open: boolean;
  title: string;
  description: string;
  onDismiss: () => void;
  onGoUpdate: () => void;
}

export function UpdatePopup({
  open,
  title,
  description,
  onDismiss,
  onGoUpdate,
}: UpdatePopupProps) {
  const locale = useAppStore((s) => s.locale);
  const t = useT(locale);

  if (!open) return null;

  return (
    <div
      className="fixed top-14 right-4 z-50 w-[304px] overflow-hidden rounded-xl border p-3"
      style={{
        backgroundColor: 'var(--bg-surface-elevated)',
        borderColor: 'var(--accent)',
        boxShadow: 'var(--shadow-popover)',
      }}
      role="alertdialog"
      aria-label={title}
      data-testid="update-popup"
    >
      <div
        className="absolute top-3 bottom-3 left-0 w-[3px] rounded-r-full"
        style={{ backgroundColor: 'var(--accent)' }}
      />
      <div className="flex items-start gap-2.5 pl-1.5">
        <div
          className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
          style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
        >
          <ArrowUpCircle size={14} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
            {title}
          </div>
          <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {description}
          </div>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="shell-icon-btn h-5 w-5 shrink-0"
          aria-label={t.actions.close}
        >
          <X size={12} />
        </button>
      </div>
      <div className="mt-3 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onDismiss}
          className="h-6.5 rounded-md border px-2.5 text-[11px] font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
          style={{
            borderColor: 'var(--border-default)',
            color: 'var(--text-secondary)',
          }}
        >
          {t.updater.later}
        </button>
        <button
          type="button"
          onClick={onGoUpdate}
          className="h-6.5 rounded-md px-2.5 text-[11px] font-medium text-white transition-opacity hover:opacity-90"
          style={{ backgroundColor: 'var(--accent)' }}
          data-testid="update-popup-go-btn"
        >
          {t.updater.goUpdate}
        </button>
      </div>
    </div>
  );
}
