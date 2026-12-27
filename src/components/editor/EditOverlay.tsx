import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, Trash2 } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import type { ImageInsertItem, LinkItem, PdfPoint, PdfRect, TextEditItem } from '@/types/pdf';
import { clamp01, clampPoint, normalizeRect } from '@/components/annotations/annotationUtils';
import {
  createEditorId,
  readImageFileForInsert,
  resizeEditorRect,
  sampleBackgroundColorFromCanvas,
  type EditorResizeHandle,
} from './editorUtils';

export interface EditOverlayProps {
  docId: string;
  pageIndex: number;
  width: number;
  height: number;
  scale?: number;
  pageAspect?: number;
  pageCount?: number;
}

const EMPTY_TEXT_EDITS: TextEditItem[] = [];
const EMPTY_IMAGES: ImageInsertItem[] = [];
const EMPTY_LINKS: LinkItem[] = [];

const EDIT_TOOLS = new Set(['select', 'edit_text', 'insert_image', 'insert_link']);

const HANDLES: Array<{ id: EditorResizeHandle; cursor: string; left: string; top: string }> = [
  { id: 'nw', cursor: 'nwse-resize', left: '-4px', top: '-4px' },
  { id: 'n', cursor: 'ns-resize', left: 'calc(50% - 4px)', top: '-4px' },
  { id: 'ne', cursor: 'nesw-resize', left: 'calc(100% - 4px)', top: '-4px' },
  { id: 'e', cursor: 'ew-resize', left: 'calc(100% - 4px)', top: 'calc(50% - 4px)' },
  { id: 'se', cursor: 'nwse-resize', left: 'calc(100% - 4px)', top: 'calc(100% - 4px)' },
  { id: 's', cursor: 'ns-resize', left: 'calc(50% - 4px)', top: 'calc(100% - 4px)' },
  { id: 'sw', cursor: 'nesw-resize', left: '-4px', top: 'calc(100% - 4px)' },
  { id: 'w', cursor: 'ew-resize', left: '-4px', top: 'calc(50% - 4px)' },
];

type DragKind =
  | { kind: 'draw-rect'; start: PdfPoint; current: PdfPoint }
  | { kind: 'move'; itemKind: 'text' | 'image' | 'link'; id: string; startPtr: PdfPoint; originRect: PdfRect }
  | {
      kind: 'resize';
      itemKind: 'text' | 'image' | 'link';
      id: string;
      handle: EditorResizeHandle;
      startPtr: PdfPoint;
      originRect: PdfRect;
      lockAspect: boolean;
    };

export const EditOverlay: React.FC<EditOverlayProps> = ({
  docId,
  pageIndex,
  width,
  height,
  scale = 1,
  pageAspect = 595.28 / 841.89,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragKind | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [dropActive, setDropActive] = useState(false);

  const locale = useAppStore((s) => s.locale);
  const appMode = useAppStore((s) => s.appMode);
  const activeTool = useAppStore((s) => s.activeTool);
  const selectedId = useAppStore((s) => s.selectedEditorItemId);
  const selectEditorItem = useAppStore((s) => s.selectEditorItem);
  const setActiveTool = useAppStore((s) => s.setActiveTool);

  const rawTextEdits = useAppStore((s) => s.textEditsByDoc[docId]);
  const rawImages = useAppStore((s) => s.imagesByDoc[docId]);
  const rawLinks = useAppStore((s) => s.linksByDoc[docId]);

  const addTextEdit = useAppStore((s) => s.addTextEdit);
  const updateTextEdit = useAppStore((s) => s.updateTextEdit);
  const removeTextEdit = useAppStore((s) => s.removeTextEdit);
  const addImageInsert = useAppStore((s) => s.addImageInsert);
  const updateImageInsert = useAppStore((s) => s.updateImageInsert);
  const removeImageInsert = useAppStore((s) => s.removeImageInsert);
  const addLink = useAppStore((s) => s.addLink);
  const updateLink = useAppStore((s) => s.updateLink);
  const removeLink = useAppStore((s) => s.removeLink);

  const pageTextEdits = (rawTextEdits ?? EMPTY_TEXT_EDITS).filter((x) => x.pageIndex === pageIndex);
  const pageImages = (rawImages ?? EMPTY_IMAGES).filter((x) => x.pageIndex === pageIndex);
  const pageLinks = (rawLinks ?? EMPTY_LINKS).filter((x) => x.pageIndex === pageIndex);

  const isEditMode = appMode === 'edit' && EDIT_TOOLS.has(activeTool);

  const toNorm = useCallback((clientX: number, clientY: number): PdfPoint => {
    const el = containerRef.current;
    if (!el) return { x: 0, y: 0 };
    const r = el.getBoundingClientRect();
    return clampPoint({
      x: (clientX - r.left) / Math.max(1, r.width),
      y: (clientY - r.top) / Math.max(1, r.height),
    });
  }, []);

  // Delete selected item via keyboard
  useEffect(() => {
    if (!selectedId || editingTextId || appMode !== 'edit') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (pageTextEdits.some((x) => x.id === selectedId)) {
          e.preventDefault();
          removeTextEdit(docId, selectedId);
        } else if (pageImages.some((x) => x.id === selectedId)) {
          e.preventDefault();
          removeImageInsert(docId, selectedId);
        } else if (pageLinks.some((x) => x.id === selectedId)) {
          e.preventDefault();
          removeLink(docId, selectedId);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedId, editingTextId, appMode, pageTextEdits, pageImages, pageLinks, docId, removeTextEdit, removeImageInsert, removeLink]);

  const handleSurfacePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isEditMode || e.button !== 0) return;
    if ((e.target as HTMLElement).closest('[data-editor-ui="true"]')) return;

    const pt = toNorm(e.clientX, e.clientY);
    if (activeTool === 'select') {
      selectEditorItem(null);
      setEditingTextId(null);
      return;
    }

    if (activeTool === 'edit_text' || activeTool === 'insert_link') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag({ kind: 'draw-rect', start: pt, current: pt });
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const pt = toNorm(e.clientX, e.clientY);

    if (drag.kind === 'draw-rect') {
      setDrag({ ...drag, current: pt });
      return;
    }

    const dx = pt.x - drag.startPtr.x;
    const dy = pt.y - drag.startPtr.y;

    if (drag.kind === 'move') {
      const nextRect: PdfRect = {
        x: clamp01(Math.min(1 - drag.originRect.width, drag.originRect.x + dx)),
        y: clamp01(Math.min(1 - drag.originRect.height, drag.originRect.y + dy)),
        width: drag.originRect.width,
        height: drag.originRect.height,
      };
      if (drag.itemKind === 'text') updateTextEdit(docId, drag.id, { rect: nextRect });
      else if (drag.itemKind === 'image') updateImageInsert(docId, drag.id, { rect: nextRect });
      else updateLink(docId, drag.id, { rect: nextRect });
      return;
    }

    if (drag.kind === 'resize') {
      const nextRect = resizeEditorRect(drag.originRect, drag.handle, dx, dy, {
        lockAspect: drag.lockAspect,
        pageAspect,
      });
      if (drag.itemKind === 'text') updateTextEdit(docId, drag.id, { rect: nextRect });
      else if (drag.itemKind === 'image') updateImageInsert(docId, drag.id, { rect: nextRect });
      else updateLink(docId, drag.id, { rect: nextRect });
    }
  };

  const handlePointerUp = () => {
    if (!drag) return;
    if (drag.kind === 'draw-rect') {
      let rect = normalizeRect(drag.start, drag.current);
      if (rect.width < 0.02 || rect.height < 0.015) {
        rect = {
          x: clamp01(Math.min(0.7, drag.start.x)),
          y: clamp01(Math.min(0.92, drag.start.y)),
          width: 0.28,
          height: activeTool === 'insert_link' ? 0.045 : 0.06,
        };
      }

      if (activeTool === 'edit_text') {
        const maskColor = sampleBackgroundColorFromCanvas(containerRef.current, {
          x: rect.x + rect.width / 2,
          y: rect.y + rect.height / 2,
        });
        const now = Date.now();
        const item: TextEditItem = {
          id: createEditorId('text'),
          pageIndex,
          rect,
          text: '',
          fontSize: 12,
          fontFamily: 'Helvetica',
          color: '#111827',
          backgroundColor: maskColor,
          textAlign: 'left',
          createdAt: now,
          updatedAt: now,
        };
        addTextEdit(docId, item);
        setEditingTextId(item.id);
        setActiveTool('select');
      } else if (activeTool === 'insert_link') {
        const link: LinkItem = {
          id: createEditorId('link'),
          pageIndex,
          rect,
          targetType: 'url',
          targetValue: 'https://example.com',
          borderVisible: true,
        };
        addLink(docId, link);
        setActiveTool('select');
      }
    }
    setDrag(null);
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    if (appMode !== 'edit') return;
    const file = Array.from(e.dataTransfer.files).find((f) => f.type.startsWith('image/'));
    if (!file) return;
    e.preventDefault();
    setDropActive(false);
    const pt = toNorm(e.clientX, e.clientY);
    try {
      const { dataUrl, mimeType, aspectRatio } = await readImageFileForInsert(file);
      const w = 0.28;
      const h = Math.min(0.45, Math.max(0.06, (w * pageAspect) / aspectRatio));
      addImageInsert(docId, {
        id: createEditorId('img'),
        pageIndex,
        rect: {
          x: clamp01(Math.min(1 - w, pt.x - w / 2)),
          y: clamp01(Math.min(1 - h, pt.y - h / 2)),
          width: w,
          height: h,
        },
        dataUrl,
        mimeType,
        opacity: 1,
        rotation: 0,
        aspectRatioLocked: true,
        createdAt: Date.now(),
      });
      setActiveTool('select');
    } catch {
      // ignore invalid image
    }
  };

  const startMove = (
    e: React.PointerEvent,
    itemKind: 'text' | 'image' | 'link',
    id: string,
    rect: PdfRect,
  ) => {
    if (appMode !== 'edit' || e.button !== 0) return;
    e.stopPropagation();
    selectEditorItem(id);
    containerRef.current?.setPointerCapture(e.pointerId);
    setDrag({ kind: 'move', itemKind, id, startPtr: toNorm(e.clientX, e.clientY), originRect: { ...rect } });
  };

  const startResize = (
    e: React.PointerEvent,
    itemKind: 'text' | 'image' | 'link',
    id: string,
    handle: EditorResizeHandle,
    rect: PdfRect,
    lockAspect: boolean,
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    containerRef.current?.setPointerCapture(e.pointerId);
    setDrag({
      kind: 'resize',
      itemKind,
      id,
      handle,
      startPtr: toNorm(e.clientX, e.clientY),
      originRect: { ...rect },
      lockAspect,
    });
  };

  const renderHandles = (
    itemKind: 'text' | 'image' | 'link',
    id: string,
    rect: PdfRect,
    lockAspect: boolean,
    onDelete: () => void,
  ) => (
    <>
      <button
        type="button"
        title={locale === 'zh-CN' ? '删除' : 'Delete'}
        onClick={(e) => {
          e.stopPropagation();
          onDelete();
        }}
        style={{
          position: 'absolute',
          right: -2,
          top: -24,
          height: 20,
          padding: '0 5px',
          borderRadius: 'var(--radius-sm)',
          border: '1px solid var(--border-default)',
          background: 'var(--bg-surface-elevated)',
          color: 'var(--danger)',
          display: 'inline-flex',
          alignItems: 'center',
          cursor: 'pointer',
          boxShadow: 'var(--shadow-popover)',
        }}
      >
        <Trash2 size={11} />
      </button>
      {HANDLES.map((h) => (
        <div
          key={h.id}
          onPointerDown={(e) => startResize(e, itemKind, id, h.id, rect, lockAspect)}
          style={{
            position: 'absolute',
            left: h.left,
            top: h.top,
            width: 8,
            height: 8,
            borderRadius: 2,
            background: '#FFFFFF',
            border: '1.5px solid var(--accent)',
            cursor: h.cursor,
          }}
        />
      ))}
    </>
  );

  return (
    <div
      ref={containerRef}
      data-testid={`edit-overlay-page-${pageIndex}`}
      onPointerDown={handleSurfacePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onDragOver={(e) => {
        if (appMode === 'edit') {
          e.preventDefault();
          setDropActive(true);
        }
      }}
      onDragLeave={() => setDropActive(false)}
      onDrop={(e) => void handleDrop(e)}
      style={{
        position: 'absolute',
        inset: 0,
        width: `${width}px`,
        height: `${height}px`,
        pointerEvents: isEditMode ? 'auto' : 'none',
        cursor: activeTool === 'edit_text' || activeTool === 'insert_link' ? 'crosshair' : 'default',
        outline: dropActive ? '2px dashed var(--accent)' : 'none',
        zIndex: appMode === 'edit' ? 18 : 10,
      }}
    >
      {/* Direct Text Edits */}
      {pageTextEdits.map((item) => {
        const isSelected = selectedId === item.id;
        const isEditing = editingTextId === item.id;
        return (
          <div
            key={item.id}
            data-editor-ui="true"
            onPointerDown={(e) => {
              if (!isEditing) startMove(e, 'text', item.id, item.rect);
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              selectEditorItem(item.id);
              setEditingTextId(item.id);
            }}
            style={{
              position: 'absolute',
              left: `${item.rect.x * width}px`,
              top: `${item.rect.y * height}px`,
              width: `${item.rect.width * width}px`,
              height: `${item.rect.height * height}px`,
              background: item.backgroundColor ?? '#FFFFFF',
              color: item.color,
              fontFamily: item.fontFamily,
              fontSize: `${item.fontSize * Math.max(0.7, scale)}px`,
              fontWeight: item.bold ? 700 : 400,
              fontStyle: item.italic ? 'italic' : 'normal',
              textAlign: item.textAlign ?? 'left',
              border: isSelected && appMode === 'edit' ? '1.5px solid var(--accent)' : 'none',
              padding: '2px 4px',
              pointerEvents: appMode === 'edit' ? 'auto' : 'none',
              cursor: isEditing ? 'text' : 'move',
              boxSizing: 'border-box',
            }}
          >
            {isEditing ? (
              <textarea
                autoFocus
                value={item.text}
                placeholder={locale === 'zh-CN' ? '输入替换文本…' : 'Enter replacement text…'}
                onChange={(e) => updateTextEdit(docId, item.id, { text: e.target.value })}
                onBlur={() => setEditingTextId(null)}
                style={{
                  width: '100%',
                  height: '100%',
                  border: 'none',
                  outline: 'none',
                  resize: 'none',
                  background: 'transparent',
                  color: 'inherit',
                  font: 'inherit',
                  textAlign: 'inherit',
                }}
              />
            ) : (
              <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: 1.2 }}>
                {item.text || (
                  <span style={{ opacity: 0.4 }}>
                    {locale === 'zh-CN' ? '双击编辑' : 'Double-click to edit'}
                  </span>
                )}
              </div>
            )}
            {isSelected &&
              appMode === 'edit' &&
              renderHandles('text', item.id, item.rect, false, () => removeTextEdit(docId, item.id))}
          </div>
        );
      })}

      {/* Inserted Images */}
      {pageImages.map((item) => {
        const isSelected = selectedId === item.id;
        return (
          <div
            key={item.id}
            data-editor-ui="true"
            onPointerDown={(e) => startMove(e, 'image', item.id, item.rect)}
            style={{
              position: 'absolute',
              left: `${item.rect.x * width}px`,
              top: `${item.rect.y * height}px`,
              width: `${item.rect.width * width}px`,
              height: `${item.rect.height * height}px`,
              transform: item.rotation ? `rotate(${item.rotation}deg)` : undefined,
              opacity: item.opacity,
              border: isSelected && appMode === 'edit' ? '1.5px solid var(--accent)' : 'none',
              pointerEvents: appMode === 'edit' ? 'auto' : 'none',
              cursor: 'move',
            }}
          >
            <img
              src={item.dataUrl}
              alt="Inserted"
              draggable={false}
              style={{ width: '100%', height: '100%', objectFit: 'fill', display: 'block', pointerEvents: 'none' }}
            />
            {isSelected &&
              appMode === 'edit' &&
              renderHandles('image', item.id, item.rect, item.aspectRatioLocked, () =>
                removeImageInsert(docId, item.id),
              )}
          </div>
        );
      })}

      {/* Hyperlink Regions */}
      {pageLinks.map((item) => {
        const isSelected = selectedId === item.id;
        return (
          <div
            key={item.id}
            data-editor-ui="true"
            onPointerDown={(e) => startMove(e, 'link', item.id, item.rect)}
            title={item.targetType === 'page' ? `Page ${item.targetValue}` : item.targetValue}
            style={{
              position: 'absolute',
              left: `${item.rect.x * width}px`,
              top: `${item.rect.y * height}px`,
              width: `${item.rect.width * width}px`,
              height: `${item.rect.height * height}px`,
              border:
                isSelected && appMode === 'edit'
                  ? '1.5px solid var(--accent)'
                  : appMode === 'edit' || item.borderVisible
                    ? '1px dashed #2563EB'
                    : 'none',
              background: appMode === 'edit' ? 'rgba(37, 99, 235, 0.08)' : 'transparent',
              pointerEvents: appMode === 'edit' ? 'auto' : 'none',
              cursor: 'move',
              display: 'flex',
              alignItems: 'flex-start',
              justifyContent: 'flex-start',
            }}
          >
            {appMode === 'edit' && (
              <span
                style={{
                  fontSize: 9,
                  background: '#2563EB',
                  color: '#FFFFFF',
                  padding: '1px 4px',
                  borderRadius: '0 0 4px 0',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  maxWidth: '100%',
                  overflow: 'hidden',
                  whiteSpace: 'nowrap',
                  textOverflow: 'ellipsis',
                }}
              >
                <ExternalLink size={9} />
                {item.targetType === 'page' ? `P${item.targetValue}` : item.targetValue}
              </span>
            )}
            {isSelected &&
              appMode === 'edit' &&
              renderHandles('link', item.id, item.rect, false, () => removeLink(docId, item.id))}
          </div>
        );
      })}

      {/* Live drag draw preview */}
      {drag?.kind === 'draw-rect' && (() => {
        const r = normalizeRect(drag.start, drag.current);
        return (
          <div
            style={{
              position: 'absolute',
              left: `${r.x * width}px`,
              top: `${r.y * height}px`,
              width: `${r.width * width}px`,
              height: `${r.height * height}px`,
              border: '1.5px dashed var(--accent)',
              background: activeTool === 'insert_link' ? 'rgba(37, 99, 235, 0.12)' : 'rgba(255, 255, 255, 0.65)',
              pointerEvents: 'none',
            }}
          />
        );
      })()}
    </div>
  );
};
