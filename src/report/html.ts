import type { Finding } from '../types';
import { KIND_LABEL, SEV_ORDER } from './format';

const h = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface HtmlInput {
  title: string; subtitle: string; generatedAt: string;
  summary: string[]; // párrafos
  kpis: { label: string; value: string; note?: string }[];
  metrics: { caption: string; headers: string[]; rows: (string | number | null)[][] }[];
  findings: Finding[];
  screenshots: { file: string; label: string }[];
  limitations: string[];
}

export function renderHtml(i: HtmlInput): string {
  const sev = (s: string) => `sev-${SEV_ORDER.indexOf(s as any)}`;
  const counts = SEV_ORDER.map((s) => ({ s, n: i.findings.filter((f) => f.severity === s && f.kind === 'comprobado').length }));
  const cats = [...new Set(i.findings.map((f) => f.category))];
  const ordered = [...i.findings].sort((a, b) => SEV_ORDER.indexOf(a.severity) - SEV_ORDER.indexOf(b.severity) || a.id.localeCompare(b.id));
  const card = (f: Finding) => `
  <details class="finding ${sev(f.severity)}" data-sev="${h(f.severity)}" data-cat="${h(f.category)}" data-kind="${f.kind}" id="${h(f.id)}">
    <summary><span class="badge ${sev(f.severity)}">${h(f.severity)}</span> <strong>${h(f.id)}</strong> ${h(f.title)}
      <span class="chips"><span class="chip">${h(f.category)}</span><span class="chip kind-${f.kind}">${KIND_LABEL[f.kind]}</span></span></summary>
    <div class="body">
      <p class="meta">Confianza: <b>${f.confidence}</b> · Complejidad: <b>${f.complexity}</b> · <a href="${h(f.url)}" rel="noopener">${h(f.url)}</a></p>
      <p>${h(f.description)}</p>
      ${f.expected ? `<p><b>Esperado:</b> ${h(f.expected)}</p>` : ''}${f.observed ? `<p><b>Observado:</b> ${h(f.observed)}</p>` : ''}
      <h4>Evidencia</h4><ul>${f.evidence.map((e) => `<li>${/^(screenshots|evidence|lighthouse)\//.test(e) ? `<a href="${h(e.split(' →')[0].split(' (')[0])}">${h(e)}</a>` : h(e)}</li>`).join('')}</ul>
      <h4>Pasos de reproducción</h4><ol>${f.steps.map((s) => `<li>${h(s)}</li>`).join('')}</ol>
      <div class="grid3"><div><h4>Impacto técnico</h4><p>${h(f.technicalImpact)}</p></div><div><h4>Impacto comercial</h4><p>${h(f.businessImpact)}</p></div><div><h4>Solución propuesta</h4><p>${h(f.solution)}</p></div></div>
    </div>
  </details>`;
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${h(i.title)}</title>
<style>
:root{--bg:#f7f8fa;--fg:#1b2330;--mut:#5b6677;--card:#fff;--bd:#dde2ea;--acc:#1e3a6e;--s0:#b42318;--s1:#c2410c;--s2:#a16207;--s3:#475467;--s4:#0e7490}
@media(prefers-color-scheme:dark){:root{--bg:#0f141b;--fg:#e6eaf0;--mut:#9aa6b8;--card:#171e28;--bd:#2a3442;--acc:#8fb4ff;--s0:#ff8a80;--s1:#ffb27a;--s2:#f2cf6b;--s3:#b3bdcc;--s4:#6dd3ea}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1100px;margin:0 auto;padding:24px 16px 64px}h1{font-size:1.7rem;margin:.2em 0}h2{margin-top:2.2em;border-bottom:1px solid var(--bd);padding-bottom:.3em}h4{margin:.9em 0 .2em;font-size:.85rem;text-transform:uppercase;letter-spacing:.04em;color:var(--mut)}
.sub{color:var(--mut)}.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:18px 0}.kpi{background:var(--card);border:1px solid var(--bd);border-radius:10px;padding:12px 14px}.kpi b{display:block;font-size:1.5rem;color:var(--acc)}.kpi span{color:var(--mut);font-size:.82rem}
table{border-collapse:collapse;width:100%;background:var(--card);border:1px solid var(--bd);font-size:.88rem}th,td{padding:6px 9px;border-bottom:1px solid var(--bd);text-align:left;vertical-align:top}th{background:rgba(127,127,127,.08)}.tw{overflow-x:auto}caption{text-align:left;font-weight:600;padding:8px 0;color:var(--mut)}
.sevbar{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0}.sevbar span{padding:4px 10px;border-radius:99px;border:1px solid var(--bd);background:var(--card);font-size:.85rem}
.filters{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}.filters select,.filters input{padding:6px 8px;border:1px solid var(--bd);border-radius:6px;background:var(--card);color:var(--fg);font:inherit}
.finding{background:var(--card);border:1px solid var(--bd);border-left-width:5px;border-radius:8px;margin:8px 0}.finding summary{cursor:pointer;padding:10px 12px;display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}.finding .body{padding:0 16px 14px}
.sev-0{border-left-color:var(--s0)}.sev-1{border-left-color:var(--s1)}.sev-2{border-left-color:var(--s2)}.sev-3{border-left-color:var(--s3)}.sev-4{border-left-color:var(--s4)}
.badge{font-size:.72rem;padding:2px 8px;border-radius:99px;color:#fff;white-space:nowrap}.badge.sev-0{background:var(--s0)}.badge.sev-1{background:var(--s1)}.badge.sev-2{background:var(--s2)}.badge.sev-3{background:var(--s3)}.badge.sev-4{background:var(--s4)}
.chips{margin-left:auto;display:flex;gap:6px}.chip{font-size:.72rem;border:1px solid var(--bd);border-radius:6px;padding:1px 6px;color:var(--mut)}.kind-hipotesis{border-style:dashed}.meta{color:var(--mut);font-size:.85rem}
.grid3{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:12px}.shots{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}.shots a{display:block;font-size:.75rem;color:var(--mut);text-decoration:none}.shots img{width:100%;border:1px solid var(--bd);border-radius:6px;display:block}
a{color:var(--acc)}.hide{display:none!important}
</style></head><body><main>
<h1>${h(i.title)}</h1><p class="sub">${h(i.subtitle)} · Generado ${h(i.generatedAt)}</p>
<div class="kpis">${i.kpis.map((k) => `<div class="kpi"><b>${h(k.value)}</b>${h(k.label)}${k.note ? `<br><span>${h(k.note)}</span>` : ''}</div>`).join('')}</div>
<h2>Resumen</h2>${i.summary.map((p) => `<p>${h(p)}</p>`).join('')}
<div class="sevbar">${counts.map((c) => `<span>${h(c.s)}: <b>${c.n}</b></span>`).join('')}<span class="sub">(solo hallazgos comprobados)</span></div>
<h2>Métricas</h2>${i.metrics.map((m) => `<div class="tw"><table><caption>${h(m.caption)}</caption><thead><tr>${m.headers.map((x) => `<th>${h(x)}</th>`).join('')}</tr></thead><tbody>${m.rows.map((r) => `<tr>${r.map((c) => `<td>${h(c ?? '—')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`).join('<br>')}
<h2>Hallazgos (${ordered.length})</h2>
<div class="filters"><select id="fs"><option value="">Toda severidad</option>${SEV_ORDER.map((s) => `<option>${s}</option>`).join('')}</select>
<select id="fc"><option value="">Toda categoría</option>${cats.map((c) => `<option>${h(c)}</option>`).join('')}</select>
<select id="fk"><option value="">Todo tipo</option><option value="comprobado">Comprobado</option><option value="hipotesis">Hipótesis</option><option value="recomendacion">Recomendación</option></select>
<input id="fq" placeholder="Buscar…" aria-label="Buscar hallazgos"></div>
<div id="list">${ordered.map(card).join('')}</div>
<h2>Capturas (muestra)</h2><div class="shots">${i.screenshots.map((s) => `<a href="screenshots/${h(s.file)}"><img loading="lazy" src="screenshots/${h(s.file)}" alt="${h(s.label)}">${h(s.label)}</a>`).join('')}</div>
<h2>Limitaciones</h2><ul>${i.limitations.map((l) => `<li>${h(l)}</li>`).join('')}</ul>
</main><script>
const q=s=>document.querySelector(s);function f(){const s=q('#fs').value,c=q('#fc').value,k=q('#fk').value,t=q('#fq').value.toLowerCase();document.querySelectorAll('.finding').forEach(e=>{const ok=(!s||e.dataset.sev===s)&&(!c||e.dataset.cat===c)&&(!k||e.dataset.kind===k)&&(!t||e.textContent.toLowerCase().includes(t));e.classList.toggle('hide',!ok)})}
['#fs','#fc','#fk'].forEach(x=>q(x).addEventListener('change',f));q('#fq').addEventListener('input',f);
</script></body></html>`;
}
