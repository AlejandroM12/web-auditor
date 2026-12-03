import { loadLocalities, type Candidate, type DiscoveryProvider, type DiscoveryQuery, type DiscoveryResult, type ProviderContext } from './types';

/** Filtros de OpenStreetMap por rubro. Se consulta con una sola solicitud (unión de filtros) y se guarda en caché. */
export const SECTOR_FILTERS: Record<string, string[]> = {
  hoteleria: ['nwr["tourism"~"^(hotel|hostel|guest_house|motel|apartment|chalet)$"]'],
  inmobiliaria: ['nwr["office"="estate_agent"]', 'nwr["shop"="estate_agent"]'],
  automotores: ['nwr["shop"~"^(car|car_repair|car_parts|motorcycle|tyres)$"]', 'nwr["amenity"="car_rental"]'],
  salud: ['nwr["amenity"~"^(clinic|doctors|dentist|pharmacy|hospital)$"]', 'nwr["healthcare"]'],
  educacion: ['nwr["amenity"~"^(school|college|university|language_school|kindergarten|music_school|driving_school)$"]'],
  construccion: ['nwr["office"="construction_company"]', 'nwr["craft"~"^(builder|carpenter|electrician|plumber|roofer|painter)$"]', 'nwr["shop"~"^(hardware|doityourself|trade)$"]'],
  gastronomia: ['nwr["amenity"~"^(restaurant|cafe|bar|fast_food|pub|ice_cream)$"]'],
  'servicios-profesionales': ['nwr["office"~"^(lawyer|accountant|architect|consulting|notary|insurance|financial|company)$"]'],
  'comercio-local': ['nwr["shop"]'],
};

const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const SOCIAL = /(^|\.)(facebook|fb|instagram|linktr\.ee|wa\.me|api\.whatsapp|tiktok|twitter|x)\.(com|me|ee)$/i;
export const ATTRIBUTION = '© OpenStreetMap contributors (ODbL)';

export function buildQuery(q: DiscoveryQuery, lat: number, lon: number, radius: number): string {
  const around = `(around:${Math.round(radius)},${lat},${lon})`;
  const filters = SECTOR_FILTERS[q.sector];
  if (!filters) throw new Error(`El rubro «${q.sector}» no se descubre por mapa (OpenStreetMap). Rubros disponibles: ${Object.keys(SECTOR_FILTERS).join(', ')}`);
  return `[out:json][timeout:40];\n(\n${filters.map((f) => `  ${f}${around};`).join('\n')}\n);\nout tags center 400;`;
}

const host = (u: string) => { try { return new URL(/^https?:\/\//i.test(u) ? u : `http://${u}`).hostname.replace(/^www\./, ''); } catch { return ''; } };
const first = (t: Record<string, string>, ...ks: string[]) => { for (const k of ks) if (t[k]?.trim()) return t[k].trim(); return null; };

/** Convierte un elemento OSM en candidato. Un «website» que en realidad es una red social se guarda como red, no como sitio. */
export function toCandidate(el: any, q: DiscoveryQuery, loc: { nombre: string; provincia: string; pais: string }): Candidate | null {
  const t: Record<string, string> = el.tags ?? {};
  const name = (t.name ?? '').trim();
  if (!name) return null;
  const rawSite = first(t, 'website', 'contact:website', 'url');
  const socials: Record<string, string> = {};
  for (const [k, kind] of [['contact:instagram', 'instagram'], ['contact:facebook', 'facebook'], ['contact:linkedin', 'linkedin'], ['contact:tiktok', 'tiktok'], ['contact:youtube', 'youtube'], ['contact:twitter', 'x']] as const) { if (t[k]) socials[kind] = t[k]; }
  let website: string | null = null;
  if (rawSite) {
    const h = host(rawSite);
    if (/facebook|fb\.com/.test(h)) socials.facebook ??= rawSite;
    else if (/instagram/.test(h)) socials.instagram ??= rawSite;
    else if (h && !SOCIAL.test(h)) website = rawSite;
  }
  const type = el.type as string, id = el.id as number;
  const addr = [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' ') || null;
  return {
    key: `osm:${type}/${id}`, name, sector: q.sector, city: t['addr:city'] ?? loc.nombre.replace(/\s*\(.*\)$/, ''), province: loc.provincia, country: loc.pais,
    website, socials, phone: first(t, 'phone', 'contact:phone', 'contact:mobile'), email: first(t, 'email', 'contact:email'), address: addr,
    lat: el.lat ?? el.center?.lat ?? null, lon: el.lon ?? el.center?.lon ?? null,
    source: 'OpenStreetMap', sourceUrl: `https://www.openstreetmap.org/${type}/${id}`, attribution: ATTRIBUTION,
    siteStatus: website ? 'informado' : 'no-informado',
  };
}

export const osmProvider: DiscoveryProvider = {
  id: 'osm', name: 'OpenStreetMap', description: 'Mapa colaborativo y gratuito (licencia ODbL). Cobertura limitada en Formosa: muchos negocios no figuran o no tienen sitio cargado.',
  paid: false, requiresKey: false, ready: true, sectors: Object.keys(SECTOR_FILTERS),
  async search(q: DiscoveryQuery, ctx: ProviderContext = {}): Promise<DiscoveryResult> {
    const loc = loadLocalities().find((l) => l.id === q.localityId);
    if (!loc) throw new Error(`Localidad desconocida «${q.localityId}»`);
    const overpass = buildQuery(q, loc.lat, loc.lon, loc.radioM);
    const key = `osm:${q.localityId}:${q.sector}`;
    const now = ctx.now ?? Date.now;
    const notes = [
      'Que OpenStreetMap no registre un sitio web NO significa que la empresa no tenga uno: puede no estar cargado.',
      `Datos ${ATTRIBUTION}. Si los publica, hay que citar la fuente.`,
    ];
    let json: string, cached = false;
    const hit = ctx.cache?.get(key);
    if (hit && now() - Date.parse(hit.at) < 7 * 86_400_000) { json = hit.json; cached = true; notes.push('Resultado guardado hace menos de 7 días (no se volvió a consultar la fuente).'); }
    else {
      const f = ctx.fetchImpl ?? fetch;
      let last = '';
      json = '';
      for (const ep of ENDPOINTS) {
        try {
          const res = await f(ep, { method: 'POST', body: 'data=' + encodeURIComponent(overpass), headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': `AtajoLab-local/1.0 (herramienta personal de descubrimiento${ctx.contactEmail ? '; ' + ctx.contactEmail : ''})` }, signal: AbortSignal.timeout(60_000) });
          if (res.status === 429 || res.status === 504 || res.status === 503) { last = `HTTP ${res.status} (el servicio público está ocupado o limitó el uso)`; continue; }
          if (!res.ok) { last = `HTTP ${res.status}`; continue; }
          const text = await res.text();
          JSON.parse(text);
          json = text; break;
        } catch (e) { last = (e as Error).message; }
      }
      if (!json) throw new Error(`No se pudo consultar OpenStreetMap: ${last}. Probar más tarde; el servicio público limita el uso intensivo.`);
      ctx.cache?.set(key, json);
    }
    const els: any[] = JSON.parse(json).elements ?? [];
    let withoutName = 0;
    const seen = new Set<string>();
    const all: Candidate[] = [];
    for (const e of els) {
      const c = toCandidate(e, q, loc);
      if (!c) { withoutName++; continue; }
      if (seen.has(c.key)) continue; seen.add(c.key); all.push(c);
    }
    // primero los que informan sitio web (son el objetivo principal), luego por nombre
    all.sort((a, b) => Number(b.siteStatus === 'informado') - Number(a.siteStatus === 'informado') || a.name.localeCompare(b.name));
    const limit = q.limit ?? 200;
    const candidates = all.slice(0, limit);
    return { provider: 'osm', query: q, locality: loc, candidates, fetchedAt: new Date(now()).toISOString(), cached,
      stats: { total: all.length, withWebsite: all.filter((c) => c.siteStatus === 'informado').length, withoutName, truncated: all.length > limit }, notes };
  },
};
