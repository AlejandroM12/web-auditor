import fs from 'node:fs';
import type { Company, Need, ServiceState } from './repo';

export interface ServiceDef { id: string; nombre: string; tipo: 'servicio' | 'producto'; descripcion: string; fuente?: string }
export interface ServiceCatalog {
  servicios: ServiceDef[]; mapeoDesdeInformesComerciales: Record<string, string>; productosSoloPendientes: string[];
  afinidadPorRubro: { servicio: string; rubros: string[]; motivo: string }[];
}
export const loadServices = (file = 'data/servicios.json'): ServiceCatalog => JSON.parse(fs.readFileSync(file, 'utf8'));

/** Resumen compacto de una auditoría (se guarda con la corrida; el ranking y las necesidades se calculan desde aquí). */
export interface OppBrief { id: string; key: string; title: string; area: string; priority: 'Alta' | 'Media' | 'Baja'; confidence: 'Alta' | 'Media' | 'Baja'; kind: string; via: string; services: string[]; hasCapture: boolean }
export interface AuditSummary {
  level: string; platform: string | null; pages: number;
  counts: { comprobados: number; alta: number; media: number; baja: number; pendientes: number };
  top: OppBrief[]; all: OppBrief[];
  technical: { lighthouseMobile: number | null; findings: number };
  contactChannels: number | null;
}

const ORDER: Record<ServiceState, number> = { comprobada: 3, potencial: 2, pendiente: 1 };

/**
 * Necesidades → servicios. Regla de evidencia:
 *  - «comprobada»: un hallazgo comprobado respalda el servicio (y no es una limitación de la plataforma).
 *  - «potencial»: hay una razón objetiva pero no un problema medido (p. ej. empresa sin sitio web confirmado).
 *  - «pendiente»: hipótesis o ajuste de rubro; hay que confirmarlo con la empresa. Los PRODUCTOS (Agendia, Presupuestos, QR/NFC) y el
 *    comercio electrónico nunca pasan de «pendiente» sin confirmación humana.
 */
export function computeNeeds(c: Company, summary: AuditSummary | null, cat: ServiceCatalog = loadServices()): Need[] {
  const byId = new Map<string, Need>();
  const only = new Set(cat.productosSoloPendientes);
  const put = (serviceId: string, state: ServiceState, reason: string, evidence: string[] = []) => {
    const def = cat.servicios.find((s) => s.id === serviceId);
    if (!def) return;
    const st: ServiceState = only.has(serviceId) && state !== 'pendiente' ? 'pendiente' : state;
    const prev = byId.get(serviceId);
    if (prev) { prev.evidence = [...new Set([...prev.evidence, ...evidence])]; if (ORDER[st] > ORDER[prev.state]) { prev.state = st; prev.reason = reason; } return; }
    byId.set(serviceId, { serviceId, state: st, reason, evidence, product: def.tipo === 'producto' });
  };
  if (summary) {
    for (const o of summary.all) {
      if (o.via === 'plataforma') continue; // limitación de la plataforma: no es un servicio que podamos vender
      for (const s of o.services) {
        const id = cat.mapeoDesdeInformesComerciales[s];
        if (id) put(id, o.kind === 'comprobado' ? 'comprobada' : 'pendiente', o.kind === 'comprobado' ? `hallazgo comprobado: ${o.title}` : `por confirmar: ${o.title}`, [o.id]);
      }
    }
  }
  if (!c.domain && !c.website) put('desarrollo-web', 'potencial', 'sin sitio web confirmado (no equivale a «no tiene»: confirmar primero)');
  if (c.sector) for (const a of cat.afinidadPorRubro) if (a.rubros.includes(c.sector)) put(a.servicio, 'pendiente', `${a.motivo}`);
  return [...byId.values()].sort((a, b) => ORDER[b.state] - ORDER[a.state] || a.serviceId.localeCompare(b.serviceId));
}
