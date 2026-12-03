import fs from 'node:fs';
import path from 'node:path';
import type { CommercialReport, Opportunity, Capture } from './build';
import { VIA_HELP } from './platform';

const h = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const LOGO = fs.readFileSync(path.join(import.meta.dirname, 'assets', 'atajolab-logo-dark.svg'), 'utf8').replace(/<\?xml[^>]*>/, '').replace(/id="a-/g, 'id="r-').replace(/url\(#a-/g, 'url(#r-');
const REVIEW: Record<string, string> = { automatica: 'Verificado automáticamente', 'pendiente-revision': 'Pendiente de revisión humana', aprobado: 'Aprobado por AtajoLab', descartado: 'Descartado' };
const KIND: Record<string, string> = { comprobado: 'Comprobado', hipotesis: 'Por confirmar', recomendacion: 'Recomendación' };

export const CSS_BASE = `
:root{--brand:#0f6e62;--brand-d:#0c3d38;--brand-l:#effaf6;--brand-m:#b3e2d5;--ink:#13211e;--soft:#33433f;--muted:#586763;--line:#e1e7e4;--bg:#f5f8f7;--card:#fff;--hi:#b42318;--me:#b54708;--lo:#475467}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;overflow-wrap:anywhere;background:var(--bg);color:var(--ink);font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
.wrap{max-width:960px;margin:0 auto;padding:0 20px 64px}
h1,h2,h3{line-height:1.2;color:var(--brand-d)}h2{font-size:1.6rem;margin:2.4em 0 .6em;padding-bottom:.3em;border-bottom:3px solid var(--brand-m)}h3{font-size:1.15rem;margin:0 0 .4em}
p{margin:.5em 0}.muted{color:var(--muted)}.small{font-size:.85rem}
.cover{background:linear-gradient(135deg,var(--brand-d),var(--brand));color:#fff;padding:48px 20px 40px;margin:0 0 8px}
.cover .in{max-width:960px;margin:0 auto}.cover svg{height:34px;width:auto;display:block;margin-bottom:56px}
.cover .eyebrow{letter-spacing:.12em;text-transform:uppercase;font-size:.8rem;opacity:.85}.cover h1{color:#fff;font-size:clamp(1.9rem,5vw,3rem);margin:.2em 0}
.cover .meta{display:flex;flex-wrap:wrap;gap:8px 28px;margin-top:24px;font-size:.95rem}.cover .meta b{display:block;font-size:.72rem;letter-spacing:.08em;text-transform:uppercase;opacity:.75;font-weight:600}
.draft{background:#fff7e0;border:1px solid #f1c76b;color:#6b4a00;border-radius:10px;padding:10px 14px;margin:16px 0;font-size:.92rem}
.grid{display:grid;gap:14px}.g3{grid-template-columns:repeat(auto-fit,minmax(250px,1fr))}.g2{grid-template-columns:repeat(auto-fit,minmax(300px,1fr))}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 18px}
.kpi b{display:block;font-size:1.7rem;color:var(--brand);line-height:1.1}.kpi span{color:var(--muted);font-size:.85rem}
.area{border-left:6px solid var(--line)}.area.r-a{border-left-color:var(--hi)}.area.r-m{border-left-color:var(--me)}.area.r-o{border-left-color:var(--brand)}
.tag{display:inline-block;font-size:.74rem;font-weight:600;border-radius:99px;padding:2px 10px;border:1px solid var(--line);background:#fff;color:var(--soft);margin:0 6px 4px 0}
.p-Alta{background:#fdecea;color:var(--hi);border-color:#f4b4ac}.p-Media{background:#fff3e0;color:var(--me);border-color:#f3c98f}.p-Baja{background:#eef1f4;color:var(--lo);border-color:#cfd6df}
.opp{margin:14px 0;break-inside:avoid}.opp header{display:flex;flex-wrap:wrap;gap:4px 10px;align-items:baseline}.grid>*,.devs>*{min-width:0}.opp dl{display:grid;grid-template-columns:150px 1fr;gap:6px 14px;margin:.8em 0 0}.opp dt{font-weight:600;color:var(--brand-d);font-size:.9rem}.opp dd{margin:0}
.ev{background:var(--bg);border-radius:8px;padding:8px 10px;font-size:.88rem;color:var(--soft)}
figure{margin:12px 0;break-inside:avoid}figcaption{font-size:.82rem;color:var(--muted);margin-top:4px}
.shot{position:relative;display:inline-block;max-width:100%;border:1px solid var(--line);border-radius:8px;overflow:hidden;background:#fff}.shot img{display:block;max-width:100%;height:auto}
.ann{position:absolute;border:3px solid #e11d48;border-radius:4px;box-shadow:0 0 0 2px #fff}.ann i{position:absolute;left:-3px;top:-24px;background:#e11d48;color:#fff;font:600 11px/1 system-ui;padding:4px 6px;border-radius:4px;white-space:nowrap;font-style:normal}
.devs{display:flex;gap:18px;align-items:flex-start;flex-wrap:wrap}.devs figure{margin:0}.devs .m img{max-width:220px}.devs .d img{max-width:560px}
table{border-collapse:collapse;width:100%;font-size:.92rem;background:#fff;border:1px solid var(--line)}th,td{padding:8px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}th{background:var(--brand-l);color:var(--brand-d)}
ul.clean{padding-left:1.2em}.ok li::marker{color:var(--brand)}
footer{margin-top:48px;padding-top:16px;border-top:1px solid var(--line);color:var(--muted);font-size:.85rem}
@media(max-width:640px){.opp dl{grid-template-columns:1fr}.opp dt{margin-top:6px}.cover{padding-top:28px}.cover svg{margin-bottom:32px}}
@media print{
@page{size:A4;margin:14mm}
body{background:#fff;font-size:11pt;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.wrap{max-width:none;padding:0}.cover{padding:30px 24px;margin:0 0 6mm;break-after:page;min-height:240mm}
h2{break-after:avoid;margin-top:1.6em}.card,.opp,figure,table,tr{break-inside:avoid}.shot,.card{box-shadow:none}
.noprint{display:none!important}.devs .d img{max-width:420px}a{color:inherit;text-decoration:none}
}`;

function shot(c: Capture | undefined, alt: string) {
  if (!c) return '';
  const narrow = !!c.width && c.width <= 500;
  const anns = c.annotations.map((a, i) => `<span class="ann" style="left:${a.x}%;top:${a.y}%;width:${a.w}%;height:${a.h}%"><i>${narrow ? i + 1 : h(a.label)}</i></span>`).join('');
  return `<figure><div class="shot"><img src="${h(c.file)}" alt="${h(alt)}">${anns}</div><figcaption>${h(c.caption)}${c.annotations.length ? (narrow ? ` — los recuadros numerados señalan: ${h(c.annotations[0].label.toLowerCase())}.` : ' — los recuadros señalan los elementos afectados.') : ''}</figcaption></figure>`;
}

function opp(o: Opportunity, full = true) {
  return `<article class="card opp" id="${h(o.id)}"><header><h3>${h(o.title)}</h3></header>
<div><span class="tag p-${o.priority}">Prioridad ${o.priority}</span><span class="tag">${KIND[o.kind]}</span><span class="tag">Confianza ${o.confidence.toLowerCase()}</span><span class="tag">${REVIEW[o.review]}</span><span class="tag">${h(o.area)}</span></div>
<dl><dt>Qué encontramos</dt><dd>${h(o.problem)}</dd>
${full ? `<dt>Evidencia</dt><dd><div class="ev">${o.evidence.slice(0, 2).map((e) => h(e)).join('<br>')}</div></dd>` : ''}
<dt>Página afectada</dt><dd>${h(o.page)}</dd>
<dt>Cómo puede afectar</dt><dd>${h(o.impact)}</dd>
<dt>Solución propuesta</dt><dd>${h(o.solution)}</dd>
<dt>¿Cómo se resolvería?</dt><dd><b>${h(o.viability.label)}.</b> ${h(o.viability.note)}</dd>
${o.reviewNote ? `<dt>Nota de revisión</dt><dd>${h(o.reviewNote)}</dd>` : ''}</dl>
${full ? shot(o.capture, `Captura de ${o.page}`) : ''}
<p class="small muted">Referencia técnica: ${h(o.technicalRef)}</p></article>`;
}

function viabilidad(r: CommercialReport): string {
  const all = [...r.opportunities, ...r.toConfirm];
  const vias = [...new Set(all.map((o) => o.viability.via))];
  if (!all.length) return '';
  const rows = vias.map((v) => { const l = all.filter((o) => o.viability.via === v); return `<tr><td><b>${h(l[0].viability.label)}</b><br><span class="small muted">${h(VIA_HELP[v])}</span></td><td>${[...new Set(l.map((o) => o.title))].map(h).join('<br>')}</td></tr>`; }).join('');
  return `<h2>Qué se puede resolver y cómo</h2><p class="muted small">${r.meta.platform ? `El sitio funciona sobre ${h(r.meta.platform)}: algunas mejoras dependen de lo que la plataforma y las aplicaciones instaladas permiten. Es una orientación y se confirma con acceso al panel y a la plantilla.` : 'Orientación según el tipo de cambio; se confirma con acceso al sitio.'}</p><div style="overflow-x:auto"><table><thead><tr><th>Vía</th><th>Mejoras</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

export function renderHtml(r: CommercialReport): string {
  const m = r.meta, s = r.summary;
  const rate = (x: string) => (x === 'Requiere atención' ? 'r-a' : x === 'Mejorable' ? 'r-m' : 'r-o');
  const top = r.opportunities.filter((o) => o.kind === 'comprobado').slice(0, 5);
  const table = (heads: string[], rows: string[][]) => `<div style="overflow-x:auto"><table><thead><tr>${heads.map((x) => `<th>${h(x)}</th>`).join('')}</tr></thead><tbody>${rows.map((rw) => `<tr>${rw.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  const byArea = r.status.areas.filter((a) => r.opportunities.some((o) => o.area === a.area));
  const matrix = (['Alta', 'Media', 'Baja'] as const).map((p) => [`<b>Prioridad ${p}</b>`, ...(['Baja', 'Media', 'Alta'] as const).map((e) => {
    const l = r.plan.groups.flatMap((g) => g.items).filter((i) => i.priority === p && i.effort === e);
    return l.length ? l.map((i) => h(i.title)).join('<br>') : '<span class="muted">—</span>';
  })]);
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Informe de oportunidades web — ${h(m.company)}</title><meta name="robots" content="noindex">
<style>${CSS_BASE}</style></head><body>
<header class="cover"><div class="in">${LOGO}<div class="eyebrow">Informe de oportunidades de mejora web</div><h1>${h(m.company)}</h1><div>${h(m.domain)}</div>
<div class="meta"><div><b>Fecha</b>${h(m.date)}</div><div><b>Tipo de revisión</b>${h(m.level === 'rapida' ? 'Rápida' : m.level === 'estandar' ? 'Estándar' : 'Exhaustiva')}</div><div><b>Preparado por</b>AtajoLab</div></div></div></header>
<div class="wrap">
${m.draft ? `<div class="draft"><b>Borrador interno.</b> ${h(m.draftReason)}</div>` : ''}

<h2>Resumen ejecutivo</h2>
<p style="font-size:1.1rem"><b>${h(s.headline)}</b></p>${s.paragraphs.map((p) => `<p>${h(p)}</p>`).join('')}
<div class="grid g3" style="margin-top:14px"><div class="card kpi"><b>${s.counts.comprobados}</b><span>puntos comprobados</span></div><div class="card kpi"><b>${s.counts.alta}</b><span>de prioridad alta</span></div><div class="card kpi"><b>${s.counts.porConfirmar}</b><span>por confirmar con ustedes</span></div></div>

<h2>Estado general del sitio</h2>
<div class="grid g2">${r.status.areas.map((a) => `<div class="card area ${rate(a.rating)}"><h3>${h(a.area)}</h3><span class="tag">${h(a.rating)}</span><p class="small">${h(a.note)}</p></div>`).join('')}</div>
${r.status.highlights.length ? `<h3 style="margin-top:1.4em">Datos medidos</h3><div class="grid g3">${r.status.highlights.map((k) => `<div class="card kpi"><b style="font-size:1.35rem">${h(k.value)}</b>${h(k.label)}<br><span>${h(k.note)}</span></div>`).join('')}</div>` : ''}
${r.status.positives.length ? `<h3 style="margin-top:1.4em">Lo que ya funciona bien</h3><ul class="clean ok">${r.status.positives.slice(0, 6).map((p) => `<li>${h(p)}</li>`).join('')}</ul>` : ''}

<h2>Principales oportunidades</h2>
${top.length ? `<ol>${top.map((o) => `<li><b>${h(o.title)}</b> <span class="tag p-${o.priority}">Prioridad ${o.priority}</span><br><span class="muted">${h(o.impact)}</span></li>`).join('')}</ol>` : '<p>No hay oportunidades comprobadas de prioridad relevante en este nivel de revisión.</p>'}

<h2>Problemas comprobados</h2>
<p class="muted small">«Comprobado» significa que lo medimos y se puede repetir; cada punto incluye la evidencia y la página donde lo vimos.</p>
${r.opportunities.slice(0, 12).map((o) => opp(o)).join('') || '<p>Sin problemas comprobados.</p>'}
${r.opportunities.length > 12 ? `<h3 style="margin-top:1.4em">Otros puntos detectados (${r.opportunities.length - 12})</h3><p class="muted small">El detalle completo de cada uno está en el archivo JSON del informe.</p>${table(['Punto', 'Página', 'Prioridad', 'Confianza'], r.opportunities.slice(12).map((o) => [h(o.title), h(o.page), h(o.priority), h(o.confidence)]))}` : ''}

${r.visuals.comparisons.length ? `<h2>Evidencias visuales</h2><p class="muted small">Cómo se ve el sitio en computadora y en celular, tal como lo capturamos en la revisión.</p>
${r.visuals.comparisons.map((c) => `<div class="card" style="margin:12px 0"><h3>${h(c.page)}</h3><div class="devs">${c.desktop ? `<figure class="d"><div class="shot"><img src="${h(c.desktop)}" alt="Captura de escritorio de ${h(c.page)}"></div><figcaption>Computadora</figcaption></figure>` : ''}${c.mobile ? `<figure class="m"><div class="shot"><img src="${h(c.mobile)}" alt="Captura de celular de ${h(c.page)}"></div><figcaption>Celular</figcaption></figure>` : ''}</div></div>`).join('')}` : ''}

<h2>Impacto potencial para el negocio</h2>
<p class="muted small">Descripción cualitativa de cómo podrían afectar estos puntos a quien visita el sitio. No estimamos pérdidas ni resultados económicos.</p>
${table(['Área', 'Qué podría pasar'], byArea.map((a) => [`<b>${h(a.area)}</b>`, [...new Set(r.opportunities.filter((o) => o.area === a.area).map((o) => o.impact))].slice(0, 2).map(h).join('<br><br>')]))}

<h2>Soluciones recomendadas</h2>
${r.plan.groups.filter((g) => g.items.length).map((g) => `<h3 style="margin-top:1.2em">${h(g.name)}</h3><p class="muted small">${h(g.desc)}</p>${g.items.map((i) => `<div class="card" style="margin:8px 0;break-inside:avoid"><b>${h(i.title)}</b> <span class="tag p-${i.priority}">Prioridad ${i.priority}</span><span class="tag">Esfuerzo ${i.effort.toLowerCase()}</span><p>${h(i.text)}</p><p class="small muted">Resuelve: ${i.findingTitles.map(h).join('; ')}</p></div>`).join('')}`).join('') || '<p>Sin soluciones para proponer.</p>'}

<h2>Priorización de mejoras</h2>
<p class="muted small">Lo más conveniente suele ser empezar por la fila de prioridad alta y la columna de esfuerzo bajo.</p>
${table(['', 'Esfuerzo bajo', 'Esfuerzo medio', 'Esfuerzo alto'], matrix)}

${viabilidad(r)}

${r.services.length ? `<h2>Servicios que AtajoLab podría ofrecer</h2><p class="muted small">Solo incluimos servicios respaldados por lo encontrado en este sitio; no todos son necesarios.</p>
<div class="grid g2">${r.services.map((x) => `<div class="card"><h3>${h(x.service)}</h3><p class="small">${x.solutions.map(h).join(' · ')}</p><p class="small muted">Respaldo: ${x.findingIds.length} punto(s) del informe</p></div>`).join('')}</div>` : ''}

${r.toConfirm.length ? `<h2>Puntos por confirmar</h2><p class="muted small">Posibles oportunidades que no podemos verificar desde afuera. Las confirmamos juntos antes de proponer nada.</p>${r.toConfirm.map((o) => opp(o, false)).join('')}` : ''}

${r.comparison ? `<h2>Antes y después</h2><p class="muted small">Comparación con la revisión anterior (${h(r.comparison.previousDate)}).</p>
${r.comparison.metrics.length ? table(['Medida', 'Antes', 'Ahora'], r.comparison.metrics.map((x) => [h(x.label), h(x.before), h(x.after)])) : ''}
<div class="grid g3" style="margin-top:12px"><div class="card"><h3>Resueltos (${r.comparison.resolved.length})</h3><ul class="clean">${r.comparison.resolved.map((t) => `<li>${h(t)}</li>`).join('') || '<li>—</li>'}</ul></div><div class="card"><h3>Persisten (${r.comparison.persisting.length})</h3><ul class="clean">${r.comparison.persisting.map((t) => `<li>${h(t)}</li>`).join('') || '<li>—</li>'}</ul></div><div class="card"><h3>Nuevos (${r.comparison.added.length})</h3><ul class="clean">${r.comparison.added.map((t) => `<li>${h(t)}</li>`).join('') || '<li>—</li>'}</ul></div></div>
${r.comparison.images.map((i) => `<div class="card" style="margin:10px 0"><h3>${h(i.page)}</h3><div class="devs"><figure><div class="shot"><img src="${h(i.before)}" alt="Antes"></div><figcaption>Antes</figcaption></figure><figure><div class="shot"><img src="${h(i.after)}" alt="Ahora"></div><figcaption>Ahora</figcaption></figure></div></div>`).join('')}` : ''}

${r.visuals.proposals.length ? `<h2>Propuestas visuales</h2>${r.visuals.proposals.map((p) => `<div class="card" style="margin:10px 0"><h3>${h(p.title)}</h3><p>${h(p.description)}</p><div class="devs">${p.before ? `<figure><div class="shot"><img src="${h(p.before)}" alt="Actual"></div><figcaption>Actual</figcaption></figure>` : ''}${p.after ? `<figure><div class="shot"><img src="${h(p.after)}" alt="Propuesta"></div><figcaption>Propuesta</figcaption></figure>` : ''}</div></div>`).join('')}` : ''}

<h2>Próximos pasos</h2><ol>${r.nextSteps.map((x) => `<li>${h(x)}</li>`).join('')}</ol>

<h2>Limitaciones de esta revisión</h2><ul class="clean">${[...new Set(r.limitations)].map((x) => `<li>${h(x)}</li>`).join('')}</ul>
<footer>Informe preparado por AtajoLab · ${h(m.date)} · Revisión externa, pública y no intrusiva: no se enviaron formularios ni se accedió a áreas privadas. <span class="noprint">Para guardarlo como PDF: Imprimir → Guardar como PDF.</span></footer>
</div></body></html>`;
}

export function renderMarkdown(r: CommercialReport): string {
  const m = r.meta;
  const o2md = (o: Opportunity) => `### ${o.title}
**Prioridad ${o.priority}** · ${KIND[o.kind]} · Confianza ${o.confidence.toLowerCase()} · ${REVIEW[o.review]}

- **Qué encontramos:** ${o.problem}
- **Evidencia:** ${o.evidence[0]}
- **Página afectada:** ${o.page}
- **Cómo puede afectar:** ${o.impact}
- **Solución propuesta:** ${o.solution}
- **¿Cómo se resolvería?:** ${o.viability.label}. ${o.viability.note}
- **Servicios:** ${o.services.join(', ')}
- _Referencia técnica: ${o.technicalRef}_${o.capture ? `\n\n![Captura de ${o.page}](${o.capture.file})` : ''}
`;
  return `# Informe de oportunidades de mejora web — ${m.company}

**Dominio:** ${m.domain} · **Fecha:** ${m.date} · **Revisión:** ${m.level} · **Preparado por:** AtajoLab
${m.draft ? `\n> **Borrador interno.** ${m.draftReason}\n` : ''}
## Resumen ejecutivo
**${r.summary.headline}**

${r.summary.paragraphs.join('\n\n')}

## Estado general del sitio
${r.status.areas.map((a) => `- **${a.area}:** ${a.rating}. ${a.note}`).join('\n')}

${r.status.highlights.length ? `### Datos medidos\n${r.status.highlights.map((k) => `- ${k.label}: **${k.value}** — ${k.note}`).join('\n')}\n` : ''}${r.status.positives.length ? `\n### Lo que ya funciona bien\n${r.status.positives.slice(0, 6).map((p) => `- ${p}`).join('\n')}\n` : ''}
## Problemas comprobados
${r.opportunities.map(o2md).join('\n') || '_Sin problemas comprobados._'}

## Qué se puede resolver y cómo
${[...new Set([...r.opportunities, ...r.toConfirm].map((o) => o.viability.via))].map((v) => { const l = [...r.opportunities, ...r.toConfirm].filter((o) => o.viability.via === v); return `- **${l[0].viability.label}:** ${[...new Set(l.map((o) => o.title))].join('; ')}`; }).join('\n')}
${r.meta.platform ? `\n_El sitio funciona sobre ${r.meta.platform}; es una orientación y se confirma con acceso al panel y a la plantilla._\n` : ''}
## Soluciones recomendadas
${r.plan.groups.filter((g) => g.items.length).map((g) => `### ${g.name}\n_${g.desc}_\n\n${g.items.map((i) => `- **${i.title}** (prioridad ${i.priority}, esfuerzo ${i.effort.toLowerCase()}): ${i.text}\n  - Resuelve: ${i.findingTitles.join('; ')}`).join('\n')}`).join('\n\n')}

## Servicios que AtajoLab podría ofrecer
${r.services.map((x) => `- **${x.service}** — ${x.solutions.join(' · ')} (${x.findingIds.length} punto(s) de respaldo)`).join('\n') || '_Ninguno._'}

${r.toConfirm.length ? `## Puntos por confirmar\n${r.toConfirm.map(o2md).join('\n')}\n` : ''}${r.comparison ? `## Antes y después (vs. ${r.comparison.previousDate})\n${r.comparison.metrics.map((x) => `- ${x.label}: ${x.before} → ${x.after}`).join('\n')}\n- Resueltos: ${r.comparison.resolved.join('; ') || '—'}\n- Persisten: ${r.comparison.persisting.join('; ') || '—'}\n- Nuevos: ${r.comparison.added.join('; ') || '—'}\n\n` : ''}## Próximos pasos
${r.nextSteps.map((x, i) => `${i + 1}. ${x}`).join('\n')}

## Limitaciones de esta revisión
${[...new Set(r.limitations)].map((x) => `- ${x}`).join('\n')}
`;
}

/** Plan de mejoras en Markdown: cada solución enlaza los hallazgos que resuelve y la vía de implementación (a confirmar). */
export function renderPlanMarkdown(r: CommercialReport): string {
  const all = [...r.opportunities, ...r.toConfirm];
  const byId = new Map(all.map((o) => [o.id, o]));
  const groups = r.plan.groups.filter((g) => g.items.length);
  return `# Plan de mejoras — ${r.meta.company}

**${r.meta.domain}** · ${r.meta.date}${r.meta.platform ? ` · Plataforma detectada: ${r.meta.platform}` : ''}
${r.meta.draft ? `\n> **Borrador interno.** ${r.meta.draftReason}\n` : ''}
> Plan propuesto a partir de hallazgos medidos. La viabilidad de cada punto es una orientación y **se confirma con acceso al sitio**; no es una promesa. No incluye estimaciones de costos ni de resultados de negocio.

${groups.map((g) => `## ${g.name}\n_${g.desc}_\n\n${g.items.map((i) => {
    const opps = i.findingIds.map((id) => byId.get(id)).filter(Boolean) as Opportunity[];
    const vias = [...new Set(opps.map((o) => o.viability.label))];
    return `### ${i.title}\n- **Prioridad:** ${i.priority} · **Esfuerzo:** ${i.effort.toLowerCase()}\n- **Qué se haría:** ${i.text}\n- **Vía probable (a confirmar):** ${vias.join('; ')}\n- **Servicios de AtajoLab:** ${i.services.join(', ')}\n- **Hallazgos que resuelve:**\n${opps.map((o) => `  - ${o.id} — ${o.title} (${o.page}; ${o.kind === 'comprobado' ? 'comprobado' : 'por confirmar'}; ${o.viability.label})`).join('\n')}\n`;
  }).join('\n')}`).join('\n') || '_Sin mejoras para proponer._'}
`;
}
