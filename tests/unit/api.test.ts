import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApi } from '../../src/server/api';
import { serveFixture } from '../helpers/server';
import { fakeAudit } from '../helpers/fake';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atajolab-api-'));
let api: ReturnType<typeof createApi>, base = '', fx: Awaited<ReturnType<typeof serveFixture>>;
let gate: (() => void) | null = null;
const audit = fakeAudit((c) => ({ status: 'completa', severe: true, minor: 2, platform: 'Tiendanube' }));
// auditoría que espera una señal (para probar «hay una auditoría en curso»)
const slow = async (a: any) => { await new Promise<void>((r) => { gate = r; }); return audit(a); };
let useSlow = false;

const call = async (method: string, p: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(base + p, { method, headers: { ...(method !== 'GET' ? { 'x-atajolab': '1', 'content-type': 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const ct = res.headers.get('content-type') ?? '';
  return { status: res.status, json: ct.includes('json') ? await res.json() : null, text: ct.includes('json') ? '' : await res.text(), headers: res.headers };
};
const osm = (website: string) => ({ elements: [
  { type: 'node', id: 11, tags: { name: 'Hotel Fixture (ficticio)', tourism: 'hotel', website, phone: '+54 370 4000011' } },
  { type: 'node', id: 12, tags: { name: 'Hostal Sin Sitio (ficticio)', tourism: 'hostel', 'contact:instagram': 'hostalsinsitio' } },
] });

before(async () => {
  fx = await serveFixture('fixtures/tienda');
  api = createApi({ dbFile: ':memory:', auditsDir: path.join(tmp, 'audits'), allowPrivate: true, politenessMs: 5, contactFile: path.join(tmp, 'contacto.json'),
    auditFn: ((a: any) => (useSlow ? slow(a) : audit(a))) as never, fetchImpl: (async () => new Response(JSON.stringify(osm(fx.origin)), { status: 200 })) as never });
  fs.writeFileSync(path.join(tmp, 'contacto.json'), JSON.stringify({ nombre: 'AtajoLab', sitio: 'https://atajolab.dev', email: 'hola@atajolab.test', whatsapp: null, telefono: null, responsable: null }));
  base = `http://127.0.0.1:${await api.listen(0)}`;
});
after(async () => { await api.close(); await fx.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('API: solo responde en localhost, exige cabecera y origen válidos para escribir, y limita el cuerpo', async () => {
  const port = new URL(base).port;
  // Host ajeno (DNS rebinding)
  const raw = await new Promise<number>((res) => { const r = http.request({ host: '127.0.0.1', port: Number(port), path: '/api/health', headers: { host: 'evil.example.com' } }, (x) => { x.resume(); res(x.statusCode ?? 0); }); r.end(); });
  assert.equal(raw, 403);
  assert.equal((await call('GET', '/api/health')).status, 200);
  const sinCab = await fetch(base + '/api/companies', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"name":"x"}' });
  assert.equal(sinCab.status, 403);
  assert.equal((await call('POST', '/api/companies', { name: 'x' }, { origin: 'http://evil.example.com' })).status, 403);
  assert.equal((await fetch(base + '/api/companies', { method: 'POST', headers: { 'x-atajolab': '1', origin: 'http://127.0.0.1:3200', 'content-type': 'application/json' }, body: '{"name":"Origen válido (ficticia)","sector":"salud"}' })).status, 200);
  const mal = await fetch(base + '/api/companies', { method: 'POST', headers: { 'x-atajolab': '1' }, body: '{no es json' });
  assert.equal(mal.status, 400);
  const grande = await fetch(base + '/api/companies', { method: 'POST', headers: { 'x-atajolab': '1' }, body: 'x'.repeat(1_100_000) });
  assert.equal(grande.status, 413);
  assert.equal((await call('GET', '/api/no-existe')).status, 404);
  assert.equal((await call('GET', '/api/companies/emp_inexistente')).status, 404);
});

test('API: metadatos, descubrimiento con vista previa de duplicados y alta de las elegidas', async () => {
  const meta = (await call('GET', '/api/meta')).json;
  assert.ok(meta.localities.find((l: any) => l.id === 'formosa' && l.activa)); assert.ok(meta.sectors.some((s: any) => s.id === 'hoteleria')); assert.ok(meta.providers.some((p: any) => p.id === 'osm'));
  assert.ok(meta.plannedSources.length >= 2); assert.equal(meta.contact.email, 'hola@atajolab.test');
  assert.equal((await call('POST', '/api/discover', { locality: 'formosa' })).status, 400, 'falta el rubro');
  assert.equal((await call('POST', '/api/discover', { locality: 'formosa', sector: 'comercio-electronico' })).status, 400, 'rubro sin mapa');
  const d = (await call('POST', '/api/discover', { provider: 'osm', locality: 'formosa', sector: 'hoteleria' })).json;
  assert.equal(d.items.length, 2); assert.equal(d.stats.withWebsite, 1); assert.ok(d.notes.length >= 2);
  assert.deepEqual(d.items.map((i: any) => i.status), ['nuevo', 'nuevo']);
  const add = await call('POST', '/api/companies/add', { candidates: d.items.map((i: any) => i.candidate) });
  assert.equal(add.json.inserted.length, 2);
  const again = (await call('POST', '/api/discover', { provider: 'osm', locality: 'formosa', sector: 'hoteleria' })).json;
  assert.equal(again.cached, true); assert.ok(again.items.some((i: any) => i.status === 'duplicado-dominio'), 'ya agregada');
  assert.equal((await call('POST', '/api/companies/add', { candidates: [] })).status, 400);
});

test('API: listado con filtros, orden por datos suficientes, detalle y edición (sitio duplicado, no contactar, estado comercial)', async () => {
  const list = (await call('GET', '/api/companies')).json;
  assert.ok(list.total >= 3);
  const fixture = list.items.find((i: any) => i.name.startsWith('Hotel Fixture')), sin = list.items.find((i: any) => i.name.startsWith('Hostal Sin Sitio'));
  assert.equal(fixture.verification.status, 'sin-verificar'); assert.equal(fixture.audit.status, 'sin-auditar'); assert.equal(fixture.website.startsWith('http://127.0.0.1'), true);
  assert.equal(sin.domain, null);
  assert.equal((await call('GET', '/api/companies?q=fixture')).json.total, 1);
  assert.equal((await call('GET', '/api/companies?sector=hoteleria&audit=sin-auditar')).json.total >= 2, true);
  const det = (await call('GET', `/api/companies/${sin.id}`)).json;
  assert.ok(det.links.length >= 4, 'enlaces para buscar su sitio a mano'); assert.equal(det.company.website, null);
  // cargar un sitio encontrado a mano; no puede repetir el de otra empresa
  const dup = await call('PATCH', `/api/companies/${sin.id}`, { website: fx.origin });
  assert.equal(dup.status, 409); assert.match(dup.json.error, /ya pertenece/);
  const st = await call('PATCH', `/api/companies/${sin.id}`, { contactStatus: 'contactada', notes: 'llamar el lunes' });
  assert.equal(st.json.company.contactStatus, 'contactada'); assert.equal(st.json.company.notes, 'llamar el lunes');
  assert.equal((await call('PATCH', `/api/companies/${sin.id}`, { contactStatus: 'inventado' })).status, 400);
  const ex = await call('POST', `/api/companies/${sin.id}/exclude`, { reason: 'pidió no ser contactada' });
  assert.equal(ex.json.company.excluded, true);
  assert.equal((await call('POST', `/api/companies/${sin.id}/exclude`, { excluded: false })).json.company.excluded, false);
});

test('API: verificar, auditar con progreso, resultados, informes selectivos, borrador, archivos y cola secuencial', async () => {
  const list = (await call('GET', '/api/companies?q=fixture')).json.items[0];
  const v = await call('POST', `/api/companies/${list.id}/verify`);
  assert.equal(v.json.result.status, 'verificado'); assert.equal(v.json.detail.verification.label, 'Verificado');
  // el listado usa estados reales
  assert.equal((await call('GET', `/api/companies/${list.id}`)).json.audit.status, 'sin-auditar');
  // sin sitio no se audita
  const sin = (await call('GET', '/api/companies?q=sin sitio')).json.items[0];
  const rf = await call('POST', '/api/audit', { companyIds: [sin.id] });
  assert.equal(rf.json.queued, 0); assert.match(rf.json.refused[0].reason, /sitio web/);
  assert.equal((await call('POST', '/api/audit', { companyIds: [] })).status, 400);
  // auditoría lenta: mientras corre no se generan informes (un navegador a la vez) y el estado es real
  useSlow = true;
  const a = await call('POST', '/api/audit', { companyIds: [list.id], level: 'rapida' });
  assert.equal(a.json.queued, 1);
  for (let i = 0; i < 100 && !gate; i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(gate, 'la auditoría empezó');
  const cur = (await call('GET', '/api/jobs/current')).json;
  assert.equal(cur.active, true); assert.equal(cur.batch.jobs[0].status, 'ejecutando');
  assert.equal((await call('GET', `/api/companies/${list.id}`)).json.audit.status, 'ejecutando');
  assert.equal((await call('POST', `/api/companies/${list.id}/reports`, { pdf: false })).status, 409);
  (gate as unknown as () => void)(); useSlow = false;
  await api.idle();
  const done = (await call('GET', '/api/jobs/current')).json;
  assert.equal(done.active, false); assert.equal(done.batch.jobs[0].status, 'completado');
  const det = (await call('GET', `/api/companies/${list.id}`)).json;
  assert.equal(det.audit.status, 'completa'); assert.ok(det.problems.length >= 1); assert.equal(det.latestRun.platform, 'Tiendanube');
  assert.ok(det.needs.some((n: any) => n.state === 'comprobada')); assert.ok(det.history.length === 1); assert.equal(det.reports, null);
  // revisión: descartar un problema
  const first = det.problems[0].id;
  const rev = (await call('POST', `/api/companies/${list.id}/review`, { discard: [first] })).json;
  assert.equal(rev.problems.find((p: any) => p.id === first).review, 'descartado');
  // informes (sin PDF para no abrir un navegador en esta prueba)
  const rep = await call('POST', `/api/companies/${list.id}/reports`, { mode: 'both', pdf: false });
  assert.equal(rep.status, 200);
  const links = rep.json.reports;
  assert.ok(links.executive.html && links.full.html && links.plan); assert.equal(links.executive.pdf, null);
  assert.ok(links.draft && ['borrador', 'sin-material'].includes(links.draft.status)); assert.equal(links.draft.sent ?? false, false);
  const html = await call('GET', links.executive.html);
  assert.equal(html.status, 200); assert.match(html.headers.get('content-security-policy')!, /default-src 'none'/); assert.equal(html.headers.get('x-content-type-options'), 'nosniff'); assert.match(html.text, /Hotel Fixture/); assert.doesNotMatch(html.text, /Hostal Sin Sitio/);
  const list2 = (await call('GET', '/api/reports')).json.items;
  assert.equal(list2.length, 1); assert.equal(list2[0].name, 'Hotel Fixture (ficticio)');
  // archivos: sin salir de la carpeta de la corrida y solo tipos permitidos
  const runId = det.latestRun.id;
  assert.equal((await call('GET', `/files/${runId}/..%2F..%2Fsecreto.txt`)).status, 404);
  assert.equal((await call('GET', `/files/${runId}/%2e%2e/%2e%2e/package.json`)).status, 404);
  assert.equal((await call('GET', '/files/run_inexistente/results.json')).status, 404);
  const dir = path.join(tmp, 'audits'); const run = fs.readdirSync(path.join(dir, list.id))[0];
  fs.writeFileSync(path.join(dir, list.id, run, 'x.exe'), 'MZ');
  assert.equal((await call('GET', `/files/${runId}/x.exe`)).status, 403);
  assert.equal((await call('GET', `/files/${runId}/results.json`)).status, 200);
});

test('API: cancelar una auditoría en cola e importar un CSV con vista previa', async () => {
  const csv = 'nombre,sector,localidad,provincia,web\nPanadería CSV (ficticia),comercio,Clorinda,Formosa,\n,salud,Formosa,Formosa,\nServidor (ficticio),salud,Formosa,Formosa,http://10.0.0.1/\n';
  const pre = (await call('POST', '/api/import/csv', { csv })).json;
  assert.equal(pre.applied, false); assert.equal(pre.counts.nuevo, 2, 'con allowPrivate el servidor interno es válido solo en fixtures'); assert.equal(pre.counts.invalido, 1);
  const ok = (await call('POST', '/api/import/csv', { csv, confirm: true })).json;
  assert.equal(ok.applied, true); assert.equal(ok.inserted, 2);
  assert.equal((await call('POST', '/api/import/csv', { csv: '   ' })).status, 400);
  const total = (await call('GET', '/api/companies')).json.total;
  assert.equal((await call('POST', '/api/import/csv', { csv, confirm: true })).json.inserted, 0, 'reimportar no duplica');
  assert.equal((await call('GET', '/api/companies')).json.total, total);
  // cancelar un lote en cola
  const c = (await call('GET', '/api/companies?q=fixture')).json.items[0];
  useSlow = true;
  await call('POST', '/api/audit', { companyIds: [c.id], level: 'rapida', force: true });
  for (let i = 0; i < 100 && !gate; i++) await new Promise((r) => setTimeout(r, 20));
  const batch = (await call('GET', '/api/jobs/current')).json.batch.id;
  assert.equal((await call('POST', `/api/jobs/${batch}/cancel`)).status, 200);
  (gate as unknown as () => void)(); useSlow = false;
  await api.idle();
  assert.ok(['cancelando', 'cancelado', 'completado'].includes((await call('GET', '/api/jobs/current')).json.batch.status));
});
