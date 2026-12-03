import fs from 'node:fs';
import type { CommercialReport, Opportunity } from './build';

export interface ContactDraft {
  status: 'borrador' | 'bloqueado' | 'sin-material';
  reason?: string;
  requiresApproval: true;
  sent: false;
  subject?: string; email?: string; short?: string;
  usedFindings: string[];
  checklist: string[];
}

const ALARMIST = /urgente|grave|peligro|cr[ií]tico|vulnerab|hack|ataque|est[aá]s? perdiendo|pierd|p[eé]rdida|gratis|oferta|[uú]ltima oportunidad|garantiz|aument(ar|o)\s+(tus|sus|las)?\s*ventas/i;
/** Revisión automática de tono: sin alarmismo, sin promesas ni cifras de dinero/porcentajes. */
export function lintDraft(text: string): string[] {
  const p: string[] = [];
  if (ALARMIST.test(text)) p.push('lenguaje alarmista o promesa comercial');
  if (/\d\s?%|\$\s?\d|U\$S/.test(text)) p.push('cifras de porcentaje o dinero');
  if (text.length > 1400) p.push('demasiado largo');
  return p;
}

export function loadExclusions(file = 'data/exclusiones.json'): { domain: string; motivo?: string }[] {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; }
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Elige hasta 2 hallazgos comprobados y relevantes (de áreas distintas) para el primer contacto. */
export function pickForDraft(r: CommercialReport): Opportunity[] {
  let c = r.opportunities.filter((o) => o.kind === 'comprobado' && o.review !== 'pendiente-revision' && o.viability.via !== 'plataforma' && (o.priority === 'Alta' || o.priority === 'Media'));
  // para un primer contacto se prefieren los temas de negocio; accesibilidad solo si no hay otros
  if (c.some((o) => o.area !== 'Accesibilidad')) c = c.filter((o) => o.area !== 'Accesibilidad');
  // al dueño le importan primero la velocidad, la visibilidad, el celular y el contacto
  const rank = (o: Opportunity) => ['Velocidad de carga', 'Visibilidad en buscadores', 'Uso en celulares y diseño', 'Contacto y consultas', 'Seguridad y confianza', 'Funcionamiento técnico', 'Accesibilidad'].indexOf(o.area);
  const w = { Alta: 0, Media: 1, Baja: 2 } as const;
  c.sort((a, b) => w[a.priority] - w[b.priority] || rank(a) - rank(b));
  const out: Opportunity[] = [];
  for (const o of c) if (out.length < 2 && !out.some((x) => x.area === o.area)) out.push(o);
  return out;
}

export function buildDraft(r: CommercialReport, opt: { exclusions?: { domain: string; motivo?: string }[]; sender?: string } = {}): ContactDraft {
  const checklist = [
    'Un humano revisó el informe y aprobó los hallazgos citados.',
    'El destinatario es el responsable del negocio y el canal es uno que la empresa publica.',
    'El dominio no figura en data/exclusiones.json ni pidió no ser contactado.',
    'Se respetan las condiciones del canal elegido (correo, LinkedIn, WhatsApp o formulario) y la normativa aplicable.',
    'Se verificó que los hallazgos siguen vigentes en el sitio antes de enviar.',
  ];
  const base = { requiresApproval: true as const, sent: false as const, checklist };
  const ex = (opt.exclusions ?? []).find((e) => r.meta.domain === e.domain.replace(/^www\./, '') || r.meta.domain.endsWith('.' + e.domain));
  if (ex) return { ...base, status: 'bloqueado', reason: `El dominio está en la lista de exclusión${ex.motivo ? ` (${ex.motivo})` : ''}. No se genera borrador.`, usedFindings: [] };
  const used = pickForDraft(r);
  if (!used.length) return { ...base, status: 'sin-material', reason: 'No hay hallazgos comprobados, relevantes y aprobados o verificados automáticamente para un primer contacto. No se genera borrador.', usedFindings: [] };
  const firm = opt.sender ?? '[Tu nombre]';
  const where = (o: Opportunity) => (/inicio/i.test(o.title) ? '' : ` (en ${o.page === '/' ? 'la página de inicio' : o.page})`);
  const items = used.map((o) => `• ${o.title}${where(o)}.`).join('\n');
  const email = `Hola [Nombre],

Soy ${firm}, de AtajoLab, un equipo que desarrolla y mejora sitios web y sistemas para empresas.

Estuvimos mirando el sitio de ${r.meta.company} (${r.meta.domain}) desde afuera, con herramientas públicas y sin modificar nada, y vimos algunas oportunidades de mejora. Dos ejemplos concretos:

${items}

Armamos un informe breve, en lenguaje simple, con lo que observamos y cómo podría resolverse. ¿Te lo comparto por acá, o preferís que lo conversemos en una llamada corta? Sin compromiso.

Gracias por tu tiempo,
${firm}
AtajoLab`;
  const short = `Hola [Nombre], soy ${firm} de AtajoLab. Miramos el sitio de ${r.meta.company} y vimos algunas oportunidades de mejora, por ejemplo: ${used.map((o) => lower(o.title)).join('; y ')}. Tenemos un informe breve y sin compromiso. ¿Te lo comparto?`;
  const problems = [...lintDraft(email), ...lintDraft(short)];
  if (problems.length) return { ...base, status: 'sin-material', reason: `El borrador no pasó la revisión de tono (${[...new Set(problems)].join(', ')}). Redactarlo a mano.`, usedFindings: used.map((o) => o.id) };
  return { ...base, status: 'borrador', subject: `Oportunidades de mejora en ${r.meta.domain}`, email, short, usedFindings: used.map((o) => o.id) };
}

export function draftMarkdown(d: ContactDraft, r: CommercialReport): string {
  const head = `# Borrador de contacto — ${r.meta.company}\n\n> **BORRADOR. NO ENVIADO. Requiere aprobación humana.** AtajoLab no envía mensajes automáticamente.\n`;
  if (d.status !== 'borrador') return `${head}\n**Estado:** ${d.status}. ${d.reason}\n`;
  return `${head}\n## Correo\n**Asunto:** ${d.subject}\n\n${d.email}\n\n## Versión corta (WhatsApp comercial publicado / LinkedIn)\n${d.short}\n\n## Hallazgos citados\n${d.usedFindings.map((i) => `- ${i}`).join('\n')}\n\n## Antes de enviar\n${d.checklist.map((c) => `- [ ] ${c}`).join('\n')}\n`;
}
