import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { makeConfig } from '../config';
import { runAudit, type RunRecord } from '../runner';
import { logEvent, now, tx, type Db } from './db';
import { ENGINE_VERSION, authorize, levelRank, summarizeAudit, refresh } from './pipeline';
import { getCompany, isExcluded, mustGet, updateCompany, type Company } from './repo';
import { BLOCKED_STATUSES, CooldownError, verifyCompany, type VerifyResult } from './verify';

export type JobStatus = 'pendiente' | 'ejecutando' | 'completado' | 'parcial' | 'bloqueado' | 'fallido' | 'cancelado' | 'excluido' | 'omitido';
export type BatchStatus = 'pendiente' | 'ejecutando' | 'pausado' | 'cancelando' | 'cancelado' | 'completado';
export interface Job { id: number; batchId: string; companyId: string; stage: 'verify' | 'audit'; level: string | null; status: JobStatus; attempts: number; maxAttempts: number; startedAt: string | null; finishedAt: string | null; error: string | null; runId: string | null; note: string | null }
const toJob = (r: any): Job => ({ id: r.id, batchId: r.batch_id, companyId: r.company_id, stage: r.stage, level: r.level, status: r.status, attempts: r.attempts, maxAttempts: r.max_attempts, startedAt: r.started_at, finishedAt: r.finished_at, error: r.error, runId: r.run_id, note: r.note });

export interface BatchInput { name?: string; stage: 'verify' | 'audit'; companyIds: string[]; level?: string; maxAttempts?: number }

/** Crea una cola. Para auditar solo entran empresas AUTORIZADAS (explícitamente), no excluidas y con sitio verificado. */
export function createBatch(db: Db, input: BatchInput): { batchId: string; jobs: Job[]; refused: { id: string; reason: string }[] } {
  const id = 'lote_' + now().replace(/[-:T.Z]/g, '').slice(0, 14) + '_' + Math.random().toString(36).slice(2, 6);
  const refused: { id: string; reason: string }[] = [];
  const rows: { c: Company; level: string | null }[] = [];
  for (const ref of input.companyIds) {
    const c = mustGet(db, ref);
    const ex = isExcluded(db, c);
    if (ex.excluded) { refused.push({ id: c.id, reason: `excluida: ${ex.reason}` }); continue; }
    if (input.stage === 'audit') {
      if (!c.authorizedLevel) { refused.push({ id: c.id, reason: 'no está autorizada para auditoría (usar «leads authorize»)' }); continue; }
      const level = input.level && levelRank(input.level) >= 0 && levelRank(input.level) <= levelRank(c.authorizedLevel) ? input.level : c.authorizedLevel;
      if (input.level && level !== input.level) refused.push({ id: c.id, reason: `el nivel pedido (${input.level}) supera el autorizado (${c.authorizedLevel}); se usa ${c.authorizedLevel}` });
      const chk = authorize(db, [c.id], level);   // revalida verificación y exclusiones
      if (chk.refused.length) { refused.push(...chk.refused); continue; }
      rows.push({ c, level });
    } else rows.push({ c, level: null });
  }
  tx(db, () => {
    db.prepare('INSERT INTO batches (id, name, created_at, status, stage, level, config) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, input.name ?? null, now(), 'pendiente', input.stage, input.level ?? null, '{}');
    const ins = db.prepare('INSERT INTO jobs (batch_id, company_id, stage, level, max_attempts, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    for (const r of rows) ins.run(id, r.c.id, input.stage, r.level, input.maxAttempts ?? 2, now());
  });
  logEvent(db, 'info', `Lote ${id} (${input.stage}): ${rows.length} trabajos, ${refused.length} rechazados`);
  return { batchId: id, jobs: listJobs(db, id), refused };
}

export const listJobs = (db: Db, batchId: string): Job[] => db.prepare('SELECT * FROM jobs WHERE batch_id = ? ORDER BY id').all(batchId).map(toJob);
export const batchStatus = (db: Db, id: string): BatchStatus => ((db.prepare('SELECT status FROM batches WHERE id = ?').get(id) as { status: BatchStatus } | undefined)?.status ?? (() => { throw new Error(`No existe el lote ${id}`); })());
const setBatch = (db: Db, id: string, s: BatchStatus) => db.prepare('UPDATE batches SET status = ? WHERE id = ?').run(s, id);

export function progress(db: Db, batchId: string) {
  const jobs = listJobs(db, batchId);
  const counts: Record<string, number> = {};
  for (const j of jobs) counts[j.status] = (counts[j.status] ?? 0) + 1;
  const finished = jobs.filter((j) => !['pendiente', 'ejecutando'].includes(j.status)).length;
  return { batchId, status: batchStatus(db, batchId), total: jobs.length, finished, counts, jobs: jobs.map((j) => ({ ...j, company: getCompany(db, j.companyId)?.name ?? j.companyId })) };
}

export const pauseBatch = (db: Db, id: string) => { if (['pendiente', 'ejecutando'].includes(batchStatus(db, id))) setBatch(db, id, 'pausado'); };
export const resumeBatch = (db: Db, id: string) => { if (batchStatus(db, id) === 'pausado') setBatch(db, id, 'pendiente'); };
/** Cancelación segura: el trabajo en curso termina su fase actual (nunca se corta a mitad de una navegación) y los pendientes se cancelan. */
export function cancelBatch(db: Db, id: string) {
  const running = db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE batch_id = ? AND status = 'ejecutando'").get(id) as { n: number };
  if (running.n > 0) { setBatch(db, id, 'cancelando'); return; }
  db.prepare("UPDATE jobs SET status = 'cancelado', finished_at = ? WHERE batch_id = ? AND status = 'pendiente'").run(now(), id);
  setBatch(db, id, 'cancelado');
}
export function retryBatch(db: Db, id: string, statuses: JobStatus[] = ['fallido']) {
  const q = statuses.map(() => '?').join(',');
  db.prepare(`UPDATE jobs SET status = 'pendiente', attempts = 0, error = NULL, note = 'reintento manual' WHERE batch_id = ? AND status IN (${q})`).run(id, ...statuses);
  if (['completado', 'cancelado'].includes(batchStatus(db, id))) setBatch(db, id, 'pendiente');
}

export const pidAlive = (pid: number | null | undefined) => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };

/** Recuperación tras cierre inesperado o apagado: los trabajos «ejecutando» cuyo proceso murió o cuyo latido venció vuelven a la cola (con un intento consumido). */
export function recover(db: Db, batchId: string, staleMs = 60_000, nowMs = Date.now()): { requeued: number; failed: number } {
  let requeued = 0, failed = 0;
  tx(db, () => {
    const rows = db.prepare("SELECT * FROM jobs WHERE batch_id = ? AND status = 'ejecutando'").all(batchId) as any[];
    for (const r of rows) {
      const stale = nowMs - Date.parse(r.lease_at ?? r.started_at ?? '1970-01-01') > staleMs;
      if (pidAlive(r.lease_pid) && !stale) continue;
      if (r.run_id) db.prepare("UPDATE audit_runs SET status = 'interrumpida', finished_at = ?, error = 'El proceso se interrumpió (cierre inesperado o apagado)' WHERE id = ? AND status = 'ejecutando'").run(now(), r.run_id);
      if (r.attempts >= r.max_attempts) { db.prepare("UPDATE jobs SET status = 'fallido', finished_at = ?, error = 'interrumpido repetidamente', lease_pid = NULL WHERE id = ?").run(now(), r.id); failed++; }
      else { db.prepare("UPDATE jobs SET status = 'pendiente', note = 'recuperado tras una interrupción', lease_pid = NULL WHERE id = ?").run(r.id); requeued++; }
      logEvent(db, 'warn', `Trabajo ${r.id} recuperado tras interrupción (${r.attempts >= r.max_attempts ? 'fallido' : 'reencolado'})`, r.company_id);
    }
  });
  return { requeued, failed };
}

// ---------------- worker ----------------
export interface AuditArgs { company: Company; level: string; outDir: string; shouldStop: () => boolean; allowPrivate: boolean }
export type AuditFn = (a: AuditArgs) => Promise<Pick<RunRecord, 'status' | 'durationMs' | 'requests' | 'reason'>>;
export type VerifyFn = (db: Db, ref: string, o: { allowPrivate?: boolean; politenessMs?: number }) => Promise<{ company: Company; result: VerifyResult }>;
export interface WorkerOptions {
  auditFn?: AuditFn; verifyFn?: VerifyFn; auditsDir?: string; allowPrivate?: boolean;
  maxJobs?: number; maxMinutes?: number; betweenJobsMs?: number; domainCooldownMs?: number; maxPerDomainPerDay?: number; maxAgeDays?: number;
  staleMs?: number; heartbeatMs?: number; shouldStop?: () => boolean; onProgress?: (msg: string) => void; sleep?: (ms: number) => Promise<void>; clock?: () => number;
}
export interface WorkerResult { processed: number; stoppedBy: 'terminado' | 'pausa' | 'cancelado' | 'limite-trabajos' | 'limite-tiempo' | 'interrumpido' | 'otro-worker' }

const ENGINE_SECTORS: Record<string, string> = { 'comercio-electronico': 'comercio-electronico', salud: 'salud', gastronomia: 'gastronomia' };
export const defaultAuditFn: AuditFn = async ({ company, level, outDir, shouldStop, allowPrivate }) => {
  const cfg = makeConfig(company.website!, { level, out: outDir, slug: company.id, sector: ENGINE_SECTORS[company.sector ?? ''], allowPrivate });
  return runAudit(cfg, undefined, {}, { shouldStop });
};

const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');

export async function runBatch(db: Db, batchId: string, o: WorkerOptions = {}): Promise<WorkerResult> {
  const auditFn = o.auditFn ?? defaultAuditFn, verifyFn = o.verifyFn ?? verifyCompany;
  const log = o.onProgress ?? (() => undefined), sleep = o.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms))), clock = o.clock ?? Date.now;
  const auditsDir = o.auditsDir ?? process.env.ATAJOLAB_AUDITS ?? 'data/audits';
  const stale = o.staleMs ?? 60_000, t0 = clock();
  const st0 = batchStatus(db, batchId);
  if (st0 === 'cancelado' || st0 === 'completado') return { processed: 0, stoppedBy: st0 === 'cancelado' ? 'cancelado' : 'terminado' };
  // un solo worker por lote: si hay un trabajo en curso con proceso vivo y latido fresco, no se compite
  const live = (db.prepare("SELECT lease_pid, lease_at FROM jobs WHERE batch_id = ? AND status = 'ejecutando'").all(batchId) as any[]).find((r) => pidAlive(r.lease_pid) && r.lease_pid !== process.pid && clock() - Date.parse(r.lease_at) <= stale);
  if (live) return { processed: 0, stoppedBy: 'otro-worker' };
  const rec = recover(db, batchId, stale, clock());
  if (rec.requeued || rec.failed) log(`Recuperación tras interrupción: ${rec.requeued} reencolados, ${rec.failed} fallidos`);
  if (st0 !== 'pausado') setBatch(db, batchId, 'ejecutando'); else setBatch(db, batchId, 'ejecutando');
  let processed = 0;
  const skipped = new Set<number>();
  const cancelRequested = () => ['cancelando', 'cancelado'].includes(batchStatus(db, batchId));

  for (;;) {
    const st = batchStatus(db, batchId);
    if (st === 'pausado') return { processed, stoppedBy: 'pausa' };
    if (st === 'cancelando' || st === 'cancelado') { db.prepare("UPDATE jobs SET status = 'cancelado', finished_at = ? WHERE batch_id = ? AND status = 'pendiente'").run(now(), batchId); setBatch(db, batchId, 'cancelado'); return { processed, stoppedBy: 'cancelado' }; }
    if (o.shouldStop?.()) { setBatch(db, batchId, 'pausado'); return { processed, stoppedBy: 'interrumpido' }; }
    if (o.maxJobs != null && processed >= o.maxJobs) { setBatch(db, batchId, 'pausado'); return { processed, stoppedBy: 'limite-trabajos' }; }
    if (o.maxMinutes != null && clock() - t0 > o.maxMinutes * 60_000) { setBatch(db, batchId, 'pausado'); return { processed, stoppedBy: 'limite-tiempo' }; }
    const row = (db.prepare("SELECT * FROM jobs WHERE batch_id = ? AND status = 'pendiente' ORDER BY id").all(batchId) as any[]).find((r) => !skipped.has(r.id));
    if (!row) break;
    const job = toJob(row);
    const c = mustGet(db, job.companyId);
    const fin = (status: JobStatus, note?: string, error?: string) => db.prepare('UPDATE jobs SET status = ?, finished_at = ?, note = COALESCE(?, note), error = ?, lease_pid = NULL WHERE id = ?').run(status, now(), note ?? null, error ?? null, job.id);

    const ex = isExcluded(db, c);
    if (ex.excluded) { fin('excluido', `excluida: ${ex.reason}`); log(`${c.name}: excluida`); continue; }

    if (job.stage === 'audit') {
      const ageMs = (o.maxAgeDays ?? 30) * 86_400_000;
      const fresh = (db.prepare("SELECT * FROM audit_runs WHERE company_id = ? AND status = 'completa' ORDER BY started_at DESC").all(c.id) as any[]).find((r) => levelRank(r.level) >= levelRank(job.level ?? 'rapida') && clock() - Date.parse(r.finished_at ?? r.started_at) <= ageMs);
      if (fresh) { fin('omitido', `ya existe una auditoría ${fresh.level} completa (${fresh.id}); no se repite`); log(`${c.name}: ya auditada (${fresh.id})`); continue; }
      const day = new Date(clock()).toISOString().slice(0, 10);
      const today = (db.prepare("SELECT COUNT(*) AS n FROM audit_runs r JOIN companies x ON x.id = r.company_id WHERE x.domain = ? AND substr(r.started_at, 1, 10) = ? AND r.status IN ('completa','parcial','bloqueada')").get(c.domain, day) as { n: number }).n;
      if (today >= (o.maxPerDomainPerDay ?? 1)) { skipped.add(job.id); log(`${c.name}: límite diario por dominio alcanzado; queda pendiente`); continue; }
      const last = db.prepare("SELECT MAX(j.finished_at) AS f FROM jobs j JOIN companies x ON x.id = j.company_id WHERE x.domain = ? AND j.stage = 'audit' AND j.status IN ('completado','parcial','bloqueado','fallido')").get(c.domain) as { f: string | null };
      if (o.domainCooldownMs && last.f) { const wait = Date.parse(last.f) + o.domainCooldownMs - clock(); if (wait > 0) await sleep(wait); }
    }

    // inicio del trabajo (el intento se consume al empezar: una interrupción también cuenta)
    db.prepare("UPDATE jobs SET status = 'ejecutando', attempts = attempts + 1, started_at = ?, lease_pid = ?, lease_at = ?, error = NULL WHERE id = ?").run(now(), process.pid, now(), job.id);
    const hb = setInterval(() => { try { db.prepare('UPDATE jobs SET lease_at = ? WHERE id = ?').run(now(), job.id); } catch { /* base ocupada */ } }, o.heartbeatMs ?? 15_000);
    hb.unref?.();
    log(`${c.name}: ${job.stage}${job.level ? ' ' + job.level : ''} (intento ${job.attempts + 1}/${job.maxAttempts})`);
    try {
      if (job.stage === 'verify') {
        let r: Awaited<ReturnType<VerifyFn>> | null = null;
        try { r = await verifyFn(db, c.id, { allowPrivate: o.allowPrivate }); } catch (e) { if (!(e instanceof CooldownError)) throw e; fin('omitido', e.message); }
        if (r) fin(BLOCKED_STATUSES.includes(r.result.status) ? 'bloqueado' : 'completado', `verificación: ${r.result.status}${r.result.reason ? ` — ${r.result.reason}` : ''}`);
      } else {
        const uniq = randomUUID().slice(0, 6);
        const runId = `run_${stamp()}_${c.id.slice(4, 10)}_${uniq}`;
        const outDir = path.join(auditsDir, c.id, `${stamp()}-${job.level}-${uniq}`);
        fs.mkdirSync(outDir, { recursive: true });
        const startedAt = now();
        db.prepare('INSERT INTO audit_runs (id, company_id, level, started_at, status, engine_version, out_dir) VALUES (?, ?, ?, ?, ?, ?, ?)').run(runId, c.id, job.level, startedAt, 'ejecutando', ENGINE_VERSION, outDir);
        db.prepare('UPDATE jobs SET run_id = ? WHERE id = ?').run(runId, job.id);
        let res: Awaited<ReturnType<AuditFn>>;
        try { res = await auditFn({ company: c, level: job.level!, outDir, allowPrivate: !!o.allowPrivate, shouldStop: () => cancelRequested() || !!o.shouldStop?.() }); }
        catch (e) { res = { status: 'error', durationMs: Date.now() - Date.parse(startedAt), requests: 0, reason: (e as Error).message }; }
        let summary = null, total = null, proven = null;
        try { const results = JSON.parse(fs.readFileSync(path.join(outDir, 'results.json'), 'utf8')); summary = summarizeAudit(results, outDir, c.name); total = results.summary?.findings ?? null; proven = results.summary?.comprobados ?? null; } catch { /* sin resultados */ }
        db.prepare('UPDATE audit_runs SET finished_at = ?, duration_ms = ?, status = ?, requests = ?, findings_total = ?, findings_proven = ?, summary = ?, error = ? WHERE id = ?')
          .run(now(), res.durationMs, res.status, res.requests, total, proven, summary ? JSON.stringify(summary) : null, res.status === 'completa' ? null : res.reason ?? null, runId);
        if (res.status === 'completa' || res.status === 'parcial') {
          updateCompany(db, c.id, { suggestedClassification: summary && summary.top.length ? 'A' : 'F' });
          refresh(db, mustGet(db, c.id));
        }
        if (res.status === 'bloqueada') updateCompany(db, c.id, { verificationStatus: 'bloqueo-temporal', suggestedClassification: 'bloqueado' });
        const cancelledByDb = cancelRequested();
        if (res.status === 'completa') fin('completado', `auditoría ${job.level}: ${proven ?? '?'} hallazgos comprobados`);
        else if (res.status === 'parcial') fin('parcial', res.reason ?? 'límite alcanzado');
        else if (res.status === 'bloqueada') fin('bloqueado', res.reason ?? 'bloqueada');
        else if (res.status === 'cancelada') {
          if (cancelledByDb) fin('cancelado', res.reason ?? 'cancelada');
          else { db.prepare("UPDATE jobs SET status = 'pendiente', attempts = attempts - 1, lease_pid = NULL, note = 'interrumpido por el operador; se reanuda' WHERE id = ?").run(job.id); }
        } else {
          const attempts = job.attempts + 1;
          if (attempts < job.maxAttempts) { db.prepare("UPDATE jobs SET status = 'pendiente', lease_pid = NULL, error = ?, note = 'se reintentará' WHERE id = ?").run(res.reason ?? 'error', job.id); logEvent(db, 'warn', `Auditoría fallida (se reintentará): ${res.reason}`, c.id); }
          else { fin('fallido', 'reintentos agotados', res.reason ?? 'error'); logEvent(db, 'error', `Auditoría fallida: ${res.reason}`, c.id); }
        }
      }
    } catch (e) {
      const attempts = job.attempts + 1;
      if (attempts < job.maxAttempts) db.prepare("UPDATE jobs SET status = 'pendiente', lease_pid = NULL, error = ?, note = 'se reintentará' WHERE id = ?").run((e as Error).message, job.id);
      else fin('fallido', 'reintentos agotados', (e as Error).message);
      logEvent(db, 'error', `Trabajo ${job.stage} falló: ${(e as Error).message}`, c.id);
    } finally { clearInterval(hb); }
    processed++;
    if (o.betweenJobsMs) await sleep(o.betweenJobsMs);
  }
  const pend = (db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE batch_id = ? AND status IN ('pendiente','ejecutando')").get(batchId) as { n: number }).n;
  setBatch(db, batchId, pend === 0 ? 'completado' : 'pausado');
  return { processed, stoppedBy: 'terminado' };
}
