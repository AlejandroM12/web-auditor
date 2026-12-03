import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { openDb, type Db } from '../../src/leads/db';
import { cityKey, companyId, nameKey, normDomain, normProvince, normSector, normSocial } from '../../src/leads/normalize';
import { applyImport, parseCsv, previewImport, readRows } from '../../src/leads/import';
import { addExclusion, findByDomain, getCompany, insertCompany, isExcludedDomain, listFlags, mergeCompanies, mustGet, resolveFlag, updateCompany } from '../../src/leads/repo';
import { computeNeeds, loadServices, type AuditSummary, type OppBrief } from '../../src/leads/services';
import { loadRankingConfig, rankCompany, sortRankings } from '../../src/leads/ranking';
import { authorize, generateReports, history, latestRun, preselect, rankAll, refresh, review } from '../../src/leads/pipeline';
import { cancelBatch, createBatch, pauseBatch, progress, recover, resumeBatch, retryBatch, runBatch } from '../../src/leads/queue';
import { verifyCompany } from '../../src/leads/verify';
import { exportCompanies } from '../../src/leads/export';
import { serveFixture } from '../helpers/server';
import { fakeAudit } from '../helpers/fake';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atajolab-leads-'));
const mem = () => openDb(':memory:');
const ctx = (db: Db, n: string, extra: any = {}) => insertCompany(db, { name: n, ...extra });
const quiet = { sleep: async () => undefined, heartbeatMs: 60_000 };

// ---------------------------------------------------------------- normalización e importación
test('normalización: dominios, nombres, sectores y redes', () => {
  assert.deepEqual(normDomain('HTTP://www.Ejemplo.com.ar/inicio?x=1'), { domain: 'ejemplo.com.ar', website: 'https://ejemplo.com.ar/' });
  assert.deepEqual(normDomain('ejemplo.com'), { domain: 'ejemplo.com', website: 'https://ejemplo.com/' });
  assert.equal(normDomain(''), null);
  for (const bad of ['localhost', 'http://127.0.0.1', 'http://intranet.local', 'servidor', 'http://10.0.0.1/x']) assert.ok('error' in (normDomain(bad) as any), bad);
  const priv = normDomain('http://127.0.0.1:4101', true) as any;
  assert.equal(priv.domain, '127.0.0.1:4101'); assert.equal(priv.website, 'http://127.0.0.1:4101/');
  assert.equal(nameKey('Estudio Contable Norte S.R.L.'), nameKey('estudio contable norte SRL'));
  assert.equal(nameKey('Ñandú Café'), 'nandu cafe');
  assert.equal(cityKey('Resistencia '), 'resistencia');
  assert.equal(normSector('Restaurante')?.sector, 'gastronomia'); assert.equal(normSector('Tienda online')?.sector, 'comercio-electronico'); assert.equal(normSector('xyz raro')?.sector, 'otro'); assert.equal(normSector(''), null);
  assert.equal(normProvince('formosa'), 'Formosa'); assert.equal(normProvince('CABA'), 'Ciudad Autónoma de Buenos Aires');
  assert.deepEqual(normSocial('instagram', '@mi_negocio'), { url: 'https://instagram.com/mi_negocio' });
  assert.ok('error' in (normSocial('instagram', 'https://facebook.com/x') as any));
});

test('CSV: BOM, delimitadores, comillas, comillas escapadas y saltos de línea dentro de campos', () => {
  const a = parseCsv('﻿nombre;web;notas\r\nAcme;acme.com;"dice ""hola""; y chau"\r\nBeta;;"línea 1\nlínea 2"\r\n');
  assert.equal(a.length, 2); assert.equal(a[0].notas, 'dice "hola"; y chau'); assert.equal(a[1].notas, 'línea 1\nlínea 2'); assert.equal(a[1].web, '');
  assert.deepEqual(parseCsv('nombre,web\nA,a.com\n\nB,b.com').map((r) => r.nombre), ['A', 'B']);
  assert.equal(parseCsv('nombre\tweb\nA\ta.com')[0].web, 'a.com');
  assert.deepEqual(parseCsv(''), []);
});

test('importación: la vista previa no escribe, detecta duplicados, inválidos y empresas sin sitio', () => {
  const db = mem();
  const rows = readRows('fixtures/leads/candidatos-ficticios.csv');
  const prev = previewImport(db, rows);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM companies').get().n, 0, 'la vista previa no guarda nada');
  assert.deepEqual(prev.counts, { nuevo: 10, 'duplicado-dominio': 0, 'posible-duplicado': 1, 'duplicado-en-archivo': 1, invalido: 2 });
  const noSite = prev.items.filter((i) => i.company && !i.company.domain);
  assert.ok(noSite.length >= 2, 'las empresas sin sitio web son válidas');
  assert.ok(prev.items.find((i) => i.status === 'invalido' && i.errors.some((e) => /nombre/.test(e))));
  assert.ok(prev.items.find((i) => i.status === 'invalido' && i.errors.some((e) => /interno/.test(e))), 'dominio interno rechazado');
  assert.ok(prev.items.find((i) => i.warnings.some((w) => /correo inválido/.test(w))), 'advertencias de datos opcionales inválidos');
  const r = applyImport(db, prev);
  assert.equal(r.inserted.length, 10);
  assert.equal(r.skipped.length, 4, 'duplicado en archivo, posible duplicado, 2 inválidas');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM companies').get().n, 10);
  // reimportar el mismo archivo no duplica nada
  const again = previewImport(db, rows);
  assert.equal(again.counts['duplicado-dominio'], 10, 'las 9 con dominio ya existen (y la fila repetida también)');
  const r2 = applyImport(db, again);
  assert.equal(r2.inserted.length, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM companies').get().n, 10);
});

test('duplicados: variantes de dominio, posibles coincidencias por nombre y localidad, revisión manual y fusión', () => {
  const db = mem();
  insertCompany(db, { name: 'Ferretería El Tornillo', city: 'Formosa', domain: 'eltornillo.test', website: 'https://eltornillo.test/', sector: 'construccion' });
  const p = previewImport(db, [{ nombre: 'Otra', web: 'http://www.eltornillo.test/x' }, { nombre: 'Ferreteria El Tornillo SRL', localidad: 'Formosa' }, { nombre: 'Ferretería El Tornillo', localidad: 'Chaco' }]);
  assert.equal(p.items[0].status, 'duplicado-dominio');
  assert.equal(p.items[1].status, 'posible-duplicado');
  assert.equal(p.items[2].status, 'nuevo', 'misma marca en otra localidad no es duplicado');
  const r = applyImport(db, p, { acceptPossible: true });
  assert.equal(r.inserted.length, 2); assert.equal(r.flagged.length, 1);
  const flags = listFlags(db); assert.equal(flags.length, 1);
  // fusionar: completa campos vacíos y reasigna historial
  const [a, b] = [mustGet(db, flags[0].a), mustGet(db, flags[0].b)];
  const keep = a.domain ? a : b, drop = a.domain ? b : a;
  db.prepare('INSERT INTO verifications (company_id, at, status, result) VALUES (?, ?, ?, ?)').run(drop.id, '2026-01-01', 'verificado', '{}');
  mergeCompanies(db, keep.id, drop.id);
  assert.equal(getCompany(db, drop.id), null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM verifications WHERE company_id = ?').get(keep.id).n, 1);
  assert.equal(listFlags(db).length, 0);
  // marcar como distintas
  const x = insertCompany(db, { name: 'Gamma Uno', city: 'Salta' }), y = insertCompany(db, { name: 'Gamma Uno SA', city: 'Salta' });
  const f2 = previewImport(db, [{ nombre: 'Gamma Uno Sociedad', localidad: 'Salta' }]); assert.equal(f2.items[0].status, 'posible-duplicado');
  void x; void y;
});

test('registro: ID estable aunque luego se agregue el sitio, dominio único y datos opcionales', () => {
  const db = mem();
  const c = insertCompany(db, { name: 'Sin Sitio SA', city: 'Clorinda', province: 'Formosa' });
  assert.equal(c.id, companyId(null, 'Sin Sitio SA', 'Clorinda'));
  const u = updateCompany(db, c.id, { website: 'https://sinsitio.test/', domain: 'sinsitio.test' });
  assert.equal(u.id, c.id, 'el id no cambia');
  assert.equal(findByDomain(db, 'sinsitio.test')!.id, c.id);
  assert.throws(() => insertCompany(db, { name: 'Otra', domain: 'sinsitio.test', website: 'https://sinsitio.test/' }), /UNIQUE|constraint/i);
  assert.equal(c.contactStatus, 'sin-contactar'); assert.equal(c.classification, 'pendiente'); assert.equal(c.verificationStatus, 'sin-verificar');
  assert.ok(c.addedAt); assert.deepEqual(c.socials, {}); assert.equal(c.website, null);
});

// ---------------------------------------------------------------- servicios y ranking
const opp = (o: Partial<OppBrief> & { title: string }): OppBrief => ({ id: 'X-' + o.title.slice(0, 3), key: 'k', area: 'Velocidad de carga', priority: 'Alta', confidence: 'Alta', kind: 'comprobado', via: 'configuracion', services: ['Optimización de rendimiento'], hasCapture: false, ...o });
const summary = (top: OppBrief[], all: OppBrief[] = top, extra: Partial<AuditSummary> = {}): AuditSummary => ({ level: 'rapida', platform: null, pages: 4, counts: { comprobados: all.length, alta: all.filter((o) => o.priority === 'Alta').length, media: all.filter((o) => o.priority === 'Media').length, baja: all.filter((o) => o.priority === 'Baja').length, pendientes: 0 },
  top, all, technical: { lighthouseMobile: null, findings: all.length }, contactChannels: 1, ...extra });

test('servicios: necesidades comprobadas, potenciales y pendientes; los productos nunca pasan de «pendiente»', () => {
  const db = mem(), cat = loadServices();
  const sinSitio = insertCompany(db, { name: 'Panadería', sector: 'comercio-local' });
  const n1 = computeNeeds(sinSitio, null, cat);
  assert.equal(n1.find((n) => n.serviceId === 'desarrollo-web')!.state, 'potencial');
  for (const p of ['atajolab-presupuestos', 'qr-nfc']) { const x = n1.find((n) => n.serviceId === p)!; assert.equal(x.state, 'pendiente'); assert.equal(x.product, true); assert.ok(x.reason.length > 10); }
  const clin = insertCompany(db, { name: 'Clínica', sector: 'salud', domain: 'clinica.test', website: 'https://clinica.test/' });
  const n2 = computeNeeds(clin, summary([opp({ title: 'Pesada' })], [opp({ title: 'Pesada' }), opp({ title: 'Sin turnos', kind: 'hipotesis', services: ['Sistemas de turnos'], priority: 'Baja' }), opp({ title: 'Cabeceras', via: 'plataforma', services: ['Mantenimiento'] })]), cat);
  assert.equal(n2.find((n) => n.serviceId === 'rendimiento')!.state, 'comprobada');
  assert.equal(n2.find((n) => n.serviceId === 'agendia')!.state, 'pendiente', 'un producto no se recomienda como necesidad comprobada');
  assert.ok(!n2.some((n) => n.serviceId === 'mantenimiento-web'), 'limitaciones de la plataforma no son un servicio vendible');
  assert.ok(!n2.some((n) => n.serviceId === 'desarrollo-web'), 'con sitio no se ofrece desarrollo web');
  assert.ok(!n2.some((n) => n.state === 'comprobada' && n.product));
});

test('ranking: una empresa con un problema importante supera a una con 30 problemas menores', () => {
  const db = mem(), cfg = loadRankingConfig();
  const a = insertCompany(db, { name: 'Treinta Menores', domain: 'a.test', website: 'https://a.test/', province: 'Formosa', sector: 'comercio-local' });
  const b = insertCompany(db, { name: 'Un Problema Grave', domain: 'b.test', website: 'https://b.test/', province: 'Formosa', sector: 'comercio-local' });
  const minors = Array.from({ length: 30 }, (_, i) => opp({ title: `Menor ${i}`, id: `M-${i}`, area: 'Accesibilidad', priority: 'Baja', services: ['Accesibilidad'] }));
  const sa = summary(minors.slice(0, 0), minors), sb = summary([opp({ title: 'Página muy pesada', area: 'Velocidad de carga', priority: 'Alta' })]);
  const ra = rankCompany(a, sa, computeNeeds(a, sa), cfg), rb = rankCompany(b, sb, computeNeeds(b, sb), cfg);
  assert.ok(rb.score! > ra.score!, `${rb.score} debería superar a ${ra.score}`);
  assert.ok(ra.technical.index! >= rb.technical.index!, 'la severidad técnica (aparte) sí es mayor en la que tiene 30 menores');
  assert.equal(sortRankings([ra, rb])[0].name, 'Un Problema Grave');
});

test('ranking: lo desconocido no puntúa ni penaliza; baja la confianza y se informa como pendiente', () => {
  const cfg = loadRankingConfig(), db = mem();
  const solo = insertCompany(db, { name: 'Solo geografía', province: 'Formosa', domain: 's.test', website: 'https://s.test/' });
  const r = rankCompany(solo, null, [], cfg);
  assert.equal(r.score, 100, 'con solo la cercanía conocida el puntaje refleja eso, sin restarle lo desconocido');
  assert.ok(r.confidence < 20);
  assert.ok(r.factors.filter((f) => f.value == null).every((f) => f.basis === 'desconocido'));
  assert.ok(r.pending.length >= 5);
  const nada = rankCompany(insertCompany(db, { name: 'Nada', domain: 'n.test', website: 'https://n.test/' }), null, [], cfg);
  assert.equal(nada.score, null); assert.equal(nada.source, 'sin-datos'); assert.equal(nada.confidence, 0);
  const otro = rankCompany(insertCompany(db, { name: 'Paraguay', country: 'Paraguay', domain: 'p.test', website: 'https://p.test/' }), null, [], cfg);
  assert.equal(otro.factors.find((f) => f.key === 'cercania')!.value, cfg.cercania.otroPais);
  assert.match(r.explain, /Severidad técnica \(aparte\)/);
});

test('ranking: un puntaje alto basado en un solo dato conocido no desplaza a una empresa bien informada', () => {
  const db = mem(), cfg = loadRankingConfig();
  const pocos = insertCompany(db, { name: 'Un solo dato', province: 'Formosa', domain: 'u.test', website: 'https://u.test/' });
  const bien = insertCompany(db, { name: 'Bien informada', province: 'Chaco', domain: 'w.test', website: 'https://w.test/', sector: 'salud', publicData: { contact: { email: 'a@w.test' } }, socials: { instagram: 'https://instagram.com/w' } });
  const sb = summary([opp({ title: 'Página pesada', area: 'Velocidad de carga', priority: 'Media', confidence: 'Media' })]);
  const rp = rankCompany(pocos, null, [], cfg), rb = rankCompany(bien, sb, computeNeeds(bien, sb), cfg);
  assert.equal(rp.score, 100); assert.ok(rp.confidence < 50); assert.ok(rb.confidence >= 50); assert.ok(rb.score! < rp.score!);
  assert.equal(sortRankings([rp, rb])[0].name, 'Bien informada');
  assert.match(rp.explain, /DATOS INSUFICIENTES/);
});

test('ranking: prioridad manual, empresas sin sitio como hipótesis explícita y explicación por factor', () => {
  const db = mem(), cfg = loadRankingConfig();
  const c = insertCompany(db, { name: 'Panadería sin sitio', province: 'Chaco', sector: 'comercio-local' });
  const r = rankCompany(c, null, computeNeeds(c, null), cfg);
  const rel = r.factors.find((f) => f.key === 'relevancia')!;
  assert.equal(rel.basis, 'hipotesis'); assert.match(rel.explanation, /confirmar/i);
  const u = updateCompany(db, c.id, { priorityOverride: 95 });
  const r2 = rankCompany(u, null, computeNeeds(u, null), cfg);
  assert.equal(r2.score, 95); assert.equal(r2.source, 'manual'); assert.equal(r2.calculated, r.calculated);
  assert.match(r2.explain, /manual; calculado/);
  for (const k of ['relevancia', 'evidencia', 'viabilidad', 'plataforma', 'afinidad', 'cercania', 'contacto']) assert.ok(r2.factors.some((f) => f.key === k), k);
  const sum = Object.values(cfg.pesos).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9, 'los pesos suman 1');
});

test('ranking: una auditoría sin oportunidades relevantes puntúa bajo la relevancia (dato medido), no «desconocido»', () => {
  const db = mem(), cfg = loadRankingConfig();
  const c = insertCompany(db, { name: 'Todo bien', domain: 'ok.test', website: 'https://ok.test/', province: 'Formosa' });
  const r = rankCompany(c, summary([], [], { contactChannels: 2 }), [], cfg);
  const rel = r.factors.find((f) => f.key === 'relevancia')!;
  assert.equal(rel.value, 0); assert.equal(rel.basis, 'medido');
});

// ---------------------------------------------------------------- verificación (etapa A) con fixtures locales
test('etapa A: sin sitio → D; sitio verificado con tecnología; bloqueo y robots no se eluden; inaccesible → por investigar', async () => {
  const db = mem();
  const ns = insertCompany(db, { name: 'Sin sitio' });
  const r0 = await verifyCompany(db, ns.id); assert.equal(r0.result.status, 'sin-sitio'); assert.equal(r0.company.suggestedClassification, 'D'); assert.equal(r0.result.requests, 0);
  const ok = await serveFixture('fixtures/tienda');
  const c1 = insertCompany(db, { name: 'Tienda fixture', ...(normDomain(ok.origin, true) as any) });
  const v1 = await verifyCompany(db, c1.id, { allowPrivate: true, politenessMs: 10 });
  assert.equal(v1.result.status, 'verificado'); assert.equal(v1.result.http, 200); assert.equal(v1.company.suggestedClassification, 'por-auditar'); assert.equal(v1.company.classification, 'pendiente', 'nunca se clasifica de forma definitiva');
  assert.ok(v1.result.title && v1.result.viewport);
  assert.ok(ok.hits.length <= 3 && ok.hits.every((h) => ['/robots.txt', '/'].includes(h)), `solo robots.txt y la página de inicio: ${ok.hits}`);
  await ok.close();
  const blocked = await serveFixture('fixtures/tienda', (u) => (u === '/robots.txt' ? null : { status: 403, body: 'no' }));
  const c2 = insertCompany(db, { name: 'Bloqueado', ...(normDomain(blocked.origin, true) as any) });
  const v2 = await verifyCompany(db, c2.id, { allowPrivate: true, politenessMs: 10 }); assert.equal(v2.result.status, 'bloqueo-temporal'); assert.equal(v2.company.suggestedClassification, 'bloqueado');
  await blocked.close();
  const rob = await serveFixture('fixtures/tienda', (u) => (u === '/robots.txt' ? { status: 200, body: 'User-agent: *\nDisallow: /', type: 'text/plain' } : null));
  const c3 = insertCompany(db, { name: 'Robots', ...(normDomain(rob.origin, true) as any) });
  const v3 = await verifyCompany(db, c3.id, { allowPrivate: true, politenessMs: 10 }); assert.equal(v3.result.status, 'robots-no-permite'); assert.deepEqual(rob.hits, ['/robots.txt'], 'no pide la página de inicio');
  await rob.close();
  const c4 = insertCompany(db, { name: 'Caído', ...(normDomain('http://127.0.0.1:9', true) as any) });
  const v4 = await verifyCompany(db, c4.id, { allowPrivate: true, politenessMs: 10 }); assert.equal(v4.result.status, 'error-conexion'); assert.equal(v4.company.suggestedClassification, 'por-investigar', 'un solo fallo no basta para clasificar como abandonado');
  db.prepare("UPDATE verifications SET at = ? WHERE company_id = ?").run(new Date(Date.now() - 3 * 86400000).toISOString(), c4.id);
  const v5 = await verifyCompany(db, c4.id, { allowPrivate: true, politenessMs: 10, ignoreCooldown: true }); assert.equal(v5.company.suggestedClassification, 'C', 'dos fallos separados por más de 24 h');
  assert.equal(v5.company.classification, 'pendiente');
  // sin allowPrivate se rechaza un destino local
  const c6 = insertCompany(db, { name: 'Privado', domain: '127.0.0.1:8', website: 'http://127.0.0.1:8/' });
  assert.equal((await verifyCompany(db, c6.id, { politenessMs: 10 })).result.status, 'error');
});

// ---------------------------------------------------------------- preselección, autorización y revisión
test('etapa B: preselección (sin sitio → oportunidad sin auditoría) y autorización explícita', async () => {
  const db = mem();
  const a = insertCompany(db, { name: 'Sin sitio', province: 'Formosa' });
  const b = insertCompany(db, { name: 'No verificada', domain: 'b.test', website: 'https://b.test/' });
  const c = insertCompany(db, { name: 'Verificada', domain: 'c.test', website: 'https://c.test/', province: 'Formosa', sector: 'salud' }); updateCompany(db, c.id, { verificationStatus: 'verificado' });
  const d = insertCompany(db, { name: 'Bloqueada', domain: 'd.test', website: 'https://d.test/' }); updateCompany(db, d.id, { verificationStatus: 'bloqueado' });
  const e = insertCompany(db, { name: 'Caída', domain: 'e.test', website: 'https://e.test/' }); updateCompany(db, e.id, { verificationStatus: 'inaccesible' });
  const pre = Object.fromEntries(preselect(db).map((p) => [p.company.name, p.recommendation]));
  assert.deepEqual(pre, { 'Sin sitio': 'oportunidad-sin-sitio', 'No verificada': 'verificar-primero', Verificada: 'auditar', Bloqueada: 'no-auditable', Caída: 'investigar' });
  const r = authorize(db, [a.id, b.id, c.id, d.id], 'rapida');
  assert.deepEqual(r.ok.map((x) => x.name), ['Verificada']);
  assert.equal(r.refused.length, 3);
  assert.ok(r.refused.find((x) => /sin sitio/.test(x.reason)) && r.refused.find((x) => /verificación/.test(x.reason)) && r.refused.find((x) => /negó el acceso/.test(x.reason)));
  assert.throws(() => authorize(db, [c.id], 'turbo'), /Nivel inválido/);
  addExclusion(db, 'c.test', 'pidió no ser contactada');
  assert.equal(authorize(db, [c.id], 'rapida').ok.length, 0, 'una empresa excluida no se autoriza');
  assert.equal(preselect(db, [c.id])[0].recommendation, 'excluida');
});

// ---------------------------------------------------------------- cola de procesamiento por lotes
function setup(names: string[], dir: string, opts: { level?: string } = {}) {
  const db = mem();
  const ids = names.map((n, i) => { const c = insertCompany(db, { name: n, domain: `${n.toLowerCase().replace(/\W/g, '')}.test`, website: `https://${n.toLowerCase().replace(/\W/g, '')}.test/`, province: 'Formosa' }); updateCompany(db, c.id, { verificationStatus: 'verificado' }); void i; return c.id; });
  authorize(db, ids, opts.level ?? 'rapida');
  return { db, ids, auditsDir: path.join(tmp, dir) };
}

test('cola: secuencial, estados por trabajo, historial sin sobrescribir y resumen por empresa', async () => {
  const { db, ids, auditsDir } = setup(['Alfa', 'Beta', 'Gama'], 'q1');
  const audit = fakeAudit((c) => ({ status: 'completa', severe: c.name === 'Alfa', platform: 'Tiendanube' }));
  const b = createBatch(db, { stage: 'audit', companyIds: ids });
  assert.equal(b.jobs.length, 3);
  const res = await runBatch(db, b.batchId, { auditFn: audit as any, auditsDir, ...quiet });
  assert.equal(res.stoppedBy, 'terminado'); assert.deepEqual(audit.order, ['Alfa', 'Beta', 'Gama'], 'secuencial y en orden');
  const p = progress(db, b.batchId); assert.equal(p.status, 'completado'); assert.deepEqual(p.counts, { completado: 3 });
  const runs = history(db, ids[0]); assert.equal(runs.length, 1); assert.equal(runs[0].status, 'completa'); assert.ok(runs[0].summary && runs[0].engineVersion && runs[0].durationMs === 1000);
  assert.ok(fs.existsSync(path.join(runs[0].outDir, 'results.json')));
  assert.equal(mustGet(db, ids[0]).suggestedClassification, 'A');
  // una segunda ejecución explícita (nuevo lote tras vencer la vigencia) conserva la anterior
  const b2 = createBatch(db, { stage: 'audit', companyIds: [ids[0]] });
  await runBatch(db, b2.batchId, { auditFn: audit as any, auditsDir, maxAgeDays: 0, maxPerDomainPerDay: 5, ...quiet });
  const h = history(db, ids[0]); assert.equal(h.length, 2, 'dos corridas, ninguna sobrescrita'); assert.notEqual(h[0].outDir, h[1].outDir);
  assert.ok(h.every((r) => fs.existsSync(path.join(r.outDir, 'results.json'))));
});

test('cola: no repite auditorías completadas recientes', async () => {
  const { db, ids, auditsDir } = setup(['Uno', 'Dos'], 'q2');
  const audit = fakeAudit(() => ({ status: 'completa' }));
  const b1 = createBatch(db, { stage: 'audit', companyIds: ids });
  await runBatch(db, b1.batchId, { auditFn: audit as any, auditsDir, ...quiet });
  const b2 = createBatch(db, { stage: 'audit', companyIds: ids });
  await runBatch(db, b2.batchId, { auditFn: audit as any, auditsDir, ...quiet });
  assert.equal(audit.order.length, 2, 'la segunda corrida no vuelve a auditar');
  assert.deepEqual(progress(db, b2.batchId).counts, { omitido: 2 });
});

test('cola: bloqueo sin reintento, errores con reintentos limitados, parciales y registro de errores', async () => {
  const { db, ids, auditsDir } = setup(['Bloq', 'Falla', 'Flaky', 'Parcial'], 'q3');
  const audit = fakeAudit((c, n) => c.name === 'Bloq' ? { status: 'bloqueada', reason: 'HTTP 403' } : c.name === 'Falla' ? { status: 'error', reason: 'boom' } : c.name === 'Flaky' ? (n === 1 ? { status: 'error', reason: 'timeout' } : { status: 'completa' }) : { status: 'parcial', reason: 'tope de duración' });
  const b = createBatch(db, { stage: 'audit', companyIds: ids, maxAttempts: 2 });
  await runBatch(db, b.batchId, { auditFn: audit as any, auditsDir, ...quiet });
  const p = progress(db, b.batchId);
  const by = Object.fromEntries(p.jobs.map((j) => [j.company, j]));
  assert.equal(by.Bloq.status, 'bloqueado'); assert.equal(by.Bloq.attempts, 1, 'un bloqueo no se reintenta');
  assert.equal(mustGet(db, ids[0]).verificationStatus, 'bloqueo-temporal');
  assert.equal(by.Falla.status, 'fallido'); assert.equal(by.Falla.attempts, 2); assert.equal(by.Falla.error, 'boom');
  assert.equal(by.Flaky.status, 'completado'); assert.equal(by.Flaky.attempts, 2);
  assert.equal(by.Parcial.status, 'parcial'); assert.equal(by.Parcial.attempts, 1);
  assert.ok((db.prepare("SELECT COUNT(*) AS n FROM events WHERE level = 'error'").get() as any).n >= 1, 'errores registrados');
  assert.equal(history(db, ids[1]).filter((r) => r.status === 'error').length, 2);
  assert.equal(p.status, 'completado');
  // reintento manual de los fallidos
  retryBatch(db, b.batchId);
  const audit2 = fakeAudit(() => ({ status: 'completa' }));
  await runBatch(db, b.batchId, { auditFn: audit2 as any, auditsDir, ...quiet });
  assert.equal(progress(db, b.batchId).jobs.find((j) => j.company === 'Falla')!.status, 'completado');
});

test('cola: exclusiones, autorización obligatoria y límites globales y por dominio', async () => {
  const { db, ids, auditsDir } = setup(['E1', 'E2', 'E3', 'E4'], 'q4');
  const audit = fakeAudit(() => ({ status: 'completa' }));
  const sinAut = insertCompany(db, { name: 'NoAut', domain: 'noaut.test', website: 'https://noaut.test/' }); updateCompany(db, sinAut.id, { verificationStatus: 'verificado' });
  const b0 = createBatch(db, { stage: 'audit', companyIds: [sinAut.id] }); assert.equal(b0.jobs.length, 0); assert.match(b0.refused[0].reason, /autorizada/);
  // exclusión posterior a la creación del lote: el trabajo queda «excluido»
  const b = createBatch(db, { stage: 'audit', companyIds: ids });
  addExclusion(db, ids[1], 'no contactar');
  await runBatch(db, b.batchId, { auditFn: audit as any, auditsDir, maxJobs: 2, ...quiet });
  let p = progress(db, b.batchId);
  assert.equal(p.status, 'pausado'); assert.equal(p.counts.excluido, 1);
  assert.ok(!audit.order.includes('E2'), 'nunca se audita una empresa excluida');
  assert.equal(audit.order.length, 2, 'límite global de trabajos');
  await runBatch(db, b.batchId, { auditFn: audit as any, auditsDir, ...quiet });
  assert.equal(progress(db, b.batchId).status, 'completado'); assert.equal(audit.order.length, 3);
  // el lote nuevo rechaza excluidas
  const b2 = createBatch(db, { stage: 'audit', companyIds: [ids[1]] }); assert.match(b2.refused[0].reason, /excluida/);
  // límite por dominio y por día: una segunda auditoría del mismo dominio el mismo día queda pendiente
  const s2 = setup(['Dia1'], 'q4b');
  const au2 = fakeAudit(() => ({ status: 'completa' }));
  const x1 = createBatch(s2.db, { stage: 'audit', companyIds: s2.ids });
  await runBatch(s2.db, x1.batchId, { auditFn: au2 as any, auditsDir: s2.auditsDir, ...quiet });
  const x2 = createBatch(s2.db, { stage: 'audit', companyIds: s2.ids });
  await runBatch(s2.db, x2.batchId, { auditFn: au2 as any, auditsDir: s2.auditsDir, maxAgeDays: 0, ...quiet });
  assert.equal(au2.order.length, 1, 'límite de 1 auditoría por dominio y por día');
  assert.equal(progress(s2.db, x2.batchId).counts.pendiente, 1);
});

test('cola: pausar, continuar y cancelación segura', async () => {
  const { db, ids, auditsDir } = setup(['P1', 'P2', 'P3'], 'q5');
  const b = createBatch(db, { stage: 'audit', companyIds: ids });
  pauseBatch(db, b.batchId);
  assert.equal(progress(db, b.batchId).status, 'pausado');
  assert.equal((await runBatch(db, b.batchId, { auditFn: fakeAudit(() => ({ status: 'completa' })) as any, auditsDir, ...quiet })).stoppedBy, 'terminado', 'ejecutar el lote de forma explícita lo reanuda');
  const b2 = createBatch(db, { stage: 'audit', companyIds: ids });
  const audit = fakeAudit(() => ({ status: 'completa' }));
  let n = 0;
  const r = await runBatch(db, b2.batchId, { auditFn: audit as any, auditsDir, maxAgeDays: 0, maxPerDomainPerDay: 9, ...quiet, shouldStop: () => n++ >= 1 });
  assert.equal(r.stoppedBy, 'interrumpido'); assert.equal(progress(db, b2.batchId).counts.completado, 1); assert.equal(progress(db, b2.batchId).status, 'pausado');
  resumeBatch(db, b2.batchId);
  await runBatch(db, b2.batchId, { auditFn: audit as any, auditsDir, maxAgeDays: 0, maxPerDomainPerDay: 9, ...quiet });
  assert.equal(progress(db, b2.batchId).status, 'completado');
  // cancelación
  const b3 = createBatch(db, { stage: 'audit', companyIds: ids });
  cancelBatch(db, b3.batchId);
  assert.equal(progress(db, b3.batchId).status, 'cancelado'); assert.deepEqual(progress(db, b3.batchId).counts, { cancelado: 3 });
  // cancelación a mitad: la auditoría en curso ve la señal y se detiene entre fases
  const b4 = createBatch(db, { stage: 'audit', companyIds: ids });
  let fired = false;
  const cancelling = async (a: any) => { if (!fired) { fired = true; cancelBatch(db, b4.batchId); } return { status: a.shouldStop() ? ('cancelada' as const) : ('completa' as const), durationMs: 1, requests: 1, reason: 'Cancelada por el operador' }; };
  const rr = await runBatch(db, b4.batchId, { auditFn: cancelling as any, auditsDir, maxAgeDays: 0, maxPerDomainPerDay: 9, ...quiet });
  assert.equal(rr.stoppedBy, 'cancelado');
  const c4 = progress(db, b4.batchId).counts; assert.ok(c4.cancelado >= 1 && !c4.pendiente && !c4.ejecutando);
});

test('recuperación: un cierre inesperado a mitad de una auditoría reencola el trabajo, marca la corrida interrumpida y no repite lo ya completado', () => {
  const dbFile = path.join(tmp, 'crash.db'), auditsDir = path.join(tmp, 'crash-audits');
  const db = openDb(dbFile);
  const ids = ['Cae', 'Sigue'].map((n) => { const c = insertCompany(db, { name: n, domain: `${n.toLowerCase()}.test`, website: `https://${n.toLowerCase()}.test/` }); updateCompany(db, c.id, { verificationStatus: 'verificado' }); return c.id; });
  authorize(db, ids, 'rapida');
  const b = createBatch(db, { stage: 'audit', companyIds: ids, maxAttempts: 3 });
  // el hijo ejecuta el lote y muere por SIGKILL en la primera auditoría
  const child = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', 'tests/helpers/crash-worker.ts', dbFile, b.batchId, auditsDir], { encoding: 'utf8' });
  assert.notEqual(child.status, 0, 'el proceso hijo murió');
  const db2 = openDb(dbFile);
  const j = progress(db2, b.batchId).jobs;
  assert.equal(j[0].status, 'ejecutando', 'quedó a mitad: «ejecutando» sin proceso vivo');
  assert.equal(j[0].attempts, 1); assert.equal(j[1].status, 'pendiente');
  // al reanudar: se recupera, se reencola y se completa
  const rec = recover(db2, b.batchId); assert.deepEqual(rec, { requeued: 1, failed: 0 });
  assert.equal(history(db2, ids[0])[0].status, 'interrumpida');
  assert.equal(progress(db2, b.batchId).jobs[0].status, 'pendiente');
  return runBatch(db2, b.batchId, { auditFn: fakeAudit(() => ({ status: 'completa' })) as any, auditsDir, ...quiet }).then((r) => {
    assert.equal(r.stoppedBy, 'terminado');
    const p = progress(db2, b.batchId); assert.deepEqual(p.counts, { completado: 2 });
    assert.equal(p.jobs[0].attempts, 2, 'el intento interrumpido cuenta');
    const h = history(db2, ids[0]); assert.deepEqual(h.map((x) => x.status).sort(), ['completa', 'interrumpida'], 'la corrida interrumpida queda en el historial');
  });
});

test('recuperación: tras demasiadas interrupciones el trabajo falla en lugar de repetirse indefinidamente; un trabajo vivo no se toca', () => {
  const db = mem();
  const c = insertCompany(db, { name: 'Loop', domain: 'loop.test', website: 'https://loop.test/' }); updateCompany(db, c.id, { verificationStatus: 'verificado' }); authorize(db, [c.id], 'rapida');
  const b = createBatch(db, { stage: 'audit', companyIds: [c.id], maxAttempts: 2 });
  db.prepare("UPDATE jobs SET status = 'ejecutando', attempts = 2, lease_pid = 999999, lease_at = '2020-01-01T00:00:00Z' WHERE batch_id = ?").run(b.batchId);
  assert.deepEqual(recover(db, b.batchId), { requeued: 0, failed: 1 });
  assert.equal(progress(db, b.batchId).jobs[0].status, 'fallido');
  const b2 = createBatch(db, { stage: 'audit', companyIds: [c.id] });
  db.prepare("UPDATE jobs SET status = 'ejecutando', attempts = 1, lease_pid = ?, lease_at = ? WHERE batch_id = ?").run(process.pid, new Date().toISOString(), b2.batchId);
  assert.deepEqual(recover(db, b2.batchId), { requeued: 0, failed: 0 }, 'proceso vivo con latido fresco: no se toca');
});

// ---------------------------------------------------------------- etapas D y E
test('etapas D y E: revisión humana y generación selectiva de informes', async () => {
  const { db, ids, auditsDir } = setup(['Rev1', 'Rev2'], 'q6');
  const audit = fakeAudit((c) => ({ status: 'completa', severe: true, minor: 2, platform: 'Tiendanube' }));
  const b = createBatch(db, { stage: 'audit', companyIds: ids });
  await runBatch(db, b.batchId, { auditFn: audit as any, auditsDir, ...quiet });
  await assert.rejects(() => generateReports(db, []), /elegidas/, 'sin generación indiscriminada');
  const r0 = await generateReports(db, [ids[0]]);
  assert.equal(r0.done.length, 0); assert.match(r0.refused[0].reason, /revisión humana/);
  const run = latestRun(db, ids[0])!; const oppId = run.summary!.top[0].id;
  assert.throws(() => review(db, ids[0], { approve: ['NO-EXISTE'] }), /no existe/);
  review(db, ids[0], { approve: [oppId], classification: 'A', priority: 88, note: 'revisada a mano' });
  assert.equal(JSON.parse(fs.readFileSync(path.join(run.outDir, 'review.json'), 'utf8'))[oppId].validation, 'aprobado');
  assert.equal(mustGet(db, ids[0]).classification, 'A'); assert.equal(mustGet(db, ids[0]).priorityOverride, 88); assert.match(mustGet(db, ids[0]).notes!, /revisada a mano/);
  assert.throws(() => review(db, ids[0], { classification: 'Z' }), /Clasificación inválida/); assert.throws(() => review(db, ids[0], { priority: 150 }), /entre 0 y 100/);
  const r1 = await generateReports(db, [ids[0]]);
  assert.equal(r1.done.length, 1);
  assert.ok(fs.existsSync(path.join(run.outDir, 'commercial', 'informe-ejecutivo.html')) && fs.existsSync(path.join(run.outDir, 'commercial', 'informe-comercial.html')));
  const other = latestRun(db, ids[1])!;
  assert.ok(!fs.existsSync(path.join(other.outDir, 'commercial')), 'no se generó nada para la empresa no elegida');
  assert.ok(history(db, ids[0])[0].reports.length >= 2, 'los informes quedan registrados en el historial');
  assert.equal(mustGet(db, ids[0]).selectedForReport, true); assert.equal(mustGet(db, ids[1]).selectedForReport, false);
  addExclusion(db, ids[1], 'no contactar');
  assert.match((await generateReports(db, [ids[1]], { allowUnreviewed: true })).refused[0].reason, /excluida/);
  const html = fs.readFileSync(path.join(run.outDir, 'commercial', 'informe-ejecutivo.html'), 'utf8');
  assert.match(html, /Rev1/); assert.doesNotMatch(html, /Rev2/, 'cada informe contiene solo datos de su empresa');
});

// ---------------------------------------------------------------- exportación y exclusiones
test('exportación: JSON versionado y CSV; el JSON se puede volver a importar', () => {
  const db = mem();
  const a = insertCompany(db, { name: 'Con, coma "y comillas"', domain: 'a.test', website: 'https://a.test/', city: 'Formosa', province: 'Formosa', sector: 'salud', notes: 'línea 1\nlínea 2', socials: { instagram: 'https://instagram.com/a' }, publicData: { contact: { email: 'a@a.test' } } });
  insertCompany(db, { name: 'Sin sitio', city: 'Clorinda' });
  const json = JSON.parse(exportCompanies(db, { format: 'json', withResults: true }));
  assert.equal(json.schema, 'atajolab.leads/1'); assert.equal(json.companies.length, 2); assert.ok(json.engineVersion);
  assert.ok(json.companies[0].ranking && 'pending' in json.companies[0].ranking && Array.isArray(json.companies[0].auditHistory));
  const csv = parseCsv(exportCompanies(db, { format: 'csv' }));
  assert.equal(csv[0].nombre, 'Con, coma "y comillas"'); assert.equal(csv[0].dominio, 'a.test'); assert.equal(csv[1].dominio, ''); assert.match(csv[0].servicios_potenciales, /:pendiente|:potencial|^$/);
  const db2 = mem();
  const prev = previewImport(db2, json.companies.map((c: any) => ({ ...c })));
  assert.equal(prev.counts.nuevo, 2);
  applyImport(db2, prev);
  const back = findByDomain(db2, 'a.test')!; assert.equal(back.name, a.name); assert.equal(back.city, 'Formosa'); assert.equal(back.sector, 'salud');
  void resolveFlag;
});

test('exclusiones: tabla local y data/exclusiones.json; subdominios incluidos', () => {
  const db = mem();
  addExclusion(db, 'bloqueada.test', 'pidió no ser contactada');
  assert.equal(isExcludedDomain(db, 'bloqueada.test').excluded, true); assert.equal(isExcludedDomain(db, 'tienda.bloqueada.test').excluded, true); assert.equal(isExcludedDomain(db, 'otra.test').excluded, false);
  const f = path.join(tmp, 'excl.json'); fs.writeFileSync(f, JSON.stringify([{ domain: 'www.archivo.test', motivo: 'lista manual' }]));
  assert.deepEqual(isExcludedDomain(db, 'archivo.test', f), { excluded: true, reason: 'lista manual' });
  const c = insertCompany(db, { name: 'X', domain: 'x.test', website: 'https://x.test/' });
  addExclusion(db, c.id, 'motivo'); assert.equal(mustGet(db, c.id).excluded, true);
  assert.equal(rankAll(db).length, 0, 'las excluidas no aparecen en el ranking');
});

test('migración: el esquema se crea una vez y un registro persiste al reabrir la base', () => {
  const f = path.join(tmp, 'persist.db');
  const a = openDb(f); insertCompany(a, { name: 'Persistente', domain: 'p.test', website: 'https://p.test/' }); a.close();
  const b = openDb(f);
  assert.equal(findByDomain(b, 'p.test')!.name, 'Persistente');
  assert.equal((b.prepare('PRAGMA user_version').get() as any).user_version, 3);
  void refresh;
});
