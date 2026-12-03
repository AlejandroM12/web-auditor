import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { createApi } from '../../src/server/api';
import { serveFixture } from '../helpers/server';

/**
 * Prueba de la aplicación completa: interfaz Next.js (producción) + motor local + auditoría REAL sobre un fixture local.
 * Requiere haber compilado la interfaz (pnpm app:build). Usa los puertos 3210 (interfaz) y 3211 (motor) y compila en ui/.next-e2e: no toca la aplicación en uso (3200/3201).
 */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atajolab-ui-'));
const SHOTS = process.env.UI_SHOTS ?? path.join('reports', '_fx', 'app-capturas');
fs.mkdirSync(SHOTS, { recursive: true });
let api: ReturnType<typeof createApi>, next: ChildProcess, browser: Browser, fxA: Awaited<ReturnType<typeof serveFixture>>, fxB: Awaited<ReturnType<typeof serveFixture>>;
const UI = 'http://127.0.0.1:3210';

const osmBody = (a: string, b: string) => ({ elements: [
  { type: 'node', id: 101, tags: { name: 'Hotel Aurora (ficticio)', tourism: 'hotel', website: a, phone: '+54 370 4001001', 'addr:street': 'Av. Ficticia', 'addr:housenumber': '123' } },
  { type: 'node', id: 102, tags: { name: 'Hotel del Río (ficticio)', tourism: 'hotel', website: b } },
  { type: 'node', id: 103, tags: { name: 'Hostal Sin Sitio (ficticio)', tourism: 'hostel', 'contact:instagram': 'hostalsinsitio' } },
] });

const portFree = (p: number) => new Promise<boolean>((res) => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '127.0.0.1', () => s.close(() => res(true))); });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

before(async () => {
    assert.ok(await portFree(3210) && await portFree(3211), 'los puertos 3210 y 3211 deben estar libres (cerrar la aplicación si está abierta)');
  fxA = await serveFixture('fixtures/tienda', undefined, 4121); fxB = await serveFixture('fixtures/salud', undefined, 4122);
  api = createApi({ dbFile: path.join(tmp, 'ui.db'), auditsDir: path.join(tmp, 'audits'), allowPrivate: true, politenessMs: 50, uiOrigins: [UI, 'http://localhost:3210'], tavilyKey: 'tvly-clave-de-prueba',
    fetchImpl: (async (url: string) => String(url).includes('tavily')
      ? new Response(JSON.stringify({ usage: { credits: 1 }, results: [{ title: 'Hotel Aurora | Formosa', url: 'http://hotelaurora-formosa.com/', content: 'Hotel en Formosa capital' }, { title: 'Hoteles en Formosa', url: 'https://www.booking.com/city/ar/formosa.html', content: 'portal' }, { title: 'Servicios', url: 'http://sitio-generico-prueba.com/', content: 'Atendemos en Formosa' }] }), { status: 200 })
      : new Response(JSON.stringify(osmBody(fxA.origin, fxB.origin)), { status: 200 })) as never });
  await api.listen(3211);
  const envNext = { ...process.env, ATAJOLAB_API_PORT: '3211', NEXT_DIST_DIR: '.next-e2e', NEXT_TELEMETRY_DISABLED: '1' };
  const nextBin = path.resolve('ui/node_modules/next/dist/bin/next');
  await new Promise<void>((res, rej) => spawn(process.execPath, [nextBin, 'build'], { cwd: 'ui', env: envNext, stdio: 'ignore' }).on('exit', (c) => (c === 0 ? res() : rej(new Error('falló la compilación de la interfaz de prueba')))));
  next = spawn(process.execPath, [path.resolve('ui/node_modules/next/dist/bin/next'), 'start', '-H', '127.0.0.1', '-p', '3210'], { cwd: 'ui', env: envNext, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(UI + '/api/health')).ok) break; } catch { /* aún no */ } await sleep(500); }
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); next?.kill(); await api?.close(); await fxA?.close(); await fxB?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const culprits = (p: Page) => p.evaluate(`[...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > document.documentElement.clientWidth + 1).slice(0, 4).map((e) => e.tagName + '.' + String(e.className).slice(0, 50)).join(' | ')`) as Promise<string>;
const overflow = (p: Page) => p.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth') as Promise<number>;

test('seguridad: la interfaz solo escucha en localhost y las escrituras exigen la cabecera del motor', async () => {
  const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address;
  if (lan) {
    const ok = await fetch(`http://${lan}:3210/api/health`, { signal: AbortSignal.timeout(3000) }).then(() => true).catch(() => false);
    assert.equal(ok, false, `no debe responder en ${lan}:3210`);
    const ok2 = await fetch(`http://${lan}:3211/api/health`, { signal: AbortSignal.timeout(3000) }).then(() => true).catch(() => false);
    assert.equal(ok2, false, `el motor no debe responder en ${lan}:3211`);
  }
  assert.equal((await fetch(UI + '/api/health')).status, 200, 'a través de la interfaz sí');
  assert.equal((await fetch(UI + '/api/companies', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"name":"x"}' })).status, 403, 'sin cabecera de seguridad no se escribe');
  assert.equal((await fetch(UI + '/api/companies', { method: 'POST', headers: { 'content-type': 'application/json', 'x-atajolab': '1', origin: 'http://evil.example.com' }, body: '{"name":"x"}' })).status, 403, 'origen ajeno');
});

test('flujo completo: buscar → agregar → verificar → auditar con progreso real → resultados → informes → borrador', { timeout: 600_000 }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'], baseURL: UI });
  const page = await ctx.newPage();
  page.on('dialog', (d) => void d.accept());
  const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message));

  // 1) Buscar empresas
  await page.goto('/buscar');
  await page.getByRole('heading', { name: 'Buscar empresas' }).waitFor();
  await page.getByLabel('Localidad').first().selectOption('formosa'); await page.getByLabel('Rubro').first().selectOption('hoteleria');
  // Tavily es la fuente principal: se prueba primero con respuestas simuladas
  assert.equal(await page.getByLabel('Fuente de búsqueda').inputValue(), 'tavily', 'Tavily es la fuente principal');
  await page.getByLabel('Texto libre (opcional)').fill('apart hotel');
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();
  await page.getByText('Hotel Aurora').first().waitFor();
  await page.getByText(/Créditos de búsqueda este mes \(registro local\)/).waitFor();
  await page.getByText('3 de 300').waitFor();
  await page.getByText(/Puede diferir del consumo real que informa Tavily/).waitFor();
  assert.equal(await page.getByText('Plausible', { exact: true }).count(), 1); assert.equal(await page.getByText('Dudoso', { exact: true }).count(), 1, 'se distinguen plausibles y dudosos');
  assert.equal(await page.getByText('booking.com').count(), 0, 'los portales no aparecen como sitios propios');
  await page.screenshot({ path: path.join(SHOTS, '1b-buscar-tavily.png'), fullPage: true });
  await page.getByLabel('Fuente de búsqueda').selectOption('osm'); await page.getByLabel('Texto libre (opcional)').fill('');
  assert.ok(await page.getByLabel('Fuente de búsqueda').locator('option[disabled]').count() >= 2, 'otras fuentes visibles pero deshabilitadas');
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();
  await page.getByText('Hotel Aurora (ficticio)').waitFor();
  assert.equal(await page.getByRole('row').count() >= 4, true);
  await page.getByText('No informado', { exact: false }).first().waitFor();
  await page.getByText('Sobre esta fuente').click();
  await page.getByText('NO significa que la empresa no tenga uno', { exact: false }).waitFor();
  await page.screenshot({ path: path.join(SHOTS, '1-buscar-desktop.png'), fullPage: true });
  assert.equal(await page.getByRole('checkbox', { name: /Elegir Hotel Aurora/ }).isChecked(), true, 'preselecciona las que informan sitio');
  await page.getByRole('checkbox', { name: /Elegir Hostal Sin Sitio/ }).check();
  await page.getByRole('button', { name: /Agregar seleccionadas/ }).click();
  await page.getByText(/Se agregaron 3 empresa/).waitFor();

  // 2) Empresas
  await page.goto('/empresas');
  await page.getByRole('link', { name: 'Hotel Aurora (ficticio)' }).waitFor();
  assert.equal(await page.getByRole('row').count(), 4, 'cabecera + 3 empresas');
  await page.getByLabel('Buscar por nombre, sitio o localidad').fill('aurora');
  await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 1);
  const row = page.getByRole('row', { name: /Hotel Aurora/ });
  await row.getByRole('button', { name: 'Verificar' }).click();
  await row.getByText('Verificado').first().waitFor({ timeout: 30_000 });
  await page.screenshot({ path: path.join(SHOTS, '2-empresas-desktop.png'), fullPage: true });

  // 3) Auditar con progreso real
  await row.getByRole('button', { name: 'Auditar', exact: true }).click();
  const panel = page.getByText(/Auditoría en curso/);
  await panel.waitFor({ timeout: 20_000 });
  const bar = page.getByRole('progressbar').first();
  await bar.waitFor({ timeout: 30_000 });
  const seen = new Set<string>();
  const deadline = Date.now() + 480_000;
  let shot = false;
  while (Date.now() < deadline) {
    const txt = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
    const rowTxt = (await page.locator('tbody').innerText()).replace(/\s+/g, ' ');
    for (const f of ['Descubrimiento del sitio', 'Rendimiento', 'Lighthouse', 'SEO', 'Accesibilidad', 'Capturas', 'Formularios y contacto']) if (new RegExp(`Auditando · ${f}`).test(txt)) seen.add(f);
    if (!shot && seen.size >= 2) { await page.screenshot({ path: path.join(SHOTS, '3-auditoria-en-progreso.png'), fullPage: true }); shot = true; }
    if (/Completa/.test(rowTxt) && !/Auditoría en curso/.test(txt)) break;
    await sleep(1500);
  }
  assert.ok(seen.size >= 3, `el progreso mostró fases reales distintas: ${[...seen].join(', ')}`);
  await page.locator('tbody').getByText('Completa').first().waitFor({ timeout: 60_000 });

  // 4) Detalle
  await page.getByRole('link', { name: 'Hotel Aurora (ficticio)' }).click();
  await page.getByRole('heading', { name: 'Hotel Aurora (ficticio)' }).waitFor();
  await page.getByRole('heading', { name: /Problemas comprobados/ }).waitFor();
  assert.ok(await page.locator('ul li').filter({ hasText: /Prioridad/ }).count() >= 3, 'lista de problemas comprobados');
  await page.getByRole('heading', { name: 'Soluciones que puedo ofrecer' }).waitFor();
  const img = page.getByRole('img', { name: /Captura del sitio/ }).first();
  await img.waitFor();
  assert.ok(await img.evaluate((e: HTMLImageElement) => e.complete && e.naturalWidth > 100), 'la captura se ve');
  await page.getByText('Qué falta confirmar', { exact: false }).first().waitFor();
  await page.screenshot({ path: path.join(SHOTS, '4-detalle-desktop.png'), fullPage: true });

  // estado comercial y notas
  await page.getByLabel('Estado').selectOption('contactada');
  await page.getByLabel('Notas').fill('Llamar el lunes (prueba)');
  await page.getByRole('button', { name: 'Guardar notas' }).click();
  await page.getByRole('button', { name: 'Guardar notas' }).waitFor({ state: 'visible' });

  // 5) Informes + PDF + borrador
  await page.getByRole('button', { name: 'Generar informes' }).click();
  await page.getByRole('link', { name: 'Informe ejecutivo en PDF' }).waitFor({ timeout: 120_000 });
  const hrefs: Record<string, string> = {};
  for (const l of ['Informe ejecutivo (2–3 páginas)', 'Informe ejecutivo en PDF', 'Informe completo', 'Informe completo en PDF', 'Plan de mejoras']) hrefs[l] = (await page.getByRole('link', { name: l, exact: true }).getAttribute('href'))!;
  for (const [l, h] of Object.entries(hrefs)) {
    const r = await fetch(UI + h); assert.equal(r.status, 200, l);
    if (/PDF/.test(l)) { assert.equal(r.headers.get('content-type'), 'application/pdf'); assert.equal(Buffer.from(await r.arrayBuffer()).subarray(0, 4).toString(), '%PDF'); }
    if (/ejecutivo \(/.test(l)) assert.match(await r.text(), /Hotel Aurora/);
  }
  await page.getByText('Borrador de contacto').first().waitFor();
  await page.getByRole('button', { name: 'Copiar' }).first().click();
  await page.getByText('¡Copiado!').waitFor();
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /AtajoLab/);
  await page.screenshot({ path: path.join(SHOTS, '5-informes-detalle-desktop.png'), fullPage: true });
  // abrir el informe ejecutivo en una pestaña y fotografiarlo
  const rep = await ctx.newPage(); await rep.goto(hrefs['Informe ejecutivo (2–3 páginas)']);
  await rep.screenshot({ path: path.join(SHOTS, '6-informe-ejecutivo-abierto.png'), fullPage: true }); await rep.close();

  // 6) Pantalla de informes
  await page.goto('/informes');
  await page.getByRole('link', { name: 'Hotel Aurora (ficticio)' }).waitFor();
  await page.getByRole('button', { name: /Copiar borrador/ }).first().click();
  await page.screenshot({ path: path.join(SHOTS, '7-informes-desktop.png'), fullPage: true });

  // 7) Resultados anteriores y datos persistentes tras recargar
  await page.goto('/empresas');
  await page.getByRole('link', { name: 'Hotel Aurora (ficticio)' }).waitFor();
  assert.ok((await page.locator('tbody').innerText()).includes('Completa'), 'el estado de la auditoría persiste');
  assert.deepEqual(errors, [], 'sin errores de JavaScript en la interfaz');

  // 8) Móvil: sin desbordes y legible
  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, baseURL: UI });
  const mp = await m.newPage();
  const id = (await (await fetch(UI + '/api/companies?q=aurora')).json()).items[0].id as string;
  for (const [name, url] of [['buscar', '/buscar'], ['empresas', '/empresas'], ['detalle', `/empresas/${id}`], ['informes', '/informes']] as const) {
    await mp.goto(url); await mp.waitForLoadState('networkidle');
    assert.ok((await overflow(mp)) <= 1, `${name}: sin desborde horizontal en móvil (${await overflow(mp)} px: ${await culprits(mp)})`);
    await mp.screenshot({ path: path.join(SHOTS, `m-${name}.png`), fullPage: true });
  }
  await m.close(); await ctx.close();
});
