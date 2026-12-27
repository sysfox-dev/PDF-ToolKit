import { useEffect, useMemo, useState } from 'react';
import { FileCode2, Save, X } from 'lucide-react';
import { updatePdfMetadata } from '@/lib/tauri-bridge';
import { useAppStore } from '@/store/useAppStore';
import type { PdfMetadata } from '@/types/pdf';
import { formatBytes } from './toolsUtils';

export interface MetadataModalProps {
  open?: boolean;
  onClose?: () => void;
}

export function MetadataModal({ open = true, onClose }: MetadataModalProps) {
  const locale = useAppStore((s) => s.locale);
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const updateTabBytes = useAppStore((s) => s.updateTabBytes);
  const closeModal = useAppStore((s) => s.closeModal);
  const pushToast = useAppStore((s) => s.pushToast);

  const zh = locale === 'zh-CN';
  const activeTab = useMemo(
    () => tabs.find((tab) => tab.id === activeTabId) ?? null,
    [tabs, activeTabId],
  );

  const [form, setForm] = useState<PdfMetadata>({});
  const [saving, setSaving] = useState(false);

  const handleClose = () => {
    if (onClose) onClose();
    else closeModal();
  };

  useEffect(() => {
    if (!open || !activeTab) return;
    setForm({
      title: activeTab.metadata.title ?? '',
      author: activeTab.metadata.author ?? '',
      subject: activeTab.metadata.subject ?? '',
      keywords: activeTab.metadata.keywords ?? '',
      creator: activeTab.metadata.creator ?? '',
      producer: activeTab.metadata.producer ?? '',
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, activeTab?.id]);

  if (!open || !activeTab) return null;

  const pageSizeSummary = (() => {
    if (activeTab.geometries.length === 0) return '—';
    const sizes = new Set(
      activeTab.geometries.map((g) => `${Math.round(g.width)}×${Math.round(g.height)} pt`),
    );
    if (sizes.size === 1) {
      const first = activeTab.geometries[0];
      const mmW = (first.width * 25.4 / 72).toFixed(0);
      const mmH = (first.height * 25.4 / 72).toFixed(0);
      return `${Math.round(first.width)}×${Math.round(first.height)} pt (${mmW}×${mmH} mm)`;
    }
    return zh ? `混合尺寸（${sizes.size} 种）` : `Mixed (${sizes.size} sizes)`;
  })();

  const handleSave = async () => {
    setSaving(true);
    try {
      const nextBytes = await updatePdfMetadata(activeTab.bytes, form);
      updateTabBytes(activeTab.id, nextBytes, {
        metadata: {
          ...activeTab.metadata,
          ...form,
          modificationDate: new Date().toISOString(),
        },
        dirty: true,
      });
      pushToast('success', zh ? '已更新文档元数据' : 'Metadata updated.');
      handleClose();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Metadata update failed');
    } finally {
      setSaving(false);
    }
  };

  const fields: { key: keyof PdfMetadata; label: string; placeholder: string }[] = [
    { key: 'title', label: zh ? '标题 (Title)' : 'Title', placeholder: '' },
    { key: 'author', label: zh ? '作者 (Author)' : 'Author', placeholder: '' },
    { key: 'subject', label: zh ? '主题 (Subject)' : 'Subject', placeholder: '' },
    { key: 'keywords', label: zh ? '关键词 (逗号分隔)' : 'Keywords (comma-separated)', placeholder: 'pdf, report, 2026' },
    { key: 'creator', label: zh ? '创建程序 (Creator)' : 'Creator', placeholder: '' },
    { key: 'producer', label: zh ? 'PDF 生成器 (Producer)' : 'Producer', placeholder: '' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(15, 23, 42, 0.45)', backdropFilter: 'blur(3px)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={zh ? '文档元数据与属性' : 'Document Metadata'}
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--shadow-modal)',
          color: 'var(--text-primary)',
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-8 w-8 items-center justify-center rounded-lg"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <FileCode2 size={16} />
            </div>
            <div>
              <h2 className="text-sm font-semibold">{zh ? '元数据与技术属性' : 'Document Metadata'}</h2>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {activeTab.name}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg hover:opacity-75"
            style={{ backgroundColor: 'var(--bg-input)', color: 'var(--text-secondary)' }}
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-auto p-5">
          {/* Read-only Technical Stats */}
          <div
            className="grid grid-cols-2 gap-2.5 rounded-xl border p-3.5 sm:grid-cols-3 text-xs"
            style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
          >
            <div>
              <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                {zh ? 'PDF 版本' : 'PDF Version'}
              </div>
              <div className="font-semibold tabular-nums">{activeTab.metadata.pdfVersion ?? '1.7'}</div>
            </div>
            <div>
              <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                {zh ? '总页数' : 'Pages'}
              </div>
              <div className="font-semibold tabular-nums">{activeTab.pageCount}</div>
            </div>
            <div>
              <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                {zh ? '文件大小' : 'File Size'}
              </div>
              <div className="font-semibold tabular-nums">{formatBytes(activeTab.fileSizeBytes)}</div>
            </div>
            <div>
              <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                {zh ? '加密状态' : 'Encryption'}
              </div>
              <div className="font-semibold">
                {activeTab.encrypted ? (zh ? '已加密' : 'Encrypted') : zh ? '无加密' : 'None'}
              </div>
            </div>
            <div className="col-span-2">
              <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                {zh ? '页面尺寸' : 'Page Sizes'}
              </div>
              <div className="truncate font-semibold tabular-nums">{pageSizeSummary}</div>
            </div>
          </div>

          {/* Editable Fields */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
            {fields.map(({ key, label, placeholder }) => (
              <label key={key} className="flex flex-col gap-1">
                <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>
                  {label}
                </span>
                <input
                  type="text"
                  value={form[key] ?? ''}
                  onChange={(e) => setForm((prev) => ({ ...prev, [key]: e.target.value }))}
                  placeholder={placeholder}
                  className="rounded-lg border px-3 py-1.5 outline-none"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-default)',
                    color: 'var(--text-primary)',
                  }}
                />
              </label>
            ))}
          </div>
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-end gap-2 border-t px-5 py-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg border px-4 py-1.5 text-xs font-medium"
            style={{ borderColor: 'var(--border-default)', color: 'var(--text-secondary)' }}
          >
            {zh ? '取消' : 'Cancel'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-medium text-white disabled:opacity-40"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            <Save size={13} />
            {saving ? (zh ? '保存中…' : 'Saving…') : zh ? '保存元数据' : 'Save Metadata'}
          </button>
        </div>
      </div>
    </div>
  );
}
