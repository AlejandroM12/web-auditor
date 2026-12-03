import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { assessSite } from '../../src/discovery/classify';
import { creditsSummary, getLimit, setLimit, usedThisMonth } from '../../src/discovery/credits';
import { buildQueries, CreditLimitError, discover, SECTOR_QUERIES } from '../../src/discovery';
import { openDb } from '../../src/leads/db';
import { insertCompany, listCompanies, mustGet } from '../../src/leads/repo';
import { CooldownError, cooldownOf, verifyCompany } from '../../src/leads/verify';
import { createApi } from '../../src/server/api';

const KEY = 'tvly-clave-de-prueba-secreta';
const hit = (title: string, url: string, content = '') => ({ title, url, content });
/** Respuesta simulada de Tavily: nunca se llama a la red ni se gastan créditos. */
function mockTavily(results: Record<string, unknown>[], calls: { n: number; auth: string[]; bodies: any[] }, status = 200): typeof fetch {
  return (async (_url: string, init: RequestInit) => {
    calls.n++; calls.auth.push(String((init.headers as any).authorization)); calls.bodies.push(JSON.parse(String(init.body)));
    if (status !== 200) return new Response(`error con ${KEY}`, { status });
    return new Response(JSON.stringify({ results, usage: { credits: 1 } }), { status: 200 });
  }) as never;
}
const RESULTS = [
  hit('Aurora Propiedades | Inmobiliaria en Formosa', 'https://aurorapropiedades.test/', 'Alquileres y ventas en Formosa capital. Tel (0370) 442-1234'),
  hit('Inmuebles en Formosa', 'https://inmuebles.mercadolibre.com.ar/formosa/', 'marketplace'),
  hit('Casas en venta Formosa', 'https://www.zonaprop.com.ar/casas-venta-formosa.html', 'portal'),
  hit('Inmobiliaria Delta', 'https://www.instagram.com/delta', 'red social'),
  hit('Buscador de universidades', 'https://buscouniversidad.com.ar/formosa', 'directorio por nombre de dominio'),
  hit('Aurora Propiedades', 'https://www.aurorapropiedades.test/alquileres', 'misma empresa, otra página'),
  hit('Servicios varios', 'https://empresaanonima.com/', 'Atendemos en Formosa'),
];

test('consultas: hasta 3 por búsqueda, con rubro y/o texto libre, adaptadas a la localidad', () => {
  for (const s of Object.keys(SECTOR_QUERIES)) assert.equal(buildQueries({ localityId: 'formosa', sector: s }, 'Formosa (Capital)').length, 3, s);
  const t = buildQueries({ localityId: 'formosa', sector: 'hoteleria', text: 'apart hotel con pileta' }, 'Formosa (Capital)');
  assert.equal(t.length, 3); assert.ok(t.every((q) => /pileta/.test(q)));
  assert.equal(buildQueries({ localityId: 'formosa', sector: '', text: 'loteos' }, 'Formosa (Capital)').length, 3);
  assert.ok(buildQueries({ localityId: 'clorinda', sector: 'salud' }, 'Clorinda').every((q) => /Clorinda/.test(q) && !/Formosa/.test(q)));
  assert.throws(() => buildQueries({ localityId: 'formosa', sector: 'rubro-raro' }, 'Formosa'), /texto de búsqueda/);
});

test('créditos: límite local de 300 modificable, consumo mensual y validación', () => {
  const db = openDb(':memory:');
  assert.equal(getLimit(db), 300);
  assert.equal(setLimit(db, 120), 120); assert.equal(getLimit(db), 120);
  for (const bad of [-1, 1.5, 'x', 1e9]) assert.throws(() => setLimit(db, bad), /entero/);
  db.prepare("INSERT INTO credit_usage (at, provider, credits) VALUES ('2020-01-05T00:00:00.000Z', 'tavily', 50)").run();
  assert.equal(usedThisMonth(db), 0, 'los créditos de otros meses no cuentan');
  const s = creditsSummary(db); assert.equal(s.limit, 120); assert.equal(s.maxPerSearch, 3); assert.match(s.note, /puede diferir/);
});

test('Tavily simulado: 3 créditos por búsqueda, filtra intermediarios, deduplica, usa caché, actualiza a pedido y respeta el límite', async () => {
  const db = openDb(':memory:');
  const calls = { n: 0, auth: [] as string[], bodies: [] as any[] };
  const f = mockTavily(RESULTS, calls);
  const r = await discover(db, 'tavily', { localityId: 'formosa', sector: 'inmobiliaria' }, { fetchImpl: f, apiKey: KEY });
  assert.equal(calls.n, 3); assert.equal(r.credits!.spent, 3); assert.equal(usedThisMonth(db), 3);
  assert.ok(calls.auth.every((a) => a === `Bearer ${KEY}`), 'la clave viaja solo en la cabecera Authorization');
  assert.ok(calls.bodies.every((b) => b.search_depth === 'basic' && b.max_results <= 10 && !JSON.stringify(b).includes(KEY)));
  assert.deepEqual(r.candidates.map((c) => c.key).sort(), ['tavily:aurorapropiedades.test', 'tavily:empresaanonima.com']);
  const aurora = r.candidates.find((c) => c.key.endsWith('aurorapropiedades.test'))!, anon = r.candidates.find((c) => c.key.endsWith('empresaanonima.com'))!;
  assert.equal(aurora.confidence, 'plausible'); assert.equal(anon.confidence, 'dudoso', 'decir «Formosa» sola no alcanza');
  assert.equal(aurora.name, 'Aurora Propiedades'); assert.equal(aurora.siteStatus, 'informado');
  assert.ok(r.stats.excluded!.marketplace >= 1 && r.stats.excluded!['red-social'] >= 1 && r.stats.excluded!.portal >= 1 && r.stats.excluded!.directorio >= 1);
  assert.ok(r.stats.duplicates! >= 1);
  assert.deepEqual(r.candidates[0].key, 'tavily:aurorapropiedades.test', 'primero los plausibles');
  // caché: repetir no gasta
  const again = await discover(db, 'tavily', { localityId: 'formosa', sector: 'inmobiliaria' }, { fetchImpl: f, apiKey: KEY });
  assert.equal(again.cached, true); assert.equal(calls.n, 3); assert.equal(usedThisMonth(db), 3);
  // actualización manual
  const fresh = await discover(db, 'tavily', { localityId: 'formosa', sector: 'inmobiliaria', refresh: true }, { fetchImpl: f, apiKey: KEY });
  assert.equal(fresh.cached, false); assert.equal(calls.n, 6); assert.equal(usedThisMonth(db), 6);
  // límite: con 6 usados y límite 7 solo entra 1 consulta; la búsqueda queda incompleta y avisa
  setLimit(db, 7);
  const part = await discover(db, 'tavily', { localityId: 'formosa', sector: 'hoteleria' }, { fetchImpl: f, apiKey: KEY });
  assert.equal(calls.n, 7); assert.ok(part.notes.some((n) => /incompleta.*límite mensual/.test(n)));
  await assert.rejects(() => discover(db, 'tavily', { localityId: 'formosa', sector: 'salud' }, { fetchImpl: f, apiKey: KEY }), CreditLimitError);
  assert.equal(calls.n, 7, 'sin créditos disponibles no se llama a Tavily');
});

test('Tavily: sin clave hay un error claro; los errores del servicio no filtran la clave', async () => {
  const db = openDb(':memory:');
  await assert.rejects(() => discover(db, 'tavily', { localityId: 'formosa', sector: 'salud' }, { fetchImpl: mockTavily([], { n: 0, auth: [], bodies: [] }), apiKey: '' }), /Falta TAVILY_API_KEY/);
  const e = await discover(db, 'tavily', { localityId: 'formosa', sector: 'salud' }, { fetchImpl: mockTavily([], { n: 0, auth: [], bodies: [] }, 401), apiKey: KEY }).catch((x) => x as Error);
  assert.match(e.message, /HTTP 401/); assert.ok(!e.message.includes(KEY), 'la clave no aparece en el error');
  assert.equal(usedThisMonth(db), 0, 'una consulta fallida no suma créditos');
});

test('confianza del sitio: el texto «Formosa» solo no basta; «confirmado» exige corroboración', () => {
  const base = { domain: 'hotelcentral.com.ar', kind: 'propio-candidato' as const };
  assert.equal(assessSite({ ...base, title: 'Hoteles y turismo', content: 'Estamos en Formosa' }).confidence, 'dudoso');
  assert.equal(assessSite({ ...base, title: 'Hotel Central | Formosa', content: '' }).confidence, 'plausible');
  assert.equal(assessSite({ ...base, title: 'Hotel Central | Formosa', content: '', corroborated: true }).confidence, 'confirmado');
  assert.equal(assessSite({ ...base, title: 'Alojamiento', content: 'Formosa, tel (0370) 442-0000', domain: 'sitio-formosa.com' }).confidence, 'plausible', 'varias señales locales independientes');
  assert.equal(assessSite({ ...base, title: 'Otra cosa', content: 'Posadas, Misiones' }).confidence, 'dudoso');
});

/** Servidor local que responde con un estado fijo (y robots.txt propio). */
function server(handler: (req: http.IncomingMessage, res: http.ServerResponse) => void): Promise<{ url: string; close(): Promise<void> }> {
  return new Promise((resolve) => {
    const s = http.createServer(handler).listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${(s.address() as any).port}`, close: () => new Promise((r) => s.close(() => r())) }));
  });
}
const addAt = (db: ReturnType<typeof openDb>, url: string, name: string) => insertCompany(db, { name, website: url, domain: new URL(url).host });

test('bloqueos: se distinguen bloqueo temporal, prohibición de robots, error de conexión y sitio inexistente; el reintento es manual y espera', async () => {
  const db = openDb(':memory:');
  const s403 = await server((req, res) => { if (req.url === '/robots.txt') { res.writeHead(404); res.end(); } else { res.writeHead(403, { 'content-type': 'text/html' }); res.end('<html>acceso denegado</html>'); } });
  const s429 = await server((req, res) => { if (req.url === '/robots.txt') { res.writeHead(404); res.end(); } else { res.writeHead(429, { 'retry-after': '120' }); res.end('slow down'); } });
  const sRob = await server((req, res) => { res.writeHead(200, { 'content-type': 'text/plain' }); res.end(req.url === '/robots.txt' ? 'User-agent: *\nDisallow: /' : 'x'); });
  const sDead = await server((_req, res) => res.end()); const deadUrl = sDead.url; await sDead.close();
  try {
    const a = addAt(db, s403.url, 'Bloqueo 403');
    const v = await verifyCompany(db, a.id, { allowPrivate: true, politenessMs: 5 });
    assert.equal(v.result.status, 'bloqueo-temporal'); assert.match(v.result.reason!, /HTTP 403.*protección|negó el acceso/);
    const mins = (Date.parse(v.result.retryAt!) - Date.parse(v.result.at)) / 60000; assert.ok(mins >= 59 && mins <= 61, `espera de ~60 min (${mins})`);
    assert.equal(v.company.suggestedClassification, 'bloqueado');
    assert.ok(cooldownOf(db, a.id), 'hay un período de espera');
    await assert.rejects(() => verifyCompany(db, a.id, { allowPrivate: true, politenessMs: 5 }), CooldownError);
    assert.equal(cooldownOf(db, a.id, Date.now() + 61 * 60000), null, 'pasado el período se puede reintentar a mano');
    const again = await verifyCompany(db, a.id, { allowPrivate: true, politenessMs: 5, ignoreCooldown: true });
    assert.equal(again.result.status, 'bloqueo-temporal');
    const b = await verifyCompany(db, addAt(db, s429.url, 'Límite 429').id, { allowPrivate: true, politenessMs: 5 });
    assert.equal(b.result.status, 'bloqueo-temporal'); assert.match(b.result.reason!, /429.*120 s/);
    assert.ok((Date.parse(b.result.retryAt!) - Date.parse(b.result.at)) / 60000 >= 14, 'respeta Retry-After con un mínimo prudente');
    const r = await verifyCompany(db, addAt(db, sRob.url, 'Robots').id, { allowPrivate: true, politenessMs: 5 });
    assert.equal(r.result.status, 'robots-no-permite'); assert.match(r.result.reason!, /prohibición explícita/);
    const d = await verifyCompany(db, addAt(db, deadUrl, 'Caído').id, { allowPrivate: true, politenessMs: 5 });
    assert.equal(d.result.status, 'error-conexion'); assert.match(d.result.reason!, /No se pudo conectar/); assert.ok((Date.parse(d.result.retryAt!) - Date.parse(d.result.at)) / 60000 <= 16);
  } finally { await s403.close(); await s429.close(); await sRob.close(); }
  const ne = insertCompany(db, { name: 'No existe', website: 'https://dominio-que-no-existe-atajolab.invalid/', domain: 'dominio-que-no-existe-atajolab.invalid' });
  const n = await verifyCompany(db, ne.id, { politenessMs: 5 }).catch((e) => ({ result: { status: 'x', reason: String(e.message) } }));
  assert.ok(['sitio-inexistente', 'error-conexion'].includes(n.result.status), `${n.result.status}: ${n.result.reason}`);
});

test('API: Tavily principal con créditos visibles, límite modificable, 429 al agotarse, confirmación manual y reintento con espera', async () => {
  const calls = { n: 0, auth: [] as string[], bodies: [] as any[] };
  const blocked = await server((req, res) => { if (req.url === '/robots.txt') { res.writeHead(404); res.end(); } else { res.writeHead(403); res.end('no'); } });
  const api = createApi({ dbFile: ':memory:', auditsDir: fs.mkdtempSync(path.join(os.tmpdir(), 'atajolab-api3-')), allowPrivate: true, politenessMs: 5, tavilyKey: KEY, fetchImpl: mockTavily(RESULTS, calls) });
  const base = `http://127.0.0.1:${await api.listen(0)}`;
  const call = async (m: string, p: string, body?: unknown) => { const r = await fetch(base + p, { method: m, headers: m === 'GET' ? {} : { 'x-atajolab': '1', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null) }; };
  try {
    const meta = (await call('GET', '/api/meta')).json;
    assert.equal(meta.providers[0].id, 'tavily'); assert.equal(meta.providers[0].configured, true); assert.equal(meta.providers[1].id, 'osm');
    assert.deepEqual([meta.credits.used, meta.credits.limit], [0, 300]); assert.ok(!JSON.stringify(meta).includes(KEY));
    assert.equal((await call('POST', '/api/discover', { locality: 'formosa' })).status, 400, 'falta rubro o texto');
    const d = (await call('POST', '/api/discover', { locality: 'formosa', sector: 'inmobiliaria', text: 'alquileres' })).json;
    assert.equal(d.provider, 'tavily'); assert.equal(d.spent, 3); assert.equal(d.credits.used, 3); assert.ok(d.items.length >= 1); assert.ok(!JSON.stringify(d).includes(KEY));
    assert.equal((await call('POST', '/api/discover', { locality: 'formosa', sector: 'inmobiliaria', text: 'alquileres' })).json.cached, true);
    assert.equal(calls.n, 3);
    assert.equal((await call('POST', '/api/settings', { tavilyMonthlyLimit: 3 })).json.credits.limit, 3);
    assert.equal((await call('POST', '/api/settings', { tavilyMonthlyLimit: 'mucho' })).status, 400);
    const full = await call('POST', '/api/discover', { locality: 'formosa', sector: 'salud' });
    assert.equal(full.status, 429); assert.match(full.json.error, /límite mensual/); assert.equal(calls.n, 3);
    // agregar el sitio plausible y confirmarlo a mano
    const aurora = d.items.find((i: any) => i.candidate.key.endsWith('aurorapropiedades.test')).candidate;
    assert.equal(aurora.confidence, 'plausible');
    const add = (await call('POST', '/api/companies/add', { candidates: [aurora] })).json;
    const id = add.inserted[0].id;
    assert.equal((await call('GET', `/api/companies/${id}`)).json.company.publicData.siteConfidence, 'plausible');
    assert.equal((await call('PATCH', `/api/companies/${id}`, { siteConfirmed: true })).json.company.publicData.siteConfidence, 'confirmado');
    // bloqueo temporal: motivo visible, reintento rechazado durante la espera
    const b = (await call('POST', '/api/companies', { name: 'Con bloqueo', website: blocked.url })).json;
    const bid = b.inserted?.[0]?.id ?? b.id;
    const v = await call('POST', `/api/companies/${bid}/verify`);
    assert.equal(v.json.result.status, 'bloqueo-temporal'); assert.match(v.json.detail.verification.reason, /403/); assert.ok(v.json.detail.verification.cooldown);
    const retry = await call('POST', `/api/companies/${bid}/verify`);
    assert.equal(retry.status, 409); assert.match(retry.json.error, /podrá reintentar/);
    const list = (await call('GET', '/api/companies?q=bloqueo')).json.items[0];
    assert.equal(list.verification.label, 'Bloqueo temporal'); assert.ok(list.verification.cooldown);
    const refused = (await call('POST', '/api/audit', { companyIds: [bid] })).json;
    assert.equal(refused.queued, 0); assert.match(refused.refused[0].reason, /negó el acceso/);
  } finally { await api.close(); await blocked.close(); }
});
