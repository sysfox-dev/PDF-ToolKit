import React, { useEffect, useRef } from 'react';
import {
  ArrowUpRight,
  Circle,
  Eraser,
  Hexagon,
  Highlighter,
  MessageSquare,
  MessageSquareQuote,
  Minus,
  MousePointer2,
  PenTool,
  Redo2,
  Ruler,
  Square,
  Stamp,
  Strikethrough,
  Type,
  Underline,
  Undo2,
  Waves,
  Waypoints,
} from 'lucide-react';
import {
  DEFAULT_HIGHLIGHT_OPACITY,
  DEFAULT_SOLID_OPACITY,
} from '@/store/slices/annotationSlice';
import { useAppStore } from '@/store/useAppStore';
import type { ToolId } from '@/types/pdf';
import { ANNOTATION_COLOR_SWATCHES, STAMP_PRESETS } from './annotationUtils';

export interface AnnotationToolbarProps {
  docId: string | null;
  onOpenSignature?: () => void;
  className?: string;
}

interface ToolDef {
  id: ToolId;
  icon: React.ReactNode;
  labelZh: string;
  labelEn: string;
  defaultColor?: string;
}

const TOOL_GROUPS: ToolDef[][] = [
  [
    { id: 'select', icon: <MousePointer2 size={15} />, labelZh: '选择', labelEn: 'Select' },
  ],
  [
    { id: 'highlight', icon: <Highlighter size={15} />, labelZh: '高亮', labelEn: 'Highlight', defaultColor: '#FACC15' },
    { id: 'underline', icon: <Underline size={15} />, labelZh: '下划线', labelEn: 'Underline', defaultColor: '#2563EB' },
    { id: 'strikeout', icon: <Strikethrough size={15} />, labelZh: '删除线', labelEn: 'Strikeout', defaultColor: '#EF4444' },
    { id: 'squiggly', icon: <Waves size={15} />, labelZh: '波浪线', labelEn: 'Squiggly', defaultColor: '#16A34A' },
  ],
  [
    { id: 'ink', icon: <PenTool size={15} />, labelZh: '画笔', labelEn: 'Ink', defaultColor: '#111827' },
  ],
  [
    { id: 'rect', icon: <Square size={15} />, labelZh: '矩形', labelEn: 'Rectangle', defaultColor: '#EF4444' },
    { id: 'ellipse', icon: <Circle size={15} />, labelZh: '椭圆', labelEn: 'Ellipse', defaultColor: '#2563EB' },
    { id: 'line', icon: <Minus size={15} />, labelZh: '直线', labelEn: 'Line', defaultColor: '#111827' },
    { id: 'arrow', icon: <ArrowUpRight size={15} />, labelZh: '箭头', labelEn: 'Arrow', defaultColor: '#EF4444' },
    { id: 'callout', icon: <MessageSquareQuote size={15} />, labelZh: '引线', labelEn: 'Callout', defaultColor: '#DC2626' },
  ],
  [
    { id: 'note', icon: <MessageSquare size={15} />, labelZh: '便签', labelEn: 'Note', defaultColor: '#FACC15' },
    { id: 'freetext', icon: <Type size={15} />, labelZh: '文本', labelEn: 'Text', defaultColor: '#111827' },
    { id: 'stamp', icon: <Stamp size={15} />, labelZh: '印章', labelEn: 'Stamp', defaultColor: '#16A34A' },
  ],
  [
    { id: 'measure_distance', icon: <Ruler size={15} />, labelZh: '测量距离', labelEn: 'Measure Distance', defaultColor: '#2563EB' },
    { id: 'measure_perimeter', icon: <Waypoints size={15} />, labelZh: '测量周长', labelEn: 'Measure Perimeter', defaultColor: '#0D9488' },
    { id: 'measure_area', icon: <Hexagon size={15} />, labelZh: '测量面积', labelEn: 'Measure Area', defaultColor: '#7C3AED' },
  ],
];

type OpacityCategory = 'highlight' | 'solid';

function getOpacityCategory(toolId: ToolId, highlighterMode: boolean): OpacityCategory {
  return toolId === 'highlight' || (toolId === 'ink' && highlighterMode) ? 'highlight' : 'solid';
}

export const AnnotationToolbar: React.FC<AnnotationToolbarProps> = ({
  docId,
  onOpenSignature,
  className,
}) => {
  const locale = useAppStore((s) => s.locale);
  const activeTool = useAppStore((s) => s.activeTool);
  const toolStyle = useAppStore((s) => s.toolStyle);
  const setActiveTool = useAppStore((s) => s.setActiveTool);
  const setToolStyle = useAppStore((s) => s.setToolStyle);
  const undoAnnotation = useAppStore((s) => s.undoAnnotation);
  const redoAnnotation = useAppStore((s) => s.redoAnnotation);
  const history = useAppStore((s) => (docId ? s.annotationHistoryByDoc[docId] : undefined));

  const canUndo = (history?.past.length ?? 0) > 0;
  const canRedo = (history?.future.length ?? 0) > 0;

  const rememberedOpacityRef = useRef<Record<OpacityCategory, number>>({
    highlight: DEFAULT_HIGHLIGHT_OPACITY,
    solid: DEFAULT_SOLID_OPACITY,
  });
  const prevCategoryRef = useRef<OpacityCategory | null>(null);
  const currentCategory = getOpacityCategory(activeTool, toolStyle.highlighterMode && !toolStyle.eraserMode);

  // Keep default opacity aligned when activeTool changes externally (e.g. CommandPalette / MeasurementPanel)
  useEffect(() => {
    const nextCategory = getOpacityCategory(activeTool, toolStyle.highlighterMode && !toolStyle.eraserMode);
    if (prevCategoryRef.current === nextCategory) return;
    prevCategoryRef.current = nextCategory;
    const targetOpacity = rememberedOpacityRef.current[nextCategory];
    if (Math.abs(toolStyle.opacity - targetOpacity) > 0.001) {
      setToolStyle({ opacity: targetOpacity });
    }
  }, [activeTool, toolStyle.highlighterMode, toolStyle.eraserMode, toolStyle.opacity, setToolStyle]);

  // Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z keyboard shortcuts
  useEffect(() => {
    if (!docId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        if (canUndo) {
          e.preventDefault();
          undoAnnotation(docId);
        }
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        if (canRedo) {
          e.preventDefault();
          redoAnnotation(docId);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [docId, canUndo, canRedo, undoAnnotation, redoAnnotation]);

  const handleSelectTool = (tool: ToolDef) => {
    const nextCategory = getOpacityCategory(tool.id, false);
    prevCategoryRef.current = nextCategory;
    setActiveTool(tool.id);
    setToolStyle({
      eraserMode: false,
      highlighterMode: false,
      opacity: rememberedOpacityRef.current[nextCategory],
      ...(tool.defaultColor ? { color: tool.defaultColor } : {}),
    });
  };

  const buttonStyle = (active: boolean): React.CSSProperties => ({
    height: 28,
    minWidth: 28,
    padding: '0 6px',
    borderRadius: 'var(--radius-sm)',
    border: active ? '1px solid var(--accent)' : '1px solid transparent',
    background: active ? 'var(--accent-soft)' : 'transparent',
    color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    cursor: 'pointer',
    fontSize: 12,
    transition: 'background 0.12s ease, color 0.12s ease',
  });

  const divider = (
    <div style={{ width: 1, height: 18, background: 'var(--border-subtle)', margin: '0 4px' }} />
  );

  return (
    <div
      data-testid="annotation-toolbar"
      className={className}
      style={{
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 4,
        padding: '5px 10px',
        background: 'var(--bg-surface)',
        borderBottom: '1px solid var(--border-subtle)',
        fontSize: 12,
      }}
    >
      {TOOL_GROUPS.map((group, gIdx) => (
        <React.Fragment key={gIdx}>
          {gIdx > 0 && divider}
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
            {group.map((tool) => {
              const isActive =
                activeTool === tool.id && !(tool.id === 'ink' && toolStyle.eraserMode);
              return (
                <button
                  key={tool.id}
                  type="button"
                  title={locale === 'zh-CN' ? tool.labelZh : tool.labelEn}
                  aria-label={locale === 'zh-CN' ? tool.labelZh : tool.labelEn}
                  aria-pressed={isActive}
                  onClick={() => handleSelectTool(tool)}
                  style={buttonStyle(isActive)}
                >
                  {tool.icon}
                </button>
              );
            })}

            {group.some((t) => t.id === 'ink') && (
              <>
                <button
                  type="button"
                  title={locale === 'zh-CN' ? '荧光笔模式' : 'Highlighter pen'}
                  aria-pressed={activeTool === 'ink' && toolStyle.highlighterMode && !toolStyle.eraserMode}
                  onClick={() => {
                    const nextHighlighter = !toolStyle.highlighterMode || toolStyle.eraserMode;
                    const nextCategory: OpacityCategory = nextHighlighter ? 'highlight' : 'solid';
                    prevCategoryRef.current = nextCategory;
                    setActiveTool('ink');
                    setToolStyle({
                      eraserMode: false,
                      highlighterMode: nextHighlighter,
                      opacity: rememberedOpacityRef.current[nextCategory],
                      color: nextHighlighter ? '#FACC15' : '#111827',
                    });
                  }}
                  style={buttonStyle(activeTool === 'ink' && toolStyle.highlighterMode && !toolStyle.eraserMode)}
                >
                  <Highlighter size={14} />
                </button>
                <button
                  type="button"
                  title={locale === 'zh-CN' ? '橡皮擦' : 'Eraser'}
                  aria-pressed={activeTool === 'ink' && toolStyle.eraserMode}
                  onClick={() => {
                    const nextEraser = !toolStyle.eraserMode;
                    prevCategoryRef.current = 'solid';
                    setActiveTool('ink');
                    setToolStyle({
                      eraserMode: nextEraser,
                      ...(nextEraser
                        ? { highlighterMode: false, opacity: rememberedOpacityRef.current.solid }
                        : {}),
                    });
                  }}
                  style={buttonStyle(activeTool === 'ink' && toolStyle.eraserMode)}
                >
                  <Eraser size={14} />
                </button>
              </>
            )}
          </div>
        </React.Fragment>
      ))}

      {onOpenSignature && (
        <>
          {divider}
          <button
            type="button"
            onClick={onOpenSignature}
            style={{
              ...buttonStyle(false),
              padding: '0 8px',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <PenTool size={13} />
            <span>{locale === 'zh-CN' ? '签名' : 'Sign'}</span>
          </button>
        </>
      )}

      {divider}

      {/* Color swatches */}
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        {ANNOTATION_COLOR_SWATCHES.map((swatch) => {
          const selected = toolStyle.color.toLowerCase() === swatch.toLowerCase();
          return (
            <button
              key={swatch}
              type="button"
              title={swatch}
              aria-label={`Color ${swatch}`}
              onClick={() => setToolStyle({ color: swatch })}
              style={{
                width: 16,
                height: 16,
                borderRadius: '50%',
                background: swatch,
                border: selected ? '2px solid var(--accent)' : '1px solid rgba(0,0,0,0.2)',
                boxShadow: selected ? '0 0 0 2px var(--bg-surface) inset' : 'none',
                cursor: 'pointer',
                padding: 0,
              }}
            />
          );
        })}
        <input
          type="color"
          value={toolStyle.color}
          onChange={(e) => setToolStyle({ color: e.target.value })}
          title={locale === 'zh-CN' ? '自定义颜色' : 'Custom color'}
          style={{ width: 20, height: 20, padding: 0, border: 'none', background: 'transparent', cursor: 'pointer' }}
        />
      </div>

      {divider}

      {/* Stroke width */}
      <label
        style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--text-muted)', fontSize: 11 }}
      >
        <span>{locale === 'zh-CN' ? '粗细' : 'Width'}</span>
        <input
          type="range"
          min={1}
          max={12}
          step={0.5}
          value={toolStyle.strokeWidth}
          onChange={(e) => setToolStyle({ strokeWidth: Number(e.target.value) })}
          style={{ width: 56, accentColor: 'var(--accent)' }}
        />
        <span style={{ fontVariantNumeric: 'tabular-nums', minWidth: 18, color: 'var(--text-primary)' }}>
          {toolStyle.strokeWidth}
        </span>
      </label>

      {/* Opacity */}
      <label
        style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--text-muted)', fontSize: 11 }}
      >
        <span>{locale === 'zh-CN' ? '透明度' : 'Opacity'}</span>
        <input
          type="range"
          min={0.15}
          max={1}
          step={0.05}
          value={toolStyle.opacity}
          onChange={(e) => {
            const nextOpacity = Number(e.target.value);
            rememberedOpacityRef.current[currentCategory] = nextOpacity;
            setToolStyle({ opacity: nextOpacity });
          }}
          style={{ width: 56, accentColor: 'var(--accent)' }}
        />
        <span style={{ fontVariantNumeric: 'tabular-nums', minWidth: 28, color: 'var(--text-primary)' }}>
          {Math.round(toolStyle.opacity * 100)}%
        </span>
      </label>

      {/* Stamp preset selector when stamp tool is active */}
      {activeTool === 'stamp' && (
        <>
          {divider}
          <select
            value={toolStyle.stampPreset}
            onChange={(e) =>
              setToolStyle({ stampPreset: e.target.value as typeof toolStyle.stampPreset })
            }
            aria-label={locale === 'zh-CN' ? '印章预设' : 'Stamp preset'}
            style={{
              height: 26,
              fontSize: 12,
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-default)',
              background: 'var(--bg-input)',
              color: 'var(--text-primary)',
              padding: '0 6px',
            }}
          >
            {STAMP_PRESETS.map((s) => (
              <option key={s.preset} value={s.preset}>
                {locale === 'zh-CN' ? s.labelZh : s.labelEn}
              </option>
            ))}
          </select>
          {toolStyle.stampPreset === 'CUSTOM' && (
            <input
              type="text"
              value={toolStyle.customStampLabel}
              onChange={(e) => setToolStyle({ customStampLabel: e.target.value })}
              placeholder={locale === 'zh-CN' ? '印章文字' : 'Stamp text'}
              style={{
                height: 26,
                width: 96,
                fontSize: 12,
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--border-default)',
                background: 'var(--bg-input)',
                color: 'var(--text-primary)',
                padding: '0 6px',
              }}
            />
          )}
        </>
      )}

      {/* Undo / Redo */}
      <div style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 2 }}>
        <button
          type="button"
          disabled={!docId || !canUndo}
          title={locale === 'zh-CN' ? '撤销 (Ctrl+Z)' : 'Undo (Ctrl+Z)'}
          aria-label={locale === 'zh-CN' ? '撤销' : 'Undo'}
          onClick={() => docId && undoAnnotation(docId)}
          style={{
            ...buttonStyle(false),
            opacity: docId && canUndo ? 1 : 0.4,
            cursor: docId && canUndo ? 'pointer' : 'not-allowed',
          }}
        >
          <Undo2 size={15} />
        </button>
        <button
          type="button"
          disabled={!docId || !canRedo}
          title={locale === 'zh-CN' ? '重做 (Ctrl+Y)' : 'Redo (Ctrl+Y)'}
          aria-label={locale === 'zh-CN' ? '重做' : 'Redo'}
          onClick={() => docId && redoAnnotation(docId)}
          style={{
            ...buttonStyle(false),
            opacity: docId && canRedo ? 1 : 0.4,
            cursor: docId && canRedo ? 'pointer' : 'not-allowed',
          }}
        >
          <Redo2 size={15} />
        </button>
      </div>
    </div>
  );
};
