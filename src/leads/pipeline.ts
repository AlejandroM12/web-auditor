import fs from 'node:fs';
import path from 'node:path';
import { buildCommercialReport, generateCommercial, pickExecutive, type GenerateOptions } from '../commercial/index';
import { logEvent, now, type Db } from './db';
import { compareRankings, loadRankingConfig, rankCompany, sortRankings, type Ranking, type RankingConfig } from './ranking';
import { isExcluded, listCompanies, mustGet, updateCompany, type Company, type Need } from './repo';
import { BLOCKED_STATUSES, cooldownOf } from './verify';
import { computeNeeds, loadServices, type AuditSummary, type OppBrief, type ServiceCatalog } from './services';

export const ENGINE_VERSION: string = (() => { try { return JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version; } catch { return '0.0.0'; } })();
export const LEVELS_ORDER = ['rapida', 'estandar', 'exhaustiva'] as const;

// ---------------- resumen de una auditoría ----------------
const brief = (o: any, capture: boolean): OppBrief => ({ id: o.id, key: o.key, title: o.title, area: o.area, priority: o.priority, confidence: o.confidence, kind: o.kind, via: o.viability?.via ?? 'por-confirmar', services: o.services ?? [], hasCapture: capture });

/** Resume los resultados de una corrida (sin volver a auditar): oportunidades principales, necesidades y datos técnicos aparte. */
export function summarizeAudit(results: any, rootDir: string, company: string): AuditSummary {
  const report = buildCommercialReport({ results, rootDir, company });
  const top = pickExecutive(report).map((o) => brief(o, !!o.capture?.annotations?.length));
  const all = [...report.opportunities, ...report.toConfirm].map((o) => brief(o, !!o.capture?.annotations?.length));
  const lh = (results.performance?.lighthouse ?? []).find((x: any) => x.mode === 'mobile');
  const sig: any[] | undefined = results.signals;
  const contactChannels = sig?.length ? sig.reduce((n, s) => n + (s.contact?.tel ?? 0) + (s.contact?.mailto ?? 0) + (s.contact?.whatsapp ?? 0) + (s.forms?.length ?? 0), 0) : null;
  const c = report.summary.counts;
  return { level: results.meta?.level ?? '', platform: report.meta.platform, pages: c.paginasRevisadas, counts: { comprobados: c.comprobados, alta: c.alta, media: c.media, baja: c.baja, pendientes: c.pendientesRevision }, top, all,
    technical: { lighthouseMobile: lh?.medianScores?.performance ?? null, findings: results.summary?.findings ?? all.length }, contactChannels };
}

// ---------------- historial ----------------
export interface RunRow { id: string; companyId: string; level: string; startedAt: string; finishedAt: string | null; durationMs: number | null; status: string; requests: number | null;
  findingsTotal: number | null; findingsProven: number | null; engineVersion: string; outDir: string; summary: AuditSummary | null; reports: string[]; error: string | null; reviewed: boolean }
const toRun = (r: any): RunRow => ({ id: r.id, companyId: r.company_id, level: r.level, startedAt: r.started_at, finishedAt: r.finished_at, durationMs: r.duration_ms, status: r.status, requests: r.requests,
  findingsTotal: r.findings_total, findingsProven: r.findings_proven, engineVersion: r.engine_version, outDir: r.out_dir, summary: r.summary ? JSON.parse(r.summary) : null, reports: JSON.parse(r.reports ?? '[]'), error: r.error, reviewed: !!r.reviewed });

/** Historial por empresa: cada corrida conserva su carpeta y su fila; nada se sobrescribe. */
export const history = (db: Db, companyId: string): RunRow[] => db.prepare('SELECT * FROM audit_runs WHERE company_id = ? ORDER BY started_at DESC, id DESC').all(companyId).map(toRun);
export const getRun = (db: Db, id: string): RunRow | null => { const r = db.prepare('SELECT * FROM audit_runs WHERE id = ?').get(id); return r ? toRun(r) : null; };
/** Última corrida utilizable (completa o parcial, con resultados). */
export function latestRun(db: Db, companyId: string): RunRow | null {
  const r = db.prepare("SELECT * FROM audit_runs WHERE company_id = ? AND status IN ('completa','parcial') ORDER BY started_at DESC, id DESC LIMIT 1").get(companyId);
  return r ? toRun(r) : null;
}
export const levelRank = (l: string) => LEVELS_ORDER.indexOf(l as never);

// ---------------- recálculo de necesidades y ranking ----------------
export function context(db: Db, c: Company, cat?: ServiceCatalog) {
  const run = latestRun(db, c.id);
  const summary = run?.summary ?? null;
  return { run, summary, needs: computeNeeds(c, summary, cat ?? loadServices()) };
}
export function refresh(db: Db, c: Company, cfg?: RankingConfig, cat?: ServiceCatalog): { company: Company; ranking: Ranking; needs: Need[]; summary: AuditSummary | null } {
  const { summary, needs } = context(db, c, cat);
  const company = updateCompany(db, c.id, { potentialServices: needs });
  return { company, ranking: rankCompany(company, summary, needs, cfg ?? loadRankingConfig()), needs, summary };
}
export function rankAll(db: Db, f: Parameters<typeof listCompanies>[1] = {}): Ranking[] {
  const cfg = loadRankingConfig(), cat = loadServices();
  return sortRankings(listCompanies(db, f).map((c) => refresh(db, c, cfg, cat).ranking));
}

// ---------------- Etapa B: preselección comercial ----------------
export type Recommendation = 'auditar' | 'oportunidad-sin-sitio' | 'verificar-primero' | 'investigar' | 'no-auditable' | 'baja-prioridad' | 'excluida';
export interface Preselection { company: Company; ranking: Ranking; recommendation: Recommendation; reason: string }

/** Decide qué empresas podrían justificar una auditoría. Las que no tienen sitio quedan como oportunidad comercial sin auditoría técnica. */
export function preselect(db: Db, ids?: string[]): Preselection[] {
  const cfg = loadRankingConfig(), cat = loadServices();
  const list = ids?.length ? ids.map((i) => mustGet(db, i)) : listCompanies(db, { includeExcluded: true });
  const out = list.map((c0): Preselection => {
    const { company: c, ranking } = refresh(db, c0, cfg, cat);
    const ex = isExcluded(db, c);
    const P = (recommendation: Recommendation, reason: string): Preselection => ({ company: c, ranking, recommendation, reason });
    if (ex.excluded) return P('excluida', ex.reason ?? 'excluida');
    if (!c.domain) return P('oportunidad-sin-sitio', 'Sin sitio web confirmado: oportunidad comercial sin auditoría técnica (confirmar primero con la empresa o por otras fuentes).');
    switch (c.verificationStatus) {
      case 'sin-verificar': return P('verificar-primero', 'Falta la verificación básica (etapa A).');
      case 'robots-no-permite': return P('no-auditable', 'robots.txt prohíbe el rastreo del sitio; no se elude.');
      case 'bloqueado': case 'bloqueo-temporal': return P('no-auditable', 'El sitio negó el acceso en la última consulta (puede ser temporal); no se elude. Reintentar la verificación más tarde.');
      case 'sitio-inexistente': return P('investigar', 'El dominio no se resuelve: confirmar a mano si el sitio existe o cambió de dirección.');
      case 'inaccesible': case 'error-conexion': case 'respuesta-error': case 'error': return P('investigar', 'El sitio no responde bien: investigar a mano antes de clasificar (puede ser una falla momentánea).');
    }
    const s = ranking.calculated;
    if (s != null && s < (cfg as any).umbralAuditoria) return P('baja-prioridad', `Puntaje preliminar ${s} por debajo del umbral (${(cfg as any).umbralAuditoria}); sin datos de problemas todavía.`);
    return P('auditar', s == null ? 'Sitio verificado; faltan datos para priorizar (se puede auditar si se autoriza).' : `Sitio verificado; puntaje preliminar ${s}/100 (confianza ${ranking.confidence} %).`);
  });
  return out.sort((a, b) => compareRankings(a.ranking, b.ranking));
}

/** La autorización es EXPLÍCITA y por empresa: solo las autorizadas entran a una cola de auditoría. */
export function authorize(db: Db, ids: string[], level: string): { ok: Company[]; refused: { id: string; reason: string }[] } {
  if (levelRank(level) < 0) throw new Error(`Nivel inválido «${level}»: usar rapida, estandar o exhaustiva`);
  const ok: Company[] = [], refused: { id: string; reason: string }[] = [];
  for (const ref of ids) {
    const c = mustGet(db, ref);
    const ex = isExcluded(db, c);
    if (ex.excluded) refused.push({ id: c.id, reason: `excluida: ${ex.reason}` });
    else if (!c.domain) refused.push({ id: c.id, reason: 'sin sitio web: no hay nada que auditar' });
    else if (BLOCKED_STATUSES.includes(c.verificationStatus)) { const cd = cooldownOf(db, c.id); refused.push({ id: c.id, reason: `${c.verificationStatus === 'robots-no-permite' ? 'robots.txt prohíbe el rastreo' : 'el sitio negó el acceso'}${cd ? `: ${cd.reason}` : ''}` }); }
    else if (c.verificationStatus === 'sin-verificar') refused.push({ id: c.id, reason: 'falta la verificación básica (etapa A)' });
    else ok.push(updateCompany(db, c.id, { authorizedLevel: level }));
  }
  return { ok, refused };
}
export const revoke = (db: Db, id: string) => updateCompany(db, mustGet(db, id).id, { authorizedLevel: null });

// ---------------- Etapa D: revisión humana ----------------
export interface ReviewInput { approve?: string[]; discard?: string[]; note?: string; classification?: string; priority?: number | null | 'clear'; oppNote?: Record<string, string>; contactStatus?: string }
export const CLASSES = ['A', 'B', 'C', 'D', 'E', 'F', 'por-investigar', 'pendiente'];
export const CONTACT_STATES = ['sin-contactar', 'borrador-aprobado', 'contactada', 'respondio', 'no-interesada', 'no-contactar'];

/** Aprueba o descarta oportunidades (se guarda en review.json de la corrida, el mismo que usan los informes) y ajusta la clasificación y la prioridad. */
export function review(db: Db, ref: string, r: ReviewInput): { company: Company; run: RunRow | null } {
  const c = mustGet(db, ref);
  const run = latestRun(db, c.id);
  if ((r.approve?.length || r.discard?.length) && !run) throw new Error('No hay una auditoría con resultados para revisar oportunidades');
  if (run) {
    const valid = new Set(run.summary?.all.map((o) => o.id) ?? []);
    for (const id of [...(r.approve ?? []), ...(r.discard ?? [])]) if (!valid.has(id)) throw new Error(`La oportunidad ${id} no existe en la última auditoría de ${c.name}`);
    const file = path.join(run.outDir, 'review.json');
    let cur: Record<string, { validation: string; note?: string }> = {};
    try { cur = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* sin revisión previa */ }
    for (const id of r.approve ?? []) cur[id] = { validation: 'aprobado', note: r.oppNote?.[id] ?? cur[id]?.note };
    for (const id of r.discard ?? []) cur[id] = { validation: 'descartado', note: r.oppNote?.[id] ?? cur[id]?.note };
    fs.writeFileSync(file, JSON.stringify(cur, null, 2));
    db.prepare('UPDATE audit_runs SET reviewed = 1 WHERE id = ?').run(run.id);
  }
  const patch: Partial<Company> = {};
  if (r.classification) { if (!CLASSES.includes(r.classification)) throw new Error(`Clasificación inválida «${r.classification}»: ${CLASSES.join(', ')}`); patch.classification = r.classification; }
  if (r.priority === 'clear' || r.priority === null) patch.priorityOverride = null;
  else if (typeof r.priority === 'number') { if (r.priority < 0 || r.priority > 100) throw new Error('La prioridad manual debe estar entre 0 y 100'); patch.priorityOverride = r.priority; }
  if (r.contactStatus) { if (!CONTACT_STATES.includes(r.contactStatus)) throw new Error(`Estado de contacto inválido: ${CONTACT_STATES.join(', ')}`); patch.contactStatus = r.contactStatus; }
  if (r.note) patch.notes = [c.notes, `[${now().slice(0, 10)}] ${r.note}`].filter(Boolean).join('\n');
  const company = Object.keys(patch).length ? updateCompany(db, c.id, patch) : c;
  logEvent(db, 'info', `Revisión: ${Object.keys(r).filter((k) => (r as any)[k] != null).join(', ')}`, c.id);
  return { company, run };
}

// ---------------- Etapa E: generación comercial selectiva ----------------
export interface ReportResult { company: Company; run: RunRow; dir: string; files: string[]; pages: Record<string, number> }
export async function generateReports(db: Db, refs: string[], opt: { mode?: GenerateOptions['mode']; pdf?: boolean; capture?: boolean; allowUnreviewed?: boolean; allowPrivate?: boolean } = {}): Promise<{ done: ReportResult[]; refused: { id: string; reason: string }[] }> {
  if (!refs.length) throw new Error('Los informes se generan solo para empresas elegidas: indicar ids o dominios (no hay generación indiscriminada)');
  const done: ReportResult[] = [], refused: { id: string; reason: string }[] = [];
  for (const ref of refs) {
    const c = mustGet(db, ref);
    const run = latestRun(db, c.id);
    if (!run) { refused.push({ id: c.id, reason: 'no hay una auditoría con resultados' }); continue; }
    if (!run.reviewed && !opt.allowUnreviewed) { refused.push({ id: c.id, reason: 'la auditoría no pasó por revisión humana (etapa D); usar --allow-unreviewed para generar un borrador' }); continue; }
    if (isExcluded(db, c).excluded) { refused.push({ id: c.id, reason: 'empresa excluida' }); continue; }
    const g = await generateCommercial(run.outDir, { company: c.name, mode: opt.mode ?? 'both', pdf: opt.pdf, capture: opt.capture ?? false, allowPrivate: opt.allowPrivate });
    const reports = [...new Set([...run.reports, ...g.files.map((f) => path.relative(process.cwd(), f))])];
    db.prepare('UPDATE audit_runs SET reports = ? WHERE id = ?').run(JSON.stringify(reports), run.id);
    updateCompany(db, c.id, { selectedForReport: true });
    done.push({ company: c, run, dir: g.dir, files: g.files, pages: g.pages });
  }
  return { done, refused };
}
