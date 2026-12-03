import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { AuditConfig, Category, Finding, Severity } from '../types';
import { loadProfile, type Draft, type Evidence, type Narrative } from '../profile';
import { log, paths, readJson, writeJson } from '../util';
import { findingsMd, kb, ms, sevCounts, table } from './format';
import { renderHtml } from './html';
import { genericFindings } from './rules';
import { parseSector, sectorFindings } from '../sectors';

const PREFIX: Record<Category, string> = { 'Técnico': 'TEC', 'Rendimiento': 'PERF', 'SEO': 'SEO', 'UI/UX': 'UX', 'Accesibilidad': 'A11Y', 'Funcional': 'FUN', 'Comercial': 'BIZ', 'Seguridad/Privacidad': 'SEG' };
const W: Record<Severity, number> = { 'Crítico': 5, 'Alto': 4, 'Medio': 3, 'Bajo': 2, 'Oportunidad de mejora': 1 };
const C: Record<string, number> = { Baja: 1, Media: 2, Alta: 3 };
const rel = (u: string, base: string) => u.replace(base.replace(/\/$/, ''), '') || '/';
const loadJson = (p: string) => readJson<any>(p, null);

/** Identificador estable: prefijo + hash de (clave de regla, host). No depende del orden ni de otros hallazgos. */
export function stableId(category: Category, key: string, host: string) {
  return `${PREFIX[category]}-${createHash('sha1').update(`${key}|${host}`).digest('hex').slice(0, 6)}`;
}

/** Une reglas genéricas y de perfil (el perfil sustituye por clave), asigna ids estables y estado de validación. */
export function assembleFindings(generic: Draft[], extra: Draft[], host: string): Finding[] {
  const byKey = new Map<string, Draft>();
  for (const d of generic) byKey.set(d.key, d);
  for (const d of extra) byKey.set(d.key, d);
  const used = new Set<string>();
  return [...byKey.values()].map((d) => {
    let id = stableId(d.category, d.key, host);
    for (let n = 1; used.has(id); n++) id = stableId(d.category, `${d.key}#${n}`, host);
    used.add(id);
    const validation = d.validation ?? (d.kind === 'comprobado' ? 'automatica' : 'pendiente-revision');
    return { ...d, id, validation } as Finding;
  }).sort((a, b) => a.category.localeCompare(b.category) || W[b.severity] - W[a.severity] || a.id.localeCompare(b.id));
}

function safetyLimitations(root: string): string[] {
  const s = readJson<any>(path.join(root, 'evidence', 'safety.json'), null);
  if (!s) return [];
  const out: string[] = [];
  if (s.blockedWrites > 0) out.push(`Se bloquearon ${s.blockedWrites} solicitudes que no son de lectura (por ejemplo POST) para no modificar nada en el sitio; algunos sitios las usan también para cargar datos, así que su contenido pudo verse incompleto.`);
  for (const n of s.notRun ?? []) out.push(`La fase «${n.phase}» NO se ejecutó: ${n.reason}`);
  return out;
}

function autoNarrative(ev: Evidence, findings: Finding[], cfg: AuditConfig): Required<Pick<Narrative, 'summary' | 'positives' | 'limitations' | 'nextSteps'>> {
  const d = ev.discover, perf: any[] = ev.perf?.pages ?? [], a11yPages: any[] = ev.a11y?.pages ?? [], seo: any[] = ev.seo?.pages ?? [];
  const proven = findings.filter((f) => f.kind === 'comprobado');
  const bySev = sevCounts(findings).filter(([, n]) => n).map(([s, n]) => `${s}: ${n}`).join(' · ') || 'ninguno';
  const top = [...findings].filter((f) => f.kind === 'comprobado').sort((a, b) => W[b.severity] - W[a.severity]).slice(0, 3);
  const positives: string[] = [];
  const tls = d.tls?.apex;
  if (tls && !tls.error && tls.authorized) positives.push(`HTTPS con certificado válido (${tls.protocol}, vence en ${tls.daysToExpire} días).`);
  if (perf.length && perf.every((p) => p.median.cls <= 0.1)) positives.push('Estabilidad visual: CLS ≤ 0,1 en todas las páginas medidas.');
  if (a11yPages.length && a11yPages.every((p) => Object.values(p.viewports).every((v: any) => !v.axe.violations.some((x: any) => x.impact === 'serious' || x.impact === 'critical')))) positives.push('axe-core no detectó violaciones serias ni críticas en las páginas revisadas (cubre solo una parte de WCAG).');
  if (a11yPages.length && !a11yPages.some((p) => Object.values(p.overflow ?? {}).some((o: any) => o.overflow))) positives.push('Sin desbordamiento horizontal en los anchos móviles probados.');
  if (d.sitemap?.looksLikeXml) positives.push(d.sitemap.urlCount > 0 ? `Sitemap XML disponible (${d.sitemap.urlCount} URL).` : 'Sitemap XML disponible.');
  if (seo.length && seo.every((p) => p.rendered.canonical)) positives.push('Todas las páginas revisadas declaran canonical.');
  const lhA = (ev.lighthouse?.results ?? []).filter((r: any) => r.medianScores?.accessibility != null);
  if (lhA.length && lhA.every((r: any) => r.medianScores.accessibility >= 90)) positives.push('Lighthouse de accesibilidad ≥ 90 en las páginas medidas.');
  return {
    summary: [
      `Auditoría ${cfg.level} (externa, pública y no intrusiva) de ${new URL(d.baseUrl).hostname}: ${d.pages.length} páginas rastreadas, ${proven.length} hallazgos comprobados (${bySev}), ${findings.filter((f) => f.kind === 'hipotesis').length} hipótesis y ${findings.filter((f) => f.kind === 'recomendacion').length} recomendaciones.`,
      top.length ? `Lo más relevante según la evidencia: ${top.map((f) => `«${f.title}» (${f.severity})`).join('; ')}.` : 'No se encontraron hallazgos comprobados de severidad relevante con las comprobaciones automáticas de este nivel.',
      'Los hallazgos marcados «pendiente de revisión» requieren confirmación humana antes de usarse en un informe comercial.',
    ],
    positives,
    limitations: [
      'Auditoría externa y no intrusiva sobre rutas públicas: no se enviaron formularios, no se crearon cuentas, no se reservó ni compró nada y no se accedió a áreas privadas.',
      `Nivel «${cfg.level}»: ${d.pages.length} páginas rastreadas y hasta ${cfg.limits.phasePages} medidas en profundidad; ${cfg.limits.runs} corrida(s) por medición. No se auditó todo el sitio.`,
      'Las métricas de rendimiento son de laboratorio (un equipo y una red concretos); no son datos de campo ni INP.',
      'axe-core y las verificaciones automáticas cubren solo una parte de WCAG 2.2 AA; no se probó con lector de pantalla.',
      'No se realizó una revisión visual humana: las capturas son evidencia y deben revisarse antes de afirmar problemas de diseño.',
      ...safetyLimitations(ev.root),
      ...(d.robots?.skippedByRobots?.length ? [`Se omitieron ${d.robots.skippedByRobots.length} URL que robots.txt no permite rastrear.`] : []),
    ],
    nextSteps: [
      'Revisar y aprobar o descartar los hallazgos marcados «pendiente de revisión».',
      'Verificar las hipótesis con acceso del propietario (Search Console, analítica, datos de campo).',
      'Priorizar las correcciones de mayor severidad y menor complejidad (ver improvement-backlog.md).',
    ],
  };
}

export async function buildReport(cfg: AuditConfig) {
  const P = paths(cfg);
  const ev: Evidence = {
    discover: readJson(P.ev('discover.json')), perf: loadJson(P.ev('perf.json')), lighthouse: loadJson(P.ev('lighthouse.json')), seo: loadJson(P.ev('seo.json')),
    a11y: loadJson(P.ev('a11y.json')), ui: loadJson(P.ev('ui.json')), functional: loadJson(P.ev('functional.json')), root: P.root,
  };
  const base: string = ev.discover.baseUrl;
  const site = new URL(base).hostname;
  const profile = await loadProfile(cfg.profile, base);
  const hooks = profile?.report ?? {};
  const label = (u: string) => { const r = rel(u, base); return hooks.labelUrl ? hooks.labelUrl(r) : r; };

  // ---------- hallazgos ----------
  const sector = parseSector(cfg.sector);
  const findings = assembleFindings(genericFindings(ev), [...sectorFindings(sector, ev.functional?.signals ?? [], base), ...(profile?.findings?.(ev) ?? [])], site);
  const idByKey = Object.fromEntries(findings.map((f) => [f.key, f.id]));
  const auto = autoNarrative(ev, findings, cfg);
  const pn = profile?.narrative;
  const narrative = {
    summary: pn?.summary ?? auto.summary, positives: pn?.positives ?? auto.positives, limitations: pn?.limitations ?? auto.limitations,
    nextSteps: pn?.nextSteps ?? auto.nextSteps, prototype: pn?.prototype, topKeys: pn?.topKeys ?? [],
  };
  const fr: any[] = ev.functional?.results ?? [];
  narrative.summary = narrative.summary.map((t) => t.replace('{{pass}}', String(fr.filter((r) => r.status === 'pass').length)).replace('{{total}}', String(fr.length)));
  const by = (...cats: Category[]) => findings.filter((f) => cats.includes(f.category));
  const proven = findings.filter((f) => f.kind === 'comprobado');
  const now = new Date().toISOString();

  // ---------- tablas ----------
  const perfPages: any[] = ev.perf?.pages ?? [];
  const perfTable = table(['Página', 'TTFB', 'FCP', 'LCP', 'CLS', 'TBT*', 'Solicitudes', 'Transferido', 'JS transf.', 'Imágenes', '3.os (req)'],
    perfPages.map((p) => [label(p.url), ms(p.median.ttfbMs), ms(p.median.fcpMs), ms(p.median.lcpMs), p.median.cls, ms(p.median.tbtProxyMs), p.median.requests, kb(p.median.transferBytes), kb(p.median.jsTransferBytes), kb(p.median.imageBytes), p.median.thirdPartyRequests]));
  const lh: any[] = ev.lighthouse?.results ?? [];
  const lhTable = table(['Página', 'Modo', 'Rend.', 'Accesib.', 'Prácticas', 'SEO', 'FCP', 'LCP', 'TBT', 'Speed Index', 'TTI', 'Puntajes por corrida'],
    lh.map((r) => [label(r.url), r.mode, r.medianScores.performance, r.medianScores.accessibility, r.medianScores['best-practices'], r.medianScores.seo, ms(r.medianMetrics['first-contentful-paint']), ms(r.medianMetrics['largest-contentful-paint']), ms(r.medianMetrics['total-blocking-time']), ms(r.medianMetrics['speed-index']), ms(r.medianMetrics['interactive']), r.runs.map((x: any) => x.score.performance ?? 'err').join(' / ')]));
  const c = ev.perf?.conditions;
  const condMd = c ? `- **Equipo:** ${c.machine}\n- **Navegador:** ${c.browser}\n- **Viewport / locale:** ${c.viewport}\n- **Red:** ${c.network}\n- **Observación:** ${c.observation}\n- **Corridas por página:** ${c.runsPerPage}, agregado: ${c.aggregate}\n${c.notes.map((n: string) => `- _${n}_`).join('\n')}${ev.lighthouse ? `\n- **Lighthouse ${ev.lighthouse.conditions.version}:** móvil = ${ev.lighthouse.conditions.mobile}; escritorio = ${ev.lighthouse.conditions.desktop}.\n- **Datos de campo (CrUX/PSI):** ${ev.lighthouse.fieldData?.available ? 'disponibles' : `NO disponibles — ${ev.lighthouse.fieldData?.note}`}` : ''}` : '_Fase de rendimiento no ejecutada._';

  const d = ev.discover;
  const tls = d.tls.apex;
  const routeRows = Object.entries(d.shapes as Record<string, any>).map(([shape, v]) => {
    const pg = (d.pages as any[]).find((p) => p.shape === shape);
    return [shape, v.count, pg ? rel(pg.url, base) : '—', pg?.role ?? '—', pg?.status ?? '—', pg?.h1?.[0] || pg?.title || '—'];
  });

  // ---------- technical-audit.md ----------
  const hdr = Object.entries(d.headers as Record<string, string>).map(([k, v]) => [k, v]);
  const techMd = `# Auditoría técnica — ${site}

> Generado ${now} · nivel **${cfg.level}**. Auditoría externa, pasiva y no intrusiva. Cada afirmación remite a un archivo de \`evidence/\`, \`lighthouse/\` o \`screenshots/\`.

## 1. Descubrimiento

### Disponibilidad, HTTPS y redirecciones
- **Disponibilidad:** HTTP ${d.availability.status} en ${d.availability.ttfbMs} ms (solicitud completa del HTML desde el equipo de auditoría).
- **TLS:** ${tls.error ? `no se pudo evaluar (${tls.error})` : `${tls.protocol}, ${tls.cipher}; certificado ${tls.subject} emitido por ${tls.issuer}, válido hasta ${tls.validTo} (${tls.daysToExpire} días); ${tls.authorized ? 'cadena de confianza válida' : 'cadena NO válida: ' + tls.authorizationError}.`}
${table(['URL probada', 'Cadena de redirección'], Object.entries(d.redirects as Record<string, any[]>).map(([u, hops]) => [u, hops.map((h: any) => `${h.status}${h.location ? ' → ' + h.location : ''}`).join(' ⇒ ')]))}
- **Ruta inexistente:** ${d.notFound.url} → HTTP ${d.notFound.status}${d.notFound.sameShellAsHome ? ' (mismo HTML que la página de inicio)' : ''}.
- **robots.txt:** HTTP ${d.robots.status}; ${d.robots.body ? `contenido: \`${d.robots.body.replace(/\n/g, ' ⏎ ').slice(0, 300)}\`` : 'sin contenido'}; ${d.robots.sitemapDirectives?.filter(Boolean).length ? 'declara sitemap' : 'no declara sitemap'}.
- **sitemap.xml:** HTTP ${d.sitemap.status}, Content-Type ${d.sitemap.contentType}; ${d.sitemap.looksLikeXml ? `es XML (${d.sitemap.urlCount} URL)` : '**no es XML**'}.
- **manifest.json:** ${d.manifest ? `HTTP ${d.manifest.status}${d.manifest.name ? `, nombre «${d.manifest.name}»` : ''}` : 'no consultado'}.

### Tipo de renderizado
**${d.renderMode.verdict}.**
${d.renderMode.evidence.map((e: string) => `- ${e}`).join('\n')}

### Tecnologías detectadas (solo con evidencia pública)
${table(['Tecnología', 'Confianza', 'Evidencia'], (d.technologies as any[]).map((t) => [t.name, t.confidence, t.evidence.join('; ')]))}
_«Confianza Media/Baja» indica inferencia a partir de patrones; no se asumió ninguna tecnología sin evidencia._

### Servicios y dependencias externas visibles
${table(['Host', 'Solicitudes (rastreo)', 'Tipos', 'Propósito inferido'], (d.externalServices as any[]).map((s) => [s.host, s.requests, s.types.join(', '), s.purpose ?? '(sin clasificar)']))}

### Rutas públicas descubiertas
${table(['Patrón', 'URLs vistas', 'Ejemplo muestreado', 'Rol', 'HTTP', 'h1 / título'], routeRows)}
Se rastrearon ${d.pages.length} páginas (máx. ${cfg.maxCrawlPages}, ≥ ${cfg.politenessMs} ms entre navegaciones; las familias con identificadores se muestrean con pocos ejemplos).
${hooks.technicalExtra ? '\n' + hooks.technicalExtra(ev, base) + '\n' : ''}
### Cabeceras HTTP de la página de inicio
${table(['Cabecera', 'Valor'], hdr as any)}
Seguridad: ${Object.entries(d.securityHeaders as Record<string, any>).map(([k, v]) => `\`${k}\`: ${v ? 'presente' : '**ausente**'}`).join(' · ')}.

## 2. Rendimiento

### Condiciones de prueba
${condMd}

### Playwright / Chromium — mediana de ${c?.runsPerPage ?? '—'} corrida(s) por página (laboratorio, sin throttling)
${perfTable}
\\* TBT\\* = proxy (long tasks > 50 ms tras FCP); no es el TBT oficial ni INP.

### Lighthouse — mediana de ${cfg.runs} corrida(s) (laboratorio)
${lhTable}

## 3. Hallazgos técnicos
${findingsMd(by('Técnico', 'Rendimiento', 'Seguridad/Privacidad'))}`;

  // ---------- seo ----------
  const sp: any[] = ev.seo?.pages ?? [];
  const seoTable = table(['Página', 'Title', 'Desc.', 'Canonical', 'OG', 'JSON-LD', 'Encabezados', 'Texto HTML crudo', 'Texto tras JS', 'URL'],
    sp.map((p) => [label(p.url), p.rendered.title === sp[0]?.rendered.title && p !== sp[0] ? '= inicio' : p.rendered.title, p.rendered.description ? (p.rendered.description === sp[0]?.rendered.description && p !== sp[0] ? '= inicio' : 'sí') : 'no', p.rendered.canonical ?? 'no', Object.keys(p.rendered.og).length, p.rendered.jsonLd.length, p.rendered.headings.slice(0, 4).map((h: any) => 'h' + h.level).join('>') + (p.rendered.headings.length > 4 ? '…' : ''), p.raw.textLength, p.rendered.textLength, p.urlSlugQuality]));
  const seoMd = `# Revisión SEO — ${site}

> Compara el HTML recibido por HTTP (antes de JS) con el DOM tras ejecutar JavaScript. ${ev.seo?.note ?? ''}

## Resumen de verificaciones
${seoTable}

- **Duplicados (DOM renderizado):** ${(['title', 'description', 'h1'] as const).map((k) => `${k}: ${ev.seo?.duplicates?.[k]?.map((x: any) => `${x.count} páginas con «${String(x.value).slice(0, 50)}»`).join(', ') || 'sin duplicados'}`).join(' · ')}.
- **Indexabilidad real:** no verificable desde fuera; requiere Google Search Console.
- **Lighthouse SEO:** ${lh.length ? lh.map((r) => `${label(r.url)} (${r.mode}) ${r.medianScores.seo}`).join('; ') : 'no ejecutado'}.
${hooks.seoExtra ? hooks.seoExtra(ev, base) + '\n' : ''}
${findingsMd(by('SEO'))}`;

  // ---------- accesibilidad ----------
  const ap: any[] = ev.a11y?.pages ?? [];
  const widths = ap[0] ? Object.keys(ap[0].viewports) : [];
  const axeTable = table(['Página', 'Ancho', 'Violaciones axe (regla: nodos)', 'Controles', '< 24 px', '< 44 px', 'Sin etiqueta', 'Overflow'],
    ap.flatMap((p) => widths.map((w) => {
      const v = p.viewports[w];
      return [label(p.url), w, v.axe.violations.map((x: any) => `${x.id}: ${x.nodes}`).join(', ') || '—', v.custom.interactiveCount, v.custom.smallerThan24, v.custom.smallerThan44, v.custom.unlabeledInputs.length, v.custom.horizontalOverflow ? 'SÍ' : 'no'];
    })));
  const kbTable = table(['Página', 'Paradas de Tab muestreadas', 'Sin foco visible (heurística)', 'Primeras paradas'], ap.filter((p) => p.viewports['1366']?.keyboard).map((p) => { const k = p.viewports['1366'].keyboard; return [label(p.url), k.tabStopsSampled, k.withoutVisibleFocus, k.stops.slice(0, 5).map((s: any) => `${s.tag}:${s.name}`).join(' → ')]; }));
  const ovTable = table(['Página', ...Object.keys(ap[0]?.overflow ?? {}).map((w) => `${w} px`)], ap.map((p) => [label(p.url), ...Object.values(p.overflow ?? {}).map((o: any) => (o.overflow ? 'desborda' : 'ok'))]));
  const a11yMd = `# Revisión de accesibilidad — ${site}

Referencia: **${ev.a11y?.standard ?? '—'}** (axe-core ${ev.a11y?.axeVersion ?? '—'}). ${ev.a11y?.note ?? ''}

## Resultados por página
${axeTable}

## Navegación con teclado
${kbTable}

## Desbordamiento horizontal
${ovTable}
${hooks.a11yExtra ? '\n' + hooks.a11yExtra(ev, base) + '\n' : ''}
${findingsMd(by('Accesibilidad'))}`;

  // ---------- funcional ----------
  const ST: Record<string, string> = { pass: '✅ Correcto', fail: '❌ Falla', warn: '⚠️ A revisar', info: 'ℹ️ Informativo' };
  const funcMd = `# Revisión funcional y de contacto — ${site}

${ev.functional?.safety ?? ''}

Modo: **${ev.functional?.mode === 'perfil' ? `flujos del perfil «${ev.functional.profile}»` : 'sondeo genérico (solo lectura del DOM)'}**. Cada prueba registra pasos, resultado esperado, observado y evidencia. «A revisar» indica resultados que requieren interpretación.

## Resumen
${table(['ID', 'Prueba', 'Estado', 'Viewport'], fr.map((r) => [r.id, r.name, ST[r.status], r.viewport]))}

## Detalle
${fr.map((r) => `### ${r.id} · ${r.name}
**Estado:** ${ST[r.status]} · **Viewport:** ${r.viewport}

**Pasos de reproducción:**
${r.steps.map((s: string, i: number) => `${i + 1}. ${s}`).join('\n')}

**Resultado esperado:** ${r.expected}

**Resultado observado:** ${r.observed}

**Evidencia:** ${r.evidence.length ? r.evidence.map((e: string) => `\`${e}\``).join(', ') : '`evidence/functional.json`'}
`).join('\n')}
${hooks.functionalExtra ? hooks.functionalExtra(ev, base) + '\n' : ''}
${findingsMd(by('Funcional'))}`;

  // ---------- UI/UX ----------
  const hs = ev.ui?.styles?.[base] ?? (Object.values(ev.ui?.styles ?? {})[0] as any);
  const shots: any[] = ev.ui?.shots ?? [];
  const widthsUi: number[] = ev.ui?.widths ?? cfg.viewports;
  const shotTable = table(['Página', ...widthsUi.map((w) => `${w}px`)], [...new Set(shots.map((s) => s.url))].map((u) => [label(u), ...widthsUi.map((w) => { const f = shots.find((s) => s.url === u && s.width === w && s.kind === 'fold'); const g = shots.find((s) => s.url === u && s.width === w && s.kind === 'full'); return f ? `[pliegue](screenshots/${f.file}) · [completa](screenshots/${g?.file})${g?.clipped ? ' (recortada)' : ''}` : '—'; })]));
  const uiMd = `# Revisión UI/UX — ${site}

> Este informe incluye **evidencia visual y datos medidos**. La valoración de diseño requiere revisión humana de las capturas; el motor no emite juicios estéticos.

## Sistema visual medido (estilos computados de la página de inicio, 1366 px)
${hs ? `- **Tipografías (familia + peso → nodos de texto):** ${hs.fonts.map((f: any) => `${f.value} (${f.count})`).join('; ')}
- **Tamaños de fuente:** ${hs.fontSizes.map((f: any) => `${f.value} (${f.count})`).join(', ')}
- **Colores de texto más usados:** ${hs.textColors.slice(0, 6).map((f: any) => `${f.value} (${f.count})`).join(', ')}
- **Fondos más usados:** ${hs.backgrounds.slice(0, 6).map((f: any) => `${f.value} (${f.count})`).join(', ')}
- **Radios de borde:** ${hs.radii.map((f: any) => `${f.value} (${f.count})`).join(', ')}
- **Variables CSS en :root:** ${Object.keys(hs.cssVariables).length ? Object.entries(hs.cssVariables).slice(0, 8).map(([k, v]) => `${k}=${v}`).join(', ') : 'ninguna declarada'}` : '_Sin datos de estilos (fase ui no ejecutada)._'}
${narrative.positives.length ? `\n## Fortalezas medidas\n${narrative.positives.map((p) => `- ${p}`).join('\n')}\n` : ''}
## Capturas generadas (${shots.length} archivos)
${shotTable}

${findingsMd(by('UI/UX'))}`;

  // ---------- comercial ----------
  const sig: any[] = ev.functional?.signals ?? [];
  const sum = (f: (s: any) => number) => sig.reduce((n, s) => n + f(s), 0);
  const yes = (b: boolean) => (b ? '✅ detectado' : '— no detectado');
  const signalTable = sig.length ? table(['Señal (detectada por lectura del DOM)', 'Resultado'], [
    ['Teléfono (tel:)', sum((s) => s.contact.tel)], ['Correo (mailto:)', sum((s) => s.contact.mailto)], ['WhatsApp', sum((s) => s.contact.whatsapp)], ['Formularios', sum((s) => s.forms.length)],
    ['Buscador interno', yes(sig.some((s) => s.search))], ['Carrito / compra', yes(sig.some((s) => s.cart))], ['Turnos / reservas', yes(sig.some((s) => s.booking))],
    ['Menú / carta', yes(sig.some((s) => s.menu))], ['Horarios', yes(sig.some((s) => s.hours))], ['Dirección', yes(sig.some((s) => s.address))], ['Precios visibles', sum((s) => s.priceCount)],
    ['Redes sociales enlazadas', [...new Set(sig.flatMap((s) => s.social))].join(', ') || '—'],
  ]) : '_Sin sondeo de señales (fase functional con perfil, o no ejecutada)._';
  const bizMd = hooks.businessMd ? hooks.businessMd(ev, base, (cats) => findingsMd(by(...cats))) : `# Oportunidades comerciales — ${site}

> Estas son **oportunidades preliminares** derivadas de la evidencia. No cuantifican pérdidas ni promesas de resultados. Los elementos marcados «pendiente de revisión» necesitan confirmación humana antes de comunicarse.

## Señales detectadas (solo lectura; no se envió nada)
${signalTable}
La ausencia de una señal **no prueba** que no exista (puede estar en páginas no revisadas, imágenes o widgets), y no todo negocio necesita todas.

${findingsMd(by('Comercial'))}`;

  // ---------- backlog ----------
  const act = findings.filter((f) => f.kind !== 'hipotesis').map((f) => ({ f, score: W[f.severity] * 10 - C[f.complexity] * 3 + (f.confidence === 'Alta' ? 2 : 0) }));
  act.sort((a, b) => b.score - a.score);
  const wave = (f: Finding) => (f.complexity === 'Baja' && W[f.severity] >= 2 ? 'Ola 1 — mejoras rápidas' : f.complexity === 'Alta' ? 'Ola 3 — proyecto mayor' : 'Ola 2 — mejora sustancial');
  const backlogMd = `# Backlog de mejoras priorizado — ${site}

Prioridad = severidad (peso 1–5) × 10 − complejidad × 3 (+2 si confianza alta). Es una **propuesta para discutir**, no un plan acordado. Las hipótesis se listan aparte.

## Backlog (hallazgos comprobados y recomendaciones)
${table(['#', 'ID', 'Mejora', 'Severidad', 'Complejidad', 'Confianza', 'Tipo', 'Validación', 'Ola'], act.map((x, i) => [i + 1, x.f.id, x.f.title, x.f.severity, x.f.complexity, x.f.confidence, x.f.kind === 'comprobado' ? 'Comprobado' : 'Recomendación', x.f.validation, wave(x.f)]))}

## Hipótesis a verificar antes de decidir
${table(['ID', 'Hipótesis', 'Cómo verificarla'], findings.filter((f) => f.kind === 'hipotesis').map((f) => [f.id, f.title, f.solution]))}
${narrative.prototype ? `\n## Candidatos al prototipo (propuesta, a revisar)\n${narrative.prototype.map((x) => `- ${x}`).join('\n')}\n` : ''}`;

  // ---------- resumen ejecutivo ----------
  const sc = sevCounts(findings);
  const mHome = perfPages[0]?.median;
  const lhMob = lh.find((r) => r.mode === 'mobile');
  const topList: Finding[] = narrative.topKeys.length ? (narrative.topKeys.map((k) => findings.find((f) => f.id === idByKey[k])).filter(Boolean) as Finding[]) : act.filter((x) => x.f.kind === 'comprobado').slice(0, 8).map((x) => x.f);
  const extraKpis = hooks.kpis?.(ev, base) ?? [];
  const execMd = `# Resumen ejecutivo — ${site}

_Auditoría externa y pública (nivel ${cfg.level}) realizada el ${now.slice(0, 10)}. Sin acceso a áreas privadas ni envío de formularios._

${narrative.summary.join('\n\n')}

## Indicadores clave
${table(['Indicador', 'Valor', 'Cómo leerlo'], [
    ...extraKpis,
    ['Peso de la página de inicio', kb(mHome?.transferBytes), mHome ? `${mHome.requests} solicitudes; ${kb(mHome.imageBytes)} son imágenes (laboratorio, sin throttling)` : 'fase perf no ejecutada'],
    ['Lighthouse móvil — inicio', lhMob ? `${lhMob.medianScores.performance}/100` : '—', lhMob ? `LCP simulado ${ms(lhMob.medianMetrics['largest-contentful-paint'])} (laboratorio; sin datos de campo)` : 'no ejecutado en este nivel'],
    ['Títulos distintos', sp.length ? `${new Set(sp.map((p) => p.rendered.title)).size} en ${sp.length} páginas` : '—', 'Páginas revisadas por la fase SEO'],
    ['Hallazgos comprobados', `${proven.length}`, sc.map(([s, n]) => `${s}: ${n}`).join(' · ')],
    ['Pendientes de revisión humana', `${findings.filter((f) => f.validation === 'pendiente-revision').length}`, 'No usar en informes comerciales sin aprobar'],
  ])}

## Los puntos más importantes
${topList.length ? topList.map((f, i) => `${i + 1}. **${f.title}** — ${f.businessImpact} _(${f.id}, severidad ${f.severity}, complejidad ${f.complexity}, ${f.validation})_`).join('\n') : '_Sin hallazgos comprobados._'}

## Lo que ya funciona bien
${narrative.positives.length ? narrative.positives.slice(0, 6).map((p) => `- ${p}`).join('\n') : '_No se identificaron puntos fuertes medibles en este nivel._'}

## Próximos pasos propuestos
${narrative.nextSteps.map((x, i) => `${i + 1}. ${x}`).join('\n')}

## Límites de esta auditoría
${narrative.limitations.slice(0, 6).map((x) => `- ${x}`).join('\n')}
`;

  // ---------- archivos ----------
  const w = (name: string, txt: string) => fs.writeFileSync(path.join(P.root, name), txt.replace(/\n{3,}/g, '\n\n'), 'utf8');
  w('technical-audit.md', techMd); w('seo-review.md', seoMd); w('accessibility-review.md', a11yMd); w('functional-review.md', funcMd);
  w('ui-ux-review.md', uiMd); w('business-opportunities.md', bizMd); w('improvement-backlog.md', backlogMd); w('executive-summary.md', execMd);

  const results = {
    meta: { site: base, generatedAt: now, tool: 'AtajoLab Web Auditor', level: cfg.level, profile: profile?.id ?? null, sector: sector ?? profile?.sector ?? null, phases: ['discover', 'perf', 'lighthouse', 'seo', 'a11y', 'ui', 'functional'].filter((p) => fs.existsSync(P.ev(`${p}.json`))) },
    limits: cfg.limits,
    conditions: { perf: ev.perf?.conditions, lighthouse: ev.lighthouse?.conditions },
    discovery: { availability: d.availability, tls: d.tls, redirects: d.redirects, securityHeaders: d.securityHeaders, robots: d.robots, sitemap: d.sitemap, notFound: d.notFound, renderMode: d.renderMode, technologies: d.technologies, externalServices: d.externalServices, routes: d.shapes, pages: d.pages },
    performance: { playwright: perfPages.map((p) => ({ url: p.url, median: p.median, dom: p.dom, cacheRevisit: p.cacheRevisit })), lighthouse: lh, fieldData: ev.lighthouse?.fieldData },
    seo: sp.map((p) => ({ url: p.url, raw: p.raw, rendered: p.rendered })),
    accessibility: ap.map((p) => ({ url: p.url, viewports: Object.fromEntries(Object.entries(p.viewports).map(([k, v]: any) => [k, { axe: v.axe.violations, custom: v.custom, keyboard: v.keyboard && { sampled: v.keyboard.tabStopsSampled, withoutVisibleFocus: v.keyboard.withoutVisibleFocus } }])), overflow: p.overflow })),
    functional: fr, signals: sig,
    summary: { findings: findings.length, comprobados: proven.length, hipotesis: findings.filter((f) => f.kind === 'hipotesis').length, recomendaciones: findings.filter((f) => f.kind === 'recomendacion').length, pendientesRevision: findings.filter((f) => f.validation === 'pendiente-revision').length, bySeverity: Object.fromEntries(sc) },
    findings, limitations: narrative.limitations, positives: narrative.positives,
  };
  writeJson(path.join(P.root, 'results.json'), results);

  const pickShot = (u: string, wd: number) => shots.find((s) => rel(s.url, base) === u && s.width === wd && s.kind === 'fold');
  const wanted: [string, number][] = hooks.screenshots ?? [['/', 1366], ['/', 390]];
  let sample = wanted.map(([u, wd]) => ({ s: pickShot(u, wd), u, wd })).filter((x) => x.s).map((x) => ({ file: x.s.file, label: `${x.u} @${x.wd}` }));
  if (!hooks.screenshots) sample = sample.concat(shots.filter((s) => s.kind === 'fold' && rel(s.url, base) !== '/' && s.width === 1366).slice(0, 4).map((s) => ({ file: s.file, label: `${rel(s.url, base)} @1366` })));
  fs.writeFileSync(path.join(P.root, 'report.html'), renderHtml({
    title: `Auditoría web — ${site}`, subtitle: `AtajoLab Web Auditor · nivel ${cfg.level} (auditoría externa, pública y no intrusiva)`, generatedAt: now.slice(0, 16).replace('T', ' ') + ' UTC',
    kpis: [{ label: 'Hallazgos comprobados', value: String(proven.length), note: `${findings.length} en total` }, { label: 'Lighthouse móvil (inicio)', value: lhMob ? `${lhMob.medianScores.performance}/100` : '—', note: 'laboratorio' }, { label: 'Peso de la página de inicio', value: kb(mHome?.transferBytes), note: mHome ? `${mHome.requests} solicitudes` : '' }, { label: 'Pendientes de revisión', value: String(findings.filter((f) => f.validation === 'pendiente-revision').length), note: 'requieren criterio humano' }],
    summary: narrative.summary, findings,
    metrics: [{ caption: `Playwright (mediana de ${c?.runsPerPage ?? '—'} corridas, laboratorio)`, headers: ['Página', 'FCP', 'LCP', 'CLS', 'Solicitudes', 'Transferido'], rows: perfPages.map((p) => [label(p.url), ms(p.median.fcpMs), ms(p.median.lcpMs), p.median.cls, p.median.requests, kb(p.median.transferBytes)]) },
      { caption: 'Lighthouse', headers: ['Página', 'Modo', 'Rend.', 'A11y', 'Prácticas', 'SEO', 'LCP', 'TBT'], rows: lh.map((r) => [label(r.url), r.mode, r.medianScores.performance, r.medianScores.accessibility, r.medianScores['best-practices'], r.medianScores.seo, ms(r.medianMetrics['largest-contentful-paint']), ms(r.medianMetrics['total-blocking-time'])]) },
      ...(fr.length ? [{ caption: 'Pruebas funcionales', headers: ['ID', 'Prueba', 'Estado'], rows: fr.map((r) => [r.id, r.name, ST[r.status]]) }] : [])],
    screenshots: sample, limitations: narrative.limitations,
  }), 'utf8');
  log('report', `OK: ${findings.length} hallazgos (${proven.length} comprobados) → ${P.root}`);
  return results;
}
