import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeConfig } from '../../src/config';
import { runAudit } from '../../src/runner';
import { buildReport } from '../../src/report/index';
import { generateCommercial } from '../../src/commercial/index';
import { serveFixture } from '../helpers/server';

/**
 * Validación multisectorial con fixtures locales: cada sitio tiene defectos y virtudes diseñados a propósito.
 * Se comprueba que el motor genérico detecta lo que debe, NO inventa lo que no existe y no mezcla sectores.
 * Requiere Chromium (playwright). Se ejecuta en secuencia: un navegador a la vez.
 */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atajolab-fx-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const PHASES = ['discover', 'perf', 'lighthouse', 'seo', 'a11y', 'functional', 'report'] as const;
const FORBIDDEN_REAL_ESTATE = /inmobil|propiedad(es)?\b|corredor|firestore|app check|zonaprop|argenprop|bluelytics|\bCIF\b|unsplash/i;
const BRANDS = { tienda: /Tienda Luna/, salud: /Centro Médico Aurora/, gastronomia: /El Fogón/ } as const;

interface Case { dir: keyof typeof BRANDS; must: string[]; mustNot: string[]; signals?: (s: any[]) => void }
const CASES: Case[] = [
  {
    dir: 'tienda',
    must: ['seo-desc-missing', 'seo-canon', 'seo-ld', 'seo-og', 'seo-alt', 'form-unlabelled', 'responsive-overflow'],
    mustNot: ['no-contact', 'responsive-viewport', 'seo-sitemap', 'seo-title-missing', 'seo-lang', 'a11y-zoom', 'form-insecure'],
    signals: (s) => { assert.ok(s.some((x) => x.search), 'buscador detectado'); assert.ok(s.some((x) => x.cart), 'carrito detectado'); assert.ok(s.some((x) => x.contact.whatsapp > 0), 'WhatsApp detectado'); },
  },
  {
    dir: 'salud',
    must: ['responsive-viewport', 'seo-lang', 'seo-dup', 'console', 'failed-resources', 'seo-sitemap'],
    mustNot: ['no-contact', 'form-unlabelled', 'a11y-zoom', 'seo-title-missing', 'form-insecure'],
    signals: (s) => { assert.ok(s.some((x) => x.booking), 'turnos detectados'); assert.ok(s.some((x) => x.contact.tel > 0), 'teléfono detectado'); assert.ok(s.some((x) => x.hours), 'horarios detectados'); },
  },
  {
    dir: 'gastronomia',
    must: ['a11y-zoom', 'responsive-overflow', 'seo-h', 'seo-sitemap'],
    mustNot: ['no-contact', 'responsive-viewport', 'seo-title-missing', 'form-unlabelled', 'seo-lang'],
    signals: (s) => { assert.ok(s.some((x) => x.contact.whatsapp > 0), 'WhatsApp detectado'); assert.ok(s.some((x) => x.address), 'dirección detectada'); },
  },
];

const outputs: Record<string, string> = {};

for (const c of CASES) {
  test(`sector ${c.dir}: detecta lo diseñado, no inventa y respeta los límites del nivel rápido`, async () => {
    const fx = await serveFixture(path.join('fixtures', c.dir));
    try {
      const out = path.join(tmp, c.dir);
      const cfg = makeConfig(fx.origin + '/', { level: 'rapida', allowPrivate: true, out, delay: 100, slug: c.dir });
      cfg.limits = { ...cfg.limits, phasePages: 4, observeMs: 500, crawlPages: c.dir === 'tienda' ? 8 : cfg.limits.crawlPages };
      cfg.maxCrawlPages = cfg.limits.crawlPages;
      const rec = await runAudit(cfg, [...PHASES]);
      assert.equal(rec.status, 'completa', rec.reason);
      assert.ok(cfg.budget.requests <= cfg.limits.maxRequests, 'respeta el tope de solicitudes');
      assert.ok(rec.phases.every((p) => p.status === 'ok'), JSON.stringify(rec.phases.filter((p) => p.status !== 'ok')));
      const res = JSON.parse(fs.readFileSync(path.join(out, 'results.json'), 'utf8'));
      const keys: string[] = res.findings.map((f: any) => f.key);
      for (const k of c.must) assert.ok(keys.includes(k), `${c.dir}: debería detectar «${k}». Detectados: ${keys.join(', ')}`);
      for (const k of c.mustNot) assert.ok(!keys.includes(k), `${c.dir}: NO debería afirmar «${k}»`);
      c.signals?.(res.signals);
      assert.ok(res.discovery.pages.length <= cfg.limits.crawlPages, 'páginas rastreadas dentro del límite');
      assert.equal(res.meta.profile, null, 'sin perfil: motor base');
      for (const f of res.findings) {
        assert.ok(f.evidence.length && f.steps.length, `${f.key} sin evidencia o pasos`);
        assert.ok(['automatica', 'pendiente-revision'].includes(f.validation));
        if (f.kind !== 'comprobado') assert.equal(f.validation, 'pendiente-revision');
      }
      const com = await generateCommercial(out, { company: c.dir, capture: false, sender: "[Tu nombre]", pdf: true });
      assert.ok(fs.existsSync(path.join(com.dir, 'informe-comercial.html')) && fs.existsSync(path.join(com.dir, 'informe-comercial.json')) && fs.existsSync(path.join(com.dir, 'borrador-contacto.md')));
      assert.ok(com.report.opportunities.length > 0);
      const pdfs = Object.entries(com.pages);
      const ejec = pdfs.find(([p]) => p.endsWith('informe-ejecutivo.pdf'));
      assert.ok(ejec && ejec[1] >= 2 && ejec[1] <= 3, `el informe ejecutivo debe tener 2–3 páginas impresas (tiene ${ejec?.[1]})`);
      assert.ok(fs.existsSync(path.join(com.dir, 'informe-ejecutivo.html')) && fs.existsSync(path.join(com.dir, 'informe-ejecutivo.json')));
      const comText = ['informe-comercial.html', 'informe-comercial.md', 'informe-comercial.json', 'borrador-contacto.md'].map((f) => fs.readFileSync(path.join(com.dir, f), 'utf8')).join('\n');
      assert.doesNotMatch(comText, /undefined|\[object Object\]|NaN/);
      const text = comText + ['executive-summary.md', 'technical-audit.md', 'seo-review.md', 'accessibility-review.md', 'functional-review.md', 'ui-ux-review.md', 'business-opportunities.md', 'improvement-backlog.md', 'report.html', 'results.json']
        .map((f) => fs.readFileSync(path.join(out, f), 'utf8')).join('\n');
      outputs[c.dir] = text;
      if (c.dir === 'tienda') {
        assert.ok(!fx.hits.includes('/carrito.html'), 'no se rastrea lo que robots.txt no permite');
        assert.ok(!fx.urls.some((u) => u.includes('order_cancellation')), 'no se visitan URL con parámetros de acción (p. ej. cancelar pedido)');
        assert.ok(res.discovery.robots.skippedUnsafe?.some((u: string) => u.includes('order_cancellation')), 'se registra lo omitido por inseguro');
        const trampas = ['/logout', '/cuenta/cerrar-sesion', '/carrito/agregar', '/pedido/5/cancelar', '/promo.html', '/ofertas.html', '/novedades.html', 'token=abc123', 'accion=confirmar', '/informe.html', '/mi-cuenta', '/wp-admin', '/dentro-de-form.html'];
        for (const t of trampas) assert.ok(!fx.urls.some((u) => u.includes(t)), `no se debe visitar ${t}`);
        assert.ok(res.discovery.robots.skippedUnsafe.length >= trampas.length - 2, 'se registran los enlaces descartados con su motivo');
        assert.ok(!fx.reqs.some((q) => q.method !== 'GET' && q.method !== 'HEAD'), 'el sitio nunca recibe una solicitud que no sea de lectura');
        assert.ok(rec.blockedWrites >= 1, 'el intento de escritura de la página (POST) se bloquea y se registra');
        assert.deepEqual(rec.notRun, [], 'perf y Lighthouse se ejecutaron con el bloqueo activo');
        assert.ok(['perf', 'lighthouse'].every((p) => rec.phases.find((x) => x.phase === p)?.status === 'ok'), 'rendimiento y Lighthouse corrieron bajo el guardia');
        assert.ok(res.limitations.some((l: string) => /solicitudes que no son de lectura/.test(l)), 'la limitación queda informada en el informe');
        assert.ok([...res.discovery.robots.skippedByRobots, ...(res.discovery.robots.skippedUnsafe ?? [])].some((u: string) => u.includes('/carrito.html')), 'se registra el carrito como omitido (por robots o por navegación insegura)');
        // reproducibilidad: regenerar el informe con la misma evidencia da los mismos ids
        const before = JSON.stringify(res.findings.map((f: any) => [f.key, f.id]));
        await buildReport(cfg);
        const after2 = JSON.parse(fs.readFileSync(path.join(out, 'results.json'), 'utf8'));
        assert.equal(JSON.stringify(after2.findings.map((f: any) => [f.key, f.id])), before);
      }
    } finally { await fx.close(); }
  });
}

test('ausencia de contaminación: ningún informe contiene contenido inmobiliario ni de otro sector', () => {
  for (const [dir, text] of Object.entries(outputs)) {
    assert.doesNotMatch(text, FORBIDDEN_REAL_ESTATE, `${dir} contiene texto inmobiliario`);
    for (const [other, re] of Object.entries(BRANDS)) {
      if (other !== dir) assert.doesNotMatch(text, re, `${dir} contiene datos de ${other}`);
    }
    assert.match(text, BRANDS[dir as keyof typeof BRANDS], `${dir} debería mencionar su propio sitio`);
  }
});

test('bloqueos: el motor se detiene ante 403, desafío anti-bot o robots restrictivo y no sigue', async () => {
  const casos: { nombre: string; override: (u: string) => { status: number; body: string; type?: string } | null; esperado: RegExp }[] = [
    { nombre: '403', override: (u) => (u === '/robots.txt' ? null : { status: 403, body: 'prohibido' }), esperado: /HTTP 403/ },
    { nombre: 'desafío', override: (u) => (u === '/robots.txt' ? null : { status: 200, body: '<html><head><title>Just a moment...</title></head></html>' }), esperado: /desafío anti-bot/ },
    { nombre: 'robots', override: (u) => (u === '/robots.txt' ? { status: 200, body: 'User-agent: *\nDisallow: /', type: 'text/plain' } : null), esperado: /robots\.txt no permite/ },
  ];
  for (const c of casos) {
    const fx = await serveFixture(path.join('fixtures', 'tienda'), c.override);
    try {
      const cfg = makeConfig(fx.origin + '/', { level: 'rapida', allowPrivate: true, out: path.join(tmp, 'bloq-' + c.nombre), delay: 50 });
      const rec = await runAudit(cfg, ['discover', 'seo', 'report']);
      assert.equal(rec.status, 'bloqueada', c.nombre);
      assert.match(rec.reason ?? '', c.esperado, c.nombre);
      assert.ok(rec.phases.filter((p) => p.phase !== 'discover').every((p) => p.status === 'omitida'), 'no continúa tras el bloqueo');
      assert.ok(fx.hits.filter((h) => !['/robots.txt', '/'].includes(h)).length === 0, `no pidió páginas extra: ${fx.hits.join(',')}`);
    } finally { await fx.close(); }
  }
});

test('seguridad: sin allowPrivate el motor rechaza auditar un servidor local', async () => {
  const fx = await serveFixture(path.join('fixtures', 'tienda'));
  try {
    const cfg = makeConfig(fx.origin + '/', { level: 'rapida', out: path.join(tmp, 'privado') });
    await assert.rejects(() => runAudit(cfg, ['discover']), /privado|no autorizado/i);
    assert.equal(fx.hits.length, 0, 'no se envió ninguna solicitud al destino privado');
  } finally { await fx.close(); }
});

test('límites: un tope de solicitudes mínimo deja la corrida como parcial y lo informa', async () => {
  const fx = await serveFixture(path.join('fixtures', 'tienda'));
  try {
    const cfg = makeConfig(fx.origin + '/', { level: 'rapida', allowPrivate: true, out: path.join(tmp, 'limite'), delay: 50 });
    cfg.limits = { ...cfg.limits, maxRequests: 8 };
    const rec = await runAudit(cfg, ['discover', 'report']);
    assert.ok(['parcial', 'error'].includes(rec.status), rec.status);
    assert.match(rec.reason ?? '', /tope de 8 solicitudes/);
  } finally { await fx.close(); }
});
