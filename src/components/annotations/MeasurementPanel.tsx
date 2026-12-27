import React from 'react';
import { Hexagon, Magnet, Ruler, Trash2, Waypoints } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import type {
  MeasureAreaAnnotation,
  MeasureDistanceAnnotation,
  MeasurePerimeterAnnotation,
} from '@/types/pdf';
import {
  formatMeasurement,
  SCALE_RATIO_PRESETS,
  type DisplayMeasurementUnit,
} from './measurementUtils';

export interface MeasurementPanelProps {
  docId: string | null;
  scaleRatio: number;
  unit: DisplayMeasurementUnit;
  snapEnabled: boolean;
  onScaleRatioChange: (ratio: number) => void;
  onUnitChange: (unit: DisplayMeasurementUnit) => void;
  onSnapChange: (enabled: boolean) => void;
}

const UNITS: DisplayMeasurementUnit[] = ['mm', 'cm', 'm', 'in', 'pt'];
const EMPTY_ANNOTATIONS: never[] = [];

export const MeasurementPanel: React.FC<MeasurementPanelProps> = ({
  docId,
  scaleRatio,
  unit,
  snapEnabled,
  onScaleRatioChange,
  onUnitChange,
  onSnapChange,
}) => {
  const locale = useAppStore((s) => s.locale);
  const activeTool = useAppStore((s) => s.activeTool);
  const setAppMode = useAppStore((s) => s.setAppMode);
  const setActiveTool = useAppStore((s) => s.setActiveTool);
  const deleteAnnotation = useAppStore((s) => s.deleteAnnotation);
  const jumpToPage = useAppStore((s) => s.jumpToPage);
  const selectAnnotation = useAppStore((s) => s.selectAnnotation);
  const rawAnnotations = useAppStore((s) => (docId ? s.annotationsByDoc[docId] : undefined));
  const allAnnotations = rawAnnotations ?? EMPTY_ANNOTATIONS;

  const measurements = allAnnotations.filter(
    (a): a is MeasureDistanceAnnotation | MeasurePerimeterAnnotation | MeasureAreaAnnotation =>
      a.type === 'measure_distance' ||
      a.type === 'measure_perimeter' ||
      a.type === 'measure_area',
  );

  const selectTool = (tool: 'measure_distance' | 'measure_perimeter' | 'measure_area') => {
    setAppMode('annotate');
    setActiveTool(tool);
  };

  const toolBtnStyle = (active: boolean): React.CSSProperties => ({
    flex: 1,
    height: 30,
    borderRadius: 'var(--radius-sm)',
    border: `1px solid ${active ? 'var(--accent)' : 'var(--border-subtle)'}`,
    background: active ? 'var(--accent-soft)' : 'var(--bg-input)',
    color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
    fontSize: 11,
    fontWeight: active ? 600 : 500,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    cursor: 'pointer',
  });

  return (
    <div
      data-testid="measurement-panel"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        padding: 12,
        background: 'var(--bg-surface)',
        color: 'var(--text-primary)',
        fontSize: 12,
      }}
    >
      <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
        <Ruler size={14} color="var(--accent)" />
        <span>{locale === 'zh-CN' ? '校准测量工具' : 'Calibrated Measurement'}</span>
      </div>

      {/* Mode buttons */}
      <div style={{ display: 'flex', gap: 6 }}>
        <button
          type="button"
          onClick={() => selectTool('measure_distance')}
          style={toolBtnStyle(activeTool === 'measure_distance')}
        >
          <Ruler size={12} />
          {locale === 'zh-CN' ? '距离' : 'Dist'}
        </button>
        <button
          type="button"
          onClick={() => selectTool('measure_perimeter')}
          style={toolBtnStyle(activeTool === 'measure_perimeter')}
        >
          <Waypoints size={12} />
          {locale === 'zh-CN' ? '周长' : 'Perim'}
        </button>
        <button
          type="button"
          onClick={() => selectTool('measure_area')}
          style={toolBtnStyle(activeTool === 'measure_area')}
        >
          <Hexagon size={12} />
          {locale === 'zh-CN' ? '面积' : 'Area'}
        </button>
      </div>

      {/* Scale Ratio & Unit */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 11, color: 'var(--text-muted)' }}>
          {locale === 'zh-CN' ? '比例尺' : 'Scale Ratio'}
          <select
            aria-label={locale === 'zh-CN' ? '比例尺' : 'Scale ratio'}
            value={SCALE_RATIO_PRESETS.some((p) => p.value === scaleRatio) ? String(scaleRatio) : 'custom'}
            onChange={(e) => {
              if (e.target.value !== 'custom') onScaleRatioChange(Number(e.target.value));
            }}
            style={{
              height: 28,
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-input)',
              color: 'var(--text-primary)',
              fontSize: 12,
              padding: '0 6px',
            }}
          >
            {SCALE_RATIO_PRESETS.map((p) => (
              <option key={p.value} value={String(p.value)}>
                {p.label}
              </option>
            ))}
            <option value="custom">{locale === 'zh-CN' ? '自定义' : 'Custom'}</option>
          </select>
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 11, color: 'var(--text-muted)' }}>
          {locale === 'zh-CN' ? '单位' : 'Unit'}
          <select
            aria-label={locale === 'zh-CN' ? '单位' : 'Unit'}
            value={unit}
            onChange={(e) => onUnitChange(e.target.value as DisplayMeasurementUnit)}
            style={{
              height: 28,
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-input)',
              color: 'var(--text-primary)',
              fontSize: 12,
              padding: '0 6px',
            }}
          >
            {UNITS.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Custom scale input */}
      <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 11, color: 'var(--text-muted)' }}>
        <span>{locale === 'zh-CN' ? '自定义比例 1 :' : 'Custom 1 :'}</span>
        <input
          type="number"
          min={0.1}
          step={1}
          value={scaleRatio}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (Number.isFinite(v) && v > 0) onScaleRatioChange(v);
          }}
          style={{
            width: 84,
            height: 26,
            padding: '0 6px',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--border-subtle)',
            background: 'var(--bg-input)',
            color: 'var(--text-primary)',
            fontSize: 12,
            fontVariantNumeric: 'tabular-nums',
          }}
        />
      </label>

      {/* Snap toggle */}
      <button
        type="button"
        onClick={() => onSnapChange(!snapEnabled)}
        style={{
          height: 28,
          borderRadius: 'var(--radius-sm)',
          border: `1px solid ${snapEnabled ? 'var(--accent)' : 'var(--border-subtle)'}`,
          background: snapEnabled ? 'var(--accent-soft)' : 'var(--bg-input)',
          color: snapEnabled ? 'var(--accent-text)' : 'var(--text-secondary)',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          fontSize: 11,
          cursor: 'pointer',
        }}
      >
        <Magnet size={13} />
        {locale === 'zh-CN'
          ? snapEnabled
            ? '吸附已开启（Shift 正交）'
            : '吸附已关闭'
          : snapEnabled
            ? 'Snapping On (Shift ortho)'
            : 'Snapping Off'}
      </button>

      {/* Tip */}
      <div style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.4 }}>
        {locale === 'zh-CN'
          ? '距离：点击起点与终点；周长/面积：连续点击顶点，双击或按 Enter 完成。'
          : 'Distance: click 2 points. Perimeter/Area: click vertices, double-click or Enter to finish.'}
      </div>

      {/* Results readout */}
      <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 8 }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
          {locale === 'zh-CN' ? '测量汇总' : 'Measurements'} ({measurements.length})
        </div>
        {measurements.length === 0 ? (
          <div style={{ color: 'var(--text-muted)', fontSize: 11, padding: '8px 0' }}>
            {locale === 'zh-CN' ? '暂无测量记录' : 'No measurements yet'}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 220, overflowY: 'auto' }}>
            {measurements.map((m) => {
              const isArea = m.type === 'measure_area';
              const label =
                m.type === 'measure_distance'
                  ? locale === 'zh-CN'
                    ? '距离'
                    : 'Distance'
                  : m.type === 'measure_perimeter'
                    ? locale === 'zh-CN'
                      ? '周长'
                      : 'Perimeter'
                    : locale === 'zh-CN'
                      ? '面积'
                      : 'Area';
              return (
                <div
                  key={m.id}
                  onClick={() => {
                    selectAnnotation(m.id);
                    jumpToPage(m.pageIndex + 1);
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '6px 8px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--bg-surface-elevated)',
                    cursor: 'pointer',
                    fontSize: 11,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: m.color }} />
                    <span>{label}</span>
                    <span style={{ color: 'var(--text-muted)' }}>P{m.pageIndex + 1}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <strong style={{ fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' }}>
                      {formatMeasurement(m.measuredValue, m.unit, isArea)}
                    </strong>
                    {docId && (
                      <button
                        type="button"
                        aria-label={locale === 'zh-CN' ? '删除' : 'Delete'}
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteAnnotation(docId, m.id);
                        }}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          color: 'var(--text-muted)',
                          cursor: 'pointer',
                          padding: 2,
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
