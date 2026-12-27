import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { PDFDocument, degrees } from 'pdf-lib';
import {
  ArrowLeftRight,
  Copy,
  Crop,
  FileOutput,
  FilePlus2,
  Files,
  FolderPlus,
  RotateCcw,
  RotateCw,
  Save,
  Scissors,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { loadPdfDocument } from '@/lib/pdfjs';
import {
  openPdfDialog,
  reorderPages,
  rotatePages,
  savePdfDialog,
} from '@/lib/tauri-bridge';
import { useAppStore } from '@/store/useAppStore';
import type { PageRotation } from '@/types/pdf';
import { PageThumbnailCard, type OrganizerDraftPage } from './PageThumbnailCard';
import {
  PAGE_SIZE_PRESETS,
  computeSelectionAfterClick,
  loadPdfGeometries,
  reorderItems,
  stripPdfExtension,
} from './organizeUtils';

export interface PageOrganizerViewProps {
  onOpenCrop?: () => void;
  onOpenMerge?: () => void;
  onOpenSplit?: () => void;
}

let draftSeq = 1;
const nextDraftId = (prefix: string) => `${prefix}-${draftSeq++}`;

export function PageOrganizerView({
  onOpenCrop,
  onOpenMerge,
  onOpenSplit,
}: PageOrganizerViewProps) {
  const locale = useAppStore((s) => s.locale);
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const updateTabBytes = useAppStore((s) => s.updateTabBytes);
  const openTab = useAppStore((s) => s.openTab);
  const openModal = useAppStore((s) => s.openModal);
  const pushToast = useAppStore((s) => s.pushToast);

  const zh = locale === 'zh-CN';
  const activeTab = useMemo(
    () => tabs.find((tab) => tab.id === activeTabId) ?? null,
    [tabs, activeTabId],
  );

  const [drafts, setDrafts] = useState<OrganizerDraftPage[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [anchor, setAnchor] = useState<number | null>(null);
  const [thumbWidth, setThumbWidth] = useState(164);
  const [hasEdits, setHasEdits] = useState(false);
  const [saving, setSaving] = useState(false);

  // External PDFs inserted into the organizer draft
  const externalBytesMapRef = useRef<Map<string, Uint8Array>>(new Map());
  const externalProxiesRef = useRef<Map<string, PDFDocumentProxy>>(new Map());
  const [externalProxies, setExternalProxies] = useState<Record<string, PDFDocumentProxy>>({});
  const [docProxy, setDocProxy] = useState<PDFDocumentProxy | null>(null);

  // Drag-and-drop state (pointer-based for reliable WebView2 reordering)
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const [dropState, setDropState] = useState<{ index: number; side: 'left' | 'right' } | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const dropStateRef = useRef<{ index: number; side: 'left' | 'right' } | null>(null);
  const suppressClickRef = useRef(false);
  const cleanupPointerDragRef = useRef<(() => void) | null>(null);
  const pointerDragRef = useRef<{
    pointerId: number;
    startIndex: number;
    startX: number;
    startY: number;
    active: boolean;
    movingIndices: number[];
  } | null>(null);

  // Insert blank popover state
  const [blankMenuOpen, setBlankMenuOpen] = useState(false);
  const [blankSizeId, setBlankSizeId] = useState('a4');
  const [blankOrientation, setBlankOrientation] = useState<'portrait' | 'landscape'>('portrait');

  const initDraftsFromTab = useCallback(() => {
    if (!activeTab) {
      setDrafts([]);
      setSelected([]);
      setAnchor(null);
      setHasEdits(false);
      return;
    }
    const items: OrganizerDraftPage[] = Array.from({ length: activeTab.pageCount }, (_, i) => {
      const geo = activeTab.geometries[i];
      return {
        id: nextDraftId('doc'),
        source: 'doc',
        sourceIndex: i,
        width: geo?.width ?? 595.28,
        height: geo?.height ?? 841.89,
        rotation: geo?.rotation ?? 0,
        hasCrop: Boolean(geo?.cropBox),
        originLabel: String(i + 1),
      };
    });
    setDrafts(items);
    setSelected([]);
    setAnchor(null);
    setHasEdits(false);
  }, [activeTab]);

  // Reset draft whenever active document or revision changes
  useEffect(() => {
    initDraftsFromTab();
  }, [activeTab?.id, activeTab?.revision, initDraftsFromTab]);

  // Load PDF.js document proxy for lazy thumbnails
  useEffect(() => {
    if (!activeTab) {
      setDocProxy(null);
      return;
    }
    let cancelled = false;
    let loadingTask: ReturnType<typeof loadPdfDocument> | null = null;
    let currentProxy: PDFDocumentProxy | null = null;

    try {
      setDocProxy(null);
      loadingTask = loadPdfDocument(activeTab.bytes);
      void loadingTask.promise
        .then((proxy) => {
          if (cancelled) {
            void proxy.destroy();
            return;
          }
          currentProxy = proxy;
          setDocProxy(proxy);
        })
        .catch(() => {
          // Headless / test environment without worker
        });
    } catch {
      // ignore
    }

    return () => {
      cancelled = true;
      if (currentProxy) void currentProxy.destroy();
      if (loadingTask) void loadingTask.destroy().catch(() => {});
    };
  }, [activeTab?.id, activeTab?.revision]);

  // Clean up external PDF proxies and any active pointer drag listeners on unmount
  useEffect(() => {
    const proxiesMap = externalProxiesRef.current;
    return () => {
      cleanupPointerDragRef.current?.();
      proxiesMap.forEach((proxy) => {
        void proxy.destroy();
      });
      proxiesMap.clear();
    };
  }, []);

  const handleSelect = (index: number, e: React.MouseEvent) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    const res = computeSelectionAfterClick(
      selected,
      index,
      drafts.length,
      e.shiftKey,
      e.ctrlKey || e.metaKey,
      anchor,
    );
    setSelected(res.selected);
    setAnchor(res.anchor);
  };

  const handleSelectAll = () => {
    setSelected(drafts.map((_, i) => i));
  };

  const handleClearSelection = () => {
    setSelected([]);
    setAnchor(null);
  };

  const handleRotateSelected = (delta: 90 | -90) => {
    if (selected.length === 0) return;
    const set = new Set(selected);
    setDrafts((prev) =>
      prev.map((item, i) => {
        if (!set.has(i)) return item;
        const nextRot = ((((item.rotation + delta) % 360) + 360) % 360) as PageRotation;
        return { ...item, rotation: nextRot };
      }),
    );
    setHasEdits(true);
  };

  const handleRotateOne = (index: number) => {
    setDrafts((prev) =>
      prev.map((item, i) => {
        if (i !== index) return item;
        const nextRot = (((item.rotation + 90) % 360) as PageRotation);
        return { ...item, rotation: nextRot };
      }),
    );
    setHasEdits(true);
  };

  const handleDuplicateSelected = () => {
    if (selected.length === 0) return;
    const sorted = [...selected].sort((a, b) => a - b);
    const next: OrganizerDraftPage[] = [];
    const newSelected: number[] = [];
    drafts.forEach((item, i) => {
      next.push(item);
      if (sorted.includes(i)) {
        const clone: OrganizerDraftPage = { ...item, id: nextDraftId('dup') };
        newSelected.push(next.length);
        next.push(clone);
      }
    });
    setDrafts(next);
    setSelected(newSelected);
    setHasEdits(true);
  };

  const handleDeleteSelected = () => {
    if (selected.length === 0) return;
    if (selected.length >= drafts.length) {
      pushToast('warning', zh ? '至少需要保留 1 个页面' : 'At least one page must remain.');
      return;
    }
    const delSet = new Set(selected);
    setDrafts((prev) => prev.filter((_, i) => !delSet.has(i)));
    setSelected([]);
    setAnchor(null);
    setHasEdits(true);
  };

  const handleReverseOrder = () => {
    if (drafts.length <= 1) return;
    setDrafts((prev) => [...prev].reverse());
    setSelected((prev) => prev.map((i) => drafts.length - 1 - i).sort((a, b) => a - b));
    setHasEdits(true);
  };

  const handleInsertBlank = () => {
    const preset = PAGE_SIZE_PRESETS.find((p) => p.id === blankSizeId) ?? PAGE_SIZE_PRESETS[0];
    const isLandscape = blankOrientation === 'landscape';
    const width = isLandscape ? Math.max(preset.width, preset.height) : Math.min(preset.width, preset.height);
    const height = isLandscape ? Math.min(preset.width, preset.height) : Math.max(preset.width, preset.height);
    const newPage: OrganizerDraftPage = {
      id: nextDraftId('blank'),
      source: 'blank',
      sourceIndex: -1,
      width,
      height,
      rotation: 0,
      originLabel: 'Blank',
    };
    const insertAt = selected.length > 0 ? Math.max(...selected) + 1 : drafts.length;
    setDrafts((prev) => [...prev.slice(0, insertAt), newPage, ...prev.slice(insertAt)]);
    setSelected([insertAt]);
    setHasEdits(true);
    setBlankMenuOpen(false);
  };

  const handleInsertFromPdf = async () => {
    const files = await openPdfDialog(false);
    const file = files[0];
    if (!file) return;
    try {
      const geometries = await loadPdfGeometries(file.bytes);
      const extKey = nextDraftId('extsrc');
      externalBytesMapRef.current.set(extKey, file.bytes);

      try {
        const proxy = await loadPdfDocument(file.bytes).promise;
        externalProxiesRef.current.set(extKey, proxy);
        setExternalProxies((prev) => ({ ...prev, [extKey]: proxy }));
      } catch {
        // Fallback without rendered thumbnail
      }

      const newItems: OrganizerDraftPage[] = geometries.map((geo, idx) => ({
        id: nextDraftId('ext'),
        source: 'external',
        sourceIndex: idx,
        externalBytesKey: extKey,
        externalLabel: file.name,
        width: geo.width,
        height: geo.height,
        rotation: geo.rotation,
        hasCrop: Boolean(geo.cropBox),
        originLabel: String(idx + 1),
      }));
      const insertAt = selected.length > 0 ? Math.max(...selected) + 1 : drafts.length;
      setDrafts((prev) => [...prev.slice(0, insertAt), ...newItems, ...prev.slice(insertAt)]);
      setSelected(newItems.map((_, k) => insertAt + k));
      setHasEdits(true);
      pushToast(
        'success',
        zh
          ? `已插入 ${newItems.length} 页来自 ${file.name}`
          : `Inserted ${newItems.length} pages from ${file.name}`,
      );
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to insert PDF pages');
    }
  };

  const buildPdfFromDrafts = async (items: OrganizerDraftPage[]): Promise<Uint8Array> => {
    if (!activeTab) throw new Error('No active document');

    const onlyActiveDoc = items.every((it) => it.source === 'doc');
    const rotationsUnchanged =
      onlyActiveDoc &&
      items.every((it) => it.rotation === (activeTab.geometries[it.sourceIndex]?.rotation ?? 0));

    // Fast path via bridge when only reordering/deleting/duplicating active doc pages
    if (rotationsUnchanged) {
      return reorderPages(
        activeTab.bytes,
        items.map((it) => it.sourceIndex),
      );
    }

    // Fast path via bridge when only rotating same-order pages
    const sameOrder =
      onlyActiveDoc &&
      items.length === activeTab.pageCount &&
      items.every((it, idx) => it.sourceIndex === idx);
    if (sameOrder) {
      let current = activeTab.bytes;
      const byDelta = new Map<number, number[]>();
      items.forEach((it, idx) => {
        const origRot = activeTab.geometries[idx]?.rotation ?? 0;
        const delta = (((it.rotation - origRot) % 360) + 360) % 360;
        if (delta !== 0) {
          const list = byDelta.get(delta) ?? [];
          list.push(idx);
          byDelta.set(delta, list);
        }
      });
      for (const [delta, indices] of byDelta.entries()) {
        current = await rotatePages(current, indices, delta);
      }
      return current;
    }

    // General path supporting blanks, external PDFs, reordering, and rotations
    const out = await PDFDocument.create();
    const docCache = new Map<string, PDFDocument>();
    docCache.set('__active__', await PDFDocument.load(activeTab.bytes, { ignoreEncryption: true }));

    for (const item of items) {
      if (item.source === 'blank') {
        out.addPage([item.width, item.height]);
        continue;
      }
      const key = item.source === 'doc' ? '__active__' : (item.externalBytesKey ?? '');
      let src = docCache.get(key);
      if (!src) {
        const bytes = externalBytesMapRef.current.get(key);
        if (!bytes) continue;
        src = await PDFDocument.load(bytes, { ignoreEncryption: true });
        docCache.set(key, src);
      }
      const [copied] = await out.copyPages(src, [item.sourceIndex]);
      if (copied) {
        copied.setRotation(degrees(item.rotation));
        out.addPage(copied);
      }
    }
    return out.save();
  };

  const handleExtractSelected = async (openInTab = false) => {
    if (!activeTab || selected.length === 0) return;
    setSaving(true);
    try {
      const sorted = [...selected].sort((a, b) => a - b);
      const chosen = sorted.map((i) => drafts[i]).filter(Boolean);
      const bytes = await buildPdfFromDrafts(chosen);
      const suggested = `${stripPdfExtension(activeTab.name)}-extracted.pdf`;

      if (openInTab) {
        const geometries = await loadPdfGeometries(bytes);
        openTab({
          id: `extract-${Date.now()}`,
          name: suggested,
          filePath: null,
          bytes,
          fileSizeBytes: bytes.byteLength,
          pageCount: geometries.length,
          geometries,
          outlines: [],
          metadata: { ...activeTab.metadata, title: suggested },
          encrypted: false,
          dirty: true,
          lastModified: Date.now(),
          revision: 1,
        });
        pushToast(
          'success',
          zh ? `已在新标签页打开提取的 ${geometries.length} 页` : `Opened ${geometries.length} extracted pages in a new tab`,
        );
      } else {
        const saved = await savePdfDialog(bytes, suggested);
        if (saved) {
          pushToast('success', zh ? `已导出 ${suggested}` : `Exported ${suggested}`);
        }
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Extract failed');
    } finally {
      setSaving(false);
    }
  };

  const handleApplyChanges = async () => {
    if (!activeTab || drafts.length === 0) return;
    setSaving(true);
    try {
      const nextBytes = await buildPdfFromDrafts(drafts);
      const geometries = await loadPdfGeometries(nextBytes);
      updateTabBytes(activeTab.id, nextBytes, {
        pageCount: geometries.length,
        geometries,
        dirty: true,
      });
      setHasEdits(false);
      pushToast(
        'success',
        zh ? `已应用页面变更（共 ${geometries.length} 页）` : `Applied page changes (${geometries.length} pages)`,
      );
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to save page changes');
    } finally {
      setSaving(false);
    }
  };

  // Pointer-based drag & drop supporting multi-select reorder reliably under WebView2
  const hitTestCard = useCallback(
    (clientX: number, clientY: number): { index: number; side: 'left' | 'right' } | null => {
      if (typeof document.elementFromPoint === 'function') {
        const el = document.elementFromPoint(clientX, clientY);
        const card = el?.closest?.('[data-page-index]') as HTMLElement | null;
        if (card) {
          const idx = Number.parseInt(card.dataset.pageIndex ?? '', 10);
          if (Number.isFinite(idx)) {
            const rect = card.getBoundingClientRect();
            const side: 'left' | 'right' = clientX < rect.left + rect.width / 2 ? 'left' : 'right';
            return { index: idx, side };
          }
        }
      }

      const cards = gridRef.current?.querySelectorAll<HTMLElement>('[data-page-index]');
      if (!cards || cards.length === 0) return null;

      // Exact bounding-rect hit check first (also handles jsdom environments)
      for (const card of cards) {
        const rect = card.getBoundingClientRect();
        if (
          clientX >= rect.left &&
          clientX <= rect.right &&
          clientY >= rect.top &&
          clientY <= rect.bottom
        ) {
          const idx = Number.parseInt(card.dataset.pageIndex ?? '', 10);
          if (Number.isFinite(idx)) {
            const side: 'left' | 'right' = clientX < rect.left + rect.width / 2 ? 'left' : 'right';
            return { index: idx, side };
          }
        }
      }

      // Snap to nearest card when pointer is inside grid gaps
      let best: { index: number; side: 'left' | 'right'; dist: number } | null = null;
      for (const card of cards) {
        const rect = card.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        const idx = Number.parseInt(card.dataset.pageIndex ?? '', 10);
        if (!Number.isFinite(idx)) continue;
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const dist = Math.hypot(clientX - cx, clientY - cy);
        if (!best || dist < best.dist) {
          best = { index: idx, side: clientX < cx ? 'left' : 'right', dist };
        }
      }
      return best ? { index: best.index, side: best.side } : null;
    },
    [],
  );

  const handleCardPointerDown = useCallback(
    (index: number, e: React.PointerEvent) => {
      if (e.button !== 0) return;
      if ((e.target as HTMLElement | null)?.closest('button')) return;

      cleanupPointerDragRef.current?.();

      const drag = {
        pointerId: e.pointerId,
        startIndex: index,
        startX: e.clientX,
        startY: e.clientY,
        active: false,
        movingIndices: [] as number[],
      };
      pointerDragRef.current = drag;

      const prevCursor = document.body.style.cursor;
      const isSamePointer = (eventPointerId: number | undefined, activePointerId: number | undefined) =>
        eventPointerId === undefined || activePointerId === undefined || eventPointerId === activePointerId;

      const resetDrag = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerCancel);
        cleanupPointerDragRef.current = null;
        pointerDragRef.current = null;
        dropStateRef.current = null;
        document.body.style.cursor = prevCursor;
        setDraggingIndex(null);
        setDropState(null);
      };

      const onPointerMove = (moveEvent: PointerEvent) => {
        const cur = pointerDragRef.current;
        if (!cur || !isSamePointer(moveEvent.pointerId, cur.pointerId)) return;

        if (!cur.active) {
          const distance = Math.hypot(
            moveEvent.clientX - cur.startX,
            moveEvent.clientY - cur.startY,
          );
          if (distance < 6) return;

          cur.active = true;
          const currentSelected = selectedRef.current;
          if (currentSelected.includes(cur.startIndex)) {
            cur.movingIndices = [...currentSelected];
          } else {
            cur.movingIndices = [cur.startIndex];
            setSelected([cur.startIndex]);
            setAnchor(cur.startIndex);
          }
          document.body.style.cursor = 'grabbing';
          setDraggingIndex(cur.startIndex);
        }

        moveEvent.preventDefault();
        const target = hitTestCard(moveEvent.clientX, moveEvent.clientY);
        const prev = dropStateRef.current;
        if (prev?.index !== target?.index || prev?.side !== target?.side) {
          dropStateRef.current = target;
          setDropState(target);
        }
      };

      const onPointerUp = (upEvent: PointerEvent) => {
        const cur = pointerDragRef.current;
        if (!cur || !isSamePointer(upEvent.pointerId, cur.pointerId)) return;

        const wasActive = cur.active;
        const moving = cur.movingIndices;
        const drop = wasActive
          ? (hitTestCard(upEvent.clientX, upEvent.clientY) ?? dropStateRef.current)
          : null;

        resetDrag();

        if (!wasActive) return;

        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);

        if (drop && moving.length > 0) {
          const curDrafts = draftsRef.current;
          const targetSlot = drop.side === 'left' ? drop.index : drop.index + 1;
          const reordered = reorderItems(curDrafts, moving, targetSlot);
          const changed = reordered.some((it, i) => it.id !== curDrafts[i]?.id);
          if (changed) {
            setDrafts(reordered);
            const movingIds = new Set(moving.map((i) => curDrafts[i]?.id));
            const newSelected: number[] = [];
            reordered.forEach((it, idx) => {
              if (movingIds.has(it.id)) newSelected.push(idx);
            });
            setSelected(newSelected);
            setHasEdits(true);
          }
        }
      };

      const onPointerCancel = (cancelEvent: PointerEvent) => {
        const cur = pointerDragRef.current;
        if (!cur || !isSamePointer(cancelEvent.pointerId, cur.pointerId)) return;
        resetDrag();
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
      cleanupPointerDragRef.current = resetDrag;
    },
    [hitTestCard],
  );

  if (!activeTab) {
    return (
      <div
        className="flex h-full w-full items-center justify-center p-8 text-sm"
        style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-muted)' }}
      >
        {zh ? '请先打开一个 PDF 文档以整理页面' : 'Open a PDF document to organize pages.'}
      </div>
    );
  }

  const triggerCrop = () => (onOpenCrop ? onOpenCrop() : openModal('crop'));
  const triggerMerge = () => (onOpenMerge ? onOpenMerge() : openModal('merge'));
  const triggerSplit = () => (onOpenSplit ? onOpenSplit() : openModal('split'));

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
    >
      {/* Organizer Action Toolbar */}
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className="mr-1 rounded-md px-2 py-1 text-xs font-medium tabular-nums"
            style={{ backgroundColor: 'var(--bg-input)', color: 'var(--text-secondary)' }}
          >
            {selected.length > 0
              ? zh
                ? `已选 ${selected.length} / ${drafts.length} 页`
                : `${selected.length} / ${drafts.length} selected`
              : zh
                ? `共 ${drafts.length} 页`
                : `${drafts.length} pages`}
          </span>

          <button
            type="button"
            onClick={selected.length === drafts.length ? handleClearSelection : handleSelectAll}
            className="rounded-md border px-2 py-1 text-xs font-medium transition-colors"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-default)',
              color: 'var(--text-secondary)',
            }}
          >
            {selected.length === drafts.length
              ? zh
                ? '取消全选'
                : 'Clear'
              : zh
                ? '全选'
                : 'Select All'}
          </button>

          <div className="mx-1 h-4 w-px" style={{ backgroundColor: 'var(--border-subtle)' }} />

          <button
            type="button"
            disabled={selected.length === 0}
            onClick={() => handleRotateSelected(-90)}
            title={zh ? '向左旋转 90°' : 'Rotate Left 90°'}
            className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium disabled:opacity-40"
            style={{ borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
          >
            <RotateCcw size={13} />
          </button>
          <button
            type="button"
            disabled={selected.length === 0}
            onClick={() => handleRotateSelected(90)}
            title={zh ? '向右旋转 90°' : 'Rotate Right 90°'}
            className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium disabled:opacity-40"
            style={{ borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
          >
            <RotateCw size={13} />
          </button>
          <button
            type="button"
            disabled={selected.length === 0}
            onClick={handleDuplicateSelected}
            title={zh ? '复制选中页面' : 'Duplicate selected pages'}
            className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium disabled:opacity-40"
            style={{ borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
          >
            <Copy size={13} />
            <span className="hidden sm:inline">{zh ? '复制' : 'Duplicate'}</span>
          </button>
          <button
            type="button"
            disabled={selected.length === 0}
            onClick={handleDeleteSelected}
            title={zh ? '删除选中页面' : 'Delete selected pages'}
            className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium disabled:opacity-40"
            style={{
              borderColor: 'var(--border-default)',
              color: selected.length > 0 ? 'var(--danger)' : 'var(--text-muted)',
            }}
          >
            <Trash2 size={13} />
            <span className="hidden sm:inline">{zh ? '删除' : 'Delete'}</span>
          </button>
          <button
            type="button"
            onClick={handleReverseOrder}
            title={zh ? '倒序排列' : 'Reverse page order'}
            className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium"
            style={{ borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
          >
            <ArrowLeftRight size={13} />
            <span className="hidden md:inline">{zh ? '倒序' : 'Reverse'}</span>
          </button>

          <div className="mx-1 h-4 w-px" style={{ backgroundColor: 'var(--border-subtle)' }} />

          {/* Insert Blank Page Popover */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setBlankMenuOpen((v) => !v)}
              className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium"
              style={{ borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
            >
              <FilePlus2 size={13} />
              <span className="hidden sm:inline">{zh ? '插入空白页' : 'Blank Page'}</span>
            </button>
            {blankMenuOpen && (
              <div
                className="absolute top-full left-0 z-30 mt-1.5 flex w-60 flex-col gap-2.5 rounded-xl border p-3"
                style={{
                  backgroundColor: 'var(--bg-surface-elevated)',
                  borderColor: 'var(--border-default)',
                  boxShadow: 'var(--shadow-popover)',
                }}
              >
                <div className="text-xs font-semibold">{zh ? '插入空白页' : 'Insert Blank Page'}</div>
                <select
                  value={blankSizeId}
                  onChange={(e) => setBlankSizeId(e.target.value)}
                  className="rounded-md border px-2 py-1.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-default)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {PAGE_SIZE_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label}
                    </option>
                  ))}
                </select>
                <div className="grid grid-cols-2 gap-1.5">
                  {(['portrait', 'landscape'] as const).map((ori) => (
                    <button
                      key={ori}
                      type="button"
                      onClick={() => setBlankOrientation(ori)}
                      className="rounded-md border px-2 py-1 text-xs font-medium"
                      style={{
                        backgroundColor:
                          blankOrientation === ori ? 'var(--accent-soft)' : 'var(--bg-input)',
                        borderColor:
                          blankOrientation === ori ? 'var(--accent)' : 'var(--border-subtle)',
                        color:
                          blankOrientation === ori ? 'var(--accent-text)' : 'var(--text-secondary)',
                      }}
                    >
                      {ori === 'portrait' ? (zh ? '纵向' : 'Portrait') : zh ? '横向' : 'Landscape'}
                    </button>
                  ))}
                </div>
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setBlankMenuOpen(false)}
                    className="rounded-md px-2.5 py-1 text-xs"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {zh ? '取消' : 'Cancel'}
                  </button>
                  <button
                    type="button"
                    onClick={handleInsertBlank}
                    className="rounded-md px-3 py-1 text-xs font-medium text-white"
                    style={{ backgroundColor: 'var(--accent)' }}
                  >
                    {zh ? '插入' : 'Insert'}
                  </button>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => void handleInsertFromPdf()}
            className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium"
            style={{ borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
          >
            <FolderPlus size={13} />
            <span className="hidden lg:inline">{zh ? '从 PDF 插入' : 'Insert PDF'}</span>
          </button>

          <button
            type="button"
            disabled={selected.length === 0 || saving}
            onClick={() => void handleExtractSelected(false)}
            title={zh ? '提取选中页面为新 PDF' : 'Extract selected pages to new PDF'}
            className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium disabled:opacity-40"
            style={{ borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
          >
            <FileOutput size={13} />
            <span className="hidden lg:inline">{zh ? '提取' : 'Extract'}</span>
          </button>
        </div>

        {/* Studio Triggers & Zoom / Save */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={triggerCrop}
            className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium"
            style={{ borderColor: 'var(--border-default)', color: 'var(--text-secondary)' }}
          >
            <Crop size={13} />
            <span className="hidden sm:inline">{zh ? '裁剪' : 'Crop'}</span>
          </button>
          <button
            type="button"
            onClick={triggerMerge}
            className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium"
            style={{ borderColor: 'var(--border-default)', color: 'var(--text-secondary)' }}
          >
            <Files size={13} />
            <span className="hidden sm:inline">{zh ? '合并' : 'Merge'}</span>
          </button>
          <button
            type="button"
            onClick={triggerSplit}
            className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium"
            style={{ borderColor: 'var(--border-default)', color: 'var(--text-secondary)' }}
          >
            <Scissors size={13} />
            <span className="hidden sm:inline">{zh ? '拆分' : 'Split'}</span>
          </button>

          <div className="mx-1 h-4 w-px" style={{ backgroundColor: 'var(--border-subtle)' }} />

          <div className="hidden items-center gap-1 xl:flex">
            <ZoomOut size={13} style={{ color: 'var(--text-muted)' }} />
            <input
              type="range"
              min={120}
              max={240}
              value={thumbWidth}
              onChange={(e) => setThumbWidth(Number(e.target.value))}
              className="w-20 accent-[var(--accent)]"
              aria-label={zh ? '缩略图大小' : 'Thumbnail size'}
            />
            <ZoomIn size={13} style={{ color: 'var(--text-muted)' }} />
          </div>

          {hasEdits && (
            <button
              type="button"
              onClick={initDraftsFromTab}
              className="flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium"
              style={{ borderColor: 'var(--border-default)', color: 'var(--text-secondary)' }}
            >
              <Undo2 size={13} />
              <span>{zh ? '重置' : 'Reset'}</span>
            </button>
          )}
          <button
            type="button"
            disabled={!hasEdits || saving}
            onClick={() => void handleApplyChanges()}
            className="flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium text-white transition-opacity disabled:opacity-40"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            <Save size={13} />
            <span>{saving ? (zh ? '保存中…' : 'Saving…') : zh ? '应用更改' : 'Apply Changes'}</span>
          </button>
        </div>
      </div>

      {/* Hint Bar */}
      <div
        className="flex shrink-0 items-center justify-between border-b px-4 py-1 text-[11px]"
        style={{
          backgroundColor: 'var(--bg-app)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-muted)',
        }}
      >
        <span>
          {zh
            ? '拖拽调整页面顺序 · Shift 连续多选 · Ctrl/Cmd 点选 · 双击或点击「提取」可另存为新文档'
            : 'Drag pages to reorder · Shift+Click range · Ctrl/Cmd+Click toggle · Extract saves selection as a new PDF'}
        </span>
        {selected.length > 0 && (
          <button
            type="button"
            onClick={() => void handleExtractSelected(true)}
            className="font-medium hover:underline"
            style={{ color: 'var(--accent-text)' }}
          >
            {zh ? '提取到新标签页' : 'Extract to new tab'}
          </button>
        )}
      </div>

      {/* Responsive Thumbnail Grid */}
      <div
        className="flex-1 overflow-auto p-6"
        onClick={(e) => {
          if (e.target === e.currentTarget) handleClearSelection();
        }}
      >
        <div
          ref={gridRef}
          role="listbox"
          aria-multiselectable="true"
          className="flex flex-wrap content-start justify-center gap-5 sm:justify-start"
        >
          {drafts.map((draft, idx) => {
            const proxy =
              draft.source === 'doc'
                ? docProxy
                : draft.externalBytesKey
                  ? (externalProxies[draft.externalBytesKey] ?? null)
                  : null;
            return (
              <PageThumbnailCard
                key={draft.id}
                draft={draft}
                displayIndex={idx}
                selected={selected.includes(idx)}
                thumbWidth={thumbWidth}
                docProxy={proxy}
                dropSide={dropState?.index === idx ? dropState.side : null}
                dragging={draggingIndex === idx}
                onSelect={handleSelect}
                onPointerDown={handleCardPointerDown}
                onRotateOne={handleRotateOne}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
