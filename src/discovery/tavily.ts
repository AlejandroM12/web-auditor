import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { assessSite, classifyUrl, cleanTitle, EXCLUDE_DOMAINS } from './classify';
import { CreditLimitError, MAX_CREDITS_PER_SEARCH } from './credits';
import { loadLocalities, type Candidate, type DiscoveryProvider, type DiscoveryQuery, type DiscoveryResult, type ProviderContext } from './types';

/**
 * Búsqueda web con Tavily (fuente principal). Cada búsqueda del usuario hace como máximo 3 consultas `basic` (1 crédito c/u).
 * La clave se lee del servidor (.env) y nunca viaja al navegador ni se escribe en logs.
 */
export const TAVILY_ENDPOINT = 'https://api.tavily.com/search';
const CACHE_DAYS = 7;

/** Consultas por rubro (3 por búsqueda; se adaptan a la localidad elegida). */
export const SECTOR_QUERIES: Record<string, string[]> = {
  inmobiliaria: ['inmobiliaria Formosa capital propiedades venta alquiler', 'martillero corredor público inmobiliario Formosa', 'inmobiliaria en Formosa sitio web oficial contacto'],
  hoteleria: ['hotel Formosa capital habitaciones reservas web oficial', 'hospedaje apart hotel Formosa ciudad', 'hotel en Formosa Argentina contacto tarifas'],
  automotores: ['concesionaria autos Formosa 0km usados', 'agencia oficial vehículos Formosa capital', 'venta de autos y camionetas Formosa concesionario'],
  construccion: ['constructora Formosa obras construcción empresa', 'empresa constructora Formosa capital viviendas proyectos', 'arquitectura y construcción Formosa estudio'],
  salud: ['clínica sanatorio Formosa capital turnos', 'sanatorio privado Formosa especialidades', 'centro médico Formosa capital'],
  educacion: ['instituto colegio privado Formosa capital inscripción', 'universidad instituto terciario Formosa carreras', 'escuela jardín privado Formosa'],
  'servicios-profesionales': ['estudio jurídico abogados Formosa capital', 'estudio contable contadores Formosa', 'escribanía Formosa capital'],
  'comercio-local': ['comercio tienda Formosa capital venta online', 'casa de electrodomésticos muebles Formosa', 'ferretería supermercado Formosa tienda web'],
  gastronomia: ['restaurante Formosa capital menú reservas', 'parrilla cervecería bar Formosa', 'cafetería panadería pastelería Formosa'],
};

/** Clave de la API: variable de entorno o archivo .env local. Nunca se registra. */
export function tavilyKey(envFile = '.env'): string {
  if (process.env.TAVILY_API_KEY) return process.env.TAVILY_API_KEY.trim();
  try {
    for (const l of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
      const m = l.match(/^\s*TAVILY_API_KEY\s*=\s*(.*)\s*$/);
      if (m) return m[1].replace(/^["']|["']$/g, '').trim();
    }
  } catch { /* sin .env */ }
  return '';
}
export const tavilyConfigured = () => !!tavilyKey();

/** Hasta 3 consultas: las del rubro, o combinando el texto libre con la localidad. */
export function buildQueries(q: DiscoveryQuery, city: string): string[] {
  const place = city.replace(/\s*\(.*\)$/, '');
  const adapt = (s: string) => (place === 'Formosa' ? s : s.replace(/Formosa( capital| ciudad)?/g, place));
  const base = (SECTOR_QUERIES[q.sector] ?? []).map(adapt);
  const text = (q.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!text) {
    if (!base.length) throw new Error(`No hay consultas definidas para el rubro «${q.sector}»: escribir un texto de búsqueda`);
    return base.slice(0, MAX_CREDITS_PER_SEARCH);
  }
  const out = [`${text} ${place}`, `${text} ${place} sitio oficial contacto`];
  out.push(base[0] ? `${base[0]} ${text}` : `${text} empresa ${place} Argentina`);
  return out.slice(0, MAX_CREDITS_PER_SEARCH);
}

interface TResult { title: string; url: string; content: string }
interface Raw { at: string; results: TResult[] }
const qKey = (query: string) => `tavily:q:${createHash('sha1').update(query).digest('hex')}`;

async function runQuery(query: string, ctx: ProviderContext, refresh: boolean, key: string): Promise<{ results: TResult[]; spent: number }> {
  if (!refresh && ctx.cache) {
    const hit = ctx.cache.get(qKey(query));
    if (hit && Date.now() - Date.parse(hit.at) < CACHE_DAYS * 86400_000) return { results: (JSON.parse(hit.json) as Raw).results, spent: 0 };
  }
  const credits = ctx.credits;
  if (credits && credits.used() + 1 > credits.limit()) throw new CreditLimitError(`Se alcanzó el límite mensual local de créditos (${credits.used()} de ${credits.limit()}). Se puede subir el límite en la pantalla de búsqueda.`);
  const f = ctx.fetchImpl ?? fetch;
  const res = await f(TAVILY_ENDPOINT, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({ query, search_depth: 'basic', max_results: 10, topic: 'general', country: 'argentina', exclude_domains: EXCLUDE_DOMAINS, include_usage: true }),
    signal: AbortSignal.timeout(45_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Tavily respondió HTTP ${res.status}${res.status === 401 ? ' (clave inválida)' : res.status === 429 ? ' (límite de uso de Tavily)' : ''}: ${text.replace(key, '***').slice(0, 160)}`);
  const json = JSON.parse(text);
  const spent = typeof json.usage?.credits === 'number' ? json.usage.credits : 1;
  credits?.record(spent, query.slice(0, 120));
  const results: TResult[] = (json.results ?? []).map((r: any) => ({ title: String(r.title ?? ''), url: String(r.url ?? ''), content: String(r.content ?? '').slice(0, 600) }));
  ctx.cache?.set(qKey(query), JSON.stringify({ at: new Date().toISOString(), results } satisfies Raw));
  return { results, spent };
}

export const tavilyProvider: DiscoveryProvider = {
  id: 'tavily', name: 'Búsqueda web (Tavily)', ready: true, paid: false, requiresKey: true,
  description: 'Fuente principal: busca sitios propios por localidad, rubro y texto libre (hasta 3 créditos por búsqueda; plan gratuito de 1.000 al mes). Excluye redes, portales, marketplaces y directorios.',
  sectors: Object.keys(SECTOR_QUERIES),
  async search(q: DiscoveryQuery, ctx: ProviderContext = {}): Promise<DiscoveryResult> {
    const loc = loadLocalities().find((l) => l.id === q.localityId);
    if (!loc) throw new Error(`Localidad desconocida «${q.localityId}»`);
    const key = ctx.apiKey ?? tavilyKey();
    if (!key) throw new Error('Falta TAVILY_API_KEY: agregarla al archivo .env y reiniciar la aplicación.');
    const queries = buildQueries(q, loc.nombre);
    const notes: string[] = [];
    let spent = 0, cached = true, failed: string | null = null;
    const batches: { results: TResult[] }[] = [];
    for (const query of queries) {
      try {
        const r = await runQuery(query, ctx, !!q.refresh, key);
        batches.push(r); spent += r.spent; if (r.spent) cached = false;
      } catch (e) {
        if (!batches.length) throw e;
        failed = (e as Error).message; break;
      }
    }
    if (failed) notes.push(`Búsqueda incompleta: ${failed}`);
    const city = loc.nombre.replace(/\s*\(.*\)$/, '');
    const seen = new Map<string, Candidate>();
    const excluded: Record<string, number> = {};
    let duplicates = 0, total = 0;
    for (const { results } of batches) for (const r of results) {
      total++;
      const c = classifyUrl(r.url);
      if (c.kind !== 'propio-candidato' && c.kind !== 'plataforma-gratuita') { excluded[c.kind] = (excluded[c.kind] ?? 0) + 1; continue; }
      if (seen.has(c.domain)) { duplicates++; continue; }
      const a = assessSite({ domain: c.domain, kind: c.kind, title: r.title, content: r.content });
      let origin = c.domain; try { origin = new URL(r.url).host; } catch { /* usa el dominio */ }
      seen.set(c.domain, {
        key: `tavily:${c.domain}`, name: cleanTitle(r.title) || c.domain, sector: q.sector, city, province: loc.provincia, country: loc.pais,
        website: `${/^http:/i.test(r.url) ? 'http' : 'https'}://${origin}/`, socials: {}, phone: null, email: null, address: null, lat: null, lon: null,
        source: 'Tavily (búsqueda web)', sourceUrl: r.url, attribution: null, siteStatus: 'informado', confidence: a.confidence, evidence: a.signals, doubts: a.doubts,
      });
    }
    const candidates = [...seen.values()].sort((x, y) => Number(y.confidence === 'plausible') - Number(x.confidence === 'plausible') || x.name.localeCompare(y.name));
    const exTotal = Object.values(excluded).reduce((s, n) => s + n, 0);
    if (exTotal) notes.push(`Se descartaron ${exTotal} resultados que no son sitio propio (${Object.entries(excluded).map(([k, n]) => `${n} ${k}`).join(', ')}).`);
    notes.push('«Plausible» y «dudoso» son estimaciones a partir del texto de los resultados: confirmar el sitio antes de proponer algo. Que el texto diga «Formosa» no prueba que el sitio sea de una empresa local.');
    notes.push('Resultados de Tavily: se guardan solo datos de la empresa (nombre, dominio, fuente y fecha).');
    return { provider: 'tavily', query: q, locality: loc, candidates, fetchedAt: new Date().toISOString(), cached, notes,
      stats: { total, withWebsite: candidates.length, withoutName: 0, truncated: false, excluded, duplicates },
      credits: ctx.credits ? { spent, used: ctx.credits.used(), limit: ctx.credits.limit() } : { spent, used: spent, limit: 0 } };
  },
};
