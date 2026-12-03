import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { assertAuditableUrl, isPrivateIp, parseRobots, spend, checkDeadline } from '../../src/safety';
import { makeConfig } from '../../src/config';
import { LEVELS, parseLevel } from '../../src/levels';
import { classifyPage, pickPages } from '../../src/pages';
import { detectTech } from '../../src/tech';
import { genericFindings } from '../../src/report/rules';
import { assembleFindings, stableId } from '../../src/report/index';
import { loadProfile } from '../../src/profile';
import { urlShape } from '../../src/util';
import { AuditLimitError } from '../../src/types';

const sin = (o: any = {}) => ({ perf: null, lighthouse: null, seo: null, a11y: null, ui: null, functional: null, root: '.', ...o, discover: { baseUrl: 'https://ejemplo.com/', pages: [], tls: { apex: {} }, redirects: {}, securityHeaders: {}, notFound: { status: 404 }, sitemap: { looksLikeXml: true, urlCount: 3 }, robots: { sitemapDirectives: ['x'] }, externalServices: [], ...o.discover } }) as any;

test('seguridad: bloquea destinos privados, locales y esquemas no http', async () => {
  for (const u of ['http://localhost/', 'http://127.0.0.1/', 'http://10.0.0.5/', 'http://192.168.1.10/', 'http://172.16.0.1/', 'http://169.254.169.254/latest/meta-data/', 'http://[::1]/', 'http://intranet.local/', 'http://servidor.internal/']) {
    await assert.rejects(() => assertAuditableUrl(u), /no autorizado|privad|interno/i, u);
  }
  await assert.rejects(() => assertAuditableUrl('file:///etc/passwd'), /Protocolo/);
  await assert.rejects(() => assertAuditableUrl('ftp://ejemplo.com/'), /Protocolo/);
  await assert.rejects(() => assertAuditableUrl('https://user:pass@ejemplo.com/'), /credenciales/);
  await assert.rejects(() => assertAuditableUrl('no es una url'), /inválida/);
});

test('seguridad: allowPrivate solo se acepta de forma explícita', async () => {
  await assert.doesNotReject(() => assertAuditableUrl('http://127.0.0.1:3100/', true));
  assert.equal(makeConfig('http://127.0.0.1:3100/').allowPrivate, false);
});

test('seguridad: isPrivateIp reconoce rangos reservados y deja pasar IP públicas', () => {
  for (const ip of ['0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.1.1', '172.31.255.255', '192.168.0.1', '224.0.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) assert.equal(isPrivateIp(ip), true, ip);
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111']) assert.equal(isPrivateIp(ip), false, ip);
});

test('robots.txt: respeta Disallow/Allow y el patrón más específico', () => {
  const r = parseRobots('User-agent: *\nDisallow: /admin\nDisallow: /carrito.html\nAllow: /admin/publico\n');
  assert.equal(r.allowed('/'), true);
  assert.equal(r.allowed('/admin/panel'), false);
  assert.equal(r.allowed('/admin/publico/x'), true);
  assert.equal(r.allowed('/carrito.html'), false);
  assert.equal(parseRobots('User-agent: *\nDisallow: /').allowed('/'), false);
  assert.equal(parseRobots('').allowed('/cualquiera'), true);
  assert.equal(parseRobots('User-agent: otrobot\nDisallow: /').allowed('/'), true);
});

test('límites: el tope de solicitudes y de duración cortan la corrida', () => {
  const cfg = makeConfig('https://ejemplo.com/', { level: 'rapida' });
  assert.throws(() => spend(cfg, cfg.limits.maxRequests + 1), AuditLimitError);
  const c2 = makeConfig('https://ejemplo.com/', { level: 'rapida' });
  c2.deadline = Date.now() - 1;
  assert.throws(() => checkDeadline(c2), AuditLimitError);
  const ok = makeConfig('https://ejemplo.com/');
  assert.doesNotThrow(() => spend(ok, 5));
});

test('niveles: rápida < estándar < exhaustiva en cobertura y todas con concurrencia 1', () => {
  const { rapida, estandar, exhaustiva } = LEVELS;
  assert.ok(rapida.crawlPages < estandar.crawlPages && estandar.crawlPages < exhaustiva.crawlPages);
  assert.ok(rapida.runs < estandar.runs && estandar.runs < exhaustiva.runs);
  assert.ok(rapida.maxDurationMs < estandar.maxDurationMs && estandar.maxDurationMs < exhaustiva.maxDurationMs);
  assert.ok(rapida.maxRequests < estandar.maxRequests && estandar.maxRequests < exhaustiva.maxRequests);
  for (const l of Object.values(LEVELS)) assert.equal(l.concurrency, 1);
  assert.equal(parseLevel('rápida'), 'rapida');
  assert.throws(() => parseLevel('turbo'));
  assert.equal(makeConfig('https://ejemplo.com/', { level: 'exhaustiva', runs: 2 }).limits.runs, 2);
});

test('páginas: clasifica por rol sin conocer el sector y elige una muestra variada', () => {
  assert.equal(classifyPage('https://x.com/'), 'home');
  assert.equal(classifyPage('https://x.com/contacto'), 'contact');
  assert.equal(classifyPage('https://x.com/turnos'), 'booking');
  assert.equal(classifyPage('https://x.com/producto/remera-azul'), 'product');
  assert.equal(classifyPage('https://x.com/carta'), 'menu');
  assert.equal(classifyPage('https://x.com/terminos-y-condiciones'), 'legal');
  assert.equal(classifyPage('https://x.com/algo-raro'), 'other');
  const mk = (url: string, shape: string) => ({ url, finalUrl: url, status: 200, title: '', h1: [], shape, role: classifyPage(url), linkCount: 0, renderedTextLength: 0, consoleErrors: [], failedRequests: [] });
  const d: any = { pages: [mk('https://x.com/blog/a', '/blog/a'), mk('https://x.com/', '/'), mk('https://x.com/contacto', '/contacto'), mk('https://x.com/terminos', '/terminos')] };
  const pick = pickPages(d, 'https://x.com', 3);
  assert.deepEqual(pick, ['https://x.com/', 'https://x.com/contacto', 'https://x.com/blog/a']);
});

test('formas de URL: agrupa slugs descriptivos y ids', () => {
  assert.equal(urlShape('https://x.com/producto/remera-azul-lisa'), '/producto/:slug');
  assert.equal(urlShape('https://x.com/p/12345'), '/p/:id');
  assert.equal(urlShape('https://x.com/contacto'), '/contacto');
});

test('tecnologías: solo se afirma lo que tiene evidencia', () => {
  const none = detectTech({ html: '<html><body>hola</body></html>', headers: {}, hosts: [], scripts: [] });
  assert.deepEqual(none, []);
  const wp = detectTech({ html: '<link href="/wp-content/themes/x/style.css">', headers: { server: 'nginx' }, hosts: ['www.googletagmanager.com'], scripts: [] });
  assert.ok(wp.some((t) => t.name === 'WordPress' && t.evidence.length));
  assert.ok(wp.some((t) => t.name.startsWith('Google Analytics')));
  assert.ok(!wp.some((t) => /Firebase|Shopify|Tiendanube/.test(t.name)));
});

test('reglas: con evidencia vacía o impecable no se inventan hallazgos', () => {
  assert.deepEqual(genericFindings(sin()), []);
  const perfecto = sin({
    perf: { pages: [{ url: 'https://ejemplo.com/', median: { cls: 0, lcpMs: 900, transferBytes: 500_000, requests: 20, imageBytes: 100_000, jsTransferBytes: 100_000, thirdPartyRequests: 1 }, runs: [{ resources: [], lcpElement: 'H1' }], dom: { imagesTotal: 2, imagesNoDims: 0, imagesOversized: [], modernFormatShare: 1, textResourcesUncompressed: [] } }] },
    seo: { pages: [{ url: 'https://ejemplo.com/', raw: { textLength: 900 }, rendered: { title: 'T', description: 'D', canonical: 'https://ejemplo.com/', og: { 'og:title': 'T', 'og:image': 'i' }, jsonLd: [{ type: 'Organization', valid: true }], headings: [{ level: 1, text: 'H' }], lang: 'es', viewport: 'width=device-width,initial-scale=1', textLength: 900, imgNoAlt: 0, robotsMeta: null }, urlSlugQuality: 'raíz' }], duplicates: { title: [] } },
  });
  perfecto.discover.securityHeaders = { 'strict-transport-security': 'max-age=1', 'content-security-policy': 'x', 'x-content-type-options': 'nosniff', 'referrer-policy': 'x' };
  assert.deepEqual(genericFindings(perfecto).map((f) => f.key), []);
});

test('reglas: los textos genéricos no contienen contenido de ningún sitio ni sector concreto', () => {
  const malo = sin({
    discover: { notFound: { status: 200, sameShellAsHome: true, url: 'https://ejemplo.com/x' }, securityHeaders: { a: null, b: null, c: null, d: null }, sitemap: { looksLikeXml: false, status: 404, contentType: 'text/html', url: 'https://ejemplo.com/sitemap.xml', firstBytes: '' }, pages: [{ url: 'https://ejemplo.com/', consoleErrors: ['boom'], failedRequests: ['404 https://ejemplo.com/x.png'] }] },
    seo: { pages: [{ url: 'https://ejemplo.com/', raw: { textLength: 0 }, rendered: { title: '', description: '', canonical: null, og: {}, jsonLd: [], headings: [], lang: '', viewport: null, textLength: 2000, imgNoAlt: 5, robotsMeta: 'noindex' }, urlSlugQuality: 'ID opaco' }], duplicates: { title: [{ value: 'Igual', count: 4, urls: ['https://ejemplo.com/a'] }] } },
    functional: { signals: [{ url: 'https://ejemplo.com/', role: 'home', forms: [{ fields: 3, unlabelled: 2, insecureAction: true }], contact: { tel: 0, mailto: 0, whatsapp: 0 }, ctaAboveFold: [] }] },
  });
  const fs = genericFindings(malo);
  assert.ok(fs.length >= 10);
  const texto = JSON.stringify(fs);
  assert.doesNotMatch(texto, /inmobil|propiedad|corredor|firestore|app check|zonaprop|argenprop|bluelytics|\bCIF\b|unsplash/i);
  // Nada de cifras comerciales inventadas
  assert.doesNotMatch(texto, /\d+\s?%\s?(más|menos)\s+(ventas|conversi|clientes)|pierde\s+\d|\$\s?\d{3,}/i);
  for (const f of fs) { assert.ok(f.evidence.length > 0 && f.steps.length > 0, `${f.key} sin evidencia o pasos`); }
});

test('ids estables: no dependen del orden ni de otros hallazgos y distinguen sitios', () => {
  const ev = sin({ seo: { pages: [{ url: 'https://ejemplo.com/', raw: { textLength: 0 }, rendered: { title: '', description: '', canonical: null, og: {}, jsonLd: [], headings: [], lang: 'es', viewport: 'x', textLength: 0, imgNoAlt: 0 }, urlSlugQuality: 'raíz' }], duplicates: { title: [] } } });
  const a = assembleFindings(genericFindings(ev), [], 'ejemplo.com');
  const b = assembleFindings([...genericFindings(ev)].reverse(), [], 'ejemplo.com');
  assert.deepEqual(a.map((f) => [f.key, f.id]).sort(), b.map((f) => [f.key, f.id]).sort());
  assert.ok(a.every((f) => /^[A-Z0-9]+-[0-9a-f]{6}$/.test(f.id)));
  assert.notEqual(stableId('SEO', 'seo-dup', 'a.com'), stableId('SEO', 'seo-dup', 'b.com'));
  assert.equal(stableId('SEO', 'seo-dup', 'a.com'), stableId('SEO', 'seo-dup', 'a.com'));
  assert.equal(new Set(a.map((f) => f.id)).size, a.length);
});

test('reproducibilidad: las mismas evidencias producen exactamente los mismos hallazgos', () => {
  const ev = sin({ discover: { securityHeaders: { a: null, b: null, c: null, d: null }, notFound: { status: 200, sameShellAsHome: true, url: 'https://ejemplo.com/x' } } });
  assert.equal(JSON.stringify(genericFindings(ev)), JSON.stringify(genericFindings(ev)));
});

test('estado de validación: lo comprobado es automático y lo demás exige revisión humana', () => {
  const fs = assembleFindings([
    { key: 'a', category: 'SEO', kind: 'comprobado', title: 'a', url: 'u', description: '', severity: 'Bajo', evidence: [], steps: [], technicalImpact: '', businessImpact: '', solution: '', complexity: 'Baja', confidence: 'Alta' },
    { key: 'b', category: 'SEO', kind: 'hipotesis', title: 'b', url: 'u', description: '', severity: 'Bajo', evidence: [], steps: [], technicalImpact: '', businessImpact: '', solution: '', complexity: 'Baja', confidence: 'Baja' },
  ], [], 'x.com');
  assert.equal(fs.find((f) => f.key === 'a')!.validation, 'automatica');
  assert.equal(fs.find((f) => f.key === 'b')!.validation, 'pendiente-revision');
});

test('perfiles: un perfil de un sitio se niega a usarse en otro (sin mezclar conclusiones)', async () => {
  await assert.rejects(() => loadProfile('example', 'https://otro-sitio.com/'), /solo aplica a ejemplo-inmobiliaria\.example/);
  await assert.rejects(() => loadProfile('../../etc', 'https://x.com/'), /inválido/);
  assert.equal(await loadProfile(undefined, 'https://x.com/'), null);
  const p = await loadProfile('example', 'https://www.ejemplo-inmobiliaria.example/');
  assert.equal(p?.sector, 'inmobiliario');
});

test('regresión (auditorías reales): no se rastrean URL con parámetros de acción', async () => {
  const { isUnsafeCrawlUrl } = await import('../../src/tech');
  assert.equal(isUnsafeCrawlUrl('https://t.com/contacto/?order_cancellation_without_id=true'), true);
  assert.equal(isUnsafeCrawlUrl('https://t.com/cart?add_to_cart=12'), true);
  assert.equal(isUnsafeCrawlUrl('https://t.com/account?logout=1'), true);
  assert.equal(isUnsafeCrawlUrl('https://t.com/productos/?page=2'), false);
  assert.equal(isUnsafeCrawlUrl('https://t.com/contacto/'), false);
});

test('regresión (auditorías reales): el sitemap con www se cuenta completo y se normaliza al origen auditado', async () => {
  const { sitemapLocs } = await import('../../src/pages');
  const xml = '<urlset><url><loc>https://www.t.com/</loc></url><url><loc>https://www.t.com/a/</loc></url><url><loc>https://otro.com/x</loc></url></urlset>';
  const r = sitemapLocs(xml, new URL('https://t.com/'));
  assert.equal(r.total, 3);
  assert.deepEqual(r.sameSite, ['https://t.com/', 'https://t.com/a/']);
});

test('regresión (auditorías reales): errores de apps externas, CDN de la plataforma y paginación no generan falsos positivos', () => {
  const base = 'https://tienda.com/';
  const ev = sin({
    discover: {
      baseUrl: base,
      pages: [
        { url: base, consoleErrors: ['Failed to load resource: the server responded with a status of 403 ()', '[Wigy] Failed to load widgets script', 'requestStorageAccess: Permission denied.'], failedRequests: ['403 https://wigy.app/script.js?store=1', '404 https://cdn.nubysolutions.com/cfg.json'] },
      ],
      securityHeaders: { a: 'x', b: 'x', c: 'x', d: 'x' }, notFound: { status: 404 }, sitemap: { looksLikeXml: true, urlCount: 5 }, robots: { sitemapDirectives: ['x'] },
    },
    perf: { pages: [{ url: base, median: { cls: 0, lcpMs: 900, transferBytes: 500000, requests: 40, imageBytes: 1, jsTransferBytes: 1, thirdPartyRequests: 99 }, runs: [{ resources: [
      ...Array.from({ length: 30 }, (_, i) => ({ url: 'https://acdn-us.mitiendanube.com/i' + i + '.webp', sameOrigin: false, type: 'Image', status: 200 })),
      ...Array.from({ length: 3 }, (_, i) => ({ url: 'https://api.app.com/x' + i, sameOrigin: false, type: 'Fetch', status: 200 })),
    ], lcpElement: 'IMG' }], dom: { imagesTotal: 0, imagesNoDims: 0, imagesOversized: [], modernFormatShare: 1, textResourcesUncompressed: [] } }] },
    seo: { pages: [
      { url: base + 'productos/', raw: { textLength: 900 }, rendered: { title: 'Productos', description: 'd', canonical: 'c', og: { 'og:title': 't', 'og:image': 'i' }, jsonLd: [{ type: 'x', valid: true }], headings: [{ level: 1, text: 'h' }], lang: 'es', viewport: 'w', textLength: 900, imgNoAlt: 0, robotsMeta: null }, urlSlugQuality: 'corta' },
      { url: base + 'productos/page/2/', raw: { textLength: 900 }, rendered: { title: 'Productos', description: 'd', canonical: 'c', og: { 'og:title': 't', 'og:image': 'i' }, jsonLd: [{ type: 'x', valid: true }], headings: [{ level: 1, text: 'h' }], lang: 'es', viewport: 'w', textLength: 900, imgNoAlt: 0, robotsMeta: null }, urlSlugQuality: 'corta' },
    ], duplicates: { title: [{ value: 'Productos', count: 2, urls: [] }] } },
  });
  const fs = genericFindings(ev);
  const keys = fs.map((f) => f.key);
  assert.ok(!keys.includes('console'), 'los errores de carga de recursos no se cuentan dos veces');
  assert.ok(!keys.includes('seo-dup'), 'la paginación no es título duplicado');
  assert.ok(!keys.includes('third-party'), 'el CDN de la plataforma no cuenta como tercero');
  const failed = fs.find((f) => f.key === 'failed-resources')!;
  assert.equal(failed.severity, 'Bajo');
  assert.match(failed.title, /Servicios externos/);
});

test('navegación conservadora: solo se visita lo que es claramente de lectura', async () => {
  const { classifyUrl, classifyLink } = await import('../../src/navigation');
  const no = ['https://t.com/logout', 'https://t.com/cuenta/cerrar-sesion', 'https://t.com/carrito/agregar/12', 'https://t.com/pedido/5/cancelar', 'https://t.com/mi-cuenta/', 'https://t.com/wp-admin/',
    'https://t.com/x.html?token=abc', 'https://t.com/x.html?accion=confirmar', 'https://t.com/contacto/?order_cancellation_without_id=true', 'https://t.com/p?id=7', 'https://t.com/api/v1/items', 'https://t.com/checkout/', 'ftp://t.com/'];
  for (const u of no) assert.equal(classifyUrl(u).ok, false, u);
  const si = ['https://t.com/', 'https://t.com/contacto/', 'https://t.com/productos/', 'https://t.com/productos/?page=2', 'https://t.com/productos/page/2/', 'https://t.com/producto/remera-azul', 'https://t.com/es/?lang=en', 'https://t.com/cartera-de-cuero/'];
  for (const u of si) assert.equal(classifyUrl(u).ok, true, u);
  const base = { href: 'https://t.com/ofertas.html', label: 'Ver ofertas' };
  assert.equal(classifyLink(base).ok, true);
  assert.equal(classifyLink({ ...base, onclick: true }).ok, false);
  assert.equal(classifyLink({ ...base, dataMethod: 'post' }).ok, false);
  assert.equal(classifyLink({ ...base, download: true }).ok, false);
  assert.equal(classifyLink({ ...base, inForm: true }).ok, false);
  assert.equal(classifyLink({ ...base, role: 'button' }).ok, false);
  assert.equal(classifyLink({ ...base, rel: 'nofollow' }).ok, false);
  assert.equal(classifyLink({ ...base, label: 'Eliminar mi suscripción' }).ok, false, 'texto de acción en español');
  assert.equal(classifyLink({ ...base, label: 'Cancel order' }).ok, false, 'texto de acción en inglés');
  assert.equal(classifyLink({ ...base, label: 'Botón de arrepentimiento' }).ok, false);
});

test('solo lectura: solo GET, HEAD y OPTIONS; cualquier otro método se bloquea, también hacia terceros; destinos privados bloqueados', async () => {
  const { decideRequest } = await import('../../src/guard');
  for (const m of ['POST', 'PUT', 'PATCH', 'DELETE', 'post']) {
    assert.equal((await decideRequest({ method: m, url: 'https://sitio.com/api' }, false)).allow, false, m);
    assert.equal((await decideRequest({ method: m, url: 'https://www.google-analytics.com/collect' }, false)).reason, 'escritura', 'también hacia terceros');
  }
  for (const m of ['GET', 'HEAD', 'OPTIONS']) assert.equal((await decideRequest({ method: m, url: 'https://8.8.8.8/x' }, false)).allow, true, m);
  assert.equal((await decideRequest({ method: 'GET', url: 'http://169.254.169.254/latest/meta-data/' }, false)).reason, 'destino-privado');
  assert.equal((await decideRequest({ method: 'GET', url: 'http://127.0.0.1:3000/' }, false)).reason, 'destino-privado');
  assert.equal((await decideRequest({ method: 'GET', url: 'http://127.0.0.1:3000/' }, true)).allow, true, 'allowPrivate solo para fixtures');
  assert.equal((await decideRequest({ method: 'POST', url: 'http://127.0.0.1:3000/' }, true)).allow, false, 'con allowPrivate las escrituras siguen bloqueadas');
  assert.equal((await decideRequest({ method: 'GET', url: 'data:text/plain,hola' }, false)).allow, true);
  assert.equal((await decideRequest({ method: 'GET', url: 'ftp://x.com/a' }, false)).allow, false);
});

test('solo lectura: el guardia CDP decide cada solicitud pausada, cuenta lo visto y falla si no puede activarse', async () => {
  const { installCdpGuard } = await import('../../src/guard');
  const calls: { m: string; p: any }[] = []; let handler: (e: any) => void = () => undefined;
  const session = { send: async (m: string, p?: any) => { calls.push({ m, p }); }, on: (_e: string, h: (e: any) => void) => { handler = h; } };
  const cfg = { allowPrivate: false, budget: { requests: 0, writes: [] as string[] } };
  const g = await installCdpGuard(session, cfg);
  assert.equal(calls[0].m, 'Fetch.enable');
  handler({ requestId: 'a', request: { method: 'GET', url: 'https://8.8.8.8/p' } });
  handler({ requestId: 'b', request: { method: 'POST', url: 'https://8.8.8.8/api' } });
  handler({ requestId: 'c', request: { method: 'GET', url: 'http://10.0.0.5/' } });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(g.seen, 3); assert.equal(g.blocked, 2);
  assert.ok(calls.some((c) => c.m === 'Fetch.continueRequest' && c.p.requestId === 'a'));
  assert.ok(calls.some((c) => c.m === 'Fetch.failRequest' && c.p.requestId === 'b' && c.p.errorReason === 'BlockedByClient'));
  assert.ok(calls.some((c) => c.m === 'Fetch.failRequest' && c.p.requestId === 'c'));
  assert.equal(cfg.budget.writes.length, 2);
  await assert.rejects(() => installCdpGuard({ send: async () => { throw new Error('Fetch no disponible'); }, on: () => undefined }, cfg), /Fetch no disponible/);
});

test('solo lectura: una fase que no puede garantizarlo se omite, queda registrada como NO EJECUTADA y la corrida es parcial', async () => {
  const { runAudit } = await import('../../src/runner');
  const { makeConfig } = await import('../../src/config');
  const { PhaseNotRunError } = await import('../../src/types');
  const out = path.join(os.tmpdir(), 'atajolab-notrun-' + Date.now());
  const cfg = makeConfig('https://ejemplo.com/', { level: 'rapida', out });
  const rec = await runAudit(cfg, ['perf', 'lighthouse'], {}, { overrides: {
    perf: async () => { throw new PhaseNotRunError('el bloqueo de escrituras no llegó a ver ninguna solicitud'); },
    lighthouse: async () => undefined,
  } });
  assert.equal(rec.status, 'parcial');
  const perf = rec.phases.find((p) => p.phase === 'perf')!;
  assert.equal(perf.status, 'omitida'); assert.match(perf.error!, /NO EJECUTADA/);
  assert.deepEqual(rec.notRun.map((n) => n.phase), ['perf']);
  assert.equal(rec.phases.find((p) => p.phase === 'lighthouse')!.status, 'ok', 'las demás fases siguen');
  assert.match(rec.reason!, /no ejecutada/i);
});
