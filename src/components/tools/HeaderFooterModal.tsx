import { useEffect, useMemo, useState } from 'react';
import { Hash, Heading, X } from 'lucide-react';
import { applyBates, applyHeaderFooter } from '@/lib/tauri-bridge';
import { useAppStore } from '@/store/useAppStore';
import type { BatesConfig, HeaderFooterConfig } from '@/types/pdf';
import {
  formatBatesNumber,
  parsePageRange,
  resolveHeaderFooterPreview,
} from './toolsUtils';

export interface HeaderFooterModalProps {
  open?: boolean;
  initialTab?: 'header_footer' | 'bates';
  onClose?: () => void;
}

type HfSlotKey =
  | 'headerLeft'
  | 'headerCenter'
  | 'headerRight'
  | 'footerLeft'
  | 'footerCenter'
  | 'footerRight';

const TOKEN_BUTTONS = ['{page}', '{total}', '{date}'] as const;

export function HeaderFooterModal({
  open = true,
  initialTab = 'header_footer',
  onClose,
}: HeaderFooterModalProps) {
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

  const [tab, setTab] = useState<'header_footer' | 'bates'>(initialTab);
  const [focusedSlot, setFocusedSlot] = useState<HfSlotKey>('footerCenter');
  const [previewPageIdx, setPreviewPageIdx] = useState(0);
  const [applying, setApplying] = useState(false);

  const [hf, setHf] = useState<HeaderFooterConfig>({
    headerLeft: '',
    headerCenter: '',
    headerRight: '{date}',
    footerLeft: '',
    footerCenter: '{page} / {total}',
    footerRight: '',
    fontSize: 10,
    color: '#475569',
    margin: 28,
    pageRange: '',
    startNumber: 1,
  });

  const [bates, setBates] = useState<BatesConfig>({
    prefix: 'DOC-',
    suffix: '',
    startNumber: 1,
    digits: 6,
    position: 'bottom-right',
    fontSize: 10,
    color: '#1e293b',
    margin: 28,
    pageRange: '',
  });

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, open]);

  const handleClose = () => {
    if (onClose) onClose();
    else closeModal();
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open || !activeTab) return null;

  const activeRange = tab === 'header_footer' ? hf.pageRange : bates.pageRange;
  const targetPages = parsePageRange(activeRange, activeTab.pageCount);
  const safePreviewIdx = Math.max(0, Math.min(activeTab.pageCount - 1, previewPageIdx));

  const hfPreview = resolveHeaderFooterPreview(hf, safePreviewIdx, activeTab.pageCount);
  const batesPreviewText = formatBatesNumber(bates, safePreviewIdx);

  const insertToken = (token: string) => {
    setHf((prev) => ({ ...prev, [focusedSlot]: `${prev[focusedSlot]}${token}` }));
  };

  const handleApply = async () => {
    if (targetPages.length === 0) {
      pushToast('warning', zh ? '没有匹配的页面' : 'No matching pages.');
      return;
    }
    setApplying(true);
    try {
      const nextBytes =
        tab === 'header_footer'
          ? await applyHeaderFooter(activeTab.bytes, hf)
          : await applyBates(activeTab.bytes, bates);
      updateTabBytes(activeTab.id, nextBytes, { dirty: true });
      pushToast(
        'success',
        tab === 'header_footer'
          ? zh
            ? `已为 ${targetPages.length} 页应用页眉页脚`
            : `Applied headers & footers to ${targetPages.length} page(s)`
          : zh
            ? `已为 ${targetPages.length} 页应用 Bates 编号`
            : `Applied Bates numbering to ${targetPages.length} page(s)`,
      );
      handleClose();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Operation failed');
    } finally {
      setApplying(false);
    }
  };

  const slotLabels: { key: HfSlotKey; label: string }[] = [
    { key: 'headerLeft', label: zh ? '页眉左' : 'Header Left' },
    { key: 'headerCenter', label: zh ? '页眉中' : 'Header Center' },
    { key: 'headerRight', label: zh ? '页眉右' : 'Header Right' },
    { key: 'footerLeft', label: zh ? '页脚左' : 'Footer Left' },
    { key: 'footerCenter', label: zh ? '页脚中' : 'Footer Center' },
    { key: 'footerRight', label: zh ? '页脚右' : 'Footer Right' },
  ];

  const batesPosClass =
    bates.position === 'top-left'
      ? 'top-3 left-3'
      : bates.position === 'top-center'
        ? 'top-3 left-1/2 -translate-x-1/2'
        : bates.position === 'top-right'
          ? 'top-3 right-3'
          : bates.position === 'bottom-left'
            ? 'bottom-3 left-3'
            : bates.position === 'bottom-center'
              ? 'bottom-3 left-1/2 -translate-x-1/2'
              : 'bottom-3 right-3';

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
        aria-label={zh ? '页眉页脚与 Bates 编号' : 'Headers, Footers & Bates Numbering'}
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border"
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
          <div className="flex items-center gap-3">
            <div
              className="flex h-8 w-8 items-center justify-center rounded-lg"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              {tab === 'header_footer' ? <Heading size={16} /> : <Hash size={16} />}
            </div>
            <div className="flex rounded-lg p-0.5" style={{ backgroundColor: 'var(--bg-input)' }}>
              <button
                type="button"
                onClick={() => setTab('header_footer')}
                className="rounded-md px-3 py-1 text-xs font-medium"
                style={{
                  backgroundColor: tab === 'header_footer' ? 'var(--bg-surface)' : 'transparent',
                  color: tab === 'header_footer' ? 'var(--text-primary)' : 'var(--text-muted)',
                  boxShadow: tab === 'header_footer' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                }}
              >
                {zh ? '页眉与页脚' : 'Header & Footer'}
              </button>
              <button
                type="button"
                onClick={() => setTab('bates')}
                className="rounded-md px-3 py-1 text-xs font-medium"
                style={{
                  backgroundColor: tab === 'bates' ? 'var(--bg-surface)' : 'transparent',
                  color: tab === 'bates' ? 'var(--text-primary)' : 'var(--text-muted)',
                  boxShadow: tab === 'bates' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                }}
              >
                {zh ? 'Bates 编号' : 'Bates Numbering'}
              </button>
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
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-auto md:grid-cols-[1fr_280px]">
          {/* Editor Form */}
          <div className="flex flex-col gap-4 p-5">
            {tab === 'header_footer' ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold">
                    {zh ? '6 槽位内容编辑' : '6-Slot Header & Footer Editor'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {zh ? '插入变量：' : 'Tokens:'}
                    </span>
                    {TOKEN_BUTTONS.map((token) => (
                      <button
                        key={token}
                        type="button"
                        onClick={() => insertToken(token)}
                        className="rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium"
                        style={{
                          backgroundColor: 'var(--accent-soft)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--accent-text)',
                        }}
                      >
                        {token}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {slotLabels.map(({ key, label }) => (
                    <label key={key} className="flex flex-col gap-1 text-xs">
                      <span
                        className="text-[11px] font-medium"
                        style={{ color: focusedSlot === key ? 'var(--accent-text)' : 'var(--text-muted)' }}
                      >
                        {label}
                      </span>
                      <input
                        type="text"
                        value={hf[key]}
                        onFocus={() => setFocusedSlot(key)}
                        onChange={(e) => setHf((prev) => ({ ...prev, [key]: e.target.value }))}
                        className="rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                        style={{
                          backgroundColor: 'var(--bg-input)',
                          borderColor: focusedSlot === key ? 'var(--accent)' : 'var(--border-default)',
                          color: 'var(--text-primary)',
                        }}
                      />
                    </label>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--text-muted)' }}>{zh ? '字号 (pt)' : 'Font Size'}</span>
                    <input
                      type="number"
                      min={6}
                      max={32}
                      value={hf.fontSize}
                      onChange={(e) => setHf((p) => ({ ...p, fontSize: Number(e.target.value) || 10 }))}
                      className="rounded-lg border px-2.5 py-1.5 tabular-nums outline-none"
                      style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--text-muted)' }}>{zh ? '边距 (pt)' : 'Margin'}</span>
                    <input
                      type="number"
                      min={8}
                      max={100}
                      value={hf.margin}
                      onChange={(e) => setHf((p) => ({ ...p, margin: Number(e.target.value) || 28 }))}
                      className="rounded-lg border px-2.5 py-1.5 tabular-nums outline-none"
                      style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--text-muted)' }}>{zh ? '起始页码' : 'Start #'}</span>
                    <input
                      type="number"
                      min={0}
                      value={hf.startNumber ?? 1}
                      onChange={(e) => setHf((p) => ({ ...p, startNumber: Number(e.target.value) || 1 }))}
                      className="rounded-lg border px-2.5 py-1.5 tabular-nums outline-none"
                      style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--text-muted)' }}>{zh ? '文字颜色' : 'Color'}</span>
                    <input
                      type="color"
                      value={hf.color}
                      onChange={(e) => setHf((p) => ({ ...p, color: e.target.value }))}
                      className="h-8 w-full cursor-pointer rounded-lg border p-0.5"
                      style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                    />
                  </label>
                </div>

                <label className="flex flex-col gap-1 text-xs">
                  <span style={{ color: 'var(--text-muted)' }}>{zh ? '页码范围（留空则全部）' : 'Page Range (leave blank for all)'}</span>
                  <input
                    type="text"
                    value={hf.pageRange ?? ''}
                    onChange={(e) => setHf((p) => ({ ...p, pageRange: e.target.value }))}
                    placeholder={`1-${activeTab.pageCount}`}
                    className="rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                    style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                  />
                </label>
              </>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--text-muted)' }}>{zh ? '前缀' : 'Prefix'}</span>
                    <input
                      type="text"
                      value={bates.prefix}
                      onChange={(e) => setBates((p) => ({ ...p, prefix: e.target.value }))}
                      className="rounded-lg border px-2.5 py-1.5 font-mono outline-none"
                      style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--text-muted)' }}>{zh ? '后缀' : 'Suffix'}</span>
                    <input
                      type="text"
                      value={bates.suffix}
                      onChange={(e) => setBates((p) => ({ ...p, suffix: e.target.value }))}
                      className="rounded-lg border px-2.5 py-1.5 font-mono outline-none"
                      style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--text-muted)' }}>{zh ? '位数' : 'Digits'}</span>
                    <input
                      type="number"
                      min={1}
                      max={12}
                      value={bates.digits}
                      onChange={(e) => setBates((p) => ({ ...p, digits: Math.max(1, Number(e.target.value) || 6) }))}
                      className="rounded-lg border px-2.5 py-1.5 tabular-nums outline-none"
                      style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--text-muted)' }}>{zh ? '起始编号' : 'Start #'}</span>
                    <input
                      type="number"
                      min={0}
                      value={bates.startNumber}
                      onChange={(e) => setBates((p) => ({ ...p, startNumber: Math.max(0, Number(e.target.value) || 1) }))}
                      className="rounded-lg border px-2.5 py-1.5 tabular-nums outline-none"
                      style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                    />
                  </label>
                </div>

                <div className="flex flex-col gap-1.5 text-xs">
                  <span className="font-medium">{zh ? '编号位置' : 'Stamp Position'}</span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {([
                      ['top-left', zh ? '左上' : 'Top Left'],
                      ['top-center', zh ? '顶部居中' : 'Top Center'],
                      ['top-right', zh ? '右上' : 'Top Right'],
                      ['bottom-left', zh ? '左下' : 'Bottom Left'],
                      ['bottom-center', zh ? '底部居中' : 'Bottom Center'],
                      ['bottom-right', zh ? '右下' : 'Bottom Right'],
                    ] as [BatesConfig['position'], string][]).map(([pos, label]) => (
                      <button
                        key={pos}
                        type="button"
                        onClick={() => setBates((p) => ({ ...p, position: pos }))}
                        className="rounded-lg border py-1.5 text-xs font-medium"
                        style={{
                          backgroundColor: bates.position === pos ? 'var(--accent-soft)' : 'var(--bg-input)',
                          borderColor: bates.position === pos ? 'var(--accent)' : 'var(--border-subtle)',
                          color: bates.position === pos ? 'var(--accent-text)' : 'var(--text-secondary)',
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3 text-xs">
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--text-muted)' }}>{zh ? '字号 (pt)' : 'Font Size'}</span>
                    <input
                      type="number"
                      min={6}
                      max={28}
                      value={bates.fontSize}
                      onChange={(e) => setBates((p) => ({ ...p, fontSize: Number(e.target.value) || 10 }))}
                      className="rounded-lg border px-2.5 py-1.5 tabular-nums outline-none"
                      style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--text-muted)' }}>{zh ? '边距 (pt)' : 'Margin'}</span>
                    <input
                      type="number"
                      min={8}
                      max={100}
                      value={bates.margin}
                      onChange={(e) => setBates((p) => ({ ...p, margin: Number(e.target.value) || 28 }))}
                      className="rounded-lg border px-2.5 py-1.5 tabular-nums outline-none"
                      style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--text-muted)' }}>{zh ? '颜色' : 'Color'}</span>
                    <input
                      type="color"
                      value={bates.color}
                      onChange={(e) => setBates((p) => ({ ...p, color: e.target.value }))}
                      className="h-8 w-full cursor-pointer rounded-lg border p-0.5"
                      style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                    />
                  </label>
                </div>

                <label className="flex flex-col gap-1 text-xs">
                  <span style={{ color: 'var(--text-muted)' }}>{zh ? '页码范围（留空则全部）' : 'Page Range (leave blank for all)'}</span>
                  <input
                    type="text"
                    value={bates.pageRange ?? ''}
                    onChange={(e) => setBates((p) => ({ ...p, pageRange: e.target.value }))}
                    placeholder={`1-${activeTab.pageCount}`}
                    className="rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                    style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                  />
                </label>

                <div
                  className="rounded-xl border px-3 py-2 text-xs tabular-nums"
                  style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
                >
                  <span style={{ color: 'var(--text-muted)' }}>{zh ? '范围预览：' : 'Range: '}</span>
                  <span className="font-mono font-semibold">
                    {formatBatesNumber(bates, 0)} → {formatBatesNumber(bates, Math.max(0, targetPages.length - 1))}
                  </span>
                </div>
              </>
            )}
          </div>

          {/* Live Mini Page Preview */}
          <div
            className="flex flex-col items-center justify-center gap-3 border-t p-5 md:border-t-0 md:border-l"
            style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
          >
            <div
              className="relative h-[300px] w-[212px] rounded border bg-white p-3"
              style={{ borderColor: 'var(--border-default)', boxShadow: 'var(--shadow-page)' }}
            >
              {/* Mock body lines */}
              <div className="mt-8 flex flex-col gap-2.5 opacity-15">
                {Array.from({ length: 11 }, (_, i) => (
                  <div
                    key={i}
                    className="h-2 rounded-full bg-slate-700"
                    style={{ width: `${i % 3 === 2 ? 68 : 92}%` }}
                  />
                ))}
              </div>

              {tab === 'header_footer' ? (
                <>
                  <div
                    className="absolute inset-x-3 top-2.5 grid grid-cols-3 text-[9px] leading-none"
                    style={{ color: hf.color }}
                  >
                    <span className="truncate text-left">{hfPreview.headerLeft}</span>
                    <span className="truncate text-center">{hfPreview.headerCenter}</span>
                    <span className="truncate text-right">{hfPreview.headerRight}</span>
                  </div>
                  <div
                    className="absolute inset-x-3 bottom-2.5 grid grid-cols-3 text-[9px] leading-none"
                    style={{ color: hf.color }}
                  >
                    <span className="truncate text-left">{hfPreview.footerLeft}</span>
                    <span className="truncate text-center">{hfPreview.footerCenter}</span>
                    <span className="truncate text-right">{hfPreview.footerRight}</span>
                  </div>
                </>
              ) : (
                <div
                  className={`absolute font-mono text-[10px] font-bold ${batesPosClass}`}
                  style={{ color: bates.color }}
                >
                  {batesPreviewText}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
              <span>{zh ? '预览页' : 'Preview'}</span>
              <input
                type="number"
                min={1}
                max={activeTab.pageCount}
                value={safePreviewIdx + 1}
                onChange={(e) => setPreviewPageIdx(Math.max(0, (Number(e.target.value) || 1) - 1))}
                className="w-12 rounded border px-1 py-0.5 text-center outline-none"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-default)' }}
              />
              <span>/ {activeTab.pageCount}</span>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-between border-t px-5 py-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <span className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
            {zh ? `将应用于 ${targetPages.length} 页` : `Applies to ${targetPages.length} page(s)`}
          </span>
          <div className="flex items-center gap-2">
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
              disabled={applying || targetPages.length === 0}
              onClick={() => void handleApply()}
              className="rounded-lg px-4 py-1.5 text-xs font-medium text-white disabled:opacity-40"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              {applying
                ? zh
                  ? '应用中…'
                  : 'Applying…'
                : tab === 'header_footer'
                  ? zh
                    ? '应用页眉页脚'
                    : 'Apply Header / Footer'
                  : zh
                    ? '应用 Bates 编号'
                    : 'Apply Bates'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
