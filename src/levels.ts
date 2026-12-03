import type { LevelName, Limits } from './types';

const ALL = ['discover', 'perf', 'lighthouse', 'seo', 'a11y', 'ui', 'functional', 'report'];

/** Modalidades de auditoría. Los tiempos se miden en cada corrida (run.json) y se documentan en el README. */
export const LEVELS: Record<LevelName, Limits> = {
  rapida: {
    phases: ALL, crawlPages: 4, phasePages: 2, runs: 1, viewports: [390, 1366], overflowWidths: [360],
    lighthouseTargets: 0, lighthouseDesktop: false, observeMs: 2500, maxRequests: 80, maxDurationMs: 6 * 60_000, concurrency: 1,
  },
  estandar: {
    phases: ALL, crawlPages: 12, phasePages: 6, runs: 3, viewports: [360, 390, 768, 1366], overflowWidths: [360, 768],
    lighthouseTargets: 2, lighthouseDesktop: true, observeMs: 6000, maxRequests: 400, maxDurationMs: 40 * 60_000, concurrency: 1,
  },
  exhaustiva: {
    phases: ALL, crawlPages: 40, phasePages: 15, runs: 5, viewports: [360, 390, 768, 1024, 1366, 1920], overflowWidths: [360, 768, 1024],
    lighthouseTargets: 5, lighthouseDesktop: true, observeMs: 6000, maxRequests: 1500, maxDurationMs: 180 * 60_000, concurrency: 1,
  },
};

export function parseLevel(v: string | undefined): LevelName {
  const x = (v ?? 'estandar').toLowerCase().replace('á', 'a').replace('é', 'e');
  if (x === 'rapida' || x === 'rapido' || x === 'quick') return 'rapida';
  if (x === 'estandar' || x === 'standard') return 'estandar';
  if (x === 'exhaustiva' || x === 'full') return 'exhaustiva';
  throw new Error(`Nivel desconocido "${v}". Usar: rapida | estandar | exhaustiva`);
}
