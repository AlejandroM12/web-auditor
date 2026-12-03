export type Severity = 'Crítico' | 'Alto' | 'Medio' | 'Bajo' | 'Oportunidad de mejora';
export type Category =
  | 'Técnico' | 'Rendimiento' | 'SEO' | 'UI/UX' | 'Accesibilidad' | 'Funcional' | 'Comercial' | 'Seguridad/Privacidad';
/** comprobado = reproducido con evidencia; hipotesis = plausible pero no verificada; recomendacion = mejora sugerida */
export type FindingKind = 'comprobado' | 'hipotesis' | 'recomendacion';
/** automatica = regla determinista; pendiente-revision = requiere criterio humano antes de ir al informe comercial */
export type Validation = 'automatica' | 'pendiente-revision' | 'aprobado' | 'descartado';

export interface Finding {
  /** Identificador estable: prefijo de categoría + hash de (clave de regla + host). No depende del orden. */
  id: string;
  /** Clave de la regla que lo originó */
  key: string;
  validation: Validation;
  category: Category;
  kind: FindingKind;
  title: string;
  url: string;
  description: string;
  severity: Severity;
  evidence: string[];
  steps: string[];
  technicalImpact: string;
  businessImpact: string;
  solution: string;
  complexity: 'Baja' | 'Media' | 'Alta';
  confidence: 'Alta' | 'Media' | 'Baja';
  expected?: string;
  observed?: string;
}

export type LevelName = 'rapida' | 'estandar' | 'exhaustiva';

/** Límites de una modalidad de auditoría (ver src/levels.ts) */
export interface Limits {
  phases: string[];
  crawlPages: number;        // páginas rastreadas por discover
  phasePages: number;        // páginas medidas por fase (perf, a11y, ui, seo)
  runs: number;              // corridas por medición
  viewports: number[];       // anchos de captura
  overflowWidths: number[];  // anchos extra para desbordamiento
  lighthouseTargets: number; // páginas móviles adicionales a la home en Lighthouse
  lighthouseDesktop: boolean;
  observeMs: number;         // espera tras load en perf
  maxRequests: number;       // tope de navegaciones y solicitudes directas propias
  maxDurationMs: number;     // tope de duración total (se comprueba entre pasos)
  concurrency: 1;            // un navegador a la vez (PC modesta)
}

export interface AuditConfig {
  /** URL de origen, p. ej. https://ejemplo.com/ */
  baseUrl: string;
  slug: string;
  outDir: string;
  /** Pausa mínima entre navegaciones (ms) para no cargar el sitio */
  politenessMs: number;
  maxCrawlPages: number;
  viewports: number[];
  runs: number;
  userAgentSuffix: string;
  level: LevelName;
  limits: Limits;
  /** Permite destinos privados/localhost (solo fixtures y demos propias). Por defecto bloqueados. */
  allowPrivate: boolean;
  /** Perfil de sitio opcional (profiles/<id>); nunca se deduce del slug */
  profile?: string;
  /** Rubro (opcional): activa hipótesis de funciones esperadas del sector */
  sector?: string;
  /** Epoch ms límite de la corrida */
  deadline: number;
  /** Contador compartido de solicitudes propias (tope limits.maxRequests) */
  budget: { requests: number; writes?: string[] };
}

/** El sitio impide el acceso automatizado: se informa y se detiene, nunca se elude. */
export class AuditBlockedError extends Error {
  constructor(public reason: string) { super(reason); this.name = 'AuditBlockedError'; }
}
/** Una fase no puede garantizar las restricciones de solo lectura: se omite y queda registrada como no ejecutada. */
export class PhaseNotRunError extends Error {
  constructor(public reason: string) { super(reason); this.name = 'PhaseNotRunError'; }
}
/** La corrida alcanzó un límite de su modalidad (duración o solicitudes). */
export class AuditLimitError extends Error {
  constructor(public reason: string) { super(reason); this.name = 'AuditLimitError'; }
}
