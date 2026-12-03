import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { genericFindings } from '../../src/report/rules';
import { assembleFindings } from '../../src/report/index';
import { sectorFindings } from '../../src/sectors';
import { buildCommercialReport, buildDraft, lintDraft, renderHtml, renderMarkdown, validateRewrite } from '../../src/commercial/index';
import { SERVICES, SOLUTIONS } from '../../src/commercial/catalog';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atajolab-com-'));

function evidence(host: string, extra: any = {}) {
  const base = `https://${host}/`;
  return {
    perf: { pages: [{ url: base, median: { cls: 0.3, lcpMs: 5200, transferBytes: 4_200_000, requests: 90, imageBytes: 3_000_000, jsTransferBytes: 600_000, thirdPartyRequests: 20 }, runs: [{ resources: [], lcpElement: 'IMG' }], dom: { imagesTotal: 12, imagesNoDims: 9, imagesOversized: [1, 2, 3], modernFormatShare: 0, textResourcesUncompressed: [] } }] },
    seo: { pages: [{ url: base, raw: { textLength: 0 }, rendered: { title: 'Igual', description: '', canonical: null, og: {}, jsonLd: [], headings: [], lang: '', viewport: null, textLength: 2000, imgNoAlt: 5, robotsMeta: null }, urlSlugQuality: 'raíz' }], duplicates: { title: [{ value: 'Igual', count: 3, urls: [base] }] } },
    functional: { signals: [{ url: base, role: 'home', forms: [{ fields: 3, unlabelled: 2, insecureAction: false }], contact: { tel: 0, mailto: 0, whatsapp: 0 }, ctaAboveFold: [], search: false, cart: false, booking: false, menu: false, hours: false, address: false, priceCount: 0 }] },
    discover: { baseUrl: base, pages: [{ url: base, consoleErrors: [], failedRequests: [] }], tls: { apex: {} }, redirects: {}, securityHeaders: { a: null, b: null, c: null, d: null }, notFound: { status: 404 }, sitemap: { looksLikeXml: false, status: 404, contentType: 'text/html', url: base + 'sitemap.xml', firstBytes: '' }, robots: { sitemapDirectives: [] }, externalServices: [], technologies: [{ name: 'WordPress', confidence: 'Alta', evidence: ['x'] }] },
    a11y: null, ui: null, lighthouse: null, root: tmp, ...extra,
  } as any;
}

function results(host: string, sector: string | null = null, extra: any = {}) {
  const ev = evidence(host, extra);
  const findings = assembleFindings(genericFindings(ev), sectorFindings(sector as any, ev.functional.signals, ev.discover.baseUrl), host);
  return { meta: { site: `https://${host}/`, generatedAt: '2026-12-02T00:00:00Z', level: 'rapida', sector, profile: null }, findings, performance: { playwright: ev.perf.pages.map((p: any) => ({ url: p.url, median: p.median })), lighthouse: [] }, discovery: { pages: ev.discover.pages, technologies: ev.discover.technologies }, positives: [], limitations: ['Auditoría externa y no intrusiva.'], signals: ev.functional.signals };
}

const mk = (host = 'ejemplo-a.com', sector: string | null = null, o: any = {}) => buildCommercialReport({ results: results(host, sector), rootDir: tmp, company: 'Empresa A', now: new Date('2026-12-02'), ...o });

test('informe comercial: cada oportunidad tiene todos los campos exigidos y es comprensible', () => {
  const r = mk();
  assert.ok(r.opportunities.length >= 8);
  for (const o of [...r.opportunities, ...r.toConfirm]) {
    for (const k of ['title', 'problem', 'page', 'impact', 'solution', 'priority', 'confidence', 'review'] as const) assert.ok(o[k], `${o.key} sin ${k}`);
    assert.ok(o.evidence.length >= 1, `${o.key} sin evidencia`);
    assert.doesNotMatch(o.title, /LCP|CLS|TBT|JSON-LD|canonical|viewport|axe|WCAG/i, `título técnico: ${o.title}`);
  }
});

test('informe comercial: no inventa pérdidas, conversiones ni mejoras de ventas', () => {
  const r = mk();
  const text = renderMarkdown(r) + renderHtml(r) + JSON.stringify(r);
  const m = text.match(/\$\s?\d{2,}|\bUSD\b|U\$S|pierd(e|es|en|a)\s+\d|\d+\s?%\s+(más|menos|de)\s+(ventas|conversi|clientes|abandono)|aumenta(r|rá)?\s+(las\s+)?ventas|duplic(a|ar)\s+(las\s+)?ventas|garantiz(amos|ado|o)b/i);
  assert.equal(m, null, m ? `coincidencia: ${text.slice(Math.max(0, m.index - 60), m.index + 60)}` : '');
  assert.match(renderMarkdown(r), /no estimamos pérdidas|no estima pérdidas/i);
});

test('plan de mejoras: cada solución enlaza hallazgos existentes y todos los hallazgos quedan cubiertos', () => {
  const r = mk('ejemplo-a.com', 'salud');
  const ids = new Set([...r.opportunities, ...r.toConfirm].map((o) => o.id));
  const planned = r.plan.groups.flatMap((g) => g.items.flatMap((i) => i.findingIds));
  assert.ok(planned.every((i) => ids.has(i)), 'enlace a hallazgo inexistente');
  assert.equal(new Set(planned).size, ids.size, 'hallazgos sin solución');
  for (const g of r.plan.groups) for (const i of g.items) { assert.ok(i.findingIds.length >= 1); assert.ok(SOLUTIONS[i.solutionId]); }
  const names = r.plan.groups.map((g) => g.name);
  assert.deepEqual(names, ['Mejoras rápidas', 'Correcciones técnicas', 'Mejoras de experiencia de usuario', 'Oportunidades comerciales', 'Nuevas funcionalidades', 'Evolución a mediano plazo']);
  assert.ok(r.plan.groups.find((g) => g.name === 'Nuevas funcionalidades')!.items.length > 0, 'las hipótesis de rubro van a nuevas funcionalidades');
  assert.ok(r.toConfirm.every((o) => o.review === 'pendiente-revision'));
});

test('servicios: solo se ofrecen los respaldados por hallazgos y existen en el catálogo', () => {
  const r = mk();
  assert.ok(r.services.length > 0);
  for (const s of r.services) { assert.ok((SERVICES as readonly string[]).includes(s.service)); assert.ok(s.findingIds.length >= 1); }
  const sinTurnos = mk('ejemplo-a.com', null);
  assert.ok(!sinTurnos.services.some((s) => s.service === 'Sistemas de turnos'), 'sin sector no se ofrecen turnos');
});

test('estado de revisión: descartados se excluyen, aprobados cambian el estado y el borrador depende de la aprobación', () => {
  const base = results('ejemplo-a.com');
  const first = base.findings[0];
  const r = buildCommercialReport({ results: base, rootDir: tmp, company: 'A', review: { [first.id]: { validation: 'descartado' } } });
  assert.ok(![...r.opportunities, ...r.toConfirm].some((o) => o.id === first.id));
  const all = Object.fromEntries(base.findings.map((f: any) => [f.id, { validation: 'aprobado' as const }]));
  const ok = buildCommercialReport({ results: base, rootDir: tmp, company: 'A', review: all });
  assert.equal(ok.meta.draft, false);
  assert.equal(mk().meta.draft, true);
});

test('HTML: autosuficiente, responsive, con estilos de impresión y sin recursos externos', () => {
  const html = renderHtml(mk());
  assert.match(html, /@media print/); assert.match(html, /@page/); assert.match(html, /name="viewport"/); assert.match(html, /@media\(max-width:640px\)/);
  assert.doesNotMatch(html, /<script/i); assert.doesNotMatch(html, /(src|href)=["']https?:/i); assert.doesNotMatch(html, /@import|url\(\s*["']?https?:/i);
  assert.match(html, /<svg[^>]*viewBox/);
  for (const s of ['Resumen ejecutivo', 'Estado general del sitio', 'Principales oportunidades', 'Problemas comprobados', 'Impacto potencial para el negocio', 'Soluciones recomendadas', 'Priorización de mejoras', 'Servicios que AtajoLab podría ofrecer', 'Próximos pasos', 'Limitaciones de esta revisión']) assert.match(html, new RegExp(s), s);
  assert.doesNotMatch(html, /undefined|\[object Object\]|NaN/);
});

test('aislamiento: cada informe contiene solo datos de su empresa', () => {
  const a = mk('ejemplo-a.com'), b = buildCommercialReport({ results: results('ejemplo-b.com'), rootDir: tmp, company: 'Empresa B', now: new Date('2026-12-02') });
  const ta = renderHtml(a) + renderMarkdown(a) + JSON.stringify(a), tb = renderHtml(b) + renderMarkdown(b) + JSON.stringify(b);
  assert.doesNotMatch(ta, /ejemplo-b|Empresa B/); assert.doesNotMatch(tb, /ejemplo-a|Empresa A/);
  assert.doesNotMatch(ta + tb, /inmobil|propiedad|corredor|firestore/i);
});

test('borrador de contacto: breve, con AtajoLab, 1–2 hallazgos comprobados, sin alarmismo y sin envío', () => {
  const r = mk();
  const d = buildDraft(r);
  assert.equal(d.status, 'borrador'); assert.equal(d.sent, false); assert.equal(d.requiresApproval, true);
  assert.match(d.email!, /AtajoLab/); assert.ok(d.usedFindings.length >= 1 && d.usedFindings.length <= 2);
  assert.deepEqual(lintDraft(d.email! + d.short!), []);
  assert.ok(d.short!.length < 500);
  for (const id of d.usedFindings) { const o = r.opportunities.find((x) => x.id === id)!; assert.equal(o.kind, 'comprobado'); assert.notEqual(o.review, 'pendiente-revision'); assert.match(d.email!, new RegExp(o.title.slice(0, 20).replace(/[()?¿]/g, '.')));}
  assert.match(d.email!, /sin compromiso/i); assert.match(d.email!, /informe/i);
});

test('borrador de contacto: respeta la lista de exclusión y no inventa material', () => {
  const r = mk();
  assert.equal(buildDraft(r, { exclusions: [{ domain: 'ejemplo-a.com', motivo: 'pidió no ser contactado' }] }).status, 'bloqueado');
  const sinNada = buildCommercialReport({ results: { ...results('ejemplo-a.com'), findings: [] }, rootDir: tmp });
  assert.equal(buildDraft(sinNada).status, 'sin-material');
  assert.ok(lintDraft('¡Urgente! Estás perdiendo clientes, 30% más ventas').length > 0);
});

test('sectores: las hipótesis de rubro son pendientes de revisión y no aparecen sin sondeo', () => {
  const sig = results('x.com').signals;
  const s = sectorFindings('salud', sig, 'https://x.com/');
  assert.ok(s.length >= 2 && s.every((f) => f.kind === 'hipotesis' && f.validation === 'pendiente-revision'));
  assert.deepEqual(sectorFindings('salud', [], 'https://x.com/'), []);
  assert.deepEqual(sectorFindings(undefined, sig, 'https://x.com/'), []);
  assert.ok(!sectorFindings('gastronomia', sig, 'https://x.com/').some((f) => f.key === 'sector-no-booking'), 'cada rubro tiene sus propias expectativas');
});

test('antes y después: clasifica resueltos, persistentes y nuevos', () => {
  const prev = results('ejemplo-a.com');
  const cur = { ...prev, findings: prev.findings.filter((f: any) => f.key !== 'cls') };
  const r = buildCommercialReport({ results: cur, rootDir: tmp, company: 'A', prev: { results: prev, rootDir: tmp } });
  assert.ok(r.comparison!.resolved.length >= 1);
  assert.ok(r.comparison!.persisting.length >= 1);
  assert.match(renderHtml(r), /Antes y después/);
});

test('regresiones de la revisión visual: sin duplicados, sin lazy en capturas, tope de tarjetas y sin desborde móvil', () => {
  const base = results('ejemplo-a.com');
  const dupe = { ...base, findings: [...base.findings, { ...base.findings.find((f: any) => f.key === 'seo-alt'), key: 'axe-image-alt', id: 'A11Y-dup001', title: 'Imágenes sin texto alternativo (WCAG 1.1.1) — 1/1 páginas' }] };
  const r = buildCommercialReport({ results: dupe, rootDir: tmp, company: 'A' });
  assert.ok(!r.opportunities.some((o) => o.key === 'axe-image-alt'), 'mismo problema contado dos veces');
  const html = renderHtml(r);
  assert.doesNotMatch(html, /loading="lazy"/);
  assert.match(html, /overflow-wrap:anywhere/);
  const many = { ...base, findings: Array.from({ length: 20 }, (_, i) => ({ ...base.findings[0], id: `X-${i}`, key: `k${i}` })) };
  const h = renderHtml(buildCommercialReport({ results: many, rootDir: tmp, company: 'A' }));
  assert.equal((h.match(/class="card opp"/g) ?? []).length, 12);
  assert.match(h, /Otros puntos detectados \(8\)/);
  assert.doesNotMatch(r.summary.paragraphs.join(' '), /punto\(s\)/);
});

test('IA opcional: la reescritura no puede introducir cifras nuevas', () => {
  assert.equal(validateRewrite('La página pesa 4,2 MB.', 'La página pesa 4,2 MB, un poco pesada.').ok, true);
  const bad = validateRewrite('La página pesa 4,2 MB.', 'Perdés un 30 % de ventas con 4,2 MB.');
  assert.equal(bad.ok, false); assert.deepEqual(bad.extra, ['30']);
});

test('informe ejecutivo: hasta 3 oportunidades comprobadas, soluciones distintas, sin jerga y mismos resultados que el completo', async () => {
  const { buildExecutive, renderExecutiveHtml, renderExecutiveMarkdown, loadContact, pickExecutive } = await import('../../src/commercial/index');
  const r = mk();
  const contact = { nombre: 'AtajoLab', sitio: 'https://atajolab.dev', email: 'hola@atajolab.test', whatsapp: null, telefono: null, responsable: null };
  const e = buildExecutive(r, contact);
  assert.ok(e.items.length >= 1 && e.items.length <= 3);
  assert.equal(new Set(pickExecutive(r).map((o) => o.solutionId)).size, e.items.length, 'soluciones distintas');
  for (const it of e.items) { assert.ok(r.opportunities.some((o) => o.id === it.id && o.kind === 'comprobado'), 'solo hallazgos del mismo informe, comprobados'); assert.notEqual(it.priority, 'Baja'); }
  const html = renderExecutiveHtml(e), md = renderExecutiveMarkdown(e);
  assert.doesNotMatch(html.split('<body>')[1], /LCP|CLS|TBT|JSON-LD|canonical|viewport|WCAG|Lighthouse|axe\b|<script/i);
  assert.doesNotMatch(html, /(src|href)=["']https?:\/\/(?!atajolab)/i);
  assert.match(html, /@page/); assert.match(html, /hola@atajolab\.test/);
  assert.doesNotMatch(html + md, /undefined|\[object Object\]|NaN|null/);
  assert.match(md, /Oportunidades principales/);
  for (const s of ['Resumen', 'Estado general del sitio', 'Oportunidades principales', 'Cómo podemos ayudar', 'Conversemos', 'Limitaciones de esta revisión']) assert.match(html, new RegExp(s), s);
  assert.doesNotMatch(html.split('<body>')[1].replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' '), /\$\s?\d|\d\s?%/);
  // los datos de contacto nunca se inventan: sin configuración solo queda el sitio oficial
  const vacio = loadContact('no-existe.json');
  assert.equal(vacio.email, null); assert.equal(vacio.whatsapp, null);
  const h2 = renderExecutiveHtml(buildExecutive(r, vacio));
  assert.doesNotMatch(h2, /mailto:|WhatsApp:|Teléfono:/);
});

test('informe ejecutivo: sin hallazgos relevantes no inventa oportunidades', async () => {
  const { buildExecutive, renderExecutiveHtml } = await import('../../src/commercial/index');
  const r = buildCommercialReport({ results: { ...results('ejemplo-a.com'), findings: [] }, rootDir: tmp, company: 'A' });
  const e = buildExecutive(r, { nombre: 'AtajoLab', sitio: 'https://atajolab.dev', email: null, whatsapp: null, telefono: null, responsable: null });
  assert.equal(e.items.length, 0);
  assert.match(renderExecutiveHtml(e), /no comprobamos problemas relevantes|No hay oportunidades comprobadas/i);
});

test('viabilidad por plataforma: orientación honesta, nunca una promesa', async () => {
  const { viabilityOf, platformOf } = await import('../../src/commercial/platform');
  const tn = platformOf([{ name: 'Tiendanube / Nuvemshop', confidence: 'Alta' }]);
  assert.equal(tn?.name, 'Tiendanube');
  assert.equal(platformOf([{ name: 'Tiendanube / Nuvemshop', confidence: 'Media' }]), null, 'sin evidencia fuerte no se asume plataforma');
  assert.equal(viabilityOf('sec-headers', tn).via, 'plataforma');
  assert.equal(viabilityOf('failed-resources', tn).via, 'integracion');
  assert.equal(viabilityOf('seo-dup', tn).via, 'configuracion');
  assert.equal(viabilityOf('axe-color-contrast', tn).via, 'plantilla');
  assert.equal(viabilityOf('sector-no-booking', tn).via, 'desarrollo');
  assert.equal(viabilityOf('weight', null).via, 'por-confirmar');
  for (const k of ['weight', 'sec-headers', 'seo-dup', 'axe-label', 'sector-no-cart', 'desconocida']) assert.match(viabilityOf(k, tn).note, /por confirmar/i, k);
  const r = buildCommercialReport({ results: { ...results('ejemplo-a.com'), discovery: { pages: [], technologies: [{ name: 'Tiendanube / Nuvemshop', confidence: 'Alta', evidence: ['x'] }] } }, rootDir: tmp, company: 'A' });
  assert.equal(r.meta.platform, 'Tiendanube');
  assert.ok(r.opportunities.every((o) => o.viability && o.viability.label));
  assert.match(renderHtml(r), /Qué se puede resolver y cómo/);
});
