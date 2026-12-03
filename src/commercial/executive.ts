import fs from 'node:fs';
import type { Area } from './catalog';
import { SOLUTIONS } from './catalog';
import type { Capture, CommercialReport, Opportunity } from './build';
import { LOGO } from './render';

export interface AtajoContact { nombre: string; sitio: string; email: string | null; whatsapp: string | null; telefono: string | null; responsable: string | null }

/** Datos de contacto oficiales de AtajoLab: se leen de una configuración explícita (data/atajolab.json); nunca se inventan. */
export function loadContact(file = 'data/atajolab.json'): AtajoContact {
  let j: Record<string, unknown> = {};
  try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* sin configuración */ }
  const s = (k: string) => (typeof j[k] === 'string' && (j[k] as string).trim() ? (j[k] as string).trim() : null);
  return { nombre: s('nombre') ?? 'AtajoLab', sitio: s('sitio') ?? 'https://atajolab.dev', email: s('email'), whatsapp: s('whatsapp'), telefono: s('telefono'), responsable: s('responsable') };
}

export interface ExecItem { id: string; title: string; seen: string; impact: string; solution: string; how: string; services: string[]; priority: string; page: string; capture?: Capture }
export interface ExecutiveReport {
  schema: 'atajolab.executive/1';
  meta: CommercialReport['meta'];
  summary: string[];
  positives: string[];
  status: { area: Area; rating: string }[];
  items: ExecItem[];
  help: { title: string; text: string }[];
  services: string[];
  invitation: string;
  contact: AtajoContact;
  limitations: string[];
  totalComprobados: number;
}

// Qué pesa más para un dueño de negocio y para justificar un servicio de AtajoLab
const AREA_VALUE: Record<Area, number> = { 'Velocidad de carga': 5, 'Contacto y consultas': 5, 'Visibilidad en buscadores': 4, 'Uso en celulares y diseño': 4, 'Seguridad y confianza': 3, 'Funcionamiento técnico': 3, 'Accesibilidad': 2 };
const PRIO: Record<string, number> = { Alta: 3, Media: 2, Baja: 1 };
const CONF: Record<string, number> = { Alta: 2, Media: 1, Baja: 0 };

// Frases completas hasta ~max caracteres: nunca corta a mitad de una oración
const firstSentence = (s: string, max = 230) => { const parts = s.replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+/); let out = parts[0] ?? ''; for (const p of parts.slice(1)) { if ((out + ' ' + p).length > max) break; out += ' ' + p; } return out; };

/** Hasta 3 oportunidades comprobadas, relevantes, de soluciones distintas y (si se puede) de áreas distintas. */
export function pickExecutive(r: CommercialReport, max = 3): Opportunity[] {
  const c = r.opportunities.filter((o) => o.kind === 'comprobado' && o.viability.via !== 'plataforma' && (o.priority === 'Alta' || o.priority === 'Media') && o.review !== 'pendiente-revision');
  const fallback = r.opportunities.filter((o) => o.kind === 'comprobado' && o.viability.via !== 'plataforma' && (o.priority === 'Alta' || o.priority === 'Media'));
  const pool = (c.length ? c : fallback);
  const score = (o: Opportunity) => PRIO[o.priority] * 6 + AREA_VALUE[o.area] * 5 + CONF[o.confidence] * 2 + (o.capture?.annotations.length ? 2 : 0) - (o.complexity === 'Alta' ? 1 : 0);
  const sorted = [...pool].sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id));
  const out: Opportunity[] = [];
  for (const o of sorted) if (out.length < max && !out.some((x) => x.solutionId === o.solutionId) && !out.some((x) => x.area === o.area)) out.push(o);
  for (const o of sorted) if (out.length < max && !out.some((x) => x.solutionId === o.solutionId)) out.push(o);
  return out;
}

function positivesOf(r: CommercialReport): string[] { return r.status.positives.slice(0, 3); }

export function buildExecutive(r: CommercialReport, contact: AtajoContact = loadContact()): ExecutiveReport {
  const top = pickExecutive(r);
  const m = r.meta;
  const items: ExecItem[] = top.map((o) => ({
    id: o.id, title: o.title, seen: firstSentence(o.problem, 240), impact: firstSentence(o.impact, 260),
    solution: o.key.startsWith('sector-') ? firstSentence(o.solution, 260) : `${SOLUTIONS[o.solutionId].title}: ${SOLUTIONS[o.solutionId].text}`, how: `${o.viability.label}. ${o.viability.note}`, services: o.services, priority: o.priority, page: o.page === '/' ? 'Página de inicio' : o.page,
    capture: o.capture && o.capture.annotations.length ? o.capture : undefined,
  }));
  const total = r.summary.counts.comprobados;
  const summary = [
    `Revisamos de forma externa y sin intervenir el sitio de ${m.company} (${m.domain}) para ver cómo se ve y cómo funciona para quien lo visita.`,
    items.length
      ? `Comprobamos ${total} ${total === 1 ? 'punto' : 'puntos'} de mejora. Destacamos ${items.length === 1 ? 'el que' : `los ${items.length} que`} más podrían aportar: ayudar a que más personas encuentren el sitio, lo usen cómodamente y se animen a consultar.`
      : 'Con esta revisión rápida no comprobamos problemas relevantes. Si lo desean, podemos revisar con más detalle.',
  ];
  if (m.platform) summary.push(`El sitio funciona sobre ${m.platform}: algunas mejoras dependen de lo que la plataforma y sus aplicaciones permiten, y se confirman con acceso al panel.`);
  const sols = [...new Map(top.map((o) => [o.solutionId, SOLUTIONS[o.solutionId]])).values()];
  const services = [...new Set(top.flatMap((o) => o.services))];
  return {
    schema: 'atajolab.executive/1', meta: m, summary, positives: positivesOf(r),
    status: r.status.areas.map((a) => ({ area: a.area, rating: a.rating })),
    items, help: sols.map((s) => ({ title: s.title, text: firstSentence(s.text, 200) })), services,
    invitation: 'Si les interesa, conversamos 20 o 30 minutos para repasar estos puntos, resolver dudas y ver cuáles tienen sentido para el negocio. Sin compromiso.',
    contact,
    limitations: [
      `Revisión externa y automática de una muestra de páginas (${r.summary.counts.paginasRevisadas}); no incluye áreas privadas ni se enviaron formularios.`,
      'Las mediciones son de laboratorio y pueden variar con la conexión y el dispositivo de cada visitante.',
      'No estimamos ganancias ni pérdidas: los beneficios descriptos son posibles, no garantizados.',
    ],
    totalComprobados: total,
  };
}

const h = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const RC: Record<string, string> = { 'Requiere atención': 'a', 'Mejorable': 'm', 'Sin hallazgos comprobados': 'o' };

const CSS = `
:root{--brand:#0f6e62;--brand-d:#0c3d38;--brand-l:#effaf6;--brand-m:#b3e2d5;--ink:#13211e;--soft:#33433f;--muted:#586763;--line:#e1e7e4;--bg:#f5f8f7;--hi:#b42318;--me:#b54708}
*{box-sizing:border-box}body{margin:0;overflow-wrap:anywhere;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
.sheet{max-width:860px;margin:0 auto;background:#fff}
.band{background:linear-gradient(135deg,var(--brand-d),var(--brand));color:#fff;padding:28px 36px 24px}.band svg{height:28px;width:auto;display:block;margin-bottom:26px}
.band .eyebrow{letter-spacing:.12em;text-transform:uppercase;font-size:.72rem;opacity:.85}.band h1{margin:.15em 0 .1em;color:#fff;font-size:clamp(1.7rem,5vw,2.3rem);line-height:1.15}.band .sub{opacity:.9;font-size:.95rem}
.sec{padding:22px 36px}.sec h2{font-size:1.15rem;margin:0 0 .5em;color:var(--brand-d);padding-bottom:.25em;border-bottom:2px solid var(--brand-m)}
p{margin:.45em 0}.lead{font-size:1.05rem}.muted{color:var(--muted)}.small{font-size:.82rem}
.chips{display:flex;flex-wrap:wrap;gap:6px}.chip{font-size:.8rem;border:1px solid var(--line);border-left-width:5px;border-radius:8px;padding:4px 10px;background:#fff}
.chip.a{border-left-color:var(--hi)}.chip.m{border-left-color:var(--me)}.chip.o{border-left-color:var(--brand)}.chip b{display:block;font-size:.72rem;font-weight:600;color:var(--muted)}
.opp{border:1px solid var(--line);border-radius:12px;padding:12px 16px;margin:12px 0;break-inside:avoid}.opp h3{margin:0 0 .25em;font-size:1.05rem;color:var(--brand-d)}
.opp dl{display:grid;grid-template-columns:112px 1fr;gap:4px 12px;margin:.4em 0 0;font-size:.92rem}.opp dt{font-weight:600;color:var(--brand-d)}.opp dd{margin:0}
.tag{display:inline-block;font-size:.72rem;font-weight:600;border-radius:99px;padding:1px 9px;border:1px solid var(--line);margin-right:5px}.tag.Alta{background:#fdecea;color:var(--hi);border-color:#f4b4ac}.tag.Media{background:#fff3e0;color:var(--me);border-color:#f3c98f}
.shot{position:relative;display:inline-block;max-width:100%;border:1px solid var(--line);border-radius:6px;overflow:hidden;margin-top:8px}.shot img{display:block;max-width:100%;max-height:230px;width:auto;height:auto}
.ann{position:absolute;border:2px solid #e11d48;border-radius:3px}.ann i{position:absolute;left:-2px;top:-17px;background:#e11d48;color:#fff;font:600 9px/1 system-ui;padding:3px 5px;border-radius:3px;white-space:nowrap;font-style:normal}
.help{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px}.help div{background:var(--brand-l);border-radius:10px;padding:10px 14px;font-size:.92rem}.help b{display:block;color:var(--brand-d)}
.cta{background:var(--brand-d);color:#fff;border-radius:14px;padding:16px 20px;margin-top:12px}.cta h3{margin:0 0 .3em;color:#fff}.cta a{color:#bff3df}.cta ul{margin:.4em 0 0;padding-left:1.1em}
.draft{background:#fff7e0;border:1px solid #f1c76b;color:#6b4a00;border-radius:8px;padding:6px 12px;margin:0 36px;font-size:.82rem}
footer{padding:10px 36px 22px;color:var(--muted);font-size:.78rem}
@media(max-width:640px){.band,.sec,footer{padding-left:18px;padding-right:18px}.draft{margin:0 18px}.opp dl{grid-template-columns:1fr}.opp dt{margin-top:6px}}
@media print{
@page{size:A4;margin:10mm}
body{background:#fff;font-size:9.5pt;line-height:1.42;-webkit-print-color-adjust:exact;print-color-adjust:exact}.sheet{max-width:none}
.band{padding:16px 22px 14px;margin:0}.band svg{height:22px;margin-bottom:14px}.band h1{font-size:20pt}.sec{padding:10px 22px}.sec h2{font-size:12pt}
.pb{break-after:page}.opp{padding:8px 12px;margin:8px 0}.opp dl{font-size:9pt}.shot img{max-height:150px}.lead{font-size:10pt}
.cta{padding:10px 14px}footer{padding:4px 22px}a{color:inherit;text-decoration:none}.noprint{display:none!important}
}`;

export function renderExecutiveHtml(e: ExecutiveReport): string {
  const m = e.meta, c = e.contact;
  const lines = [c.email ? `Correo: <a href="mailto:${h(c.email)}">${h(c.email)}</a>` : '', c.whatsapp ? `WhatsApp: ${h(c.whatsapp)}` : '', c.telefono ? `Teléfono: ${h(c.telefono)}` : '', `Sitio: <a href="${h(c.sitio)}">${h(c.sitio.replace(/^https?:\/\//, ''))}</a>`, c.responsable ? `Contacto: ${h(c.responsable)}` : ''].filter(Boolean);
  const shot = (cap?: Capture) => cap ? `<div class="shot"><img src="${h(cap.file)}" alt="Captura con los elementos señalados">${cap.annotations.map((a, i) => `<span class="ann" style="left:${a.x}%;top:${a.y}%;width:${a.w}%;height:${a.h}%"><i>${cap.width && cap.width <= 500 ? i + 1 : h(a.label)}</i></span>`).join('')}</div>` : '';
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Resumen para ${h(m.company)} — AtajoLab</title><meta name="robots" content="noindex"><style>${CSS}</style></head><body><div class="sheet">
<header class="band">${LOGO}<div class="eyebrow">Resumen de oportunidades de mejora web</div><h1>${h(m.company)}</h1><div class="sub">${h(m.domain)} · ${h(m.date)}</div></header>
${m.draft ? `<div class="draft" style="margin-top:10px"><b>Borrador interno.</b> ${h(m.draftReason)}</div>` : ''}
<section class="sec"><h2>Resumen</h2>${e.summary.map((p, i) => `<p${i === 0 ? ' class="lead"' : ''}>${h(p)}</p>`).join('')}
${e.positives.length ? `<h2 style="margin-top:1.1em">Lo que ya funciona bien</h2><ul class="small" style="margin:.3em 0">${e.positives.map((p) => `<li>${h(p)}</li>`).join('')}</ul>` : ''}
<h2 style="margin-top:1.1em">Estado general del sitio</h2><div class="chips">${e.status.map((s) => `<div class="chip ${RC[s.rating]}"><b>${h(s.area)}</b>${h(s.rating)}</div>`).join('')}</div>
${e.status.some((x) => x.rating === 'Sin hallazgos comprobados') ? '<p class="small muted">«Sin hallazgos comprobados» significa que esta revisión rápida no encontró problemas en el área; no es una garantía.</p>' : ''}</section>
<section class="sec"><h2>Oportunidades principales</h2>
${e.items.length ? e.items.map((o, i) => `<article class="opp"><h3>${i + 1}. ${h(o.title)} <span class="tag ${h(o.priority)}">Prioridad ${h(o.priority)}</span></h3>
<dl><dt>Qué vimos</dt><dd>${h(o.seen)}${o.seen.includes(o.page) || o.page === 'Página de inicio' ? '' : ` <span class="muted">(${h(o.page)})</span>`}</dd><dt>Cómo puede afectar</dt><dd>${h(o.impact)}</dd><dt>Qué podemos hacer</dt><dd>${h(o.solution)}</dd><dt>Cómo se resolvería</dt><dd>${h(o.how)}</dd></dl>${shot(o.capture)}</article>`).join('') : '<p>No hay oportunidades comprobadas de prioridad relevante en esta revisión rápida.</p>'}
</section>
<div class="pb"></div>
<section class="sec"><h2>Cómo podemos ayudar</h2>
${e.help.length ? `<div class="help">${e.help.map((x) => `<div><b>${h(x.title)}</b>${h(x.text)}</div>`).join('')}</div>` : '<p>Podemos revisar el sitio con más detalle y proponerles mejoras a medida.</p>'}
<div class="cta"><h3>Conversemos</h3><p>${h(e.invitation)}</p><ul>${lines.map((l) => `<li>${l}</li>`).join('')}</ul></div>
<h2 style="margin-top:1.1em">Limitaciones de esta revisión</h2><ul class="small">${e.limitations.map((l) => `<li>${h(l)}</li>`).join('')}</ul></section>
<footer>Preparado por ${h(c.nombre)} · Revisión externa, pública y no intrusiva. <span class="noprint">Para guardarlo como PDF: Imprimir → Guardar como PDF.</span></footer>
</div></body></html>`;
}

export function renderExecutiveMarkdown(e: ExecutiveReport): string {
  const c = e.contact;
  return `# Resumen de oportunidades de mejora web — ${e.meta.company}

**${e.meta.domain}** · ${e.meta.date} · Preparado por ${c.nombre}
${e.meta.draft ? `\n> **Borrador interno.** ${e.meta.draftReason}\n` : ''}
## Resumen
${e.summary.join('\n\n')}

${e.positives.length ? `## Lo que ya funciona bien\n${e.positives.map((p) => `- ${p}`).join('\n')}\n\n` : ''}## Estado general del sitio
${e.status.map((s) => `- **${s.area}:** ${s.rating}`).join('\n')}

## Oportunidades principales
${e.items.map((o, i) => `### ${i + 1}. ${o.title} (prioridad ${o.priority.toLowerCase()})\n- **Qué vimos:** ${o.seen} (${o.page})\n- **Cómo puede afectar:** ${o.impact}\n- **Qué podemos hacer:** ${o.solution}
- **Cómo se resolvería:** ${o.how}${o.capture ? `\n\n![Captura](${o.capture.file})` : ''}\n`).join('\n') || '_Sin oportunidades relevantes en esta revisión rápida._\n'}
## Cómo podemos ayudar
${e.help.map((x) => `- **${x.title}:** ${x.text}`).join('\n')}

## Conversemos
${e.invitation}

${[c.email ? `- Correo: ${c.email}` : '', c.whatsapp ? `- WhatsApp: ${c.whatsapp}` : '', c.telefono ? `- Teléfono: ${c.telefono}` : '', `- Sitio: ${c.sitio}`].filter(Boolean).join('\n')}

## Limitaciones
${e.limitations.map((l) => `- ${l}`).join('\n')}
`;
}
