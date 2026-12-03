import fs from 'node:fs';
import type { Company, Need } from './repo';
import type { AuditSummary, OppBrief } from './services';

export interface RankingConfig {
  pesos: Record<string, number>;
  relevancia: { areas: Record<string, number>; prioridad: Record<string, number>; pesoPosicion: number[] };
  evidencia: { confianza: Record<string, number>; bonusCaptura: number };
  viabilidad: Record<string, number>; afinidad: Record<string, number>;
  cercania: { provincias: Record<string, number>; argentina: number; otroPais: number };
  contacto: { dosOMasCanales: number; unCanal: number; sitioSinCanalesVisibles: number };
  necesidadSinSitio: number;
}
export const loadRankingConfig = (file = 'data/ranking.json'): RankingConfig => JSON.parse(fs.readFileSync(file, 'utf8'));

export type Basis = 'medido' | 'configuracion' | 'hipotesis' | 'desconocido';
export interface Factor { key: string; label: string; value: number | null; weight: number; basis: Basis; explanation: string }
export interface Ranking {
  companyId: string; name: string; calculated: number | null; override: number | null; score: number | null; source: 'manual' | 'calculado' | 'sin-datos';
  confidence: number; factors: Factor[]; pending: string[];
  technical: { index: number | null; detail: string };
  explain: string;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const r0 = (n: number) => Math.round(n);

function oppValue(o: OppBrief, cfg: RankingConfig): number {
  const a = (cfg.relevancia.areas[o.area] ?? 3) / 5, p = (cfg.relevancia.prioridad[o.priority] ?? 1) / 3;
  return 60 * a + 40 * p; // el área (qué le importa al dueño) pesa más que la gravedad técnica
}

/**
 * Ranking comercial EXPLICABLE. Separa la severidad técnica (informativa) del potencial comercial. No depende de Lighthouse ni de la
 * cantidad de hallazgos: se mira la mejor oportunidad (relevante, comprobada, vendible), su evidencia y su viabilidad.
 * Los datos desconocidos se excluyen del promedio y bajan la confianza; nunca se convierten en puntajes negativos.
 */
export function rankCompany(c: Company, summary: AuditSummary | null, needs: Need[], cfg: RankingConfig = loadRankingConfig()): Ranking {
  const W = cfg.pesos;
  const F: Factor[] = [];
  const add = (key: string, label: string, value: number | null, basis: Basis, explanation: string) => F.push({ key, label, value: value == null ? null : r0(value), weight: W[key] ?? 0, basis: value == null ? 'desconocido' : basis, explanation });
  const top = summary?.top ?? [];

  // 1) Relevancia comercial del problema
  if (summary) {
    if (!top.length) add('relevancia', 'Relevancia comercial del problema', 0, 'medido', 'La auditoría no comprobó oportunidades relevantes (prioridad alta/media vendibles).');
    else {
      const pp = cfg.relevancia.pesoPosicion.slice(0, top.length), tot = pp.reduce((a, b) => a + b, 0);
      const v = top.reduce((s, o, i) => s + oppValue(o, cfg) * pp[i], 0) / tot;
      add('relevancia', 'Relevancia comercial del problema', v, 'medido', `Mejor oportunidad: «${top[0].title}» (${top[0].area}, prioridad ${top[0].priority}); se evalúan las ${top.length} principales, no la cantidad de hallazgos.`);
    }
  } else if (!c.domain && !c.website) add('relevancia', 'Relevancia comercial del problema', cfg.necesidadSinSitio, 'hipotesis', 'Sin sitio web confirmado: necesidad de presencia web supuesta (criterio configurable); confirmar antes de ofrecer.');
  else add('relevancia', 'Relevancia comercial del problema', null, 'desconocido', 'Sin auditoría: no se conocen los problemas.');

  // 2) Evidencia disponible
  if (summary && top.length) {
    const v = (mean(top.map((o) => cfg.evidencia.confianza[o.confidence] ?? 50)) ?? 0) + (top.some((o) => o.hasCapture) ? cfg.evidencia.bonusCaptura : 0);
    add('evidencia', 'Evidencia disponible', Math.min(100, v), 'medido', `Confianza de las oportunidades principales: ${top.map((o) => o.confidence.toLowerCase()).join(', ')}${top.some((o) => o.hasCapture) ? '; con captura anotada' : ''}.`);
  } else add('evidencia', 'Evidencia disponible', null, 'desconocido', summary ? 'Sin oportunidades principales que respaldar.' : 'Sin auditoría.');

  // 3) Viabilidad de la solución
  const vias = top.map((o) => o.via).filter((v) => cfg.viabilidad[v] != null);
  add('viabilidad', 'Viabilidad de la solución', vias.length ? mean(vias.map((v) => cfg.viabilidad[v]))! : null, 'medido',
    vias.length ? `Vías probables: ${vias.join(', ')} (orientación, se confirma con acceso).` : summary ? 'Vía de resolución por confirmar.' : 'Sin auditoría.');

  // 4) Restricciones de la plataforma
  if (summary?.platform && summary.all.length) {
    const blocked = summary.all.filter((o) => o.via === 'plataforma').length / summary.all.length;
    add('plataforma', 'Restricciones de la plataforma', 100 - 100 * blocked, 'medido', `Plataforma ${summary.platform}; ${Math.round(blocked * 100)} % de los puntos dependen de lo que la plataforma permite.`);
  } else add('plataforma', 'Restricciones de la plataforma', null, 'desconocido', 'Plataforma no detectada o sin auditoría.');

  // 5) Afinidad con servicios de AtajoLab
  if (needs.length) {
    const vals = needs.map((n) => cfg.afinidad[n.state] ?? 0).sort((a, b) => b - a);
    const v = 0.6 * vals[0] + 0.4 * mean(vals.slice(0, 3))!;
    add('afinidad', 'Afinidad con servicios de AtajoLab', v, needs.some((n) => n.state === 'comprobada') ? 'medido' : 'hipotesis',
      `Necesidades: ${needs.slice(0, 4).map((n) => `${n.serviceId} (${n.state})`).join(', ')}.`);
  } else add('afinidad', 'Afinidad con servicios de AtajoLab', null, 'desconocido', 'Sin necesidades identificadas (falta sector o auditoría).');

  // 6) Cercanía geográfica
  if (c.province && cfg.cercania.provincias[c.province] != null) add('cercania', 'Cercanía geográfica', cfg.cercania.provincias[c.province], 'configuracion', `${c.province} (criterio comercial configurable).`);
  else if (c.country && /argentina/i.test(c.country) || c.province) add('cercania', 'Cercanía geográfica', cfg.cercania.argentina, 'configuracion', `${c.province ?? 'Argentina'}: resto del país.`);
  else if (c.country) add('cercania', 'Cercanía geográfica', cfg.cercania.otroPais, 'configuracion', `${c.country}.`);
  else add('cercania', 'Cercanía geográfica', null, 'desconocido', 'Provincia y país sin informar.');

  // 7) Posibilidad de contacto comercial
  const contact = c.publicData?.contact ?? {};
  const known = ['email', 'phone', 'whatsapp'].filter((k) => contact[k]).length + Object.keys(c.socials ?? {}).length + ((summary?.contactChannels ?? 0) > 0 ? 1 : 0);
  if (known >= 2) add('contacto', 'Posibilidad de contacto', cfg.contacto.dosOMasCanales, 'medido', `${known} canales públicos conocidos.`);
  else if (known === 1) add('contacto', 'Posibilidad de contacto', cfg.contacto.unCanal, 'medido', '1 canal público conocido.');
  else if (summary && summary.contactChannels === 0) add('contacto', 'Posibilidad de contacto', cfg.contacto.sitioSinCanalesVisibles, 'medido', 'El sitio no muestra canales de contacto (detección automática; confirmar).');
  else add('contacto', 'Posibilidad de contacto', null, 'desconocido', 'No se conocen canales públicos de contacto.');

  const known$ = F.filter((f) => f.value != null);
  const wk = known$.reduce((s, f) => s + f.weight, 0), wt = F.reduce((s, f) => s + f.weight, 0);
  const calculated = wk > 0 ? r0(known$.reduce((s, f) => s + (f.value as number) * f.weight, 0) / wk) : null;
  const confidence = wt ? Math.round((100 * wk) / wt) : 0;
  const override = c.priorityOverride ?? null;
  const score = override ?? calculated;
  const pending = F.filter((f) => f.value == null).map((f) => `${f.label}: ${f.explanation}`);
  if (needs.some((n) => n.state === 'pendiente')) pending.push('Necesidades pendientes de confirmar con la empresa: ' + needs.filter((n) => n.state === 'pendiente').map((n) => n.serviceId).join(', '));
  if (c.verificationStatus === 'sin-verificar' && (c.domain || c.website)) pending.push('Sitio sin verificar.');

  // Severidad técnica: informativa y separada del potencial comercial
  let tech: Ranking['technical'] = { index: null, detail: 'Sin auditoría.' };
  if (summary) {
    const idx = Math.min(100, summary.counts.alta * 10 + summary.counts.media * 3 + summary.counts.baja);
    tech = { index: idx, detail: `${summary.counts.comprobados} comprobados (${summary.counts.alta} alta, ${summary.counts.media} media, ${summary.counts.baja} baja)${summary.technical.lighthouseMobile != null ? `; Lighthouse móvil ${summary.technical.lighthouseMobile}/100` : ''}. No entra en el puntaje comercial.` };
  }
  const lines = [`${c.name}: ${score == null ? 'sin datos suficientes' : score + '/100'}${override != null ? ` (manual; calculado ${calculated ?? '—'})` : ''} · confianza ${confidence} %${confidence < MIN_CONFIDENCE ? ' — DATOS INSUFICIENTES: puntaje orientativo' : ''}`,
    ...F.map((f) => `  - ${f.label}: ${f.value == null ? 'desconocido' : f.value} (peso ${f.weight}; ${f.basis}) — ${f.explanation}`),
    `  - Severidad técnica (aparte): ${tech.index ?? '—'} — ${tech.detail}`,
    ...(pending.length ? ['  - Pendiente de confirmar:', ...pending.map((p) => `      · ${p}`)] : [])];
  return { companyId: c.id, name: c.name, calculated, override, score, source: override != null ? 'manual' : calculated != null ? 'calculado' : 'sin-datos', confidence, factors: F, pending, technical: tech, explain: lines.join('\n') };
}

/** Por debajo de esta confianza el puntaje es solo orientativo (casi todo es desconocido). */
export const MIN_CONFIDENCE = 50;

/**
 * Orden: primero las empresas con datos suficientes (confianza ≥ 50 %), después las de datos insuficientes. Dentro de cada grupo, por puntaje.
 * Así un 100 basado en un solo dato conocido no desplaza a una empresa bien informada, y lo desconocido tampoco se convierte en un puntaje negativo.
 */
export function compareRankings(a: Ranking, b: Ranking): number {
  const band = (r: Ranking) => (r.confidence >= MIN_CONFIDENCE ? 0 : 1);
  return band(a) - band(b) || (b.score ?? -1) - (a.score ?? -1) || b.confidence - a.confidence || a.name.localeCompare(b.name);
}
export const sortRankings = (rs: Ranking[]): Ranking[] => [...rs].sort(compareRankings);
