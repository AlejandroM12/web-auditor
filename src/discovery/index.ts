import type { Db } from '../leads/db';
import { now } from '../leads/db';
import { loadLocalities, type Candidate, type DiscoveryProvider, type DiscoveryQuery, type DiscoveryResult, type ProviderContext } from './types';
import { osmProvider, SECTOR_FILTERS } from './osm';
import { tavilyProvider, tavilyConfigured } from './tavily';
import { creditsPort } from './credits';

export * from './types';
export { osmProvider, SECTOR_FILTERS, buildQuery, toCandidate } from './osm';
export { tavilyProvider, tavilyConfigured, SECTOR_QUERIES, buildQueries } from './tavily';
export { creditsSummary, setLimit, getLimit, CreditLimitError } from './credits';

const registry = new Map<string, DiscoveryProvider>([[tavilyProvider.id, tavilyProvider], [osmProvider.id, osmProvider]]);
export const registerProvider = (p: DiscoveryProvider) => { registry.set(p.id, p); };
export const listProviders = () => [...registry.values()].map(({ search: _s, ...p }) => p);

/** Fuentes pensadas pero NO implementadas (sin integraciones pagas). Se muestran deshabilitadas para que quede clara la dirección. */
export const PLANNED_SOURCES = [
  { id: 'directorios', name: 'Directorios públicos', note: 'Cada uno tiene sus propios términos; por ahora alta manual o CSV.' },
  { id: 'google-places', name: 'Google Places (pago)', note: 'No implementado: requiere clave y tarjeta, y sus términos limitan guardar los datos.' },
];

export const SECTORS_FOR_DISCOVERY = [
  { id: 'hoteleria', nombre: 'Hotelería' }, { id: 'inmobiliaria', nombre: 'Inmobiliarias' }, { id: 'automotores', nombre: 'Automotores' }, { id: 'salud', nombre: 'Salud' },
  { id: 'educacion', nombre: 'Educación' }, { id: 'construccion', nombre: 'Constructoras' }, { id: 'gastronomia', nombre: 'Gastronomía' },
  { id: 'servicios-profesionales', nombre: 'Servicios profesionales' }, { id: 'comercio-local', nombre: 'Comercios' },
];

/** Caché de resultados en SQLite (7 días) para no repetir consultas a una fuente pública con límites de uso. */
export function dbCache(db: Db): NonNullable<ProviderContext['cache']> {
  return {
    get: (key) => (db.prepare('SELECT at, json FROM discovery_cache WHERE key = ?').get(key) as { at: string; json: string } | undefined) ?? null,
    set: (key, json) => { db.prepare('INSERT OR REPLACE INTO discovery_cache (key, at, json) VALUES (?, ?, ?)').run(key, now(), json); },
  };
}

export async function discover(db: Db | null, providerId: string, q: DiscoveryQuery, ctx: ProviderContext = {}): Promise<DiscoveryResult> {
  const p = registry.get(providerId);
  if (!p) throw new Error(`Fuente desconocida «${providerId}»`);
  if (!p.ready) throw new Error(`La fuente «${p.name}» todavía no está implementada`);
  return p.search(q, { cache: db ? dbCache(db) : undefined, credits: db && p.id === 'tavily' ? creditsPort(db) : undefined, ...ctx });
}

/** Convierte candidatos en filas de importación (las mismas que usa el CSV): comparte validación, normalización y detección de duplicados. */
export function candidatesToRows(cs: Candidate[]): Record<string, unknown>[] {
  return cs.map((c) => ({
    nombre: c.name, sector: c.sector, localidad: c.city ?? '', provincia: c.province ?? '', pais: c.country ?? '', web: c.website ?? '',
    instagram: c.socials.instagram ?? '', facebook: c.socials.facebook ?? '', linkedin: c.socials.linkedin ?? '', tiktok: c.socials.tiktok ?? '', youtube: c.socials.youtube ?? '', x: c.socials.x ?? '',
    email: c.email ?? '', telefono: c.phone ?? '', direccion: c.address ?? '', fuente: `${c.source}${c.sourceUrl ? ' · ' + c.sourceUrl : ''}`,
    observaciones: c.website ? (c.confidence ? `Sitio ${c.confidence} (${(c.evidence ?? []).join('; ') || 'sin señales'}). Encontrado por búsqueda web.` : '') : 'Sitio web no informado por la fuente (no equivale a que no tenga).',
    'confianza sitio': c.confidence ?? '', 'evidencia sitio': (c.evidence ?? []).join('; '),
  }));
}

/** Enlaces para buscar A MANO el sitio de una empresa (se abren en el navegador; la herramienta no automatiza ni extrae resultados de buscadores). */
export function searchLinks(name: string, city?: string | null): { label: string; url: string }[] {
  const q = encodeURIComponent([`"${name}"`, city ?? 'Formosa'].join(' '));
  const qs = encodeURIComponent(`${name} ${city ?? 'Formosa'}`);
  return [
    { label: 'Buscar en Google', url: `https://www.google.com/search?q=${q}` },
    { label: 'Buscar en DuckDuckGo', url: `https://duckduckgo.com/?q=${q}` },
    { label: 'Buscar en Bing', url: `https://www.bing.com/search?q=${q}` },
    { label: 'Google Maps', url: `https://www.google.com/maps/search/${qs}` },
    { label: 'Instagram / Facebook (vía Google)', url: `https://www.google.com/search?q=${encodeURIComponent(`${name} ${city ?? 'Formosa'} (site:instagram.com OR site:facebook.com)`)}` },
  ];
}

export const localities = () => loadLocalities();
export const discoverySectorsAvailable = Object.keys(SECTOR_FILTERS);
