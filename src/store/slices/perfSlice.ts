import type { PerfMetrics } from '@/types/pdf';
import type { StoreSlice } from './types';

export interface PerfSlice {
  perf: PerfMetrics;
  perfHudVisible: boolean;

  recordOpenTime: (ms: number) => void;
  recordPageRender: (ms: number) => void;
  updatePerfMetrics: (patch: Partial<PerfMetrics>) => void;
  setPerfHudVisible: (visible: boolean) => void;
  resetPerfMetrics: () => void;
}

const initialPerf: PerfMetrics = {
  lastOpenMs: 0,
  lastRenderMs: 0,
  avgRenderMs: 0,
  renderedPagesCount: 0,
  cachedPagesCount: 0,
  memoryEstimateMb: 0,
  fps: 60,
  activeWorkers: 1,
  sampleHistory: [],
};

export const createPerfSlice: StoreSlice<PerfSlice> = (set) => ({
  perf: { ...initialPerf },
  perfHudVisible: false,

  recordOpenTime: (ms) =>
    set((state) => ({
      perf: { ...state.perf, lastOpenMs: Number(ms.toFixed(1)) },
    })),

  recordPageRender: (ms) =>
    set((state) => {
      const rounded = Number(ms.toFixed(1));
      const history = [...state.perf.sampleHistory.slice(-29), rounded];
      const count = state.perf.renderedPagesCount + 1;
      const avg = history.reduce((sum, v) => sum + v, 0) / history.length;
      return {
        perf: {
          ...state.perf,
          lastRenderMs: rounded,
          avgRenderMs: Number(avg.toFixed(1)),
          renderedPagesCount: count,
          sampleHistory: history,
        },
      };
    }),

  updatePerfMetrics: (patch) =>
    set((state) => ({
      perf: { ...state.perf, ...patch },
    })),

  setPerfHudVisible: (perfHudVisible) => set({ perfHudVisible }),

  resetPerfMetrics: () => set({ perf: { ...initialPerf } }),
});
