import { Activity, RotateCcw, X } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useT } from '@/i18n';

export interface PerfHudProps {
  /** Override visibility (defaults to store perfHudVisible) */
  visible?: boolean;
  activeDomPages?: number;
  totalPages?: number;
  cacheHitRate?: number;
  onReset?: () => void;
  className?: string;
}

export function PerfHud({
  visible,
  activeDomPages = 0,
  totalPages = 0,
  cacheHitRate = 0,
  onReset,
  className = '',
}: PerfHudProps) {
  const locale = useAppStore((s) => s.locale);
  const perf = useAppStore((s) => s.perf);
  const perfHudVisible = useAppStore((s) => s.perfHudVisible);
  const inspectorOpen = useAppStore((s) => s.inspectorOpen);
  const setPerfHudVisible = useAppStore((s) => s.setPerfHudVisible);
  const resetPerfMetrics = useAppStore((s) => s.resetPerfMetrics);
  const t = useT(locale);

  const isOpen = visible ?? perfHudVisible;
  if (!isOpen) return null;

  const history = perf.sampleHistory;
  const maxSample = Math.max(16, ...history);

  const fpsColor =
    perf.fps >= 50 ? 'var(--success)' : perf.fps >= 30 ? 'var(--warning)' : 'var(--danger)';

  const handleReset = () => {
    resetPerfMetrics();
    onReset?.();
  };

  return (
    <div
      className={`fixed bottom-10 right-4 z-30 w-60 overflow-hidden rounded-xl border text-[11px] tabular-nums ${className}`}
      style={{
        right: inspectorOpen ? 'calc(var(--inspector-width) + 16px)' : undefined,
        backgroundColor: 'var(--bg-surface-elevated)',
        borderColor: 'var(--border-default)',
        boxShadow: 'var(--shadow-popover)',
        backdropFilter: 'blur(12px)',
      }}
      data-testid="perf-hud"
    >
      <div
        className="flex items-center justify-between border-b px-3 py-2"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-1.5 font-semibold">
          <Activity size={13} style={{ color: 'var(--accent)' }} />
          <span>{t.perf.title}</span>
        </div>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            className="shell-icon-btn h-5 w-5"
            onClick={handleReset}
            title={t.perf.reset}
            aria-label={t.perf.reset}
            data-testid="perf-hud-reset"
          >
            <RotateCcw size={11} />
          </button>
          <button
            type="button"
            className="shell-icon-btn h-5 w-5"
            onClick={() => setPerfHudVisible(false)}
            title={t.actions.close}
            aria-label={t.actions.close}
          >
            <X size={12} />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-x-3 gap-y-2 p-3">
        <MetricCell label={t.perf.fps} value={String(Math.round(perf.fps))} valueColor={fpsColor} />
        <MetricCell
          label={t.perf.domPages}
          value={`${activeDomPages} / ${totalPages}`}
        />
        <MetricCell label={t.perf.cachedPages} value={String(perf.cachedPagesCount)} />
        <MetricCell label={t.perf.memory} value={`${perf.memoryEstimateMb.toFixed(1)} MB`} />
        <MetricCell label={t.perf.hitRate} value={`${cacheHitRate.toFixed(1)}%`} />
        <MetricCell label={t.perf.lastRender} value={`${perf.lastRenderMs} ms`} />
        <MetricCell label={t.perf.avgRender} value={`${perf.avgRenderMs} ms`} />
        <MetricCell label={t.perf.openTime} value={`${perf.lastOpenMs} ms`} />
      </div>

      {history.length > 1 && (
        <div
          className="border-t px-3 py-2"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-app)' }}
        >
          <div className="flex h-8 items-end gap-[2px]" aria-label="Render time sparkline">
            {history.slice(-28).map((val, i) => {
              const pct = Math.max(8, Math.min(100, (val / maxSample) * 100));
              return (
                <div
                  key={i}
                  className="flex-1 rounded-t-[1px]"
                  style={{
                    height: `${pct}%`,
                    backgroundColor:
                      val > 50 ? 'var(--warning)' : val > 100 ? 'var(--danger)' : 'var(--accent)',
                    opacity: 0.78,
                  }}
                  title={`${val} ms`}
                />
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function MetricCell({
  label,
  value,
  valueColor,
}: {
  label: string;
  value: string;
  valueColor?: string;
}) {
  return (
    <div className="flex flex-col">
      <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
        {label}
      </span>
      <span
        className="text-[12.5px] font-semibold"
        style={{ color: valueColor ?? 'var(--text-primary)' }}
      >
        {value}
      </span>
    </div>
  );
}
