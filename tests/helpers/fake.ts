import fs from 'node:fs';
import path from 'node:path';
import { genericFindings } from '../../src/report/rules';
import { assembleFindings } from '../../src/report/index';

/** results.json sintético (sin navegador) para probar cola, historial, ranking e informes. `severe` = una mejora grave; `minor` = muchas menores. */
export function fakeResults(host: string, opt: { severe?: boolean; minor?: number; platform?: string } = {}) {
  const base = `https://${host}/`;
  const violations = Array.from({ length: opt.minor ?? 0 }, (_, i) => ({ id: `regla-${i}`, impact: 'moderate', help: 'h', helpUrl: 'u', nodes: 1, samples: [] as unknown[] }));
  const a11y = opt.minor ? { axeVersion: '4', pages: [{ url: base, viewports: { '1366': { axe: { violations }, custom: {} }, '390': { axe: { violations: [] }, custom: {} } }, overflow: {} }] } : null;
  const ev: any = {
    perf: { pages: [{ url: base, median: { cls: 0, lcpMs: 900, transferBytes: opt.severe ? 6_000_000 : 400_000, requests: 40, imageBytes: opt.severe ? 5_000_000 : 1, jsTransferBytes: 1, thirdPartyRequests: 1 }, runs: [{ resources: [], lcpElement: 'IMG' }], dom: { imagesTotal: 2, imagesNoDims: 0, imagesOversized: [], modernFormatShare: 1, textResourcesUncompressed: [] } }] },
    seo: { pages: [{ url: base, raw: { textLength: 900 }, rendered: { title: 'T', description: 'd', canonical: 'c', og: { 'og:title': 't', 'og:image': 'i' }, jsonLd: [{ type: 'x', valid: true }], headings: [{ level: 1, text: 'h' }], lang: 'es', viewport: 'w', textLength: 900, imgNoAlt: 0, robotsMeta: null }, urlSlugQuality: 'raíz' }], duplicates: { title: [] } },
    functional: { signals: [{ url: base, role: 'home', forms: [], contact: { tel: 1, mailto: 0, whatsapp: 0 }, ctaAboveFold: ['Contacto'], search: true, cart: true, booking: false, menu: false, hours: false, address: false, priceCount: 3 }] },
    discover: { baseUrl: base, pages: [{ url: base, consoleErrors: [], failedRequests: [] }], tls: { apex: {} }, redirects: {}, securityHeaders: { a: 'x', b: 'x', c: 'x', d: 'x' }, notFound: { status: 404 }, sitemap: { looksLikeXml: true, urlCount: 3 }, robots: { sitemapDirectives: ['x'] }, externalServices: [] },
    a11y,
    lighthouse: null, ui: null, root: '.',
  };
  const findings = assembleFindings(genericFindings(ev), [], host);
  const tech = opt.platform ? [{ name: opt.platform, confidence: 'Alta', evidence: ['x'] }] : [];
  return { meta: { site: base, generatedAt: '2026-12-02T00:00:00Z', level: 'rapida', sector: null, profile: null }, findings, performance: { playwright: ev.perf.pages.map((p: any) => ({ url: p.url, median: p.median })), lighthouse: [] },
    discovery: { pages: ev.discover.pages, technologies: tech }, positives: [], limitations: ['Auditoría externa y no intrusiva.'], signals: ev.functional.signals, summary: { findings: findings.length, comprobados: findings.filter((f) => f.kind === 'comprobado').length } };
}

/** Auditoría falsa: escribe un results.json en la carpeta de la corrida y devuelve un estado, sin abrir ningún navegador. */
export function fakeAudit(behaviour: (company: { domain: string | null; name: string }, n: number) => { status: 'completa' | 'parcial' | 'bloqueada' | 'error' | 'cancelada'; severe?: boolean; minor?: number; reason?: string; platform?: string }) {
  const calls: Record<string, number> = {};
  const order: string[] = [];
  const fn = async (a: { company: { domain: string | null; name: string }; outDir: string }) => {
    const k = a.company.name; calls[k] = (calls[k] ?? 0) + 1; order.push(k);
    const b = behaviour(a.company, calls[k]);
    if (b.status === 'completa' || b.status === 'parcial') fs.writeFileSync(path.join(a.outDir, 'results.json'), JSON.stringify(fakeResults(a.company.domain ?? 'x.test', b)));
    return { status: b.status, durationMs: 1000, requests: 10, reason: b.reason };
  };
  return Object.assign(fn, { calls, order });
}
