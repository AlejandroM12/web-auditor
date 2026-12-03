import fs from 'node:fs';
import path from 'node:path';
import type { Finding, Severity } from '../types';
import { platformOf, viabilityOf, type Viability } from './platform';
import { AREAS, PLAN_GROUPS, SOLUTIONS, describe, type Area, type PlanGroup, type Service } from './catalog';

const W: Record<Severity, number> = { 'Crítico': 5, 'Alto': 4, 'Medio': 3, 'Bajo': 2, 'Oportunidad de mejora': 1 };
const C = { Baja: 1, Media: 2, Alta: 3 } as const;
export type Priority = 'Alta' | 'Media' | 'Baja';
export type Review = 'automatica' | 'pendiente-revision' | 'aprobado' | 'descartado';

export interface Annotation { x: number; y: number; w: number; h: number; label: string }
export interface Capture { findingKey: string; url: string; file: string; width: number; annotations: Annotation[]; caption: string }

export interface Opportunity {
  id: string; key: string; title: string; problem: string; evidence: string[]; page: string; pageUrl: string;
  impact: string; solutionId: string; solution: string; technicalSolution: string; priority: Priority; confidence: Finding['confidence']; severity: Severity; kind: Finding['kind'];
  review: Review; reviewNote?: string; area: Area; complexity: Finding['complexity']; services: Service[]; technicalRef: string; capture?: Capture; viability: Viability;
}
export interface PlanItem { solutionId: string; title: string; text: string; findingIds: string[]; findingTitles: string[]; services: Service[]; effort: Finding['complexity']; priority: Priority }

export interface CommercialReport {
  schema: 'atajolab.commercial/1';
  meta: { company: string; domain: string; url: string; date: string; level: string; sector: string | null; profile: string | null; platform: string | null; draft: boolean; draftReason: string };
  summary: { headline: string; paragraphs: string[]; counts: { comprobados: number; alta: number; media: number; baja: number; porConfirmar: number; pendientesRevision: number; paginasRevisadas: number } };
  status: { areas: { area: Area; rating: 'Requiere atención' | 'Mejorable' | 'Sin hallazgos comprobados'; note: string; findingIds: string[] }[]; highlights: { label: string; value: string; note: string }[]; positives: string[] };
  opportunities: Opportunity[]; toConfirm: Opportunity[];
  plan: { groups: { name: PlanGroup; desc: string; items: PlanItem[] }[] };
  services: { service: Service; solutions: string[]; findingIds: string[] }[];
  visuals: { comparisons: { page: string; url: string; desktop?: string; mobile?: string }[]; annotated: Capture[]; proposals: { title: string; description: string; before?: string; after?: string }[] };
  comparison?: { previousDate: string; resolved: string[]; persisting: string[]; added: string[]; metrics: { label: string; before: string; after: string }[]; images: { page: string; before: string; after: string }[] };
  nextSteps: string[]; limitations: string[];
  assets: { src: string; dest: string }[];
}

export interface BuildOptions {
  results: any; rootDir: string;
  company?: string; review?: Record<string, { validation: Review; note?: string }>;
  captures?: Capture[]; proposals?: CommercialReport['visuals']['proposals'];
  prev?: { results: any; rootDir: string } | null; now?: Date;
}

const rel = (u: string, base: string) => u.replace(base.replace(/\/$/, ''), '') || '/';
const sec = (ms: number) => `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
const mb = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.round(b / 1024)} KB`);

export function priorityOf(f: Pick<Finding, 'severity' | 'confidence' | 'kind'>): Priority {
  if (f.severity === 'Oportunidad de mejora') return 'Baja';
  if (f.severity === 'Crítico' || (f.severity === 'Alto' && f.confidence !== 'Baja')) return f.kind === 'hipotesis' ? 'Media' : 'Alta';
  if (f.severity === 'Alto' || f.severity === 'Medio') return 'Media';
  return 'Baja';
}
const PRIO_W: Record<Priority, number> = { Alta: 3, Media: 2, Baja: 1 };

function groupOf(o: Opportunity): PlanGroup {
  if (o.key.startsWith('sector-')) return 'Nuevas funcionalidades';
  if (o.complexity === 'Alta') return 'Evolución a mediano plazo';
  if (o.kind === 'comprobado' && o.complexity === 'Baja') return 'Mejoras rápidas';
  if (o.area === 'Visibilidad en buscadores' || o.area === 'Contacto y consultas') return 'Oportunidades comerciales';
  if (o.area === 'Uso en celulares y diseño' || o.area === 'Accesibilidad') return 'Mejoras de experiencia de usuario';
  return 'Correcciones técnicas';
}

export function buildCommercialReport(opt: BuildOptions): CommercialReport {
  const r = opt.results;
  const base: string = r.meta.site;
  const domain = new URL(base).hostname.replace(/^www\./, '');
  const company = opt.company ?? domain;
  const date = (opt.now ?? new Date()).toISOString().slice(0, 10);
  const assets: CommercialReport['assets'] = [];
  const review = opt.review ?? {};

  // ---------- oportunidades (solo lo que no se descartó) ----------
  const platform = platformOf(r.discovery?.technologies ?? []);
  const all: Opportunity[] = [];
  const keys = new Set((r.findings as Finding[]).map((x) => x.key));
  const TWIN: Record<string, string> = { 'axe-image-alt': 'seo-alt', 'axe-document-title': 'seo-title-missing', 'axe-html-has-lang': 'seo-lang', 'axe-html-lang-valid': 'seo-lang', 'axe-page-has-heading-one': 'seo-h', 'axe-label': 'form-unlabelled' };
  for (const f of r.findings as Finding[]) {
    if (TWIN[f.key] && keys.has(TWIN[f.key])) continue; // mismo problema ya cubierto por otra regla
    const rv = review[f.id] ?? review[f.key];
    const state: Review = rv?.validation ?? (f.validation ?? (f.kind === 'comprobado' ? 'automatica' : 'pendiente-revision'));
    if (state === 'descartado') continue;
    const p = describe(f);
    const sol = SOLUTIONS[p.solutionId];
    all.push({
      id: f.id, key: f.key ?? f.id, title: p.title, problem: p.problem, evidence: [...(p.problem === f.description ? [] : [f.key?.startsWith('axe-') ? f.description.split(' Ejemplo:')[0] : f.description]), ...f.evidence.slice(0, 2).map((e) => `Registro técnico: ${e}`)],
      page: rel(f.url, base), pageUrl: f.url, impact: p.impact, solutionId: sol.id, solution: f.key?.startsWith('sector-') ? f.solution : `${sol.title}. ${sol.text.split('. ')[0].replace(/\.$/, '')}.`, technicalSolution: f.solution,
      priority: priorityOf(f), confidence: f.confidence, severity: f.severity, kind: f.kind, review: state, reviewNote: rv?.note, area: p.area, complexity: f.complexity,
      services: sol.services, technicalRef: `${f.id} · ${f.category}`, viability: viabilityOf(f.key ?? f.id, platform),
    });
  }
  const bySort = (a: Opportunity, b: Opportunity) => PRIO_W[b.priority] - PRIO_W[a.priority] || W[b.severity] - W[a.severity] || C[a.complexity] - C[b.complexity] || a.id.localeCompare(b.id);
  const opportunities = all.filter((o) => o.kind !== 'hipotesis').sort(bySort);
  const toConfirm = all.filter((o) => o.kind === 'hipotesis').sort(bySort);
  const proven = opportunities.filter((o) => o.kind === 'comprobado');

  // ---------- evidencias visuales ----------
  const ui = readJson(path.join(opt.rootDir, 'evidence/ui.json'));
  const shots: any[] = ui?.shots ?? [];
  const copy = (srcAbs: string, destName: string) => { assets.push({ src: srcAbs, dest: path.join('evidencias', destName) }); return `evidencias/${destName}`; };
  const pickShot = (url: string, mobile: boolean) => {
    const c = shots.filter((s) => s.url === url && s.kind === 'fold' && (mobile ? s.width <= 500 : s.width >= 1200));
    const s = mobile ? c.sort((a, b) => a.width - b.width)[0] : c.sort((a, b) => b.width - a.width)[0];
    return s ? copy(path.join(opt.rootDir, 'screenshots', s.file), s.file) : undefined;
  };
  const pageUrls = [...new Set([base, ...opportunities.slice(0, 6).map((o) => o.pageUrl)])].filter((u) => shots.some((s) => s.url === u)).slice(0, 3);
  const comparisons = pageUrls.map((u) => ({ page: rel(u, base), url: u, desktop: pickShot(u, false), mobile: pickShot(u, true) })).filter((c) => c.desktop || c.mobile);
  const annotated: Capture[] = [];
  for (const c of opt.captures ?? []) {
    const o = all.find((x) => x.key === c.findingKey);
    if (!o) continue;
    const file = copy(path.join(opt.rootDir, 'commercial-cache', c.file), c.file);
    const cap = { ...c, file };
    annotated.push(cap); o.capture = cap;
  }
  for (const o of all) if (!o.capture && o.key === 'responsive-viewport') { const m = pickShot(o.pageUrl, true); if (m && o.kind !== 'hipotesis') o.capture = { findingKey: o.key, url: o.pageUrl, file: m, width: 0, annotations: [], caption: `Captura de ${o.page}` }; }

  // ---------- estado general ----------
  const areas = AREAS.map((area) => {
    const items = proven.filter((o) => o.area === area);
    const worst = items.some((o) => o.priority === 'Alta') ? 'Requiere atención' : items.length ? 'Mejorable' : 'Sin hallazgos comprobados';
    const note = items.length ? `${plural(items.length, 'punto comprobado', 'puntos comprobados')}: ${items.slice(0, 2).map((o) => o.title.charAt(0).toLowerCase() + o.title.slice(1)).join('; ')}.` : 'No se comprobaron problemas en esta área con las revisiones automáticas de este nivel (no equivale a una garantía).';
    return { area, rating: worst as 'Requiere atención' | 'Mejorable' | 'Sin hallazgos comprobados', note, findingIds: items.map((o) => o.id) };
  });
  const pw: any[] = r.performance?.playwright ?? [];
  const home = pw[0]?.median;
  const lhm = (r.performance?.lighthouse ?? []).find((x: any) => x.mode === 'mobile');
  const highlights: { label: string; value: string; note: string }[] = [];
  if (lhm?.medianScores?.performance != null) highlights.push({ label: 'Velocidad en celular (Lighthouse)', value: `${lhm.medianScores.performance}/100`, note: 'Medición de laboratorio de Google; referencia: más de 90 es bueno.' });
  if (home?.lcpMs != null) highlights.push({ label: 'Tiempo hasta ver el contenido principal', value: sec(home.lcpMs), note: 'Medido en la página de inicio; lo recomendable es menos de 2,5 s (laboratorio, no visitas reales).' });
  if (home?.transferBytes != null) highlights.push({ label: 'Peso de la página de inicio', value: mb(home.transferBytes), note: `${home.requests} archivos descargados en la primera carga.` });
  if (home?.cls != null) highlights.push({ label: 'Estabilidad visual (CLS)', value: String(home.cls).replace('.', ','), note: 'Menos de 0,1 indica que el contenido no salta al cargar.' });
  const techs = (r.discovery?.technologies ?? []).filter((t: any) => t.confidence === 'Alta' && !/^Servidor web/.test(t.name)).slice(0, 4).map((t: any) => t.name);
  if (techs.length) highlights.push({ label: 'Tecnologías detectadas', value: techs.join(', '), note: 'Detectadas por evidencia pública del sitio.' });

  // ---------- resumen ----------
  const alta = proven.filter((o) => o.priority === 'Alta').length, media = proven.filter((o) => o.priority === 'Media').length, baja = proven.filter((o) => o.priority === 'Baja').length;
  const pending = [...opportunities, ...toConfirm].filter((o) => o.review === 'pendiente-revision').length;
  const top = proven.slice(0, 3);
  const paginas = r.discovery?.pages?.length ?? 0;
  const paragraphs = [
    `Revisamos de forma externa y sin intervenir el sitio de ${company} (${domain}): ${paginas} ${paginas === 1 ? 'página recorrida' : 'páginas recorridas'} y mediciones de velocidad, buscadores, uso en celulares, accesibilidad y canales de contacto.`,
    proven.length
      ? `Comprobamos ${plural(proven.length, 'punto de mejora', 'puntos de mejora')}${alta ? `, ${alta} de prioridad alta` : ''}${top.length ? `. Los más importantes: ${top.map((o) => `«${o.title}»`).join('; ')}` : ''}.`
      : 'Con las revisiones automáticas de este nivel no comprobamos problemas relevantes; igual detallamos oportunidades y puntos por confirmar.',
    toConfirm.length ? `Además hay ${plural(toConfirm.length, 'punto', 'puntos')} por confirmar con ustedes: ${toConfirm.length === 1 ? 'es una posible oportunidad que la herramienta no puede verificar sola' : 'son posibles oportunidades que la herramienta no puede verificar sola'}.` : '',
    'No estimamos pérdidas ni resultados económicos: cada punto explica qué observamos, cómo podría afectar a quien visita el sitio y qué solución proponemos.',
  ].filter(Boolean);

  // ---------- plan ----------
  const groups = PLAN_GROUPS.map((g) => ({ ...g, items: [] as PlanItem[] }));
  for (const o of [...opportunities, ...toConfirm]) {
    const g = groups.find((x) => x.name === groupOf(o))!;
    let it = g.items.find((i) => i.solutionId === o.solutionId);
    const sol = SOLUTIONS[o.solutionId];
    if (!it) { it = { solutionId: sol.id, title: sol.title, text: sol.text, findingIds: [], findingTitles: [], services: sol.services, effort: o.complexity, priority: o.priority }; g.items.push(it); }
    it.findingIds.push(o.id); it.findingTitles.push(o.title);
    if (C[o.complexity] > C[it.effort]) it.effort = o.complexity;
    if (PRIO_W[o.priority] > PRIO_W[it.priority]) it.priority = o.priority;
  }
  for (const g of groups) g.items.sort((a, b) => PRIO_W[b.priority] - PRIO_W[a.priority]);

  // ---------- servicios respaldados por hallazgos ----------
  const svc = new Map<Service, { solutions: Set<string>; ids: Set<string> }>();
  for (const g of groups) for (const it of g.items) for (const s of it.services) {
    const e = svc.get(s) ?? { solutions: new Set(), ids: new Set() };
    e.solutions.add(it.title); it.findingIds.forEach((i) => e.ids.add(i)); svc.set(s, e);
  }
  const services = [...svc.entries()].map(([service, v]) => ({ service, solutions: [...v.solutions], findingIds: [...v.ids] })).sort((a, b) => b.findingIds.length - a.findingIds.length);

  // ---------- antes / después ----------
  let comparison: CommercialReport['comparison'];
  if (opt.prev) {
    const pr = opt.prev.results;
    const pk = new Set((pr.findings as Finding[]).filter((f) => f.kind === 'comprobado').map((f) => f.key ?? f.id));
    const nk = new Set(proven.map((o) => o.key));
    const title = (k: string) => proven.find((o) => o.key === k)?.title ?? (pr.findings as Finding[]).map((f) => ({ f, p: describe(f) })).find((x) => (x.f.key ?? x.f.id) === k)?.p.title ?? k;
    const pp = pr.performance?.playwright?.[0]?.median, plh = (pr.performance?.lighthouse ?? []).find((x: any) => x.mode === 'mobile');
    const metrics: { label: string; before: string; after: string }[] = [];
    if (pp?.lcpMs != null && home?.lcpMs != null) metrics.push({ label: 'Contenido principal visible (LCP)', before: sec(pp.lcpMs), after: sec(home.lcpMs) });
    if (pp?.transferBytes != null && home?.transferBytes != null) metrics.push({ label: 'Peso de la página de inicio', before: mb(pp.transferBytes), after: mb(home.transferBytes) });
    if (plh?.medianScores?.performance != null && lhm?.medianScores?.performance != null) metrics.push({ label: 'Velocidad en celular (Lighthouse)', before: `${plh.medianScores.performance}/100`, after: `${lhm.medianScores.performance}/100` });
    const images: { page: string; before: string; after: string }[] = [];
    const pui = readJson(path.join(opt.prev.rootDir, 'evidence/ui.json'));
    for (const s of (pui?.shots ?? []).filter((x: any) => x.kind === 'fold')) {
      if (images.length >= 4) break;
      if (!shots.some((x) => x.file === s.file)) continue;
      images.push({ page: rel(s.url, base), before: copy(path.join(opt.prev.rootDir, 'screenshots', s.file), `antes-${s.file}`), after: copy(path.join(opt.rootDir, 'screenshots', s.file), `despues-${s.file}`) });
    }
    comparison = { previousDate: (pr.meta?.generatedAt ?? '').slice(0, 10), resolved: [...pk].filter((k) => !nk.has(k)).map(title), persisting: [...pk].filter((k) => nk.has(k)).map(title), added: [...nk].filter((k) => !pk.has(k)).map(title), metrics, images };
  }

  const draft = !(opportunities.length + toConfirm.length > 0 && [...opportunities, ...toConfirm].every((o) => o.review === 'aprobado'));
  return {
    schema: 'atajolab.commercial/1',
    meta: { company, domain, url: base, date, level: r.meta.level, sector: r.meta.sector ?? null, profile: r.meta.profile ?? null, platform: platform?.name ?? null, draft, draftReason: draft ? `${plural([...opportunities, ...toConfirm].filter((o) => o.review !== 'aprobado').length, 'punto sin aprobación', 'puntos sin aprobación')} de AtajoLab${pending ? ` (${pending} pendientes de revisión humana)` : ''}; no enviar al cliente hasta aprobarlos.` : 'Todos los puntos fueron revisados y aprobados.' },
    summary: { headline: proven.length ? `${proven.length} oportunidades de mejora comprobadas en ${domain}` : `Revisión de ${domain}`, paragraphs, counts: { comprobados: proven.length, alta, media, baja, porConfirmar: toConfirm.length, pendientesRevision: pending, paginasRevisadas: paginas } },
    status: { areas, highlights, positives: r.positives ?? [] },
    opportunities, toConfirm, plan: { groups }, services,
    visuals: { comparisons, annotated, proposals: opt.proposals ?? [] }, comparison,
    nextSteps: [
      'Revisar este informe juntos en una reunión corta (30 minutos) y marcar qué puntos interesan.',
      toConfirm.length ? 'Confirmar con ustedes los puntos «por confirmar»: son los que la herramienta no puede comprobar desde afuera.' : 'Confirmar con ustedes que los puntos detectados se corresponden con la realidad del negocio.',
      'Empezar por las mejoras rápidas y las de prioridad alta, que son las de mayor relación entre esfuerzo y beneficio probable.',
      'AtajoLab prepara una propuesta con alcance, plazos y presupuesto para lo que elijan; sin compromiso.',
    ],
    limitations: [
      ...(r.limitations ?? []),
      'Este informe no estima pérdidas, aumentos de ventas ni porcentajes de conversión: esos datos requieren información real del negocio (visitas, consultas, ventas).',
      'Las mediciones de velocidad son de laboratorio (un equipo y una red concretos) y pueden variar; los valores de visitantes reales pueden diferir.',
    ],
    assets,
  };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
function readJson(p: string): any { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }
