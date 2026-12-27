import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Download,
  FilePlus2,
  FileText,
  Files,
  FolderOpen,
  GripVertical,
  LayoutGrid,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  inspectPdf,
  interleavePdfs,
  mergePdfs,
  openPdfDialog,
  reorderPages,
  savePdfDialog,
} from '@/lib/tauri-bridge';
import { useAppStore } from '@/store/useAppStore';
import type { PdfDocumentTab, PdfStitchLayout, PdfStitchOptions } from '@/types/pdf';
import {
  formatBytes,
  loadPdfGeometries,
  reorderItems,
  validatePageRangeString,
} from './organizeUtils';
import { estimateStitchedOutput, stitchPdfPages } from './stitchUtils';

export interface MergeQueueItem {
  id: string;
  sourceTabId?: string;
  name: string;
  bytes: Uint8Array;
  pageCount: number;
  pageSizes?: Array<{ width: number; height: number }>;
  range: string;
}

export interface MergeStudioModalProps {
  open?: boolean;
  onClose?: () => void;
}

let mergeSeq = 1;

export function MergeStudioModal({ open = true, onClose }: MergeStudioModalProps) {
  const locale = useAppStore((s) => s.locale);
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const openTab = useAppStore((s) => s.openTab);
  const closeModal = useAppStore((s) => s.closeModal);
  const pushToast = useAppStore((s) => s.pushToast);

  const zh = locale === 'zh-CN';
  const activeTab = useMemo(
    () => tabs.find((tab) => tab.id === activeTabId) ?? null,
    [tabs, activeTabId],
  );

  const [studioMode, setStudioMode] = useState<'merge' | 'stitch'>('merge');
  const [queue, setQueue] = useState<MergeQueueItem[]>([]);
  const [outputName, setOutputName] = useState('merged-document.pdf');
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);
  const [dropIdx, setDropIdx] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  // Merge mode options
  const [mergeOrder, setMergeOrder] = useState<'sequential' | 'interleave'>('sequential');
  const [reverseEven, setReverseEven] = useState(false);

  // Stitch mode options
  const [stitchLayout, setStitchLayout] = useState<PdfStitchLayout>('vertical');
  const [normalizeSize, setNormalizeSize] = useState(true);
  const [gapPt, setGapPt] = useState(12);
  const [marginPt, setMarginPt] = useState(16);
  const [nupPreset, setNupPreset] = useState<2 | 4 | 6 | 9>(4);
  const [nupPageSize, setNupPageSize] = useState<'a4' | 'letter' | 'a3'>('a4');
  const [nupOrientation, setNupOrientation] = useState<'auto' | 'portrait' | 'landscape'>('auto');
  const [drawBorder, setDrawBorder] = useState(true);

  const handleClose = () => {
    if (onClose) onClose();
    else closeModal();
  };

  useEffect(() => {
    if (!open) return;
    if (activeTab && queue.length === 0) {
      setQueue([
        {
          id: `m-${mergeSeq++}`,
          sourceTabId: activeTab.id,
          name: activeTab.name,
          bytes: activeTab.bytes,
          pageCount: activeTab.pageCount,
          pageSizes: activeTab.geometries.map((g) => ({ width: g.width, height: g.height })),
          range: '',
        },
      ]);
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, activeTab?.id]);

  if (!open) return null;

  const availableOpenTabs = tabs.filter(
    (t) => !queue.some((q) => q.sourceTabId === t.id),
  );

  const handleAddOpenTab = (tab: PdfDocumentTab) => {
    setQueue((prev) => [
      ...prev,
      {
        id: `m-${mergeSeq++}`,
        sourceTabId: tab.id,
        name: tab.name,
        bytes: tab.bytes,
        pageCount: tab.pageCount,
        pageSizes: tab.geometries.map((g) => ({ width: g.width, height: g.height })),
        range: '',
      },
    ]);
  };

  const readFileItem = async (name: string, bytes: Uint8Array): Promise<MergeQueueItem> => {
    const info = await inspectPdf(bytes);
    let pageSizes: Array<{ width: number; height: number }> | undefined;
    try {
      const geos = await loadPdfGeometries(bytes);
      pageSizes = geos.map((g) => ({ width: g.width, height: g.height }));
    } catch {
      // Fallback to A4 during preview estimation
    }
    return {
      id: `m-${mergeSeq++}`,
      name,
      bytes,
      pageCount: info.pageCount,
      pageSizes,
      range: '',
    };
  };

  const handleAddFiles = async () => {
    const files = await openPdfDialog(true);
    if (files.length === 0) return;
    const added: MergeQueueItem[] = [];
    for (const file of files) {
      try {
        added.push(await readFileItem(file.name, file.bytes));
      } catch {
        pushToast('error', zh ? `无法读取 ${file.name}` : `Could not read ${file.name}`);
      }
    }
    setQueue((prev) => [...prev, ...added]);
  };

  const handleFileDropOnZone = async (e: React.DragEvent) => {
    e.preventDefault();
    const files = Array.from(e.dataTransfer.files).filter(
      (f) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf',
    );
    if (files.length === 0) return;
    const added: MergeQueueItem[] = [];
    for (const file of files) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        added.push(await readFileItem(file.name, bytes));
      } catch {
        pushToast('error', `Could not read ${file.name}`);
      }
    }
    setQueue((prev) => [...prev, ...added]);
  };

  const moveItem = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= queue.length) return;
    const targetSlot = delta === -1 ? nextIdx : nextIdx + 1;
    setQueue((prev) => reorderItems(prev, [index], targetSlot));
  };

  const removeItem = (id: string) => {
    setQueue((prev) => prev.filter((item) => item.id !== id));
  };

  const updateRange = (id: string, range: string) => {
    setQueue((prev) => prev.map((item) => (item.id === id ? { ...item, range } : item)));
  };

  const validations = queue.map((item) => validatePageRangeString(item.range, item.pageCount));
  const hasInvalid = validations.some((v) => !v.valid);
  const totalOutputPages = validations.reduce((acc, v) => acc + v.indices.length, 0);

  const stitchOptions: PdfStitchOptions = {
    layout: stitchLayout,
    gapPt,
    marginPt,
    normalizeSize,
    nupPreset,
    pageSize: nupPageSize,
    orientation: nupOrientation,
    drawBorder,
  };

  const stitchEstimate = useMemo(() => {
    const allSizes: Array<{ width: number; height: number }> = [];
    queue.forEach((item, i) => {
      const v = validations[i];
      if (!v || !v.valid) return;
      for (const idx of v.indices) {
        allSizes.push(item.pageSizes?.[idx] ?? { width: 595.28, height: 841.89 });
      }
    });
    return estimateStitchedOutput(allSizes, stitchOptions);
  }, [queue, validations, stitchLayout, gapPt, marginPt, normalizeSize, nupPreset, nupPageSize, nupOrientation]);

  const runAction = async (mode: 'download' | 'open') => {
    if (queue.length < 1 || hasInvalid) return;
    setBusy(true);
    try {
      const prepared: Uint8Array[] = [];
      for (let i = 0; i < queue.length; i++) {
        const item = queue[i];
        const v = validations[i];
        const isAll =
          !item.range.trim() ||
          (v.indices.length === item.pageCount && v.indices.every((idx, k) => idx === k));
        if (isAll) {
          prepared.push(item.bytes);
        } else {
          prepared.push(await reorderPages(item.bytes, v.indices));
        }
      }

      let outBytes: Uint8Array;
      if (studioMode === 'stitch') {
        outBytes = await stitchPdfPages(prepared, stitchOptions);
      } else if (mergeOrder === 'interleave' && prepared.length >= 2) {
        outBytes = await interleavePdfs(prepared, reverseEven);
      } else {
        outBytes = await mergePdfs(prepared);
      }

      const defaultName =
        studioMode === 'stitch' ? 'stitched-document.pdf' : 'merged-document.pdf';
      const rawName = outputName.trim() || defaultName;
      const finalName = rawName.toLowerCase().endsWith('.pdf') ? rawName : `${rawName}.pdf`;

      if (mode === 'open') {
        const geometries = await loadPdfGeometries(outBytes);
        openTab({
          id: `${studioMode}-${Date.now()}`,
          name: finalName,
          filePath: null,
          bytes: outBytes,
          fileSizeBytes: outBytes.byteLength,
          pageCount: geometries.length,
          geometries,
          outlines: [],
          metadata: { title: finalName },
          encrypted: false,
          dirty: true,
          lastModified: Date.now(),
          revision: 1,
        });
        pushToast(
          'success',
          studioMode === 'stitch'
            ? zh
              ? `已拼接为 ${geometries.length} 页并在新标签页打开`
              : `Stitched into ${geometries.length} page(s) in new tab`
            : zh
              ? `已合并 ${geometries.length} 页并在新标签页打开`
              : `Merged ${geometries.length} pages in new tab`,
        );
        handleClose();
      } else {
        const saved = await savePdfDialog(outBytes, finalName);
        if (saved) {
          pushToast('success', zh ? `已保存 ${finalName}` : `Saved ${finalName}`);
          handleClose();
        }
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Operation failed');
    } finally {
      setBusy(false);
    }
  };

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
        aria-label={zh ? '合并与拼接 PDF' : 'Merge & Stitch PDFs'}
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border"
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
              <Files size={16} />
            </div>
            <div>
              <h2 className="text-sm font-semibold">{zh ? '合并工作室' : 'Merge Studio'}</h2>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {zh
                  ? '支持多文件顺序/交替合并、长页纵向/横向拼接及 N 合 1 拼版'
                  : 'Sequential/interleaved merging, continuous stitching & N-up imposition'}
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

        {/* Mode Switcher */}
        <div className="border-b px-5 py-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="grid grid-cols-2 gap-1 rounded-xl p-1" style={{ backgroundColor: 'var(--bg-input)' }}>
            {([
              ['merge', zh ? '多文件合并' : 'Merge Files', Files],
              ['stitch', zh ? '页面拼接 / 拼版' : 'Stitch Pages', LayoutGrid],
            ] as const).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setStudioMode(id);
                  if (id === 'stitch' && outputName === 'merged-document.pdf') {
                    setOutputName('stitched-document.pdf');
                  } else if (id === 'merge' && outputName === 'stitched-document.pdf') {
                    setOutputName('merged-document.pdf');
                  }
                }}
                className="flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium"
                style={{
                  backgroundColor: studioMode === id ? 'var(--bg-surface)' : 'transparent',
                  color: studioMode === id ? 'var(--text-primary)' : 'var(--text-muted)',
                  boxShadow: studioMode === id ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                }}
              >
                <Icon size={13} />
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Queue & Mode Options */}
        <div
          className="flex min-h-[260px] flex-1 flex-col gap-3 overflow-auto p-5"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => void handleFileDropOnZone(e)}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              {zh
                ? `输入队列（${queue.length} 个文件，共 ${totalOutputPages} 页）`
                : `Queue (${queue.length} files, ${totalOutputPages} input pages)`}
            </span>
            <button
              type="button"
              onClick={() => void handleAddFiles()}
              className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-default)',
                color: 'var(--text-primary)',
              }}
            >
              <FilePlus2 size={13} />
              {zh ? '添加 PDF' : 'Add PDFs'}
            </button>
          </div>

          {/* Open tab quick-add chips */}
          {availableOpenTabs.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span style={{ color: 'var(--text-muted)' }}>
                {zh ? '从已打开标签页添加:' : 'From open tabs:'}
              </span>
              {availableOpenTabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleAddOpenTab(t)}
                  className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 transition-colors hover:opacity-80"
                  style={{
                    backgroundColor: 'var(--bg-surface-elevated)',
                    borderColor: 'var(--border-default)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <Plus size={11} />
                  <span className="max-w-[140px] truncate">{t.name}</span>
                </button>
              ))}
            </div>
          )}

          {queue.length === 0 ? (
            <div
              className="flex min-h-[120px] flex-1 flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-6 text-center text-xs"
              style={{ borderColor: 'var(--border-default)', color: 'var(--text-muted)' }}
            >
              <Files size={24} className="opacity-50" />
              <span>
                {zh ? '拖放 PDF 文件到此处，或点击「添加 PDF」' : 'Drop PDF files here or click Add PDFs'}
              </span>
            </div>
          ) : (
            <div className="flex max-h-52 flex-col gap-1.5 overflow-auto">
              {queue.map((item, idx) => {
                const validation = validations[idx];
                return (
                  <div
                    key={item.id}
                    draggable
                    onDragStart={() => setDraggingIdx(idx)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDropIdx(idx);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (draggingIdx !== null && draggingIdx !== idx) {
                        const target = draggingIdx < idx ? idx + 1 : idx;
                        setQueue((prev) => reorderItems(prev, [draggingIdx], target));
                      }
                      setDraggingIdx(null);
                      setDropIdx(null);
                    }}
                    onDragEnd={() => {
                      setDraggingIdx(null);
                      setDropIdx(null);
                    }}
                    className="flex flex-wrap items-center gap-2.5 rounded-xl border px-3 py-2 transition-colors"
                    style={{
                      backgroundColor: 'var(--bg-surface-elevated)',
                      borderColor:
                        dropIdx === idx
                          ? 'var(--accent)'
                          : validation.valid
                            ? 'var(--border-subtle)'
                            : 'var(--danger)',
                      opacity: draggingIdx === idx ? 0.45 : 1,
                    }}
                  >
                    <GripVertical
                      size={14}
                      className="shrink-0 cursor-grab"
                      style={{ color: 'var(--text-muted)' }}
                    />
                    <FileText size={16} className="shrink-0" style={{ color: 'var(--accent)' }} />
                    <div className="min-w-[140px] flex-1">
                      <div className="truncate text-xs font-medium">{item.name}</div>
                      <div className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                        {item.pageCount} {zh ? '页' : 'pages'} · {formatBytes(item.bytes.byteLength)}
                        {item.range.trim() && validation.valid && (
                          <span style={{ color: 'var(--accent-text)' }}>
                            {' '}
                            → {validation.indices.length} {zh ? '页' : 'selected'}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-col">
                      <input
                        type="text"
                        value={item.range}
                        onChange={(e) => updateRange(item.id, e.target.value)}
                        placeholder={zh ? `全部 (1-${item.pageCount})` : `All (1-${item.pageCount})`}
                        className="w-28 rounded-md border px-2 py-1 text-[11px] outline-none"
                        style={{
                          backgroundColor: 'var(--bg-input)',
                          borderColor: validation.valid ? 'var(--border-default)' : 'var(--danger)',
                          color: 'var(--text-primary)',
                        }}
                      />
                      {!validation.valid && (
                        <span className="mt-0.5 text-[10px]" style={{ color: 'var(--danger)' }}>
                          {validation.error}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveItem(idx, -1)}
                        className="rounded p-1 hover:opacity-75 disabled:opacity-30"
                        style={{ color: 'var(--text-secondary)' }}
                        aria-label="Move up"
                      >
                        <ArrowUp size={13} />
                      </button>
                      <button
                        type="button"
                        disabled={idx === queue.length - 1}
                        onClick={() => moveItem(idx, 1)}
                        className="rounded p-1 hover:opacity-75 disabled:opacity-30"
                        style={{ color: 'var(--text-secondary)' }}
                        aria-label="Move down"
                      >
                        <ArrowDown size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeItem(item.id)}
                        className="rounded p-1 hover:opacity-75"
                        style={{ color: 'var(--danger)' }}
                        aria-label="Remove"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Merge Mode Settings */}
          {studioMode === 'merge' && (
            <div
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs"
              style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center gap-2">
                <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>
                  {zh ? '合并顺序:' : 'Order:'}
                </span>
                <div className="flex rounded-lg p-0.5" style={{ backgroundColor: 'var(--bg-input)' }}>
                  {([
                    ['sequential', zh ? '顺序拼接' : 'Sequential'],
                    ['interleave', zh ? '交替拼接' : 'Interleave'],
                  ] as const).map(([m, label]) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMergeOrder(m)}
                      className="rounded-md px-2.5 py-1 font-medium"
                      style={{
                        backgroundColor: mergeOrder === m ? 'var(--bg-surface)' : 'transparent',
                        color: mergeOrder === m ? 'var(--text-primary)' : 'var(--text-muted)',
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {mergeOrder === 'interleave' && (
                <label className="flex cursor-pointer items-center gap-1.5 text-[11px]">
                  <input
                    type="checkbox"
                    checked={reverseEven}
                    onChange={(e) => setReverseEven(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span>{zh ? '反转偶数文件页序 (双面扫描)' : 'Reverse even files (duplex scan)'}</span>
                </label>
              )}
            </div>
          )}

          {/* Stitch Mode Settings */}
          {studioMode === 'stitch' && (
            <div
              className="flex flex-col gap-3 rounded-xl border p-3.5 text-xs"
              style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="grid grid-cols-3 gap-1 rounded-lg p-0.5" style={{ backgroundColor: 'var(--bg-input)' }}>
                {([
                  ['vertical', zh ? '纵向长页' : 'Vertical'],
                  ['horizontal', zh ? '横向拼接' : 'Horizontal'],
                  ['nup', zh ? '多页拼版' : 'N-up Grid'],
                ] as const).map(([layout, label]) => (
                  <button
                    key={layout}
                    type="button"
                    onClick={() => setStitchLayout(layout)}
                    className="rounded-md py-1 font-medium"
                    style={{
                      backgroundColor: stitchLayout === layout ? 'var(--bg-surface)' : 'transparent',
                      color: stitchLayout === layout ? 'var(--text-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {stitchLayout !== 'nup' ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="flex cursor-pointer items-center gap-1.5 pt-4">
                    <input
                      type="checkbox"
                      checked={normalizeSize}
                      onChange={(e) => setNormalizeSize(e.target.checked)}
                      className="accent-[var(--accent)]"
                    />
                    <span>{zh ? '统一尺寸缩放' : 'Normalize Size'}</span>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-medium">{zh ? '页间距 (pt)' : 'Gap (pt)'}</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={gapPt}
                      onChange={(e) => setGapPt(Math.max(0, Number(e.target.value) || 0))}
                      className="rounded-lg border px-2 py-1 tabular-nums outline-none"
                      style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-medium">{zh ? '边距 (pt)' : 'Margin (pt)'}</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={marginPt}
                      onChange={(e) => setMarginPt(Math.max(0, Number(e.target.value) || 0))}
                      className="rounded-lg border px-2 py-1 tabular-nums outline-none"
                      style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                    />
                  </label>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <label className="flex flex-col gap-1">
                    <span className="font-medium">{zh ? '每页排版' : 'Pages / Sheet'}</span>
                    <select
                      value={nupPreset}
                      onChange={(e) => setNupPreset(Number(e.target.value) as 2 | 4 | 6 | 9)}
                      className="rounded-lg border px-2 py-1 outline-none"
                      style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                    >
                      <option value={2}>{zh ? '2 合 1' : '2-up'}</option>
                      <option value={4}>{zh ? '4 合 1' : '4-up'}</option>
                      <option value={6}>{zh ? '6 合 1' : '6-up'}</option>
                      <option value={9}>{zh ? '9 合 1' : '9-up'}</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-medium">{zh ? '纸张尺寸' : 'Sheet Size'}</span>
                    <select
                      value={nupPageSize}
                      onChange={(e) => setNupPageSize(e.target.value as 'a4' | 'letter' | 'a3')}
                      className="rounded-lg border px-2 py-1 outline-none"
                      style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                    >
                      <option value="a4">A4</option>
                      <option value="letter">Letter</option>
                      <option value="a3">A3</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-medium">{zh ? '方向' : 'Orientation'}</span>
                    <select
                      value={nupOrientation}
                      onChange={(e) =>
                        setNupOrientation(e.target.value as 'auto' | 'portrait' | 'landscape')
                      }
                      className="rounded-lg border px-2 py-1 outline-none"
                      style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                    >
                      <option value="auto">{zh ? '自动' : 'Auto'}</option>
                      <option value="portrait">{zh ? '纵向' : 'Portrait'}</option>
                      <option value="landscape">{zh ? '横向' : 'Landscape'}</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-medium">{zh ? '页间距 (pt)' : 'Gap (pt)'}</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={gapPt}
                      onChange={(e) => setGapPt(Math.max(0, Number(e.target.value) || 0))}
                      className="rounded-lg border px-2 py-1 tabular-nums outline-none"
                      style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-medium">{zh ? '边距 (pt)' : 'Margin (pt)'}</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={marginPt}
                      onChange={(e) => setMarginPt(Math.max(0, Number(e.target.value) || 0))}
                      className="rounded-lg border px-2 py-1 tabular-nums outline-none"
                      style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
                    />
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5 pt-4">
                    <input
                      type="checkbox"
                      checked={drawBorder}
                      onChange={(e) => setDrawBorder(e.target.checked)}
                      className="accent-[var(--accent)]"
                    />
                    <span>{zh ? '绘制页面边框' : 'Cell Borders'}</span>
                  </label>
                </div>
              )}

              {/* Live estimate banner */}
              <div
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-[11px]"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: stitchEstimate.exceedsAcrobatLimit
                    ? 'var(--warning)'
                    : 'var(--border-subtle)',
                }}
              >
                <span className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                  {zh
                    ? `预计输出: ${stitchEstimate.inputPages} 页 → ${stitchEstimate.outputPages} 页 · ${stitchEstimate.pageWidthPt} × ${stitchEstimate.pageHeightPt} pt`
                    : `Output: ${stitchEstimate.inputPages} → ${stitchEstimate.outputPages} page(s) · ${stitchEstimate.pageWidthPt} × ${stitchEstimate.pageHeightPt} pt`}
                </span>
                {stitchEstimate.exceedsAcrobatLimit && (
                  <span
                    className="inline-flex items-center gap-1 font-medium"
                    style={{ color: 'var(--warning)' }}
                  >
                    <AlertTriangle size={12} />
                    {zh ? '超过 14400pt，部分阅读器可能截断' : 'Exceeds 14400pt limit'}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="flex flex-wrap items-center justify-between gap-3 border-t px-5 py-3"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
        >
          <label className="flex items-center gap-2 text-xs">
            <span style={{ color: 'var(--text-muted)' }}>{zh ? '输出文件名' : 'Output'}</span>
            <input
              type="text"
              value={outputName}
              onChange={(e) => setOutputName(e.target.value)}
              className="w-48 rounded-lg border px-2.5 py-1 text-xs outline-none"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-default)',
                color: 'var(--text-primary)',
              }}
            />
          </label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={queue.length < 1 || hasInvalid || busy}
              onClick={() => void runAction('open')}
              className="flex items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-xs font-medium disabled:opacity-40"
              style={{ borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
            >
              <FolderOpen size={13} />
              {studioMode === 'stitch'
                ? zh
                  ? '拼接并打开'
                  : 'Stitch & Open'
                : zh
                  ? '合并并打开'
                  : 'Merge & Open'}
            </button>
            <button
              type="button"
              disabled={queue.length < 1 || hasInvalid || busy}
              onClick={() => void runAction('download')}
              className="flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-medium text-white disabled:opacity-40"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              <Download size={13} />
              {busy
                ? studioMode === 'stitch'
                  ? zh
                    ? '拼接中…'
                    : 'Stitching…'
                  : zh
                    ? '合并中…'
                    : 'Merging…'
                : studioMode === 'stitch'
                  ? zh
                    ? '拼接并保存'
                    : 'Stitch & Save'
                  : zh
                    ? '合并并下载'
                    : 'Merge & Save'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
