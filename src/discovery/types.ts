import fs from 'node:fs';

export interface Locality { id: string; nombre: string; provincia: string; pais: string; lat: number; lon: number; radioM: number; activa: boolean }
export const loadLocalities = (file = 'data/localidades.json'): Locality[] => JSON.parse(fs.readFileSync(file, 'utf8')).localidades;

export interface DiscoveryQuery { localityId: string; sector: string; text?: string; limit?: number; refresh?: boolean }

/** Candidato encontrado por una fuente. «website: null» significa NO INFORMADO por la fuente, nunca «la empresa no tiene sitio». */
export interface Candidate {
  key: string;                       // estable por fuente (p. ej. osm:node/123)
  name: string; sector: string; city: string | null; province: string | null; country: string | null;
  website: string | null; socials: Record<string, string>; phone: string | null; email: string | null; address: string | null;
  lat: number | null; lon: number | null;
  source: string; sourceUrl: string | null; attribution: string | null;
  siteStatus: 'informado' | 'no-informado';
  /** Solo búsqueda web: qué tan probable es que el dominio sea el sitio propio de una empresa local, y por qué. */
  confidence?: 'confirmado' | 'plausible' | 'dudoso'; evidence?: string[]; doubts?: string[];
}

export interface DiscoveryResult {
  provider: string; query: DiscoveryQuery; locality: Locality; candidates: Candidate[]; fetchedAt: string; cached: boolean;
  stats: { total: number; withWebsite: number; withoutName: number; truncated: boolean; excluded?: Record<string, number>; duplicates?: number };
  credits?: { spent: number; used: number; limit: number };
  notes: string[];
}

export interface CreditsPort { used(): number; limit(): number; record(credits: number, note: string): void }
export interface ProviderContext { fetchImpl?: typeof fetch; credits?: CreditsPort; apiKey?: string; cache?: { get(key: string): { at: string; json: string } | null; set(key: string, json: string): void }; contactEmail?: string | null; now?: () => number }

/**
 * Interfaz de proveedores de descubrimiento. Hoy: OpenStreetMap (gratis). El alta manual y la importación CSV usan el registro directamente.
 * Para sumar otra fuente (búsqueda web, un directorio, una API paga) se implementa esta interfaz y se registra en src/discovery/index.ts;
 * ninguna integración paga está implementada.
 */
export interface DiscoveryProvider {
  id: string; name: string; description: string; paid: false; requiresKey: boolean; ready: boolean;
  sectors: string[];
  search(q: DiscoveryQuery, ctx?: ProviderContext): Promise<DiscoveryResult>;
}
