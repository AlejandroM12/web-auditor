import test from 'node:test';
import assert from 'node:assert/strict';
import { buildQuery, candidatesToRows, discover, listProviders, osmProvider, PLANNED_SOURCES, searchLinks, SECTOR_FILTERS, toCandidate } from '../../src/discovery';
import { loadLocalities } from '../../src/discovery/types';
import { openDb } from '../../src/leads/db';
import { applyImport, previewImport } from '../../src/leads/import';
import { listCompanies } from '../../src/leads/repo';

const els = (extra: any[] = []) => ({ elements: [
  { type: 'node', id: 1, lat: -26.17, lon: -58.18, tags: { name: 'Hotel Uno (ficticio)', tourism: 'hotel', website: 'http://www.hoteluno-ficticio.test/', phone: '+54 370 4000001', 'addr:street': 'Av. 25 de Mayo', 'addr:housenumber': '100' } },
  { type: 'way', id: 2, center: { lat: -26.18, lon: -58.17 }, tags: { name: 'Hostel Dos (ficticio)', tourism: 'hostel', 'contact:website': 'hosteldos-ficticio.test' } },
  { type: 'node', id: 3, lat: 0, lon: 0, tags: { name: 'Hotel Tres (ficticio)', tourism: 'hotel', website: 'https://www.facebook.com/hoteltres' } },
  { type: 'node', id: 4, lat: 0, lon: 0, tags: { name: 'Hotel Cuatro (ficticio)', tourism: 'hotel', 'contact:instagram': 'hotelcuatro' } },
  { type: 'node', id: 5, lat: 0, lon: 0, tags: { tourism: 'hotel' } },
  { type: 'node', id: 1, lat: 0, lon: 0, tags: { name: 'Hotel Uno (ficticio)', tourism: 'hotel' } },
  ...extra] });
const okFetch = (body: unknown, calls: { n: number }): typeof fetch => (async () => { calls.n++; return new Response(JSON.stringify(body), { status: 200 }); }) as never;

test('descubrimiento: proveedores registrados, fuentes futuras deshabilitadas y ninguna paga ni con clave', () => {
  const ps = listProviders();
  assert.deepEqual(ps.map((p) => p.id), ['tavily', 'osm'], 'Tavily principal, OpenStreetMap secundaria');
  assert.ok(ps.every((p) => p.paid === false));
  assert.deepEqual(ps.map((p) => p.requiresKey), [true, false]);
  assert.ok(PLANNED_SOURCES.some((s) => s.id === 'google-places') && PLANNED_SOURCES.every((s) => !('search' in s)), 'las fuentes futuras no están implementadas');
});

test('localidades: Formosa Capital activa y NEA preparado (inactivo)', () => {
  const l = loadLocalities();
  assert.equal(l.find((x) => x.id === 'formosa')!.activa, true);
  assert.ok(l.filter((x) => x.provincia === 'Formosa').length >= 5);
  assert.ok(l.some((x) => ['Chaco', 'Corrientes', 'Misiones'].includes(x.provincia) && x.activa === false));
  assert.ok(l.every((x) => x.lat < 0 && x.lon < 0 && x.radioM > 0));
});

test('OSM: la consulta usa los filtros del rubro y rechaza rubros sin mapa', () => {
  const q = buildQuery({ localityId: 'formosa', sector: 'hoteleria' }, -26.17, -58.18, 9000);
  assert.match(q, /tourism/); assert.match(q, /around:9000,-26.17,-58.18/); assert.match(q, /out tags center/);
  for (const s of ['hoteleria', 'inmobiliaria', 'automotores', 'salud', 'educacion', 'construccion', 'gastronomia', 'servicios-profesionales', 'comercio-local']) assert.ok(SECTOR_FILTERS[s], s);
  assert.throws(() => buildQuery({ localityId: 'formosa', sector: 'comercio-electronico' }, 0, 0, 1), /no se descubre por mapa/);
});

test('OSM: un sitio no informado NO es «sin sitio»; las redes sociales no se toman por sitio web; se descartan sin nombre y repetidos', async () => {
  const calls = { n: 0 };
  const r = await osmProvider.search({ localityId: 'formosa', sector: 'hoteleria' }, { fetchImpl: okFetch(els(), calls) });
  assert.equal(r.candidates.length, 4); assert.equal(r.stats.withoutName, 1); assert.equal(r.stats.withWebsite, 2);
  const by = Object.fromEntries(r.candidates.map((c) => [c.name, c]));
  assert.equal(by['Hotel Uno (ficticio)'].website, 'http://www.hoteluno-ficticio.test/'); assert.equal(by['Hotel Uno (ficticio)'].siteStatus, 'informado');
  assert.equal(by['Hostel Dos (ficticio)'].website, 'hosteldos-ficticio.test');
  assert.equal(by['Hotel Tres (ficticio)'].website, null, 'facebook no es sitio web'); assert.equal(by['Hotel Tres (ficticio)'].socials.facebook, 'https://www.facebook.com/hoteltres'); assert.equal(by['Hotel Tres (ficticio)'].siteStatus, 'no-informado');
  assert.equal(by['Hotel Cuatro (ficticio)'].socials.instagram, 'hotelcuatro');
  assert.ok(r.notes.some((n) => /NO significa que la empresa no tenga/.test(n)), 'se aclara que no registrar un sitio no implica que no exista');
  assert.ok(r.notes.some((n) => /OpenStreetMap contributors/.test(n)), 'atribución');
  assert.deepEqual(r.candidates.slice(0, 2).map((c) => c.siteStatus), ['informado', 'informado'], 'primero los que informan sitio');
  assert.equal(by['Hotel Uno (ficticio)'].address, 'Av. 25 de Mayo 100'); assert.equal(by['Hotel Uno (ficticio)'].province, 'Formosa'); assert.equal(by['Hotel Uno (ficticio)'].sourceUrl, 'https://www.openstreetmap.org/node/1');
  assert.equal(by['Hostel Dos (ficticio)'].lat, -26.18, 'usa el centro de las áreas');
});

test('OSM: caché de 7 días, error claro si el servicio limita el uso y reintento en el espejo', async () => {
  const db = openDb(':memory:');
  const calls = { n: 0 };
  const f = okFetch(els(), calls);
  const a = await discover(db, 'osm', { localityId: 'formosa', sector: 'hoteleria' }, { fetchImpl: f });
  assert.equal(a.cached, false); assert.equal(calls.n, 1);
  const b = await discover(db, 'osm', { localityId: 'formosa', sector: 'hoteleria' }, { fetchImpl: f });
  assert.equal(b.cached, true); assert.equal(calls.n, 1, 'no vuelve a consultar la fuente');
  assert.ok(b.notes.some((n) => /guardado hace menos de 7 días/.test(n)));
  const viejo = await discover(db, 'osm', { localityId: 'formosa', sector: 'hoteleria' }, { fetchImpl: f, now: () => Date.now() + 8 * 86400000 });
  assert.equal(viejo.cached, false); assert.equal(calls.n, 2, 'caché vencida');
  let k = 0;
  const flaky = (async () => (k++ === 0 ? new Response('busy', { status: 429 }) : new Response(JSON.stringify(els()), { status: 200 }))) as never;
  assert.equal((await osmProvider.search({ localityId: 'formosa', sector: 'salud' }, { fetchImpl: flaky })).candidates.length, 4, 'usa el espejo si el principal limita');
  const limit = (async () => new Response('x', { status: 429 })) as never;
  await assert.rejects(() => osmProvider.search({ localityId: 'formosa', sector: 'educacion' }, { fetchImpl: limit }), /No se pudo consultar OpenStreetMap.*429/);
  await assert.rejects(() => discover(db, 'osm', { localityId: 'no-existe', sector: 'salud' }), /Localidad desconocida/);
  await assert.rejects(() => discover(db, 'google-places', { localityId: 'formosa', sector: 'salud' }), /Fuente desconocida/);
});

test('descubrimiento → registro: comparte la validación y los duplicados del CSV; una empresa sin sitio informado es válida', async () => {
  const db = openDb(':memory:');
  const r = await osmProvider.search({ localityId: 'formosa', sector: 'hoteleria' }, { fetchImpl: okFetch(els(), { n: 0 }) });
  const rows = candidatesToRows(r.candidates);
  const prev = previewImport(db, rows);
  assert.equal(prev.counts.nuevo, 4);
  const res = applyImport(db, prev);
  assert.equal(res.inserted.length, 4);
  const cs = listCompanies(db);
  assert.equal(cs.find((c) => c.name.startsWith('Hotel Tres'))!.domain, null);
  assert.match(cs.find((c) => c.name.startsWith('Hotel Tres'))!.notes ?? '', /no informado por la fuente \(no equivale a que no tenga\)/);
  assert.equal(cs.find((c) => c.name.startsWith('Hotel Uno'))!.domain, 'hoteluno-ficticio.test');
  assert.match(cs.find((c) => c.name.startsWith('Hotel Uno'))!.source ?? '', /OpenStreetMap · https:\/\/www.openstreetmap.org\/node\/1/);
  assert.equal(cs.find((c) => c.name.startsWith('Hotel Uno'))!.publicData.contact?.phone, '+54 370 4000001');
  // buscar de nuevo: todo figura como ya agregado, no se duplica
  const again = previewImport(db, rows);
  assert.equal(again.counts['duplicado-dominio'], 2);
  assert.equal(applyImport(db, again).inserted.length, 0);
  assert.equal(listCompanies(db).length, 4);
  assert.equal(toCandidate({ type: 'node', id: 9, tags: {} }, { localityId: 'formosa', sector: 'salud' }, { nombre: 'Formosa', provincia: 'Formosa', pais: 'Argentina' }), null);
});

test('búsqueda manual: los enlaces apuntan a buscadores y no se automatiza ninguna extracción', () => {
  const l = searchLinks('Hotel "Uno"', 'Formosa');
  assert.ok(l.length >= 4);
  for (const x of l) { const u = new URL(x.url); assert.ok(/google|duckduckgo|bing/.test(u.hostname), u.hostname); assert.match(decodeURIComponent(u.search + u.pathname), /Hotel/); }
});
