import type { Finding, Severity } from '../types';

export const SEV_ORDER: Severity[] = ['Crítico', 'Alto', 'Medio', 'Bajo', 'Oportunidad de mejora'];
export const KIND_LABEL = { comprobado: 'Comprobado', hipotesis: 'Hipótesis (no verificada)', recomendacion: 'Recomendación' } as const;

export const kb = (b: number | null | undefined) => (b == null ? '—' : b >= 1048576 ? `${(b / 1048576).toFixed(2).replace('.', ',')} MB` : `${(b / 1024).toFixed(0)} KB`);
export const ms = (v: number | null | undefined) => (v == null ? '—' : v >= 1000 ? `${(v / 1000).toFixed(2).replace('.', ',')} s` : `${Math.round(v)} ms`);
export const esc = (s: unknown) => String(s ?? '').replace(/\|/g, '\|').replace(/\r?\n/g, ' ');

export function table(headers: string[], rows: (string | number | null | undefined)[][]) {
  if (!rows.length) return '_Sin datos._\n';
  return [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.map((c) => esc(c ?? '—')).join(' | ')} |`)].join('\n') + '\n';
}

export function findingMd(f: Finding): string {
  const list = (xs: string[]) => xs.map((x) => `- ${x}`).join('\n');
  return [
    `### ${f.id} · ${f.title}`,
    ``,
    `**Severidad:** ${f.severity} · **Tipo:** ${KIND_LABEL[f.kind]} · **Confianza:** ${f.confidence} · **Complejidad:** ${f.complexity} · **Categoría:** ${f.category}`,
    ``,
    `**URL:** ${f.url}`,
    ``,
    `**Descripción:** ${f.description}`,
    f.expected ? `\n**Resultado esperado:** ${f.expected}` : '',
    f.observed ? `\n**Resultado observado:** ${f.observed}` : '',
    ``,
    `**Evidencia:**`, list(f.evidence),
    ``,
    `**Pasos de reproducción:**`, f.steps.map((s, i) => `${i + 1}. ${s}`).join('\n'),
    ``,
    `**Impacto técnico:** ${f.technicalImpact}`,
    ``,
    `**Impacto comercial:** ${f.businessImpact}`,
    ``,
    `**Solución propuesta:** ${f.solution}`,
    ``,
  ].filter((x) => x !== '').join('\n') + '\n';
}

export function findingsMd(fs: Finding[]) {
  const sorted = [...fs].sort((a, b) => SEV_ORDER.indexOf(a.severity) - SEV_ORDER.indexOf(b.severity) || a.id.localeCompare(b.id));
  const proven = sorted.filter((f) => f.kind === 'comprobado');
  const hyp = sorted.filter((f) => f.kind === 'hipotesis');
  const rec = sorted.filter((f) => f.kind === 'recomendacion');
  const sec = (title: string, xs: Finding[]) => (xs.length ? `## ${title}\n\n${xs.map(findingMd).join('\n---\n\n')}` : '');
  return [sec('Hallazgos comprobados', proven), sec('Hipótesis (requieren verificación)', hyp), sec('Recomendaciones y oportunidades', rec)].filter(Boolean).join('\n\n');
}

export function sevCounts(fs: Finding[]) {
  return SEV_ORDER.map((s) => [s, fs.filter((f) => f.severity === s && f.kind === 'comprobado').length] as const);
}
