import fs from 'node:fs';
import path from 'node:path';
import { AuditBlockedError, AuditLimitError, PhaseNotRunError, type AuditConfig } from './types';
import { assertAuditableUrl } from './safety';
import { loadProfile } from './profile';
import { log, paths, writeJson } from './util';

export type PhaseName = 'discover' | 'perf' | 'lighthouse' | 'seo' | 'a11y' | 'ui' | 'functional' | 'report';
export interface PhaseRecord { phase: string; status: 'ok' | 'error' | 'omitida'; ms: number; error?: string }
export interface RunRecord {
  tool: string; level: string; profile: string | null; url: string; startedAt: string; finishedAt: string; durationMs: number;
  status: 'completa' | 'parcial' | 'bloqueada' | 'error' | 'cancelada'; reason?: string; requests: number; blockedWrites: number; blockedWriteSamples: string[]; notRun: { phase: string; reason: string }[]; limits: AuditConfig['limits']; phases: PhaseRecord[];
}

const loaders: Record<PhaseName, () => Promise<(cfg: AuditConfig, flags: Record<string, string>) => Promise<unknown>>> = {
  discover: async () => (await import('./phases/discover')).discover,
  perf: async () => (await import('./phases/perf')).perf,
  lighthouse: async () => (await import('./phases/lighthouse')).lighthouse,
  seo: async () => (await import('./phases/seo')).seo,
  a11y: async () => (await import('./phases/a11y')).a11y,
  ui: async () => (await import('./phases/ui')).ui,
  functional: async () => (await import('./phases/functional')).functional,
  report: async () => (await import('./report/index')).buildReport,
};

/**
 * Ejecuta las fases de una auditoría de forma secuencial (un navegador a la vez), respetando los límites del nivel.
 * Nunca eludir bloqueos: ante un bloqueo se detiene y lo registra en run.json.
 */
export async function runAudit(cfg: AuditConfig, phases: PhaseName[] = cfg.limits.phases as PhaseName[], flags: Record<string, string> = {}, opts: { shouldStop?: () => boolean; overrides?: Partial<Record<PhaseName, (cfg: AuditConfig, flags: Record<string, string>) => Promise<unknown>>> } = {}): Promise<RunRecord> {
  await assertAuditableUrl(cfg.baseUrl, cfg.allowPrivate);
  await loadProfile(cfg.profile, cfg.baseUrl); // falla pronto si el perfil no corresponde al sitio
  const P = paths(cfg);
  const t0 = Date.now();
  const rec: RunRecord = { tool: 'AtajoLab Web Auditor', level: cfg.level, profile: cfg.profile ?? null, url: cfg.baseUrl, startedAt: new Date(t0).toISOString(), finishedAt: '', durationMs: 0, status: 'completa', requests: 0, blockedWrites: 0, blockedWriteSamples: [], notRun: [], limits: cfg.limits, phases: [] };
  let stop = false;
  // progreso real para quien lo consulte (la interfaz lo lee mientras la auditoría corre)
  const prog = (current: string | null, status = 'ejecutando') => { try { writeJson(path.join(P.root, 'progress.json'), { status, startedAt: rec.startedAt, current, planned: phases, phases: rec.phases, updatedAt: new Date().toISOString() }); } catch { /* carpeta no disponible */ } };
  prog(null);
  for (const ph of phases) {
    // cancelación segura: solo entre fases (nunca a mitad de una navegación)
    if (!stop && opts.shouldStop?.()) { rec.status = 'cancelada'; rec.reason = 'Cancelada por el operador antes de la fase ' + ph; stop = true; rec.phases.push({ phase: ph, status: 'omitida', ms: 0 }); continue; }
    if (rec.status === 'cancelada') { rec.phases.push({ phase: ph, status: 'omitida', ms: 0 }); continue; }
    if (stop && ph !== 'report') { rec.phases.push({ phase: ph, status: 'omitida', ms: 0 }); continue; }
    if (ph === 'report' && !fs.existsSync(P.ev('discover.json'))) { rec.phases.push({ phase: ph, status: 'omitida', ms: 0, error: 'sin evidencia de descubrimiento' }); continue; }
    const t = Date.now();
    prog(ph);
    try {
      if (ph === 'report') writeJson(P.ev('safety.json'), { blockedWrites: cfg.budget.writes?.length ?? 0, samples: (cfg.budget.writes ?? []).slice(0, 8), notRun: rec.notRun });
      const fn = opts.overrides?.[ph] ?? (await loaders[ph]());
      await fn(cfg, flags);
      rec.phases.push({ phase: ph, status: 'ok', ms: Date.now() - t });
    } catch (e) {
      const err = e as Error;
      if (e instanceof PhaseNotRunError) {
        rec.phases.push({ phase: ph, status: 'omitida', ms: Date.now() - t, error: `NO EJECUTADA: ${err.message}` });
        rec.notRun.push({ phase: ph, reason: err.message });
        if (rec.status === 'completa') { rec.status = 'parcial'; rec.reason = `Fase ${ph} no ejecutada: ${err.message}`; }
        log('runner', `${ph}: no ejecutada — ${err.message}`);
        continue;
      }
      rec.phases.push({ phase: ph, status: 'error', ms: Date.now() - t, error: err.message });
      log('runner', `${ph}: ${err.message}`);
      if (e instanceof AuditBlockedError) { rec.status = 'bloqueada'; rec.reason = err.message; stop = true; }
      else if (e instanceof AuditLimitError) { rec.status = 'parcial'; rec.reason = err.message; stop = true; }
      else if (ph === 'discover') { rec.status = 'error'; rec.reason = err.message; stop = true; }
      else if (rec.status === 'completa') { rec.status = 'parcial'; rec.reason = `Falló la fase ${ph}: ${err.message}`; }
    }
  }
  rec.finishedAt = new Date().toISOString(); rec.durationMs = Date.now() - t0; rec.requests = cfg.budget.requests; rec.blockedWrites = cfg.budget.writes?.length ?? 0; rec.blockedWriteSamples = (cfg.budget.writes ?? []).slice(0, 5);
  writeJson(path.join(P.root, 'run.json'), rec);
  prog(null, rec.status);
  return rec;
}
