import type { Db } from './db';
import { ENGINE_VERSION, history, latestRun, refresh } from './pipeline';
import { loadRankingConfig } from './ranking';
import { listCompanies } from './repo';
import { loadServices } from './services';

export const EXPORT_SCHEMA = 'atajolab.leads/1';

const q = (v: unknown) => { const s = v == null ? '' : String(v); return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

/**
 * Exporta los candidatos y sus resultados. El JSON usa un esquema versionado («atajolab.leads/1»): es la interfaz prevista para
 * integrar el auditor con a separate follow-up tool sin duplicar funciones (Leads gestiona el seguimiento; aquí solo hay estado de contacto básico).
 */
export function exportCompanies(db: Db, opt: { format: 'json' | 'csv'; withResults?: boolean; includeExcluded?: boolean }): string {
  const cfg = loadRankingConfig(), cat = loadServices();
  const rows = listCompanies(db, { includeExcluded: opt.includeExcluded }).map((c0) => {
    const { company: c, ranking } = refresh(db, c0, cfg, cat);
    const last = latestRun(db, c.id);
    return { c, ranking, last, runs: opt.withResults ? history(db, c.id) : undefined };
  });
  if (opt.format === 'json') {
    return JSON.stringify({ schema: EXPORT_SCHEMA, exportedAt: new Date().toISOString(), engineVersion: ENGINE_VERSION,
      companies: rows.map(({ c, ranking, last, runs }) => ({ ...c, ranking: { score: ranking.score, calculated: ranking.calculated, confidence: ranking.confidence, source: ranking.source, pending: ranking.pending },
        lastAudit: last ? { id: last.id, level: last.level, status: last.status, startedAt: last.startedAt, findingsProven: last.findingsProven, reviewed: last.reviewed, topOpportunities: last.summary?.top.map((o) => o.title) ?? [] } : null,
        ...(runs ? { auditHistory: runs.map(({ summary, ...r }) => r) } : {}) })) }, null, 2) + '\n';
  }
  const head = ['id', 'nombre', 'sector', 'localidad', 'provincia', 'pais', 'dominio', 'sitio_web', 'instagram', 'facebook', 'linkedin', 'email', 'telefono', 'whatsapp', 'fuente', 'fecha_incorporacion',
    'verificacion', 'clasificacion', 'clasificacion_sugerida', 'estado_contacto', 'autorizada_nivel', 'servicios_potenciales', 'prioridad', 'confianza', 'origen_prioridad', 'ultima_auditoria', 'hallazgos_comprobados', 'observaciones'];
  const lines = [head.join(',')];
  for (const { c, ranking, last } of rows) {
    const ct = c.publicData?.contact ?? {};
    lines.push([c.id, c.name, c.sector, c.city, c.province, c.country, c.domain, c.website, c.socials.instagram, c.socials.facebook, c.socials.linkedin, ct.email, ct.phone, ct.whatsapp, c.source, c.addedAt.slice(0, 10),
      c.verificationStatus, c.classification, c.suggestedClassification, c.contactStatus, c.authorizedLevel, c.potentialServices.map((n) => `${n.serviceId}:${n.state}`).join('|'),
      ranking.score, ranking.confidence, ranking.source, last ? `${last.level} ${last.startedAt.slice(0, 10)} (${last.status})` : '', last?.findingsProven, c.notes?.replace(/\n/g, ' / ')].map(q).join(','));
  }
  return lines.join('\n') + '\n';
}
