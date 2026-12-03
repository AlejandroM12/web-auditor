import tls from 'node:tls';
import { chromium } from 'playwright';
import * as cheerio from 'cheerio';
import { AuditBlockedError, AuditLimitError, type AuditConfig } from '../types';
import { log, newContext, paths, sleep, urlShape, userAgent, writeJson } from '../util';
import { assertAuditableUrl, parseRobots, spend } from '../safety';
import { classifyPage, rolePriority, sitemapLocs, type PageRole } from '../pages';
import { detectTech } from '../tech';
import { classifyLink, classifyUrl } from '../navigation';

interface Hop { url: string; status: number; location?: string }

/** Sigue redirecciones a mano para registrar cada salto. */
async function chain(cfg: AuditConfig, start: string, max = 6): Promise<Hop[]> {
  const hops: Hop[] = [];
  let url = start;
  for (let i = 0; i < max; i++) {
    let res: Response;
    try {
      await assertAuditableUrl(url, cfg.allowPrivate);
      spend(cfg);
      res = await fetch(url, { redirect: 'manual', headers: { 'user-agent': userAgent(cfg) } });
    } catch (e) {
      hops.push({ url, status: 0, location: `ERROR ${(e as Error).message}` });
      break;
    }
    const loc = res.headers.get('location') ?? undefined;
    hops.push({ url, status: res.status, location: loc });
    await res.arrayBuffer().catch(() => null);
    if (res.status >= 300 && res.status < 400 && loc) url = new URL(loc, url).toString();
    else break;
    await sleep(300);
  }
  return hops;
}

function certInfo(host: string): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const s = tls.connect({ host, port: 443, servername: host, rejectUnauthorized: false }, () => {
      const c = s.getPeerCertificate();
      resolve({
        protocol: s.getProtocol(),
        cipher: s.getCipher()?.name,
        authorized: s.authorized,
        authorizationError: s.authorizationError ? String(s.authorizationError) : null,
        subject: c.subject?.CN,
        altNames: c.subjectaltname,
        issuer: c.issuer?.O ?? c.issuer?.CN,
        validFrom: c.valid_from,
        validTo: c.valid_to,
        daysToExpire: Math.round((new Date(c.valid_to).getTime() - Date.now()) / 86400000),
      });
      s.end();
    });
    s.on('error', (e) => resolve({ error: e.message }));
    s.setTimeout(10000, () => { s.destroy(); resolve({ error: 'timeout' }); });
  });
}

export interface DiscoverResult {
  baseUrl: string;
  generatedAt: string;
  availability: { status: number; ttfbMs: number; httpVersionNote: string };
  redirects: Record<string, Hop[]>;
  tls: Record<string, unknown>;
  headers: Record<string, string>;
  securityHeaders: Record<string, string | null>;
  robots: { status: number; contentType: string | null; body: string; sitemapDirectives: string[]; disallowedAll: boolean; skippedByRobots: string[]; skippedUnsafe?: string[] };
  sitemap: { url: string; status: number; contentType: string | null; looksLikeXml: boolean; firstBytes: string; urlCount: number; sampleUrls: string[] };
  notFound: { url: string; status: number; sameShellAsHome: boolean };
  manifest: { status: number; contentType: string | null; name?: string } | null;
  rawHome: { bytes: number; hasRootDiv: boolean; textLengthBody: number; scripts: string[]; stylesheets: string[]; metas: Record<string, string> };
  renderMode: { verdict: string; evidence: string[] };
  technologies: { name: string; evidence: string[]; confidence: 'Alta' | 'Media' | 'Baja'; category?: string }[];
  access: { blocked: boolean; status: number; reason?: string };
  externalServices: { host: string; types: string[]; requests: number; purpose?: string }[];
  pages: PageInfo[];
  navEdges: { from: string; to: string; label: string }[];
  shapes: Record<string, { count: number; sampled: string[] }>;
  consoleSample: string[];
}

export interface PageInfo {
  url: string; finalUrl: string; status: number; title: string; h1: string[]; shape: string; role: PageRole;
  linkCount: number; renderedTextLength: number; consoleErrors: string[]; failedRequests: string[];
}

const SERVICE_PURPOSE: [RegExp, string][] = [
  [/googletagmanager|google-analytics/, 'Analítica (Google Analytics 4)'],
  [/connect\.facebook\.net|facebook\.com$/, 'Meta Pixel / Facebook'],
  [/recaptcha|gstatic\.com$|google\.com$/, 'reCAPTCHA / recursos de Google'],
  [/firestore\.googleapis|firebaseappcheck|firebase/, 'Backend Firebase (Firestore / App Check / Storage)'],
  [/unsplash/, 'Imágenes de stock (Unsplash)'],
  [/openstreetmap/, 'Teselas de mapa (OpenStreetMap, p. ej. vía Leaflet)'],
];

export async function discover(cfg: AuditConfig): Promise<DiscoverResult> {
  const P = paths(cfg);
  const base = new URL(cfg.baseUrl);
  const home = base.toString();
  const t0 = Date.now();
  log('discover', `Disponibilidad y cabeceras: ${home}`);

  await assertAuditableUrl(home, cfg.allowPrivate);
  const get = async (u: string | URL) => { await assertAuditableUrl(String(u), cfg.allowPrivate); spend(cfg); return fetch(u, { headers: { 'user-agent': userAgent(cfg) }, signal: AbortSignal.timeout(25000) }); };

  // robots.txt primero: si el sitio no permite el acceso automatizado, no se continúa (no se eluden restricciones)
  const robotsRes = await get(new URL('/robots.txt', base)).catch(() => null);
  const robotsBody = robotsRes && robotsRes.status === 200 && /text|plain/i.test(robotsRes.headers.get('content-type') ?? 'text/plain') ? await robotsRes.text() : '';
  const robots = parseRobots(robotsBody);
  const disallowedAll = !robots.allowed('/');
  if (disallowedAll) throw new AuditBlockedError('robots.txt no permite el acceso automatizado a la raíz del sitio. No se audita (no se eluden restricciones).');
  await sleep(cfg.politenessMs / 2);

  let res: Response;
  try { res = await get(home); } catch (e) { throw new Error(`No se pudo acceder a ${home}: ${(e as Error).message}`); }
  const ttfbMs = Date.now() - t0;
  const html = await res.text();
  const challenge = /cf-mitigated|challenge/i.test(res.headers.get('cf-mitigated') ?? '') || /<title>\s*(just a moment|attention required|access denied|verificando|robot check)/i.test(html) || /captcha-delivery|px-captcha/i.test(html.slice(0, 20000));
  const access = { blocked: [401, 403, 429].includes(res.status) || challenge, status: res.status, reason: undefined as string | undefined };
  if (access.blocked) {
    access.reason = challenge ? 'El sitio responde con un desafío anti-bot' : `El sitio respondió HTTP ${res.status} al acceso automatizado`;
    throw new AuditBlockedError(`${access.reason}. No se eluden bloqueos, autenticación ni límites de tasa.`);
  }
  if (res.status >= 500) throw new Error(`El sitio respondió HTTP ${res.status}; no se puede auditar ahora.`);
  const headers: Record<string, string> = {};
  res.headers.forEach((v, k) => (headers[k] = v));
  const secNames = ['strict-transport-security', 'content-security-policy', 'x-content-type-options', 'x-frame-options', 'referrer-policy', 'permissions-policy', 'cross-origin-opener-policy'];
  const securityHeaders = Object.fromEntries(secNames.map((n) => [n, headers[n] ?? null]));

  // Redirecciones (HTTP→HTTPS, www↔apex)
  const redirects: Record<string, Hop[]> = {};
  const hostNoWww = base.hostname.replace(/^www\./, '');
  for (const u of [`http://${hostNoWww}/`, `https://www.${hostNoWww}/`, `http://www.${hostNoWww}/`, `https://${hostNoWww}/index.html`]) {
    redirects[u] = await chain(cfg, u);
    await sleep(cfg.politenessMs);
  }

  const cert = await certInfo(base.hostname);
  const wwwCert = await certInfo('www.' + hostNoWww);

  // robots / sitemap / manifest / 404
  const sitemapDirectives = robotsBody.split(/\r?\n/).filter((l) => /^sitemap:/i.test(l)).map((l) => l.split(/:(.+)/)[1]?.trim());
  await sleep(cfg.politenessMs);
  const smRes = await get(new URL('/sitemap.xml', base));
  const smBody = await smRes.text();
  const smParsed = /^\s*<\?xml|<urlset|<sitemapindex/.test(smBody) ? sitemapLocs(smBody, base) : { total: 0, sameSite: [] as string[] };
  const smLocs = smParsed.sameSite;
  await sleep(cfg.politenessMs);
  const nfUrl = new URL('/ruta-inexistente-atajolab-audit', base).toString();
  const nfRes = await get(nfUrl);
  const nfBody = await nfRes.text();
  await sleep(cfg.politenessMs);
  const mfRes = await get(new URL('/manifest.json', base)).catch(() => null);
  let manifest: DiscoverResult['manifest'] = null;
  if (mfRes) {
    let name: string | undefined;
    try { name = (await mfRes.json()).name; } catch { /* no es JSON */ }
    manifest = { status: mfRes.status, contentType: mfRes.headers.get('content-type'), name };
  }

  // HTML sin JS
  const $ = cheerio.load(html);
  const scripts = $('script[src]').map((_, e) => $(e).attr('src')!).get();
  const stylesheets = $('link[rel=stylesheet]').map((_, e) => $(e).attr('href')!).get();
  const metas: Record<string, string> = {};
  $('meta').each((_, e) => {
    const k = $(e).attr('name') ?? $(e).attr('property');
    if (k) metas[k] = $(e).attr('content') ?? '';
  });
  $('script,noscript,style').remove();
  const bodyText = $('body').text().replace(/\s+/g, ' ').trim();
  const hasRootDiv = /<div id="(root|app|__next)"/.test(html);

  // Bundle principal (un solo GET) para huellas tecnológicas
  const mainBundle = scripts.find((s) => /\/static\/js\/main\.|\/assets\/index-|\/_next\/static\/chunks\/main|\/js\/app\./.test(s) && new URL(s, base).origin === base.origin);
  let bundleText = '';
  if (mainBundle) {
    await sleep(cfg.politenessMs);
    bundleText = await (await get(new URL(mainBundle, base))).text();
  }

  // Navegador real: rastreo acotado
  log('discover', 'Rastreo con navegador real (acotado)');
  const browser = await chromium.launch();
  const ctx = await newContext(browser, cfg, { viewport: { width: 1366, height: 800 } });
  const skippedByRobots: string[] = [];
  const skippedUnsafe: string[] = [];
  const hostMap = new Map<string, { types: Set<string>; n: number }>();
  const pages: PageInfo[] = [];
  const edges: { from: string; to: string; label: string }[] = [];
  const shapes: Record<string, { count: number; sampled: string[] }> = {};
  const queue: string[] = [home];
  const prio = (u: string, label = '') => rolePriority(classifyPage(u, label));
  const labelOf = new Map<string, string>();
  // el sitemap aporta candidatos de menor prioridad (útil para fichas de producto/servicio)
  for (const u of smLocs.slice(0, 60)) if (!queue.includes(u) && classifyUrl(u).ok) queue.push(u);
  const seen = new Set<string>();
  const consoleSample: string[] = [];
  let firstHtmlAfterJs = '';

  while (queue.length && pages.length < cfg.maxCrawlPages) {
    // se visita primero lo de mayor valor comercial (contacto, reservas, producto, categoría…)
    queue.sort((a, b) => (a === home ? -1 : b === home ? 1 : prio(a, labelOf.get(a)) - prio(b, labelOf.get(b))));
    const url = queue.shift()!;
    const norm = url.split('#')[0];
    if (/\.(pdf|zip|docx?|xlsx?|pptx?|jpe?g|png|gif|webp|svg|mp4|mp3)(\?|$)/i.test(norm)) continue;
    // un GET con parámetros de acción (cancelar, borrar, salir, agregar al carrito…) puede tener efectos: no se visita
    { const v = classifyUrl(norm); if (!v.ok) { if (!skippedUnsafe.includes(norm)) skippedUnsafe.push(`${norm} — ${v.reason}`); continue; } }
    if (!robots.allowed(new URL(norm).pathname + new URL(norm).search)) { if (!skippedByRobots.includes(norm)) skippedByRobots.push(norm); continue; }
    if (seen.has(norm)) continue;
    seen.add(norm);
    const shape = urlShape(norm);
    shapes[shape] ??= { count: 0, sampled: [] };
    shapes[shape].count++;
    if (shapes[shape].sampled.length >= (shape.includes(':id') ? 2 : 1)) continue; // muestreo por forma
    shapes[shape].sampled.push(norm);

    const page = await ctx.newPage();
    const errs: string[] = [];
    const failed: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') { errs.push(m.text()); if (consoleSample.length < 20) consoleSample.push(`${norm} :: ${m.text()}`); } });
    page.on('requestfailed', (r) => failed.push(`${r.method()} ${r.url().slice(0, 140)} (${r.failure()?.errorText})`));
    page.on('response', (r) => { if (r.status() >= 400) failed.push(`${r.status()} ${r.url().slice(0, 140)}`); });
    page.on('request', (r) => {
      const h = new URL(r.url()).hostname;
      if (h === base.hostname) return;
      const e = hostMap.get(h) ?? { types: new Set(), n: 0 };
      e.types.add(r.resourceType()); e.n++; hostMap.set(h, e);
    });
    try {
      spend(cfg);
      const resp = await page.goto(norm, { waitUntil: 'load', timeout: 45000 });
      await page.waitForTimeout(3500);
      const info = await page.evaluate(() => ({
        title: document.title,
        h1: [...document.querySelectorAll('h1')].map((h) => h.textContent?.trim() ?? ''),
        text: document.body.innerText.length,
        links: [...document.querySelectorAll('a[href]')].map((a) => ({ href: (a as HTMLAnchorElement).href, label: [(a.textContent ?? ''), a.getAttribute('aria-label') ?? '', a.getAttribute('title') ?? ''].join(' ').trim().replace(/\s+/g, ' ').slice(0, 120), rel: a.getAttribute('rel'), download: a.hasAttribute('download'), onclick: a.hasAttribute('onclick'), dataMethod: a.getAttribute('data-method') ?? a.getAttribute('data-turbo-method'), inForm: !!a.closest('form'), role: a.getAttribute('role'), target: a.getAttribute('target') })),
      }));
      if (!firstHtmlAfterJs) firstHtmlAfterJs = await page.content();
      pages.push({ url: norm, finalUrl: page.url(), status: resp?.status() ?? 0, title: info.title, h1: info.h1, shape, role: classifyPage(norm, info.title), linkCount: info.links.length, renderedTextLength: info.text, consoleErrors: errs.slice(0, 10), failedRequests: failed.slice(0, 10) });
      for (const l of info.links) {
        let u: URL;
        try { u = new URL(l.href); } catch { continue; }
        if (u.origin !== base.origin) continue;
        const n = u.toString().split('#')[0];
        const verdict = classifyLink({ ...l, href: n });
        if (!verdict.ok) { const tag = `${n} — ${verdict.reason}`; if (!skippedUnsafe.includes(tag) && !skippedUnsafe.some((x) => x.startsWith(n + ' — '))) skippedUnsafe.push(tag); continue; }
        if (!edges.some((e) => e.from === norm && e.to === n)) edges.push({ from: norm, to: n, label: l.label });
        if (l.label && !labelOf.has(n)) labelOf.set(n, l.label);
        const sh = urlShape(n);
        shapes[sh] ??= { count: 0, sampled: [] };
        if (!seen.has(n)) {
          if (sh === urlShape(norm) || !queue.includes(n)) queue.push(n);
        }
      }
    } catch (e) {
      if (e instanceof AuditLimitError) { await page.close(); await browser.close(); throw e; }
      pages.push({ url: norm, finalUrl: norm, status: 0, title: '', h1: [], shape, role: classifyPage(norm), linkCount: 0, renderedTextLength: 0, consoleErrors: [`ERROR ${(e as Error).message}`], failedRequests: failed.slice(0, 10) });
    }
    await page.close();
    await sleep(cfg.politenessMs);
  }
  await browser.close();

  // contar formas visitadas (re-contar en edges para estimar tamaño de cada familia)
  for (const e of edges) {
    const sh = urlShape(e.to);
    shapes[sh] ??= { count: 0, sampled: [] };
  }
  const uniqTargets = new Set(edges.map((e) => e.to));
  for (const sh of Object.keys(shapes)) shapes[sh].count = [...uniqTargets].filter((t) => urlShape(t) === sh).length || shapes[sh].count;

  const hosts = [...hostMap.keys()];
  const tech: DiscoverResult['technologies'] = detectTech({ html, headers, hosts, scripts, bundleText });
  if (hasRootDiv && bodyText.length < 200) tech.push({ name: 'Aplicación de una sola página (SPA)', category: 'framework', evidence: ['HTML inicial con contenedor raíz (#root/#app/#__next) y casi sin texto'], confidence: 'Media' });
  if (/rel="manifest"/.test(html)) tech.push({ name: 'Web App Manifest', category: 'infra', evidence: ['<link rel="manifest">'], confidence: 'Alta' });

  const externalServices = [...hostMap.entries()].map(([host, v]) => ({
    host, types: [...v.types], requests: v.n,
    purpose: SERVICE_PURPOSE.find(([re]) => re.test(host))?.[1],
  })).sort((a, b) => b.requests - a.requests);

  const renderEvidence = [
    `HTML inicial: ${html.length} bytes; texto visible sin JS: ${bodyText.length} caracteres ("${bodyText.slice(0, 60)}")`,
    `Contenedor raíz vacío presente: ${hasRootDiv}`,
    `Texto renderizado tras JS en la home: ${pages[0]?.renderedTextLength ?? '?'} caracteres`,
  ];
  const nfSame = nfBody.replace(/\s+/g, '') === html.replace(/\s+/g, '');

  const out: DiscoverResult = {
    baseUrl: home,
    generatedAt: new Date().toISOString(),
    availability: { status: res.status, ttfbMs, httpVersionNote: 'fetch (undici) no expone la versión; la cabecera Upgrade/ALPN se evalúa vía navegador' },
    redirects,
    tls: { apex: cert, www: wwwCert },
    headers,
    securityHeaders,
    robots: { status: robotsRes?.status ?? 0, contentType: robotsRes?.headers.get('content-type') ?? null, body: robotsBody.slice(0, 2000), sitemapDirectives, disallowedAll, skippedByRobots, skippedUnsafe },
    sitemap: { url: new URL('/sitemap.xml', base).toString(), status: smRes.status, contentType: smRes.headers.get('content-type'), looksLikeXml: /^\s*<\?xml|<urlset|<sitemapindex/.test(smBody), firstBytes: smBody.slice(0, 120), urlCount: smParsed.total, sampleUrls: smLocs.slice(0, 20) },
    notFound: { url: nfUrl, status: nfRes.status, sameShellAsHome: nfSame },
    manifest,
    rawHome: { bytes: html.length, hasRootDiv, textLengthBody: bodyText.length, scripts, stylesheets, metas },
    renderMode: {
      verdict: hasRootDiv && bodyText.length < 200 ? 'Client-Side Rendering (CSR) puro: el HTML inicial no contiene contenido' : 'Renderizado en servidor o híbrido (HTML inicial con contenido)',
      evidence: renderEvidence,
    },
    technologies: tech,
    access,
    externalServices,
    pages,
    navEdges: edges.slice(0, 400),
    shapes,
    consoleSample,
  };
  writeJson(P.ev('discover.json'), out);
  writeJson(P.ev('raw-home-headers.json'), headers);
  log('discover', `OK: ${pages.length} páginas, ${externalServices.length} hosts externos`);
  return out;
}
