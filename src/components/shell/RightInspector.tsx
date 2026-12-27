import type { ReactNode } from 'react';
import { Lock, LockOpen, X } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useT } from '@/i18n';
import type { PdfDocumentTab } from '@/types/pdf';
import { formatFileSize } from './recentFiles';

export interface RightInspectorProps {
  title?: string;
  content?: ReactNode;
  activeTab: PdfDocumentTab | null;
}

export function RightInspector({ title, content, activeTab }: RightInspectorProps) {
  const locale = useAppStore((s) => s.locale);
  const inspectorOpen = useAppStore((s) => s.inspectorOpen);
  const setInspectorOpen = useAppStore((s) => s.setInspectorOpen);
  const t = useT(locale);

  if (!inspectorOpen) return null;

  return (
    <aside
      className="flex shrink-0 flex-col border-l"
      style={{
        width: 'var(--inspector-width)',
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
      data-testid="right-inspector"
    >
      <div
        className="flex h-9 shrink-0 items-center justify-between border-b px-3"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <span className="truncate text-[11.5px] font-semibold tracking-tight">
          {title ?? t.inspector.title}
        </span>
        <button
          type="button"
          className="shell-icon-btn h-6 w-6"
          onClick={() => setInspectorOpen(false)}
          aria-label={t.actions.close}
        >
          <X size={13} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {content ? (
          content
        ) : activeTab ? (
          <DefaultDocumentProperties tab={activeTab} />
        ) : (
          <p className="py-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
            {t.inspector.empty}
          </p>
        )}
      </div>
    </aside>
  );
}

function DefaultDocumentProperties({ tab }: { tab: PdfDocumentTab }) {
  const locale = useAppStore((s) => s.locale);
  const t = useT(locale);

  const rows: Array<{ label: string; value: string; mono?: boolean }> = [
    { label: t.inspector.fileName, value: tab.name },
    { label: t.inspector.pages, value: String(tab.pageCount), mono: true },
    { label: t.inspector.fileSize, value: formatFileSize(tab.fileSizeBytes), mono: true },
    { label: t.inspector.pdfVersion, value: tab.metadata.pdfVersion ?? '1.7', mono: true },
    { label: t.inspector.docTitle, value: tab.metadata.title || '—' },
    { label: t.inspector.author, value: tab.metadata.author || '—' },
    { label: t.inspector.subject, value: tab.metadata.subject || '—' },
    { label: t.inspector.keywords, value: tab.metadata.keywords || '—' },
    { label: t.inspector.creator, value: tab.metadata.creator || '—' },
    { label: t.inspector.producer, value: tab.metadata.producer || '—' },
  ];

  return (
    <div className="flex flex-col gap-3 text-xs">
      <div
        className="flex items-center gap-2 rounded-lg border px-2.5 py-2"
        style={{
          backgroundColor: 'var(--bg-input)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        {tab.encrypted ? (
          <Lock size={13} style={{ color: 'var(--warning)' }} />
        ) : (
          <LockOpen size={13} style={{ color: 'var(--success)' }} />
        )}
        <span className="font-medium">
          {tab.encrypted ? t.inspector.encryptedYes : t.inspector.encryptedNo}
        </span>
      </div>

      <dl className="flex flex-col divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
        {rows.map((row) => (
          <div
            key={row.label}
            className="flex flex-col gap-0.5 py-2"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <dt className="text-[10.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
              {row.label}
            </dt>
            <dd
              className={`selectable break-words text-[12px] ${row.mono ? 'tabular-nums' : ''}`}
              style={{ color: 'var(--text-primary)' }}
            >
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
