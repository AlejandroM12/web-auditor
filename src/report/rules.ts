import fs from 'node:fs';
import path from 'node:path';
import type { Severity } from '../types';
import type { Draft, Evidence } from '../profile';
import { kb, ms } from './format';
import { isPlatformHost, isUnsafeCrawlUrl } from '../tech';

export type { Draft, Evidence };

const short = (u: string, base: string) => u.replace(base.replace(/\/$/, ''), '') || '/';
const pct = (n: number) => `${Math.round(n * 100)} %`;

/**
 * Reglas GENÉRICAS: se derivan solo de la evidencia medida y no asumen ningún sector, plataforma ni sitio.
 * Todo texto de impacto es cualitativo («puede», «podría») y nunca cuantifica pérdidas ni mejoras de ventas.
 * Los ejemplos concretos salen de los datos (URLs, números, nombres de archivo), no de texto fijo.
 */
export function genericFindings(ev: Evidence): Draft[] {
  const out: Draft[] = [];
  const d = ev.discover, base = d.baseUrl as string, host = new URL(base).hostname;
  const apex = host.replace(/^www\./, '');
  const mk = (key: string, f: Partial<Draft> & Pick<Draft, 'category' | 'title' | 'description' | 'severity' | 'solution'>) => out.push({
    key, kind: 'comprobado', url: base, evidence: [], steps: [], technicalImpact: '', businessImpact: '', complexity: 'Media', confidence: 'Alta', ...f,
  } as Draft);
  // páginas con parámetros de acción no se evalúan (el rastreo ya no las visita; evidencia antigua puede traerlas)
  const okUrl = (u: string) => !isUnsafeCrawlUrl(u);
  const crawled = (d.pages as any[]).filter((p) => okUrl(p.url));
  const perfPages: any[] = (ev.perf?.pages ?? []).filter((p: any) => okUrl(p.url));
  const home = perfPages[0];
  const seoPages: any[] = (ev.seo?.pages ?? []).filter((p: any) => okUrl(p.url));
  const A11Y: any[] = (ev.a11y?.pages ?? []).filter((p: any) => okUrl(p.url));

  // ---------- Técnico / Seguridad ----------
  const httpHops = d.redirects?.[`http://${apex}/`] as any[] | undefined;
  if (httpHops?.length && httpHops.at(-1) && !/^https:/i.test(String(new URL(httpHops.at(-1).location ?? httpHops.at(-1).url, httpHops.at(-1).url).href)) && httpHops.at(-1).status < 400 && !base.startsWith('http://localhost') && !base.startsWith('http://127.')) {
    mk('https-redirect', {
      category: 'Seguridad/Privacidad', title: 'El acceso por http no redirige a https', url: `http://${apex}/`, severity: 'Medio', complexity: 'Baja',
      description: `La solicitud a http://${apex}/ termina en ${httpHops.at(-1).status} sin pasar a https (cadena: ${httpHops.map((h: any) => h.status).join(' → ')}).`,
      evidence: ['evidence/discover.json → redirects'], steps: [`curl -sI http://${apex}/`, 'Verificar que no hay redirección 301 a https'],
      technicalImpact: 'Visitas por http viajan sin cifrar y los navegadores pueden marcar el sitio como «no seguro».', businessImpact: 'Puede generar desconfianza en visitantes y afectar la señal de seguridad del sitio.',
      solution: 'Redirigir todo http a https con 301 desde el servidor o el proveedor de hosting.',
    });
  }
  const tls = d.tls?.apex;
  if (tls && !tls.error && (tls.authorized === false || (typeof tls.daysToExpire === 'number' && tls.daysToExpire < 21))) {
    mk('tls', {
      category: 'Seguridad/Privacidad', title: tls.authorized === false ? 'El certificado TLS no es de confianza' : `El certificado TLS vence en ${tls.daysToExpire} días`, severity: tls.authorized === false ? 'Alto' : 'Medio', complexity: 'Baja',
      description: tls.authorized === false ? `Error de validación: ${tls.authorizationError}.` : `El certificado de ${tls.subject} vence el ${tls.validTo}.`,
      evidence: ['evidence/discover.json → tls'], steps: [`openssl s_client -connect ${apex}:443 -servername ${apex}`],
      technicalImpact: 'Los navegadores muestran una advertencia de seguridad o bloquean el acceso cuando el certificado falla.', businessImpact: 'Una advertencia de seguridad puede hacer que los visitantes abandonen el sitio.',
      solution: 'Renovar o corregir el certificado y automatizar su renovación.',
    });
  }
  if (d.notFound?.status === 200 && d.notFound?.sameShellAsHome) {
    mk('soft404', {
      category: 'Técnico', title: 'Las rutas inexistentes responden HTTP 200 (soft 404)', url: d.notFound.url, severity: 'Medio', complexity: 'Media',
      description: 'Una ruta que no existe devuelve HTTP 200 con el mismo HTML que la página de inicio, en lugar de un 404.',
      evidence: ['evidence/discover.json → notFound'], steps: [`curl -sI ${d.notFound.url}`, 'Observar «HTTP 200» para una ruta que no existe'],
      technicalImpact: 'Buscadores y herramientas pueden interpretar como válidas URLs inexistentes o retiradas.', businessImpact: 'Contenido dado de baja puede seguir apareciendo en buscadores y llevar a páginas vacías.',
      solution: 'Devolver 404/410 reales para rutas inexistentes.',
    });
  }
  const wwwHops = d.redirects?.[`https://www.${apex}/`] as any[] | undefined;
  if (!host.startsWith('www.') && wwwHops?.length === 1 && wwwHops[0].status === 200 && !/localhost|^\d+\./.test(apex)) {
    mk('www', {
      category: 'Técnico', title: 'El sitio responde igual con y sin «www» (sin redirección canónica)', url: `https://www.${apex}/`, severity: 'Medio', complexity: 'Baja',
      description: `https://www.${apex}/ y https://${apex}/ responden 200 sin redirección entre sí.`,
      evidence: ['evidence/discover.json → redirects'], steps: [`curl -sI https://www.${apex}/`, `curl -sI https://${apex}/`],
      technicalImpact: 'Dos orígenes para el mismo contenido: señales de enlaces y analítica divididas.', businessImpact: 'Puede diluir el posicionamiento en buscadores y fragmentar las métricas.',
      solution: 'Elegir un host canónico, redirigir el otro con 301 y declarar canonical absoluta.',
    });
  }
  const sec = (d.securityHeaders ?? {}) as Record<string, string | null>;
  const missing = Object.entries(sec).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length >= 4) {
    mk('sec-headers', {
      category: 'Seguridad/Privacidad', title: `Faltan cabeceras de seguridad HTTP (${missing.length} de ${Object.keys(sec).length})`, severity: 'Bajo', complexity: 'Baja',
      description: `No se recibieron: ${missing.join(', ')}. Es una revisión pasiva de cabeceras de respuesta; no se probó ninguna explotación.`,
      evidence: ['evidence/discover.json → securityHeaders'], steps: [`curl -sI ${base}`, 'Verificar la ausencia de las cabeceras indicadas'],
      technicalImpact: 'Menos defensa en profundidad ante clickjacking, sniffing de tipos y XSS.', businessImpact: 'Riesgo reputacional bajo; es una práctica esperada en sitios profesionales.',
      solution: 'Agregar HSTS, X-Content-Type-Options, frame-ancestors/X-Frame-Options, Referrer-Policy y una CSP gradual (primero en modo Report-Only).',
    });
  }
  const ownErrs = (p: any): string[] => (p.consoleErrors ?? []).filter((e: string) => !/Failed to load resource|requestStorageAccess|\[Wigy\]/i.test(e));
  const errPages = crawled.filter((p) => ownErrs(p).length);
  if (errPages.length) {
    const ex = ownErrs(errPages[0])[0];
    mk('console', {
      category: 'Técnico', title: `Errores de JavaScript en consola en ${errPages.length} de ${crawled.length} páginas`, url: errPages[0].url, severity: errPages.length >= 3 ? 'Medio' : 'Bajo', complexity: 'Media', confidence: 'Alta',
      description: `Primer error observado: «${String(ex).slice(0, 160)}». Páginas afectadas: ${errPages.slice(0, 5).map((p: any) => short(p.url, base)).join(', ')}.`,
      evidence: ['evidence/discover.json → pages[].consoleErrors'], steps: ['Abrir DevTools → Consola y cargar la página', 'Comparar con el mensaje indicado'],
      technicalImpact: 'Puede indicar funciones que no cargan o recursos faltantes. Algunos errores provienen de navegador automatizado y deben confirmarse en un navegador normal.', businessImpact: 'Si afectan a funciones visibles (formularios, menús, carrito) pueden impedir acciones del visitante.',
      solution: 'Revisar y corregir los errores; verificar con un navegador real y con las funciones afectadas.',
    });
  }
  const failed = crawled.flatMap((p) => (p.failedRequests ?? []).filter((x: string) => /^(4|5)\d\d /.test(x)).map((x: string) => ({ page: p.url, x })));
  if (failed.length) {
    const hostOf = (x: string) => { try { return new URL(x.replace(/^\d+\s+/, '')).hostname; } catch { return ''; } };
    const uniq = [...new Map(failed.map((f) => [f.x.replace(/\?.*$/, ''), f])).values()];
    const external = uniq.filter((f) => { const h = hostOf(f.x); return h && h.replace(/^www\./, '') !== apex && !isPlatformHost(h); });
    const allExternal = external.length === uniq.length;
    const byHost = new Map<string, number>(); for (const f of uniq) byHost.set(hostOf(f.x), (byHost.get(hostOf(f.x)) ?? 0) + 1);
    mk('failed-resources', {
      category: 'Técnico', title: allExternal ? `Servicios externos que no responden (${uniq.length} recursos con error 4xx/5xx)` : `Recursos que fallan al cargar (${uniq.length} con error 4xx/5xx)`, url: failed[0].page, severity: allExternal ? 'Bajo' : uniq.length >= 5 ? 'Medio' : 'Bajo', complexity: 'Baja',
      description: `${allExternal ? 'Todos provienen de servicios externos (aplicaciones, píxeles o widgets instalados), no del propio sitio. ' : ''}Por servidor: ${[...byHost.entries()].map(([h, n]) => `${h} (${n})`).join(', ')}. Ejemplos: ${uniq.slice(0, 3).map((f) => f.x.slice(0, 110)).join('; ')}.`,
      evidence: ['evidence/discover.json → pages[].failedRequests'], steps: ['DevTools → Red, filtrar por estado 4xx/5xx'],
      technicalImpact: 'Imágenes, scripts o estilos faltantes pueden romper partes de la página.', businessImpact: 'Imágenes o funciones rotas dan una imagen de descuido.',
      solution: 'Corregir o eliminar las referencias a recursos inexistentes.',
    });
  }

  // ---------- Rendimiento ----------
  for (const r of ev.lighthouse?.results ?? []) {
    const sc = r.medianScores?.performance as number | null;
    if (sc == null || sc >= 75) continue;
    const m = r.medianMetrics ?? {};
    const sev: Severity = sc < 35 ? 'Alto' : sc < 50 ? 'Medio' : 'Bajo';
    mk(`lh-${r.mode}-${short(r.url, base)}`, {
      category: 'Rendimiento', title: `Lighthouse ${r.mode === 'mobile' ? 'móvil' : 'escritorio'}: rendimiento ${sc}/100 en ${short(r.url, base)}`, url: r.url, severity: sev, complexity: 'Alta',
      description: `Mediana de ${r.runs.length} corrida(s): FCP ${ms(m['first-contentful-paint'])}, LCP ${ms(m['largest-contentful-paint'])}, TBT ${ms(m['total-blocking-time'])}, Speed Index ${ms(m['speed-index'])}. Puntajes por corrida: ${r.runs.map((x: any) => x.score.performance ?? 'err').join(' / ')}. Datos de laboratorio con throttling simulado; no son datos de campo y TBT no equivale a INP.`,
      evidence: ['lighthouse/*.json', 'evidence/lighthouse.json'], steps: ['Abrir lighthouse/<página>.html', 'O ejecutar Lighthouse (móvil por defecto) sobre la URL'],
      technicalImpact: 'El tiempo hasta el contenido principal es alto en el escenario simulado (móvil medio, red 4G lenta).', businessImpact: 'Una carga lenta en móvil puede aumentar el abandono; el efecto real requiere datos de campo.',
      solution: 'Priorizar según las oportunidades del informe de Lighthouse: imágenes, JavaScript, recursos bloqueantes y servidor.', confidence: r.runs.length >= 3 ? 'Alta' : 'Media',
    });
  }
  if (home?.median?.transferBytes > 1.8 * 1048576) {
    const m = home.median;
    mk('weight', {
      category: 'Rendimiento', title: `La página de inicio transfiere ${kb(m.transferBytes)} en ${m.requests} solicitudes`, url: home.url, severity: m.transferBytes > 3 * 1048576 ? 'Alto' : 'Medio', complexity: 'Media',
      description: `Mediana de ${home.runs.length} corrida(s) sin throttling y con caché fría: ${kb(m.transferBytes)}, ${m.requests} solicitudes, ${m.thirdPartyRequests ?? '?'} de terceros. Imágenes: ${kb(m.imageBytes)}; JavaScript: ${kb(m.jsTransferBytes)}.`,
      evidence: ['evidence/perf.json → pages[0]'], steps: ['DevTools → Red, deshabilitar caché y recargar', 'Ordenar por tamaño'],
      technicalImpact: 'Mayor consumo de datos y tiempo de carga, sobre todo en conexiones móviles.', businessImpact: 'Páginas pesadas pueden resultar lentas con datos móviles y aumentar el abandono.',
      solution: 'Optimizar imágenes (formatos modernos, tamaños responsivos, carga diferida), reducir JavaScript y recursos de terceros.',
    });
  }
  for (const p of perfPages) {
    const dm = p.dom;
    if (!dm) continue;
    const probs: string[] = [];
    if (dm.imagesNoDims >= 3) probs.push(`${dm.imagesNoDims} de ${dm.imagesTotal} sin width/height`);
    if (dm.imagesOversized?.length >= 3) probs.push(`${dm.imagesOversized.length}+ servidas con ≥2× el tamaño mostrado`);
    if (dm.imagesTotal >= 6 && dm.modernFormatShare < 0.3) probs.push(`solo ${pct(dm.modernFormatShare)} en WebP/AVIF`);
    if (probs.length) {
      mk(`images-${short(p.url, base)}`, {
        category: 'Rendimiento', title: `Imágenes sin optimizar en ${short(p.url, base)}`, url: p.url, severity: p.median.imageBytes > 1.5 * 1048576 ? 'Medio' : 'Bajo', complexity: 'Baja',
        description: `${probs.join('; ')}. Peso de imágenes: ${kb(p.median.imageBytes)}.`,
        evidence: ['evidence/perf.json → pages[].dom'], steps: ['DevTools → Red → Img, comparar tamaño natural y mostrado'],
        technicalImpact: 'Descargas innecesarias y saltos de diseño cuando faltan dimensiones.', businessImpact: 'Imágenes pesadas ralentizan la carga, especialmente en móvil.',
        solution: 'Servir tamaños responsivos en WebP/AVIF, declarar dimensiones y diferir las imágenes fuera del primer pantallazo.',
      });
      break; // un hallazgo por sitio: se cita la primera página afectada
    }
  }
  const bad = perfPages.filter((p) => p.median?.cls > 0.1);
  if (bad.length) {
    const worst = [...bad].sort((a, b) => b.median.cls - a.median.cls)[0];
    mk('cls', {
      category: 'Rendimiento', title: `Desplazamientos de diseño (CLS) por encima de 0,1 en ${bad.length} página(s)`, url: worst.url, severity: worst.median.cls > 0.25 ? 'Alto' : 'Medio', complexity: 'Baja',
      description: `CLS (mediana, Chromium sin throttling): ${bad.map((p: any) => `${short(p.url, base)} = ${p.median.cls}`).join('; ')}. Umbral «bueno» ≤ 0,1.`,
      evidence: ['evidence/perf.json'], steps: ['DevTools → Rendimiento → Layout shifts, recargar la página'],
      technicalImpact: 'Elementos que se insertan sin espacio reservado empujan el contenido.', businessImpact: 'El contenido que «salta» puede provocar toques equivocados y sensación de página inestable.',
      solution: 'Reservar espacio (dimensiones, aspect-ratio, skeletons) para imágenes, anuncios y contenido que llega tarde.',
    });
  }
  const slow = perfPages.filter((p) => p.median?.lcpMs > 2500);
  if (slow.length) {
    const w = [...slow].sort((a, b) => b.median.lcpMs - a.median.lcpMs)[0];
    mk('lcp', {
      category: 'Rendimiento', title: `LCP superior a 2,5 s en ${slow.length} página(s) (laboratorio, sin throttling)`, url: w.url, severity: w.median.lcpMs > 4000 ? 'Alto' : 'Medio', complexity: 'Media',
      description: `${slow.map((p: any) => `${short(p.url, base)} = ${ms(p.median.lcpMs)} (elemento: ${p.runs[0]?.lcpElement ?? '?'})`).join('; ')}. Es una medición de laboratorio en un solo equipo y red.`,
      evidence: ['evidence/perf.json → median.lcpMs / lcpElement'], steps: ['DevTools → Rendimiento → LCP y revisar el elemento indicado'],
      technicalImpact: 'El elemento principal tarda en pintarse.', businessImpact: 'Los visitantes ven el contenido principal más tarde; el efecto real debe confirmarse con datos de campo.',
      solution: 'Optimizar y priorizar el recurso del elemento LCP, reducir bloqueos de render y mejorar la respuesta del servidor.', confidence: 'Media',
    });
  }
  const res0: any[] = home?.runs?.[0]?.resources ?? [];
  const noCache = res0.filter((r) => r.sameOrigin && /^(Script|Stylesheet|Image|Font)$/.test(r.type) && !r.cacheControl && r.status === 200);
  if (noCache.length >= 3) {
    mk('cache', {
      category: 'Rendimiento', title: `${noCache.length} recursos estáticos propios sin Cache-Control`, severity: 'Bajo', complexity: 'Baja',
      description: `Ejemplos: ${noCache.slice(0, 3).map((r) => short(r.url, base)).join(', ')}. Sin política de caché explícita el navegador aplica heurísticas y revalida con frecuencia variable.`,
      evidence: ['evidence/perf.json → pages[0].runs[0].resources'], steps: ['curl -sI <recurso estático>', 'Observar la ausencia de Cache-Control'],
      technicalImpact: 'Visitas recurrentes descargan o revalidan más de lo necesario.', businessImpact: 'Efecto menor en visitas recurrentes.',
      solution: 'Cache-Control de larga duración para archivos con hash/versión y no-cache con ETag para el HTML.',
    });
  }
  if ((home?.dom?.textResourcesUncompressed ?? []).length) {
    mk('compression', {
      category: 'Rendimiento', title: 'Recursos de texto sin compresión', severity: 'Bajo', complexity: 'Baja',
      description: `Sin gzip/br: ${home.dom.textResourcesUncompressed.slice(0, 3).map((u: string) => short(u, base)).join(', ')}.`,
      evidence: ['evidence/perf.json → dom.textResourcesUncompressed'], steps: ['curl -sI -H "Accept-Encoding: br,gzip" <recurso>'],
      technicalImpact: 'Más bytes transferidos de los necesarios.', businessImpact: 'Mejora sencilla de velocidad.', solution: 'Activar compresión gzip/Brotli en el servidor o CDN.',
    });
  }
  const extRes = (home?.runs?.[0]?.resources ?? []).filter((r: any) => { if (r.sameOrigin) return false; try { const h = new URL(r.url).hostname; return h && !isPlatformHost(h); } catch { return false; } });
  const tp = extRes.length as number;
  if (tp >= 15) {
    const cnt = new Map<string, number>(); for (const r of extRes) { const h = new URL(r.url).hostname; cnt.set(h, (cnt.get(h) ?? 0) + 1); }
    mk('third-party', {
      category: 'Rendimiento', title: `${tp} solicitudes a servicios externos (sin contar la plataforma) en la página de inicio`, url: home.url, severity: 'Bajo', complexity: 'Media',
      description: `Servicios con más solicitudes en la carga inicial: ${[...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([h, n]) => `${h} (${n})`).join(', ')}.`,
      evidence: ['evidence/perf.json', 'evidence/discover.json → externalServices'], steps: ['DevTools → Red → filtrar por «dominios de terceros»'],
      technicalImpact: 'Cada tercero añade latencia y dependencia de sistemas ajenos; también tiene implicancias de privacidad.', businessImpact: 'Pueden ralentizar el sitio; conviene revisar cuáles aportan valor.',
      solution: 'Auditar los terceros, eliminar los innecesarios y diferir los demás.',
    });
  }
  const lhFile = ((ev.lighthouse?.results ?? []).find((r: any) => r.mode === 'mobile')?.runs?.[0]?.file) as string | undefined;
  const lhJson = lhFile ? readLh(ev, lhFile) : null;
  const unused = lhJson?.audits?.['unused-javascript']?.details?.items?.find((i: any) => String(i.url).startsWith(base.replace(/\/$/, '')) && i.totalBytes > 150 * 1024 && i.wastedPercent > 40);
  if (unused) {
    mk('unused-js', {
      category: 'Rendimiento', title: `Un archivo JavaScript propio de ${kb(unused.totalBytes)} con ${Math.round(unused.wastedPercent)} % sin usar`, url: unused.url, severity: 'Medio', complexity: 'Media',
      description: `Lighthouse (móvil) estima ${kb(unused.wastedBytes)} de código no ejecutado al cargar la página inicial en ${short(unused.url, base)}.`,
      evidence: [`lighthouse/${lhFile} → audits.unused-javascript`], steps: ['Lighthouse → Oportunidades → «Reducir el JavaScript no utilizado»'],
      technicalImpact: 'El navegador descarga y analiza código que no usa en esa página.', businessImpact: 'Contribuye a una menor velocidad de respuesta en móviles.',
      solution: 'Dividir el código por ruta y cargar bajo demanda las dependencias pesadas.',
    });
  }

  // ---------- SEO ----------
  const noTitle = seoPages.filter((p) => !p.rendered.title);
  if (noTitle.length) {
    mk('seo-title-missing', {
      category: 'SEO', title: `${noTitle.length} página(s) sin etiqueta <title>`, url: noTitle[0].url, severity: 'Alto', complexity: 'Baja',
      description: `Sin título: ${noTitle.slice(0, 4).map((p) => short(p.url, base)).join(', ')}.`, evidence: ['evidence/seo.json'], steps: ['Ver el código fuente y buscar <title>'],
      technicalImpact: 'Los buscadores generan el título por su cuenta, normalmente peor.', businessImpact: 'El título es lo primero que ve una persona en los resultados de búsqueda.', solution: 'Definir un título único y descriptivo por página.',
    });
  }
  const noDesc = seoPages.filter((p) => !p.rendered.description);
  if (noDesc.length) {
    mk('seo-desc-missing', {
      category: 'SEO', title: `${noDesc.length} de ${seoPages.length} páginas sin meta description`, url: noDesc[0].url, severity: 'Bajo', complexity: 'Baja',
      description: `Sin descripción: ${noDesc.slice(0, 4).map((p) => short(p.url, base)).join(', ')}.`, evidence: ['evidence/seo.json'], steps: ['Ver el código fuente y buscar meta name="description"'],
      technicalImpact: 'Los buscadores eligen un fragmento de texto como descripción.', businessImpact: 'Una descripción cuidada puede hacer más atractivo el resultado en buscadores.', solution: 'Redactar una descripción única por página (≈ 120–160 caracteres).',
    });
  }
  const titleMap = new Map<string, string[]>();
  for (const p of seoPages) { if (/(\/page\/\d+|[?&](page|pagina|p)=\d+)/i.test(p.url)) continue; const t = p.rendered.title; if (t) titleMap.set(t, [...(titleMap.get(t) ?? []), p.url]); }
  const dupE = [...titleMap.entries()].find(([, u]) => u.length > 1);
  const dupT = dupE ? { value: dupE[0], count: dupE[1].length, urls: dupE[1] } : undefined;
  if (dupT) {
    mk('seo-dup', {
      category: 'SEO', title: `El mismo título en ${dupT.count} páginas`, url: dupT.urls?.[0] ?? base, severity: dupT.count >= 4 ? 'Alto' : 'Medio', complexity: 'Media',
      description: `Título repetido: «${dupT.value}» en ${dupT.count} páginas (${(dupT.urls ?? []).slice(0, 4).map((u: string) => short(u, base)).join(', ')}).`,
      evidence: ['evidence/seo.json → duplicates'], steps: ['Comparar document.title entre las páginas indicadas'],
      technicalImpact: 'Sin metadatos propios por página se pierde la señal de relevancia de cada una.', businessImpact: 'Resultados de búsqueda poco distintivos pueden reducir los clics.', solution: 'Generar títulos y descripciones propios por página.',
    });
  }
  if (seoPages.length && seoPages.every((p) => !p.rendered.canonical)) {
    mk('seo-canon', {
      category: 'SEO', title: 'Ninguna página declara rel="canonical"', severity: 'Bajo', complexity: 'Baja',
      description: `0 de ${seoPages.length} páginas revisadas tienen canonical.`, evidence: ['evidence/seo.json'], steps: ['Buscar link[rel=canonical] en el DOM'],
      technicalImpact: 'Los buscadores deben elegir la versión canónica entre variantes de URL.', businessImpact: 'Puede dispersar señales entre URLs equivalentes.', solution: 'Declarar canonical absoluta autorreferenciada en cada página.',
    });
  }
  if (seoPages.length && seoPages.every((p) => !p.rendered.jsonLd.length)) {
    mk('seo-ld', {
      category: 'SEO', kind: 'recomendacion', title: 'Sin datos estructurados (JSON-LD) en las páginas revisadas', severity: 'Oportunidad de mejora', complexity: 'Media', confidence: 'Alta',
      description: `0 de ${seoPages.length} páginas incluyen JSON-LD. Los tipos útiles dependen del rubro (p. ej. Organization/LocalBusiness para datos de contacto, Product para tiendas, FAQ).`,
      evidence: ['evidence/seo.json → jsonLd'], steps: ['Buscar script[type="application/ld+json"]'],
      technicalImpact: 'Los buscadores infieren los datos desde el texto.', businessImpact: 'Podría aumentar la elegibilidad para resultados enriquecidos; el beneficio no está garantizado.', solution: 'Agregar el JSON-LD que corresponda al tipo de negocio y de página.',
    });
  }
  const smDeclared = (d.robots?.sitemapDirectives ?? []).filter(Boolean).length > 0;
  if (!d.sitemap?.looksLikeXml) {
    mk('seo-sitemap', {
      category: 'SEO', title: smDeclared ? 'El sitemap declarado no es XML válido en /sitemap.xml' : 'No se encontró sitemap.xml', url: d.sitemap.url, severity: 'Medio', complexity: 'Baja',
      description: `/sitemap.xml responde HTTP ${d.sitemap.status} (${d.sitemap.contentType ?? 'sin tipo'}). robots.txt ${smDeclared ? 'declara un sitemap' : 'no declara ninguno'}. No se descarta que exista en otra ruta.`,
      evidence: ['evidence/discover.json → sitemap / robots'], steps: [`curl -sI ${d.sitemap.url}`, `curl -s ${new URL('/robots.txt', base)}`],
      technicalImpact: 'Sin sitemap se reduce la capacidad de descubrimiento de páginas por parte de los buscadores.', businessImpact: 'Páginas nuevas o profundas pueden tardar más en aparecer en buscadores.', solution: 'Publicar un sitemap.xml actualizado y declararlo en robots.txt y Search Console.', confidence: 'Media',
    });
  } else if (!smDeclared) {
    mk('seo-sitemap-declared', {
      category: 'SEO', title: 'El sitemap existe pero robots.txt no lo declara', url: new URL('/robots.txt', base).toString(), severity: 'Bajo', complexity: 'Baja',
      description: `/sitemap.xml tiene ${d.sitemap.urlCount} URL; robots.txt no incluye la línea «Sitemap:».`, evidence: ['evidence/discover.json → sitemap / robots'], steps: ['curl -s /robots.txt'],
      technicalImpact: 'Los rastreadores pueden no encontrarlo.', businessImpact: 'Efecto menor.', solution: 'Agregar «Sitemap: <URL>» a robots.txt.',
    });
  }
  const rawEmpty = seoPages.filter((p) => p.raw.textLength < 50 && p.rendered.textLength > 300);
  if (rawEmpty.length) {
    mk('seo-csr', {
      category: 'SEO', title: `Contenido disponible solo tras ejecutar JavaScript (${rawEmpty.length}/${seoPages.length} páginas con HTML inicial casi vacío)`, severity: 'Medio', complexity: 'Alta',
      description: `El HTML recibido por HTTP tiene ${rawEmpty[0].raw.textLength} caracteres de texto; tras ejecutar JavaScript, ${rawEmpty[0].rendered.textLength}. Esto no implica que Google no indexe el sitio (renderiza JavaScript), pero sí dependencia del render diferido y ausencia de contenido para clientes que no lo ejecutan (vistas previas de redes, otros rastreadores).`,
      evidence: ['evidence/seo.json → raw vs rendered', 'evidence/discover.json → renderMode'], steps: ['curl -s <URL> | wc -c', 'Comparar con document.body.innerText en el navegador'],
      technicalImpact: 'Mayor latencia de indexación y riesgo de render incompleto.', businessImpact: 'Posible menor visibilidad en buscadores y vistas previas pobres al compartir; magnitud no cuantificada.', solution: 'Prerender o renderizado en servidor de las páginas principales.',
    });
  }
  const og = seoPages.filter((p) => !p.rendered.og?.['og:title'] || !p.rendered.og?.['og:image']);
  if (seoPages.length && og.length === seoPages.length) {
    mk('seo-og', {
      category: 'SEO', title: 'Sin metadatos Open Graph completos (título e imagen) al compartir enlaces', severity: 'Bajo', complexity: 'Baja',
      description: `En ${og.length} de ${seoPages.length} páginas falta og:title u og:image.`, evidence: ['evidence/seo.json → og'], steps: ['Ver meta[property^="og:"]'],
      technicalImpact: 'Las vistas previas en redes y mensajería muestran datos genéricos o ninguno.', businessImpact: 'Un enlace compartido sin imagen ni título atractivos puede recibir menos clics.', solution: 'Definir og:title, og:description y og:image absoluta (1200×630) por página.',
    });
  }
  const badH = seoPages.filter((p) => { const hs = p.rendered.headings; return !hs.some((h: any) => h.level === 1) || hs.filter((h: any) => h.level === 1).length > 1; });
  if (badH.length) {
    mk('seo-h', {
      category: 'SEO', title: `Jerarquía de encabezados irregular en ${badH.length} página(s) (sin h1 o más de un h1)`, url: badH[0].url, severity: 'Bajo', complexity: 'Baja',
      description: badH.slice(0, 4).map((p: any) => `${short(p.url, base)}: ${p.rendered.headings.slice(0, 5).map((h: any) => 'h' + h.level).join('>') || 'sin encabezados'}`).join('; '),
      evidence: ['evidence/seo.json → headings'], steps: ['Inspeccionar el esquema de encabezados'],
      technicalImpact: 'Estructura poco clara para lectores de pantalla y rastreadores.', businessImpact: 'Efecto SEO menor; mejora de accesibilidad.', solution: 'Un h1 por página y niveles consecutivos.',
    });
  }
  const noLang = seoPages.filter((p) => !p.rendered.lang);
  if (noLang.length) {
    mk('seo-lang', {
      category: 'Accesibilidad', title: 'El documento no declara idioma (atributo lang)', url: noLang[0].url, severity: 'Bajo', complexity: 'Baja',
      description: `Sin <html lang> en ${noLang.length} de ${seoPages.length} páginas.`, evidence: ['evidence/seo.json → lang'], steps: ['Ver el atributo lang de <html>'],
      technicalImpact: 'Los lectores de pantalla pueden pronunciar mal el contenido.', businessImpact: 'Afecta la accesibilidad.', solution: 'Declarar <html lang="es"> (o el idioma que corresponda).',
    });
  }
  const noindex = seoPages.filter((p) => /noindex/i.test(p.rendered.robotsMeta ?? ''));
  if (noindex.length) {
    mk('seo-noindex', {
      category: 'SEO', title: `${noindex.length} página(s) con meta robots «noindex»`, url: noindex[0].url, severity: 'Medio', complexity: 'Baja', confidence: 'Alta', validation: 'pendiente-revision',
      description: `noindex en: ${noindex.slice(0, 4).map((p) => short(p.url, base)).join(', ')}. Puede ser intencional (por ejemplo, un entorno de pruebas) o un olvido.`,
      evidence: ['evidence/seo.json → robotsMeta'], steps: ['Ver meta[name=robots]'], technicalImpact: 'Estas páginas no se indexan.', businessImpact: 'Si no es intencional, no aparecerán en buscadores.', solution: 'Confirmar con el responsable del sitio si debe indexarse.',
    });
  }
  const opaque = seoPages.filter((p) => p.urlSlugQuality?.startsWith('ID opaco'));
  if (opaque.length) {
    mk('seo-url', {
      category: 'SEO', kind: 'recomendacion', title: 'URLs con identificadores opacos, sin palabras clave', url: opaque[0].url, severity: 'Oportunidad de mejora', complexity: 'Media',
      description: `Ejemplo: ${short(opaque[0].url, base)}.`, evidence: ['evidence/seo.json → urlSlugQuality'], steps: ['Revisar las URLs de las páginas de detalle'],
      technicalImpact: 'Menor señal semántica en la URL; cambiar el patrón exige redirecciones.', businessImpact: 'Pequeña mejora potencial de legibilidad y clics.', solution: 'Usar URLs descriptivas con redirección 301 desde las actuales.',
    });
  }
  const imgNoAlt = seoPages.reduce((n, p) => n + (p.rendered.imgNoAlt ?? 0), 0);
  if (imgNoAlt >= 3) {
    mk('seo-alt', {
      category: 'Accesibilidad', title: `${imgNoAlt} imágenes sin atributo alt en las páginas revisadas`, severity: 'Medio', complexity: 'Baja',
      description: `Total de imágenes sin alt: ${imgNoAlt}.`, evidence: ['evidence/seo.json → imgNoAlt'], steps: ['Buscar img sin atributo alt'],
      technicalImpact: 'Los lectores de pantalla no pueden describirlas y los buscadores pierden contexto.', businessImpact: 'Afecta la accesibilidad y la búsqueda de imágenes.', solution: 'Agregar texto alternativo descriptivo (o alt="" si son decorativas).',
    });
  }
  const noVp = seoPages.filter((p) => !p.rendered.viewport);
  if (noVp.length) {
    mk('responsive-viewport', {
      category: 'UI/UX', title: 'Falta la etiqueta meta viewport (el sitio no es responsive en móviles)', url: noVp[0].url, severity: 'Alto', complexity: 'Baja',
      description: `Sin meta viewport en ${noVp.length} de ${seoPages.length} páginas.`, evidence: ['evidence/seo.json → viewport'], steps: ['Ver meta[name=viewport] en el <head>'],
      technicalImpact: 'Los móviles muestran la versión de escritorio reducida.', businessImpact: 'La experiencia móvil puede ser deficiente.', solution: 'Agregar <meta name="viewport" content="width=device-width, initial-scale=1"> y verificar el diseño responsive.',
    });
  }
  const zoomBlock = seoPages.filter((p) => /user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(\.0)?\b/i.test(p.rendered.viewport ?? ''));
  if (zoomBlock.length) {
    mk('a11y-zoom', {
      category: 'Accesibilidad', title: 'El zoom está bloqueado en dispositivos móviles', url: zoomBlock[0].url, severity: 'Medio', complexity: 'Baja',
      description: `viewport: «${zoomBlock[0].rendered.viewport}» (WCAG 1.4.4).`, evidence: ['evidence/seo.json → viewport'], steps: ['Ver meta viewport'],
      technicalImpact: 'Impide ampliar el texto a personas con baja visión.', businessImpact: 'Excluye a parte de los visitantes.', solution: 'Quitar user-scalable=no y maximum-scale.',
    });
  }

  // ---------- Responsive (desbordamiento) ----------
  const ovf = (A11Y).filter((p: any) => Object.values(p.overflow ?? {}).some((o: any) => o.overflow));
  if (ovf.length) {
    const w = Object.entries(ovf[0].overflow).filter(([, o]: any) => o.overflow).map(([k]) => k);
    mk('responsive-overflow', {
      category: 'UI/UX', title: `Desbordamiento horizontal en pantallas pequeñas (${ovf.length} página(s))`, url: ovf[0].url, severity: 'Medio', complexity: 'Baja',
      description: `Se detectó scroll horizontal en ${ovf.slice(0, 4).map((p: any) => short(p.url, base)).join(', ')} (anchos ${w.join(', ')} px).`,
      evidence: ['evidence/a11y.json → overflow', 'screenshots/'], steps: ['Abrir la página con DevTools en modo móvil en el ancho indicado'],
      technicalImpact: 'Algún elemento supera el ancho del viewport.', businessImpact: 'Una página que se desplaza lateralmente en el móvil resulta incómoda.', solution: 'Identificar el elemento que desborda y aplicar anchos fluidos y max-width: 100%.',
    });
  }

  // ---------- Accesibilidad (axe) ----------
  const agg = new Map<string, { id: string; impact: string; help: string; helpUrl: string; pages: Set<string>; worst: number; worstPage: string; sample?: any }>();
  for (const pg of A11Y) for (const w of Object.keys(pg.viewports)) for (const v of pg.viewports[w].axe.violations) {
    const e = agg.get(v.id) ?? { id: v.id, impact: v.impact, help: v.help, helpUrl: v.helpUrl, pages: new Set(), worst: 0, worstPage: pg.url, sample: v.samples?.[0] };
    e.pages.add(pg.url); if (v.nodes > e.worst) { e.worst = v.nodes; e.worstPage = pg.url; e.sample = v.samples?.[0]; }
    agg.set(v.id, e);
  }
  const total = A11Y.length || 1;
  const nice: Record<string, string> = { 'color-contrast': 'Contraste de color insuficiente (WCAG 1.4.3)', 'select-name': 'Selectores sin nombre accesible (WCAG 4.1.2)', 'label': 'Campos de formulario sin etiqueta (WCAG 1.3.1 / 3.3.2)', 'target-size': 'Objetivos táctiles menores a 24×24 px (WCAG 2.5.8)', 'scrollable-region-focusable': 'Región desplazable no accesible con teclado (WCAG 2.1.1)', 'landmark-one-main': 'Falta el landmark <main>', 'heading-order': 'Orden de encabezados inválido', 'page-has-heading-one': 'Página sin h1', 'link-name': 'Enlaces sin texto accesible (WCAG 2.4.4)', 'button-name': 'Botones sin nombre accesible (WCAG 4.1.2)', 'image-alt': 'Imágenes sin texto alternativo (WCAG 1.1.1)', 'document-title': 'Documento sin título', 'frame-title': 'Marcos incrustados sin título accesible (WCAG 4.1.2)', 'autocomplete-valid': 'Campos con autocompletado mal configurado (WCAG 1.3.5)', 'label-content-name-mismatch': 'El nombre accesible no incluye el texto visible (WCAG 2.5.3)', 'landmark-unique': 'Regiones de la página repetidas sin nombre distintivo', 'landmark-no-duplicate-banner': 'Más de una cabecera principal en la página' };
  for (const e of agg.values()) {
    if (e.id === 'region' || e.id === 'image-redundant-alt') continue;
    const sev: Severity = e.impact === 'critical' ? (e.pages.size >= 2 ? 'Alto' : 'Medio') : e.impact === 'serious' ? (e.pages.size >= total / 2 ? 'Alto' : 'Medio') : 'Bajo';
    mk(`axe-${e.id}`, {
      category: 'Accesibilidad', title: `${nice[e.id] ?? e.help} — ${e.pages.size}/${total} páginas`, url: e.worstPage, severity: sev, complexity: e.id === 'color-contrast' || e.id === 'target-size' ? 'Media' : 'Baja',
      description: `axe-core ${ev.a11y.axeVersion} (regla «${e.id}», impacto ${e.impact}) en ${e.pages.size} de ${total} páginas revisadas. Máximo: ${e.worst} nodos en ${short(e.worstPage, base)}. Ejemplo: ${e.sample ? `${e.sample.target} → ${String(e.sample.summary).replace(/\s+/g, ' ').replace('Fix any of the following: ', '').slice(0, 190)}` : '—'}.`,
      evidence: ['evidence/a11y.json → pages[].viewports[].axe', e.helpUrl], steps: [`Ejecutar axe DevTools en ${short(e.worstPage, base)}`, `Buscar la regla «${e.id}»`],
      technicalImpact: 'Incumple WCAG 2.2 AA según axe-core (detección automática; cubre solo una parte de los criterios).', businessImpact: 'Puede excluir a usuarios con baja visión, motriz o lector de pantalla y suele mejorar la usabilidad general.', solution: `Corregir según ${e.helpUrl}`,
    });
  }
  const noFocus = A11Y.filter((p: any) => (p.viewports['1366']?.keyboard?.withoutVisibleFocus ?? 0) > 0);
  if (noFocus.length) {
    mk('a11y-focus', {
      category: 'Accesibilidad', title: `Indicador de foco no detectado en algunos controles (${noFocus.length} páginas)`, url: noFocus[0].url, severity: 'Medio', complexity: 'Baja', confidence: 'Media', validation: 'pendiente-revision',
      description: noFocus.map((p: any) => `${short(p.url, base)}: ${p.viewports['1366'].keyboard.withoutVisibleFocus}/${p.viewports['1366'].keyboard.tabStopsSampled} paradas sin outline ni box-shadow`).join('; ') + '. Es una heurística (no detecta cambios de borde/fondo); confirmar visualmente.',
      evidence: ['evidence/a11y.json → keyboard.stops'], steps: ['Navegar con Tab y observar el anillo de foco (WCAG 2.4.7)'],
      technicalImpact: 'Usuarios de teclado pierden la referencia de dónde están.', businessImpact: 'Barrera de uso para navegación por teclado.', solution: 'Estilo global :focus-visible con contraste suficiente.',
    });
  }

  // ---------- Formularios y canales de contacto (señales del sondeo genérico; solo lectura) ----------
  const sig: any[] = (ev.functional?.signals ?? []).filter((s: any) => okUrl(s.url));
  if (sig.length) {
    const channels = sig.reduce((n, s) => n + s.contact.tel + s.contact.mailto + s.contact.whatsapp, 0);
    const forms = sig.reduce((n, s) => n + s.forms.length, 0);
    if (!channels && !forms) {
      mk('no-contact', {
        category: 'Comercial', title: 'No se detectó ningún canal de contacto ni formulario en las páginas revisadas', severity: 'Medio', complexity: 'Baja', confidence: 'Media', validation: 'pendiente-revision',
        description: `En ${sig.length} página(s) no hay enlaces tel:, mailto:, WhatsApp ni formularios. Pueden existir en páginas no revisadas, en imágenes o en widgets que no se detectan; debe confirmarse manualmente.`,
        evidence: ['evidence/functional.json → signals'], steps: ['Revisar manualmente la cabecera, el pie y la página de contacto'],
        technicalImpact: 'El visitante no tiene un camino directo para consultar.', businessImpact: 'Si realmente no existe un canal visible, el sitio puede estar perdiendo consultas potenciales; no se puede cuantificar.', solution: 'Agregar un botón de contacto visible (teléfono, WhatsApp, formulario) en la cabecera y en las páginas clave.',
      });
    } else if (!sig.some((s) => s.ctaAboveFold.length)) {
      mk('no-cta', {
        category: 'Comercial', kind: 'hipotesis', title: 'No se detectó una llamada a la acción visible en el primer pantallazo', severity: 'Oportunidad de mejora', complexity: 'Baja', confidence: 'Baja', validation: 'pendiente-revision',
        description: 'La búsqueda automática de textos de acción (contactar, reservar, comprar, cotizar…) sobre el pliegue no encontró coincidencias. La detección es por palabras y puede fallar con otros textos o imágenes.',
        evidence: ['evidence/functional.json → ctaAboveFold', 'screenshots/'], steps: ['Revisar la captura del primer pantallazo en escritorio y móvil'],
        technicalImpact: 'No aplica.', businessImpact: 'Una acción clara al inicio puede facilitar que el visitante contacte; el efecto no está medido.', solution: 'Revisar visualmente y, si corresponde, añadir una acción principal destacada.',
      });
    }
    const unl = sig.flatMap((s) => s.forms.filter((f: any) => f.unlabelled > 0).map((f: any) => ({ url: s.url, f })));
    if (unl.length) {
      mk('form-unlabelled', {
        category: 'Funcional', title: `Formularios con campos sin etiqueta (${unl.length})`, url: unl[0].url, severity: 'Medio', complexity: 'Baja',
        description: `${unl.slice(0, 3).map((x) => `${short(x.url, base)}: ${x.f.unlabelled} de ${x.f.fields} campos sin etiqueta`).join('; ')}.`,
        evidence: ['evidence/functional.json → signals'], steps: ['Inspeccionar los campos del formulario: label, aria-label o title'],
        technicalImpact: 'Los lectores de pantalla no anuncian qué dato pedir; los placeholders no reemplazan una etiqueta.', businessImpact: 'Formularios poco claros pueden reducir los envíos completados.', solution: 'Asociar cada campo a un <label> visible.',
      });
    }
    const ins = sig.flatMap((s) => s.forms.filter((f: any) => f.insecureAction).map(() => s.url));
    if (ins.length) {
      mk('form-insecure', {
        category: 'Seguridad/Privacidad', title: 'Formulario que envía datos por http sin cifrar', url: ins[0], severity: 'Alto', complexity: 'Baja',
        description: `Un formulario en ${short(ins[0], base)} apunta a un destino http:// desde una página https://.`, evidence: ['evidence/functional.json → signals'], steps: ['Inspeccionar el atributo action del formulario'],
        technicalImpact: 'Los datos enviados pueden ser interceptados.', businessImpact: 'Riesgo para los datos de los visitantes y la reputación.', solution: 'Usar https en el destino del formulario.',
      });
    }
    if (!sig.some((s) => s.contact.whatsapp) && channels > 0) {
      mk('no-whatsapp', {
        category: 'Comercial', kind: 'recomendacion', title: 'No se detectó enlace a WhatsApp', severity: 'Oportunidad de mejora', complexity: 'Baja', confidence: 'Baja', validation: 'pendiente-revision',
        description: 'Ninguna de las páginas revisadas enlaza a WhatsApp. Si el público habitual del negocio lo usa, podría ser un canal útil; depende del rubro y del público (a validar con el cliente).',
        evidence: ['evidence/functional.json → signals'], steps: ['Buscar enlaces wa.me / api.whatsapp.com'],
        technicalImpact: 'No aplica.', businessImpact: 'Podría facilitar el contacto de quienes prefieren mensajería; beneficio no medido.', solution: 'Evaluar un botón de WhatsApp con mensaje prellenado.',
      });
    }
  }
  return out;
}

function readLh(ev: Evidence, file: string) {
  try { return JSON.parse(fs.readFileSync(path.join(ev.root, 'lighthouse', file), 'utf8')); } catch { return null; }
}
