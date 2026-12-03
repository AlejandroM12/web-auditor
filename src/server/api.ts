import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { loadContact } from '../commercial/executive';
import { candidatesToRows, CreditLimitError, creditsSummary, discover, listProviders, localities, PLANNED_SOURCES, searchLinks, SECTORS_FOR_DISCOVERY, SECTOR_FILTERS, SECTOR_QUERIES, setLimit, tavilyConfigured } from '../discovery';
import { openDb, type Db } from '../leads/db';
import { applyImport, parseCsv, previewImport, type ImportPreview } from '../leads/import';
import { normDomain } from '../leads/normalize';
import { authorize, context, ENGINE_VERSION, generateReports, history, latestRun, review, type RunRow } from '../leads/pipeline';
import { createBatch, cancelBatch, progress, runBatch, type AuditFn, type VerifyFn } from '../leads/queue';
import { loadRankingConfig, MIN_CONFIDENCE, rankCompany, type Ranking } from '../leads/ranking';
import { addExclusion, getCompany, listCompanies, mustGet, removeExclusion, updateCompany, type Company } from '../leads/repo';
import { loadServices } from '../leads/services';
import { cooldownOf, CooldownError, verifyCompany } from '../leads/verify';

export interface ApiOptions {
  dbFile?: string; auditsDir?: string; allowPrivate?: boolean; auditFn?: AuditFn; verifyFn?: VerifyFn; fetchImpl?: typeof fetch;
  uiOrigins?: string[]; politenessMs?: number; contactFile?: string; tavilyKey?: string;
}

export const CONTACT_STATES = [
  { id: 'sin-contactar', nombre: 'Sin contactar' }, { id: 'contactada', nombre: 'Contactada' }, { id: 'respondio', nombre: 'Respondió' }, { id: 'no-interesada', nombre: 'No interesada' },
];
const PHASE_LABEL: Record<string, string> = { discover: 'Descubrimiento del sitio', perf: 'Rendimiento', lighthouse: 'Lighthouse', seo: 'SEO', a11y: 'Accesibilidad', ui: 'Capturas', functional: 'Formularios y contacto', report: 'Informe técnico' };
const AUDIT_LABEL: Record<string, string> = { ejecutando: 'Auditando', completa: 'Completa', parcial: 'Parcial', bloqueada: 'Bloqueada', error: 'Falló', cancelada: 'Cancelada', interrumpida: 'Interrumpida' };
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.pdf': 'application/pdf', '.md': 'text/markdown; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8' };

class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }
const bad = (msg: string, status = 400) => new HttpError(status, msg);

const readJsonFile = (p: string) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };

export function potentialLabel(r: Ranking): { score: number | null; label: string; confidence: number; orientative: boolean } {
  const orient = r.confidence < MIN_CONFIDENCE;
  const label = r.score == null ? 'Sin datos' : r.score >= 70 ? 'Alto' : r.score >= 40 ? 'Medio' : 'Bajo';
  return { score: r.score, label, confidence: r.confidence, orientative: orient };
}

export function createApi(o: ApiOptions = {}) {
  const db: Db = openDb(o.dbFile);
  const auditsDir = o.auditsDir ?? process.env.ATAJOLAB_AUDITS ?? 'data/audits';
  const rankCfg = loadRankingConfig(), catalog = loadServices();
  const contact = () => loadContact(o.contactFile);
  const allowPrivate = !!o.allowPrivate;
  const queue: { id: string; force: boolean }[] = [];
  let running: { id: string; force: boolean } | null = null;
  let lastError: string | null = null;

  // ---------------- cola en proceso (secuencial: un navegador a la vez) ----------------
  function pump() {
    if (running) return;
    const next = queue.shift();
    if (!next) return;
    running = next;
    runBatch(db, next.id, { auditsDir, allowPrivate, auditFn: o.auditFn, maxAgeDays: next.force ? 0 : 30, maxPerDomainPerDay: 5, sleep: async () => undefined })
      .catch((e) => { lastError = (e as Error).message; })
      .finally(() => { running = null; pump(); });
  }

  // ---------------- vistas ----------------
  function lastRunAny(companyId: string): RunRow | null {
    const r = db.prepare('SELECT * FROM audit_runs WHERE company_id = ? ORDER BY started_at DESC, id DESC LIMIT 1').get(companyId) as any;
    return r ? history(db, companyId)[0] ?? null : null;
  }
  function auditState(c: Company) {
    const run = lastRunAny(c.id);
    const queued = (db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE company_id = ? AND stage = 'audit' AND status = 'pendiente'").get(c.id) as { n: number }).n > 0;
    if (run?.status === 'ejecutando') {
      const pr = readJsonFile(path.join(run.outDir, 'progress.json'));
      return { status: 'ejecutando', label: `Auditando${pr?.current ? ' · ' + (PHASE_LABEL[pr.current] ?? pr.current) : ''}`, runId: run.id, level: run.level, at: run.startedAt, durationMs: null as number | null };
    }
    if (queued) return { status: 'en-cola', label: 'En cola', runId: run?.id ?? null, level: run?.level ?? null, at: run?.startedAt ?? null, durationMs: run?.durationMs ?? null };
    if (!run) return { status: 'sin-auditar', label: 'Sin auditar', runId: null, level: null, at: null, durationMs: null };
    return { status: run.status, label: AUDIT_LABEL[run.status] ?? run.status, runId: run.id, level: run.level, at: run.startedAt, durationMs: run.durationMs };
  }
  function ranking(c: Company) {
    const { summary, needs } = context(db, c, catalog);
    const r = rankCompany(c, summary, needs, rankCfg);
    return { r, summary, needs };
  }
  const VERIF_LABEL: Record<string, string> = { 'sin-verificar': 'Sin verificar', verificado: 'Verificado', 'sin-sitio': 'Sitio no informado', inaccesible: 'No responde', 'error-conexion': 'Error de conexión', 'sitio-inexistente': 'Sitio inexistente', 'respuesta-error': 'Responde con error', bloqueado: 'Bloqueo temporal', 'bloqueo-temporal': 'Bloqueo temporal', 'robots-no-permite': 'robots.txt prohíbe el rastreo', error: 'No se pudo verificar' };

  function listItem(c: Company) {
    const { r } = ranking(c);
    return {
      id: c.id, name: c.name, sector: c.sector, city: c.city, province: c.province, domain: c.domain, website: c.website, source: c.source,
      verification: { status: c.verificationStatus, label: VERIF_LABEL[c.verificationStatus] ?? c.verificationStatus, cooldown: cooldownOf(db, c.id) },
      siteConfidence: c.publicData?.siteConfidence ?? null,
      audit: auditState(c), potential: potentialLabel(r), contactStatus: c.contactStatus, excluded: c.excluded,
      hasReports: !!latestRun(db, c.id) && fs.existsSync(path.join(latestRun(db, c.id)!.outDir, 'commercial')),
    };
  }

  function shots(run: RunRow) {
    const dir = path.join(run.outDir, 'screenshots');
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((f) => /\.fold\.png$/.test(f) && /^home\./.test(f)).sort().map((f) => ({ label: /\.390\./.test(f) ? 'Celular' : 'Computadora', url: `/files/${run.id}/screenshots/${f}` }));
  }
  function reportFiles(run: RunRow) {
    const dir = path.join(run.outDir, 'commercial');
    if (!fs.existsSync(dir)) return null;
    const url = (rel: string) => `/files/${run.id}/commercial/${rel}`;
    const has = (n: string) => fs.existsSync(path.join(dir, n));
    const ev = fs.existsSync(path.join(dir, 'evidencias')) ? fs.readdirSync(path.join(dir, 'evidencias')).filter((f) => /\.(png|jpg)$/.test(f)).map((f) => ({ name: f, url: url('evidencias/' + f) })) : [];
    return {
      executive: { html: has('informe-ejecutivo.html') ? url('informe-ejecutivo.html') : null, pdf: has('informe-ejecutivo.pdf') ? url('informe-ejecutivo.pdf') : null },
      full: { html: has('informe-comercial.html') ? url('informe-comercial.html') : null, pdf: has('informe-comercial.pdf') ? url('informe-comercial.pdf') : null },
      plan: has('plan-de-mejoras.md') ? url('plan-de-mejoras.md') : null, technical: fs.existsSync(path.join(run.outDir, 'technical-audit.md')) ? `/files/${run.id}/technical-audit.md` : null, evidences: ev,
      draft: readJsonFile(path.join(dir, 'borrador-contacto.json')),
    };
  }
  function detail(c: Company) {
    const { r, summary, needs } = ranking(c);
    const run = latestRun(db, c.id), any = lastRunAny(c.id);
    const ver = db.prepare('SELECT result, at FROM verifications WHERE company_id = ? ORDER BY id DESC LIMIT 1').get(c.id) as { result: string; at: string } | undefined;
    const runs = history(db, c.id).map((h) => ({ id: h.id, level: h.level, status: h.status, label: AUDIT_LABEL[h.status] ?? h.status, startedAt: h.startedAt, durationMs: h.durationMs, requests: h.requests, proven: h.findingsProven, reviewed: h.reviewed, hasReports: fs.existsSync(path.join(h.outDir, 'commercial')), reports: reportFiles(h) }));
    const topIds = new Set(summary?.top.map((o) => o.id) ?? []);
    const opps = (summary?.all ?? []).map((o) => ({ ...o, isTop: topIds.has(o.id) }));
    const review_ = run ? readJsonFile(path.join(run.outDir, 'review.json')) ?? {} : {};
    return {
      company: { ...c, potentialServices: undefined },
      verification: ver ? { ...JSON.parse(ver.result), checkedAt: ver.at, label: VERIF_LABEL[c.verificationStatus] ?? c.verificationStatus, cooldown: cooldownOf(db, c.id) } : null,
      audit: auditState(c), latestRun: run ? { id: run.id, level: run.level, startedAt: run.startedAt, durationMs: run.durationMs, status: run.status, requests: run.requests, proven: run.findingsProven, reviewed: run.reviewed, platform: summary?.platform ?? null, lighthouseMobile: summary?.technical.lighthouseMobile ?? null } : (any ? { id: any.id, status: any.status } : null),
      potential: { ...potentialLabel(r), explain: r.explain, pending: r.pending, factors: r.factors, technical: r.technical },
      needs: needs.map((n) => ({ ...n, nombre: catalog.servicios.find((s) => s.id === n.serviceId)?.nombre ?? n.serviceId, descripcion: catalog.servicios.find((s) => s.id === n.serviceId)?.descripcion ?? '' })),
      problems: opps.filter((o) => o.kind === 'comprobado').map((o) => ({ ...o, review: review_[o.id]?.validation ?? null })),
      opportunities: opps.filter((o) => o.kind !== 'comprobado').map((o) => ({ ...o, review: review_[o.id]?.validation ?? null })),
      screenshots: run ? shots(run) : [], reports: run ? reportFiles(run) : null, history: runs,
      links: searchLinks(c.name, c.city), contactStates: CONTACT_STATES,
    };
  }

  // ---------------- importación de candidatos ----------------
  const rowsPreview = (rows: Record<string, unknown>[]): ImportPreview => previewImport(db, rows, { allowPrivate });
  function addRows(rows: Record<string, unknown>[], acceptPossible: boolean) {
    const prev = rowsPreview(rows);
    const res = applyImport(db, prev, { acceptPossible });
    return { counts: prev.counts, inserted: res.inserted.map((c) => ({ id: c.id, name: c.name, domain: c.domain })), skipped: res.skipped };
  }

  // ---------------- enrutamiento ----------------
  type Handler = (ctx: { body: any; params: string[]; query: URLSearchParams }) => Promise<unknown> | unknown;
  const routes: { method: string; re: RegExp; h: Handler }[] = [];
  const route = (method: string, pattern: string, h: Handler) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:[a-z]+/g, '([^/]+)') + '$'), h });

  route('GET', '/api/health', () => ({ ok: true, version: ENGINE_VERSION, running: running?.id ?? null }));
  route('GET', '/api/meta', () => ({
    version: ENGINE_VERSION, localities: localities().map((l) => ({ id: l.id, nombre: l.nombre, provincia: l.provincia, activa: l.activa })),
    sectors: SECTORS_FOR_DISCOVERY, providers: listProviders().map((p) => ({ id: p.id, name: p.name, description: p.description, ready: p.ready, sectors: p.sectors, requiresKey: p.requiresKey, configured: p.id === 'tavily' ? !!o.tavilyKey || tavilyConfigured() : true })), plannedSources: PLANNED_SOURCES, credits: creditsSummary(db),
    contactStates: CONTACT_STATES, levels: [{ id: 'rapida', nombre: 'Rápida (2–5 min)' }, { id: 'estandar', nombre: 'Estándar (10–20 min)' }], contact: contact(),
  }));
  route('POST', '/api/discover', async ({ body }) => {
    const { provider = 'tavily', locality, sector = '', limit, text = '', refresh = false } = body ?? {};
    if (!locality || (!sector && !String(text).trim())) throw bad('Falta la localidad y el rubro o un texto de búsqueda');
    if (provider === 'osm' && !SECTOR_FILTERS[sector]) throw bad(`El rubro «${sector}» no se busca en OpenStreetMap`);
    if (provider === 'tavily' && sector && !SECTOR_QUERIES[sector] && !String(text).trim()) throw bad(`El rubro «${sector}» necesita un texto de búsqueda`);
    let res;
    try { res = await discover(db, provider, { localityId: locality, sector, text: String(text), limit: limit ?? 300, refresh: !!refresh }, { fetchImpl: o.fetchImpl, contactEmail: contact().email, apiKey: o.tavilyKey }); }
    catch (e) { if (e instanceof CreditLimitError) throw bad(e.message, 429); throw e; }
    const prev = rowsPreview(candidatesToRows(res.candidates));
    return { provider: res.provider, locality: res.locality, fetchedAt: res.fetchedAt, cached: res.cached, stats: res.stats, notes: res.notes, credits: res.provider === 'tavily' ? creditsSummary(db) : null, spent: res.credits?.spent ?? 0,
      items: res.candidates.map((c, i) => ({ candidate: c, status: prev.items[i]?.status ?? 'nuevo', matches: prev.items[i]?.matches ?? [], warnings: prev.items[i]?.warnings ?? [] })) };
  });
  route('POST', '/api/settings', ({ body }) => {
    if (!body || !('tavilyMonthlyLimit' in body)) throw bad('Nada para guardar');
    try { setLimit(db, body.tavilyMonthlyLimit); } catch (e) { throw bad((e as Error).message); }
    return { credits: creditsSummary(db) };
  });
  route('POST', '/api/companies/add', ({ body }) => {
    if (!Array.isArray(body?.candidates) || !body.candidates.length) throw bad('No hay empresas seleccionadas');
    return addRows(candidatesToRows(body.candidates.slice(0, 500)), !!body.acceptPossible);
  });
  route('POST', '/api/import/csv', ({ body }) => {
    if (typeof body?.csv !== 'string' || !body.csv.trim()) throw bad('El archivo CSV está vacío');
    const rows = parseCsv(body.csv);
    if (!rows.length) throw bad('No se encontraron filas (la primera línea debe tener los nombres de las columnas)');
    const prev = rowsPreview(rows.slice(0, 2000));
    const view = { counts: prev.counts, total: prev.total, items: prev.items.map((i) => ({ line: i.line, status: i.status, name: i.company?.name ?? null, domain: i.company?.domain ?? null, errors: i.errors, warnings: i.warnings, matches: i.matches })) };
    if (!body.confirm) return { applied: false, ...view };
    const res = applyImport(db, prev, { acceptPossible: !!body.acceptPossible });
    return { applied: true, ...view, inserted: res.inserted.length, skipped: res.skipped };
  });
  route('POST', '/api/companies', ({ body }) => {
    if (!body?.name) throw bad('Falta el nombre de la empresa');
    return addRows([{ nombre: body.name, sector: body.sector, localidad: body.city, provincia: body.province, pais: body.country ?? 'Argentina', web: body.website, instagram: body.instagram, facebook: body.facebook, email: body.email, telefono: body.phone, fuente: 'alta manual', observaciones: body.notes }], !!body.acceptPossible);
  });
  route('GET', '/api/companies', ({ query }) => {
    const q = (query.get('q') ?? '').toLowerCase().trim(), sector = query.get('sector'), ver = query.get('verification'), aud = query.get('audit');
    let items = listCompanies(db, { includeExcluded: true }).map(listItem);
    if (q) items = items.filter((i) => `${i.name} ${i.domain ?? ''} ${i.city ?? ''}`.toLowerCase().includes(q));
    if (sector) items = items.filter((i) => i.sector === sector);
    if (ver) items = items.filter((i) => i.verification.status === ver);
    if (aud) items = items.filter((i) => i.audit.status === aud);
    items.sort((a, b) => (b.potential.orientative ? 0 : 1) - (a.potential.orientative ? 0 : 1) || (b.potential.score ?? -1) - (a.potential.score ?? -1) || a.name.localeCompare(b.name));
    return { items, total: items.length };
  });
  route('GET', '/api/companies/:id', ({ params }) => detail(mustGet(db, params[0])));
  route('PATCH', '/api/companies/:id', ({ params, body }) => {
    const c = mustGet(db, params[0]);
    const patch: Partial<Company> = {};
    for (const k of ['name', 'sector', 'city', 'province', 'notes'] as const) if (body && k in body) (patch as any)[k] = body[k] || null;
    if (body && 'siteConfirmed' in body) { const cur = c.publicData?.siteConfidence; patch.publicData = { ...c.publicData, siteConfidence: body.siteConfirmed ? 'confirmado' : cur === 'confirmado' ? 'plausible' : cur ?? 'dudoso' }; }
    if (body && 'contactStatus' in body) { if (!CONTACT_STATES.some((s) => s.id === body.contactStatus)) throw bad('Estado comercial inválido'); patch.contactStatus = body.contactStatus; }
    if (body && 'website' in body) {
      const w = normDomain(body.website, allowPrivate);
      if (body.website && !w) throw bad('Sitio web vacío');
      if (w && 'error' in w) throw bad(w.error);
      if (w && 'domain' in w) {
        const other = db.prepare('SELECT id, name FROM companies WHERE domain = ? AND id <> ?').get(w.domain, c.id) as { id: string; name: string } | undefined;
        if (other) throw bad(`Ese dominio ya pertenece a «${other.name}»`, 409);
        patch.domain = w.domain; patch.website = w.website; patch.verificationStatus = 'sin-verificar'; patch.suggestedClassification = null;
      } else { patch.domain = null; patch.website = null; patch.verificationStatus = 'sin-verificar'; }
    }
    return detail(updateCompany(db, c.id, patch));
  });
  route('POST', '/api/companies/:id/exclude', ({ params, body }) => {
    const c = mustGet(db, params[0]);
    if (body?.excluded === false) { if (c.domain) removeExclusion(db, c.domain); else updateCompany(db, c.id, { excluded: false, exclusionReason: null }); }
    else addExclusion(db, c.id, body?.reason ?? 'No contactar (marcado a mano)');
    return detail(mustGet(db, c.id));
  });
  route('POST', '/api/companies/:id/verify', async ({ params }) => {
    const c = mustGet(db, params[0]);
    const fn: VerifyFn = o.verifyFn ?? verifyCompany;
    let r: Awaited<ReturnType<VerifyFn>>;
    try { r = await fn(db, c.id, { allowPrivate, politenessMs: o.politenessMs }); } catch (e) { if (e instanceof CooldownError) throw bad(e.message, 409); throw e; }
    return { result: r.result, detail: detail(mustGet(db, c.id)) };
  });
  route('POST', '/api/audit', async ({ body }) => {
    const ids: string[] = body?.companyIds ?? [];
    if (!ids.length) throw bad('Elegir al menos una empresa');
    const level = body?.level ?? 'rapida';
    const ready: string[] = [], refused: { id: string; reason: string }[] = [];
    for (const ref of ids) {
      const c = mustGet(db, ref);
      if (!c.domain) { refused.push({ id: c.id, reason: 'no tiene sitio web informado' }); continue; }
      if (c.verificationStatus === 'sin-verificar') await (o.verifyFn ?? verifyCompany)(db, c.id, { allowPrivate, politenessMs: o.politenessMs });
      ready.push(c.id);
    }
    const auth = authorize(db, ready, level);
    refused.push(...auth.refused);
    if (!auth.ok.length) return { batchId: null, queued: 0, refused };
    const b = createBatch(db, { stage: 'audit', companyIds: auth.ok.map((c) => c.id), level, name: 'interfaz' });
    refused.push(...b.refused);
    queue.push({ id: b.batchId, force: !!body?.force });
    pump();
    return { batchId: b.batchId, queued: b.jobs.length, refused };
  });
  route('GET', '/api/jobs/current', () => {
    const b = (running ? { id: running.id } : db.prepare("SELECT id FROM batches WHERE stage = 'audit' ORDER BY created_at DESC LIMIT 1").get()) as { id: string } | undefined;
    if (!b) return { active: false, batch: null };
    const p = progress(db, b.id);
    const jobs = p.jobs.map((j) => {
      const run = j.runId ? (db.prepare('SELECT out_dir FROM audit_runs WHERE id = ?').get(j.runId) as { out_dir: string } | undefined) : undefined;
      const pr = run ? readJsonFile(path.join(run.out_dir, 'progress.json')) : null;
      return { id: j.id, companyId: j.companyId, company: j.company, level: j.level, status: j.status, attempts: j.attempts, note: j.note, error: j.error, runId: j.runId,
        progress: pr ? { current: pr.current, currentLabel: pr.current ? PHASE_LABEL[pr.current] ?? pr.current : null, planned: (pr.planned ?? []).map((ph: string) => ({ phase: ph, label: PHASE_LABEL[ph] ?? ph })), done: (pr.phases ?? []).map((x: any) => ({ phase: x.phase, status: x.status, ms: x.ms })) } : null };
    });
    return { active: !!running, lastError, batch: { id: b.id, status: p.status, total: p.total, finished: p.finished, counts: p.counts, jobs } };
  });
  route('POST', '/api/jobs/:id/cancel', ({ params }) => { cancelBatch(db, params[0]); return { ok: true }; });
  route('POST', '/api/companies/:id/review', ({ params, body }) => {
    review(db, params[0], { approve: body?.approve, discard: body?.discard, classification: body?.classification, note: body?.note });
    return detail(mustGet(db, params[0]));
  });
  route('POST', '/api/companies/:id/reports', async ({ params, body }) => {
    if (running) throw bad('Hay una auditoría en curso: esperar a que termine (se ejecuta un solo navegador a la vez).', 409);
    const c = mustGet(db, params[0]);
    const r = await generateReports(db, [c.id], { mode: body?.mode ?? 'both', pdf: body?.pdf ?? true, capture: !!body?.capture, allowUnreviewed: true, allowPrivate });
    if (r.refused.length) throw bad(r.refused[0].reason, 409);
    return detail(mustGet(db, c.id));
  });
  route('GET', '/api/reports', () => ({
    items: listCompanies(db, { includeExcluded: true }).map((c) => ({ c, run: latestRun(db, c.id) })).filter((x) => x.run && fs.existsSync(path.join(x.run.outDir, 'commercial')))
      .map(({ c, run }) => ({ id: c.id, name: c.name, domain: c.domain, runId: run!.id, level: run!.level, at: run!.startedAt, reports: reportFiles(run!) })),
  }));

  // ---------------- servidor ----------------
  function serveFile(runId: string, rel: string, res: http.ServerResponse) {
    const run = db.prepare('SELECT out_dir FROM audit_runs WHERE id = ?').get(runId) as { out_dir: string } | undefined;
    if (!run) throw bad('No encontrado', 404);
    const root = path.resolve(run.out_dir), file = path.resolve(root, decodeURIComponent(rel));
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw bad('No encontrado', 404);
    const ext = path.extname(file).toLowerCase();
    if (!MIME[ext]) throw bad('Tipo de archivo no permitido', 403);
    res.writeHead(200, { 'content-type': MIME[ext], 'x-content-type-options': 'nosniff', 'cache-control': 'no-store',
      ...(ext === '.html' ? { 'content-security-policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'self'" } : {}) });
    fs.createReadStream(file).pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    const send = (status: number, data: unknown) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(JSON.stringify(data)); };
    try {
      const port = (server.address() as { port: number } | null)?.port;
      const hostOk = [`127.0.0.1:${port}`, `localhost:${port}`].includes(String(req.headers.host ?? ''));
      if (!hostOk) throw bad('Host no permitido (la aplicación solo responde en localhost)', 403);
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
      const method = (req.method ?? 'GET').toUpperCase();
      if (method !== 'GET' && method !== 'HEAD') {
        const origin = req.headers.origin;
        const allowed = ['http://127.0.0.1:3200', 'http://localhost:3200', ...(o.uiOrigins ?? [])];
        if (origin && !allowed.includes(String(origin))) throw bad('Origen no permitido', 403);
        if (req.headers['x-atajolab'] !== '1') throw bad('Falta la cabecera de seguridad', 403);
      }
      const fm = url.pathname.match(/^\/files\/([^/]+)\/(.+)$/);
      if (fm && method === 'GET') return serveFile(fm[1], fm[2], res);
      let body: any = undefined;
      if (method === 'POST' || method === 'PATCH') {
        const chunks: Buffer[] = []; let size = 0;
        for await (const ch of req) { size += (ch as Buffer).length; if (size > 1_000_000) throw bad('Solicitud demasiado grande', 413); chunks.push(ch as Buffer); }
        const txt = Buffer.concat(chunks).toString('utf8');
        try { body = txt ? JSON.parse(txt) : {}; } catch { throw bad('JSON inválido'); }
      }
      for (const r of routes) {
        if (r.method !== method) continue;
        const m = url.pathname.match(r.re);
        if (m) return send(200, await r.h({ body, params: m.slice(1).map(decodeURIComponent), query: url.searchParams }));
      }
      throw bad('No encontrado', 404);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : /No existe la empresa/.test((e as Error).message) ? 404 : 500;
      if (!res.headersSent) send(status, { error: (e as Error).message });
      else res.end();
    }
  });

  return {
    server, db, auditsDir,
    isBusy: () => !!running,
    async idle() { while (running || queue.length) await new Promise((r) => setTimeout(r, 25)); },
    listen: (port = 3201) => new Promise<number>((res, rej) => { server.once('error', rej); server.listen(port, '127.0.0.1', () => res((server.address() as { port: number }).port)); }),
    close: () => new Promise<void>((res) => { server.close(() => { try { db.close(); } catch { /* ya cerrada */ } res(); }); server.closeAllConnections?.(); }),
    void: getCompany,
  };
}
