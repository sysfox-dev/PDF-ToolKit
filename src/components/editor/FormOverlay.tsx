import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PenTool, Trash2 } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import type { FormFieldItem, FormFieldType, PdfPoint, PdfRect } from '@/types/pdf';
import { clamp01, clampPoint, normalizeRect } from '@/components/annotations/annotationUtils';
import { createEditorId, resizeEditorRect, type EditorResizeHandle } from './editorUtils';

export interface FormOverlayProps {
  docId: string;
  pageIndex: number;
  width: number;
  height: number;
  scale?: number;
  /** When true, fields can be dragged/resized/placed instead of only filled. */
  designerMode?: boolean;
  onSignatureFieldClick?: (field: FormFieldItem) => void;
}

const EMPTY_FIELDS: FormFieldItem[] = [];

const FORM_CREATE_TOOL_MAP: Record<string, FormFieldType> = {
  form_text: 'text',
  form_checkbox: 'checkbox',
  form_radio: 'radio',
  form_dropdown: 'dropdown',
  form_signature: 'signature',
};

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

type DragState =
  | { kind: 'create'; fieldType: FormFieldType; start: PdfPoint; current: PdfPoint }
  | { kind: 'move'; id: string; startPtr: PdfPoint; originRect: PdfRect }
  | { kind: 'resize'; id: string; handle: EditorResizeHandle; startPtr: PdfPoint; originRect: PdfRect };

export const FormOverlay: React.FC<FormOverlayProps> = ({
  docId,
  pageIndex,
  width,
  height,
  scale = 1,
  designerMode = false,
  onSignatureFieldClick,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);

  const locale = useAppStore((s) => s.locale);
  const appMode = useAppStore((s) => s.appMode);
  const activeTool = useAppStore((s) => s.activeTool);
  const selectedId = useAppStore((s) => s.selectedEditorItemId);
  const selectEditorItem = useAppStore((s) => s.selectEditorItem);
  const setActiveTool = useAppStore((s) => s.setActiveTool);

  const rawFields = useAppStore((s) => s.formFieldsByDoc[docId]);
  const addFormField = useAppStore((s) => s.addFormField);
  const updateFormField = useAppStore((s) => s.updateFormField);
  const removeFormField = useAppStore((s) => s.removeFormField);

  const allFields = rawFields ?? EMPTY_FIELDS;
  const pageFields = allFields.filter((f) => f.pageIndex === pageIndex);

  const createType = FORM_CREATE_TOOL_MAP[activeTool];
  const isDesignActive = designerMode || Boolean(createType);
  const isInteractive = appMode === 'forms';

  const toNorm = useCallback((clientX: number, clientY: number): PdfPoint => {
    const el = containerRef.current;
    if (!el) return { x: 0, y: 0 };
    const r = el.getBoundingClientRect();
    return clampPoint({
      x: (clientX - r.left) / Math.max(1, r.width),
      y: (clientY - r.top) / Math.max(1, r.height),
    });
  }, []);

  useEffect(() => {
    if (!isInteractive || !isDesignActive || !selectedId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && pageFields.some((f) => f.id === selectedId)) {
        e.preventDefault();
        removeFormField(docId, selectedId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isInteractive, isDesignActive, selectedId, pageFields, docId, removeFormField]);

  const handleSurfacePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isInteractive || e.button !== 0) return;
    if ((e.target as HTMLElement).closest('[data-form-ui="true"]')) return;

    if (createType) {
      e.currentTarget.setPointerCapture(e.pointerId);
      const pt = toNorm(e.clientX, e.clientY);
      setDrag({ kind: 'create', fieldType: createType, start: pt, current: pt });
    } else if (isDesignActive) {
      selectEditorItem(null);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const pt = toNorm(e.clientX, e.clientY);
    if (drag.kind === 'create') {
      setDrag({ ...drag, current: pt });
      return;
    }
    const dx = pt.x - drag.startPtr.x;
    const dy = pt.y - drag.startPtr.y;
    if (drag.kind === 'move') {
      updateFormField(docId, drag.id, {
        rect: {
          x: clamp01(Math.min(1 - drag.originRect.width, drag.originRect.x + dx)),
          y: clamp01(Math.min(1 - drag.originRect.height, drag.originRect.y + dy)),
          width: drag.originRect.width,
          height: drag.originRect.height,
        },
      });
    } else if (drag.kind === 'resize') {
      updateFormField(docId, drag.id, {
        rect: resizeEditorRect(drag.originRect, drag.handle, dx, dy, { minSize: 0.02 }),
      });
    }
  };

  const handlePointerUp = () => {
    if (!drag) return;
    if (drag.kind === 'create') {
      let rect = normalizeRect(drag.start, drag.current);
      if (rect.width < 0.02 || rect.height < 0.015) {
        const defaultW = drag.fieldType === 'checkbox' || drag.fieldType === 'radio' ? 0.032 : 0.28;
        const defaultH =
          drag.fieldType === 'checkbox' || drag.fieldType === 'radio'
            ? 0.024
            : drag.fieldType === 'signature'
              ? 0.08
              : 0.038;
        rect = {
          x: clamp01(Math.min(1 - defaultW, drag.start.x)),
          y: clamp01(Math.min(1 - defaultH, drag.start.y)),
          width: defaultW,
          height: defaultH,
        };
      }
      const id = createEditorId('field');
      const count = allFields.length + 1;
      const newField: FormFieldItem = {
        id,
        name: `${drag.fieldType}_${count}`,
        type: drag.fieldType,
        pageIndex,
        rect,
        value: drag.fieldType === 'checkbox' || drag.fieldType === 'radio' ? false : '',
        options:
          drag.fieldType === 'dropdown'
            ? ['Option 1', 'Option 2', 'Option 3']
            : drag.fieldType === 'radio'
              ? [`Choice ${count}`]
              : undefined,
        groupName: drag.fieldType === 'radio' ? 'radio_group_1' : undefined,
        fontSize: 12,
      };
      addFormField(docId, newField);
      setActiveTool('select');
    }
    setDrag(null);
  };

  const handleRadioSelect = (target: FormFieldItem) => {
    if (!target.groupName) {
      updateFormField(docId, target.id, { value: true });
      return;
    }
    for (const f of allFields) {
      if (f.type === 'radio' && f.groupName === target.groupName) {
        updateFormField(docId, f.id, { value: f.id === target.id });
      }
    }
  };

  return (
    <div
      ref={containerRef}
      data-testid={`form-overlay-page-${pageIndex}`}
      onPointerDown={handleSurfacePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      style={{
        position: 'absolute',
        inset: 0,
        width: `${width}px`,
        height: `${height}px`,
        pointerEvents: isInteractive && (Boolean(createType) || designerMode) ? 'auto' : 'none',
        cursor: createType ? 'crosshair' : 'default',
        zIndex: isInteractive ? 19 : 9,
      }}
    >
      {pageFields.map((field) => {
        const isSelected = selectedId === field.id;
        const left = `${field.rect.x * width}px`;
        const top = `${field.rect.y * height}px`;
        const w = `${field.rect.width * width}px`;
        const h = `${field.rect.height * height}px`;
        const fontSize = `${Math.max(9, (field.fontSize ?? 12) * Math.max(0.7, scale))}px`;

        if (isDesignActive) {
          return (
            <div
              key={field.id}
              data-form-ui="true"
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.stopPropagation();
                selectEditorItem(field.id);
                containerRef.current?.setPointerCapture(e.pointerId);
                setDrag({
                  kind: 'move',
                  id: field.id,
                  startPtr: toNorm(e.clientX, e.clientY),
                  originRect: { ...field.rect },
                });
              }}
              style={{
                position: 'absolute',
                left,
                top,
                width: w,
                height: h,
                border: `1.5px solid ${isSelected ? 'var(--accent)' : '#0D9488'}`,
                background: isSelected ? 'rgba(37, 99, 235, 0.14)' : 'rgba(13, 148, 136, 0.1)',
                borderRadius: 3,
                pointerEvents: isInteractive ? 'auto' : 'none',
                cursor: 'move',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'visible',
              }}
            >
              <span
                style={{
                  fontSize: 9.5,
                  fontWeight: 600,
                  color: isSelected ? 'var(--accent-text)' : '#0F766E',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  padding: '0 4px',
                }}
              >
                {field.name}
                {field.required ? ' *' : ''}
              </span>

              {isSelected && (
                <>
                  <button
                    type="button"
                    aria-label={locale === 'zh-CN' ? '删除字段' : 'Delete field'}
                    onClick={(e) => {
                      e.stopPropagation();
                      removeFormField(docId, field.id);
                    }}
                    style={{
                      position: 'absolute',
                      right: -2,
                      top: -22,
                      height: 18,
                      padding: '0 4px',
                      borderRadius: 4,
                      border: '1px solid var(--border-default)',
                      background: 'var(--bg-surface-elevated)',
                      color: 'var(--danger)',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                    }}
                  >
                    <Trash2 size={10} />
                  </button>
                  {HANDLES.map((hd) => (
                    <div
                      key={hd.id}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        containerRef.current?.setPointerCapture(e.pointerId);
                        setDrag({
                          kind: 'resize',
                          id: field.id,
                          handle: hd.id,
                          startPtr: toNorm(e.clientX, e.clientY),
                          originRect: { ...field.rect },
                        });
                      }}
                      style={{
                        position: 'absolute',
                        left: hd.left,
                        top: hd.top,
                        width: 7,
                        height: 7,
                        borderRadius: 2,
                        background: '#FFFFFF',
                        border: '1.5px solid var(--accent)',
                        cursor: hd.cursor,
                      }}
                    />
                  ))}
                </>
              )}
            </div>
          );
        }

        // Fill mode interactive controls
        const commonStyle: React.CSSProperties = {
          position: 'absolute',
          left,
          top,
          width: w,
          height: h,
          pointerEvents: isInteractive ? 'auto' : 'none',
          boxSizing: 'border-box',
        };

        if (field.type === 'text') {
          const textVal = String(field.value ?? '');
          const isFocused = focusedId === field.id;
          const isReadOnly = Boolean(field.readOnly);
          const inputSurfaceStyle: React.CSSProperties = {
            ...commonStyle,
            fontSize,
            border: isReadOnly
              ? '1px solid #cbd5e1'
              : isFocused
                ? '1.5px solid #2563eb'
                : '1px solid #60a5fa',
            background: isReadOnly ? '#f3f4f6' : isFocused ? '#ffffff' : '#f0f7ff',
            color: isReadOnly ? '#475569' : '#111827',
            boxShadow: isFocused && !isReadOnly ? '0 0 0 2px rgba(37, 99, 235, 0.22)' : 'none',
            borderRadius: 2,
            outline: 'none',
          };
          return field.multiline ? (
            <textarea
              key={field.id}
              data-form-ui="true"
              aria-label={field.name}
              value={textVal}
              readOnly={isReadOnly}
              required={field.required}
              placeholder={field.placeholder}
              onFocus={() => {
                setFocusedId(field.id);
                selectEditorItem(field.id);
              }}
              onBlur={() => setFocusedId((cur) => (cur === field.id ? null : cur))}
              onChange={(e) => updateFormField(docId, field.id, { value: e.target.value })}
              style={{
                ...inputSurfaceStyle,
                padding: '3px 5px',
                lineHeight: 1.35,
                resize: 'none',
              }}
            />
          ) : (
            <input
              key={field.id}
              data-form-ui="true"
              type="text"
              aria-label={field.name}
              value={textVal}
              readOnly={isReadOnly}
              required={field.required}
              placeholder={field.placeholder}
              onFocus={() => {
                setFocusedId(field.id);
                selectEditorItem(field.id);
              }}
              onBlur={() => setFocusedId((cur) => (cur === field.id ? null : cur))}
              onChange={(e) => updateFormField(docId, field.id, { value: e.target.value })}
              style={{
                ...inputSurfaceStyle,
                padding: '0 5px',
              }}
            />
          );
        }

        if (field.type === 'checkbox') {
          const isFocused = focusedId === field.id;
          const isReadOnly = Boolean(field.readOnly);
          return (
            <div
              key={field.id}
              data-form-ui="true"
              style={{
                ...commonStyle,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: isReadOnly ? '#f3f4f6' : '#ffffff',
                border: isReadOnly
                  ? '1px solid #cbd5e1'
                  : isFocused
                    ? '1.5px solid #2563eb'
                    : '1px solid #60a5fa',
                boxShadow: isFocused && !isReadOnly ? '0 0 0 2px rgba(37, 99, 235, 0.22)' : 'none',
                borderRadius: 2,
              }}
            >
              <input
                type="checkbox"
                aria-label={field.name}
                checked={field.value === true || field.value === 'true'}
                disabled={isReadOnly}
                onFocus={() => {
                  setFocusedId(field.id);
                  selectEditorItem(field.id);
                }}
                onBlur={() => setFocusedId((cur) => (cur === field.id ? null : cur))}
                onChange={(e) => {
                  selectEditorItem(field.id);
                  updateFormField(docId, field.id, { value: e.target.checked });
                }}
                style={{
                  width: '88%',
                  height: '88%',
                  accentColor: 'var(--accent)',
                  cursor: isReadOnly ? 'not-allowed' : 'pointer',
                  margin: 0,
                }}
              />
            </div>
          );
        }

        if (field.type === 'radio') {
          const isFocused = focusedId === field.id;
          const isReadOnly = Boolean(field.readOnly);
          return (
            <div
              key={field.id}
              data-form-ui="true"
              style={{
                ...commonStyle,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: isReadOnly ? '#f3f4f6' : '#ffffff',
                border: isReadOnly
                  ? '1px solid #cbd5e1'
                  : isFocused
                    ? '1.5px solid #2563eb'
                    : '1px solid #60a5fa',
                boxShadow: isFocused && !isReadOnly ? '0 0 0 2px rgba(37, 99, 235, 0.22)' : 'none',
                borderRadius: '50%',
              }}
            >
              <input
                type="radio"
                name={field.groupName ?? field.name}
                aria-label={field.name}
                checked={field.value === true}
                disabled={isReadOnly}
                onFocus={() => {
                  setFocusedId(field.id);
                  selectEditorItem(field.id);
                }}
                onBlur={() => setFocusedId((cur) => (cur === field.id ? null : cur))}
                onChange={() => {
                  selectEditorItem(field.id);
                  handleRadioSelect(field);
                }}
                style={{
                  width: '88%',
                  height: '88%',
                  accentColor: 'var(--accent)',
                  cursor: isReadOnly ? 'not-allowed' : 'pointer',
                  margin: 0,
                }}
              />
            </div>
          );
        }

        if (field.type === 'dropdown') {
          const isFocused = focusedId === field.id;
          const isReadOnly = Boolean(field.readOnly);
          return (
            <select
              key={field.id}
              data-form-ui="true"
              aria-label={field.name}
              value={String(field.value ?? '')}
              disabled={isReadOnly}
              onFocus={() => {
                setFocusedId(field.id);
                selectEditorItem(field.id);
              }}
              onBlur={() => setFocusedId((cur) => (cur === field.id ? null : cur))}
              onChange={(e) => updateFormField(docId, field.id, { value: e.target.value })}
              style={{
                ...commonStyle,
                fontSize,
                border: isReadOnly
                  ? '1px solid #cbd5e1'
                  : isFocused
                    ? '1.5px solid #2563eb'
                    : '1px solid #60a5fa',
                background: isReadOnly ? '#f3f4f6' : isFocused ? '#ffffff' : '#f0f7ff',
                color: isReadOnly ? '#475569' : '#111827',
                boxShadow: isFocused && !isReadOnly ? '0 0 0 2px rgba(37, 99, 235, 0.22)' : 'none',
                borderRadius: 2,
                padding: '0 4px',
                outline: 'none',
              }}
            >
              <option value="">{locale === 'zh-CN' ? '请选择…' : 'Select…'}</option>
              {(field.options ?? []).map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          );
        }

        if (field.type === 'signature') {
          const isFocused = focusedId === field.id;
          const isReadOnly = Boolean(field.readOnly);
          return (
            <button
              key={field.id}
              type="button"
              data-form-ui="true"
              disabled={isReadOnly}
              onFocus={() => setFocusedId(field.id)}
              onBlur={() => setFocusedId((cur) => (cur === field.id ? null : cur))}
              onClick={() => {
                selectEditorItem(field.id);
                onSignatureFieldClick?.(field);
              }}
              style={{
                ...commonStyle,
                border: isReadOnly ? '1.5px dashed #94a3b8' : '1.5px dashed #2563eb',
                background: isReadOnly ? '#f3f4f6' : '#f0f7ff',
                color: isReadOnly ? '#475569' : '#1d4ed8',
                boxShadow: isFocused && !isReadOnly ? '0 0 0 2px rgba(37, 99, 235, 0.22)' : 'none',
                fontSize: 11,
                fontWeight: 600,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 5,
                borderRadius: 3,
                cursor: isReadOnly ? 'not-allowed' : 'pointer',
              }}
            >
              <PenTool size={12} />
              <span>{field.value ? String(field.value) : locale === 'zh-CN' ? '点击签名' : 'Click to Sign'}</span>
            </button>
          );
        }

        return null;
      })}

      {/* Live drag preview */}
      {drag?.kind === 'create' && (() => {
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
              background: 'rgba(37, 99, 235, 0.14)',
              pointerEvents: 'none',
            }}
          />
        );
      })()}
    </div>
  );
};
