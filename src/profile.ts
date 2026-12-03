import type { Category, Finding } from './types';
import type { TestKit } from './phases/functional';

export type Draft = Omit<Finding, 'id' | 'validation'> & { validation?: Finding['validation'] };

/** Evidencia cargada de reports/<slug>/evidence/*.json */
export interface Evidence { discover: any; perf: any; lighthouse: any; seo: any; a11y: any; ui: any; functional: any; root: string }

export interface Narrative {
  summary?: string[]; positives?: string[]; limitations?: string[]; nextSteps?: string[]; prototype?: string[];
  /** claves de hallazgos que encabezan el resumen ejecutivo */
  topKeys?: string[];
}

/** Hooks de informe: texto específico de un sitio/sector. El motor base nunca los inventa. */
export interface ReportHooks {
  labelUrl?(path: string): string;
  /** secciones Markdown añadidas al informe técnico / SEO / accesibilidad / funcional */
  technicalExtra?(ev: Evidence, base: string): string;
  seoExtra?(ev: Evidence, base: string): string;
  a11yExtra?(ev: Evidence, base: string): string;
  functionalExtra?(ev: Evidence, base: string): string;
  /** sustituye el informe de oportunidades comerciales genérico */
  businessMd?(ev: Evidence, base: string, findingsMd: (cats: Category[]) => string): string;
  kpis?(ev: Evidence, base: string): [string, string, string][];
  screenshots?: [string, number][];
}

/**
 * Perfil de un sitio concreto (o de un sector). Es opcional: sin perfil el motor produce un informe completo
 * y genérico. Un perfil declara los hosts que puede auditar para que sus conclusiones nunca se apliquen a otro sitio.
 */
export interface SiteProfile {
  id: string;
  sector: string;
  /** dominios (sin www) a los que aplica; el motor se niega a usarlo en otros */
  hosts: string[];
  flows?(kit: TestKit, mk: (w: number) => Promise<TestKit>): Promise<void>;
  /** reglas propias: si repiten la clave de una genérica, la sustituyen */
  findings?(ev: Evidence): Draft[];
  narrative?: Narrative;
  report?: ReportHooks;
}

export async function loadProfile(id: string | undefined, baseUrl: string): Promise<SiteProfile | null> {
  if (!id) return null;
  if (!/^[a-z0-9-]+$/i.test(id)) throw new Error(`Nombre de perfil inválido: ${id}`);
  let mod: any;
  try { mod = await import(`../profiles/${id}/index.ts`); } catch (e) { throw new Error(`No se pudo cargar el perfil "${id}": ${(e as Error).message}`); }
  const p: SiteProfile = mod.profile;
  const host = new URL(baseUrl).hostname.replace(/^www\./, '');
  if (!p.hosts.some((h) => host === h || host.endsWith('.' + h))) {
    throw new Error(`El perfil "${id}" solo aplica a ${p.hosts.join(', ')}; no se usa sobre ${host} para evitar mezclar conclusiones de otro sitio.`);
  }
  return p;
}
