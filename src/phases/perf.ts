import os from 'node:os';
import { chromium, type Browser } from 'playwright';
import type { AuditConfig } from '../types';
import type { DiscoverResult } from './discover';
import { log, median, newContext, paths, readJson, sleep, writeJson } from '../util';
import { installCdpGuard } from '../guard';
import { PhaseNotRunError } from '../types';
import { assertAuditableUrl, checkDeadline, spend } from '../safety';
import { pickPages } from '../pages';

export interface ResourceRec {
  url: string; type: string; status: number; mime: string; transfer: number; decoded: number;
  cacheControl: string | null; etag: boolean; encoding: string | null; fromCache: boolean; sameOrigin: boolean;
}
export interface PerfRun {
  ttfbMs: number; fcpMs: number | null; lcpMs: number | null; lcpElement: string | null; cls: number;
  tbtProxyMs: number; domContentLoadedMs: number; loadMs: number;
  requests: number; transferBytes: number; jsTransferBytes: number; jsDecodedBytes: number; imageBytes: number; cssBytes: number;
  thirdPartyRequests: number; thirdPartyBytes: number; failed: number; consoleErrors: string[];
  resources: ResourceRec[];
}
export interface PerfPage {
  url: string;
  runs: PerfRun[];
  median: Record<string, number | null>;
  dom: {
    renderBlocking: string[]; imagesTotal: number; imagesNoDims: number; imagesNoLazyBelowFold: number; imagesOversized: { src: string; natural: string; shown: string }[];
    modernFormatShare: number; textResourcesUncompressed: string[]; domNodes: number;
  };
  cacheRevisit: { requests: number; transferBytes: number };
}

export { pickPages };

const INIT = `
(() => {
  window.__m = { lcp: null, lcpEl: null, cls: 0, fcp: null, tasks: [] };
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) { window.__m.lcp = e.startTime; window.__m.lcpEl = e.element ? (e.element.tagName + (e.element.className ? '.' + String(e.element.className).split(' ')[0] : '')) : null; } }).observe({ type: 'largest-contentful-paint', buffered: true }); } catch {}
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__m.cls += e.value; }).observe({ type: 'layout-shift', buffered: true }); } catch {}
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) if (e.name === 'first-contentful-paint') window.__m.fcp = e.startTime; }).observe({ type: 'paint', buffered: true }); } catch {}
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) window.__m.tasks.push([e.startTime, e.duration]); }).observe({ type: 'longtask', buffered: true }); } catch {}
})();`;

async function oneRun(browser: Browser, cfg: AuditConfig, url: string, observeMs: number) {
  const ctx = await newContext(browser, cfg, { viewport: { width: 1366, height: 800 } }, false);
  await ctx.addInitScript(INIT);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  // solo lectura garantizada a nivel CDP (no se usa route() para no alterar la caché ni los tiempos)
  const guard = await installCdpGuard(cdp, cfg).catch((e) => { throw new PhaseNotRunError(`no se pudo activar el bloqueo de escrituras (${(e as Error).message})`); });
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: false });
  const base = new URL(url).origin;
  const recs = new Map<string, ResourceRec & { id: string }>();
  const consoleErrors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
  cdp.on('Network.requestWillBeSent', (e: any) => {
    recs.set(e.requestId, { id: e.requestId, url: e.request.url, type: e.type ?? 'Other', status: 0, mime: '', transfer: 0, decoded: 0, cacheControl: null, etag: false, encoding: null, fromCache: false, sameOrigin: e.request.url.startsWith(base) });
  });
  cdp.on('Network.responseReceived', (e: any) => {
    const r = recs.get(e.requestId); if (!r) return;
    const h = Object.fromEntries(Object.entries(e.response.headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
    r.status = e.response.status; r.mime = e.response.mimeType; r.cacheControl = h['cache-control'] ?? null; r.etag = !!h['etag']; r.encoding = h['content-encoding'] ?? null;
    r.fromCache = !!e.response.fromDiskCache || !!e.response.fromServiceWorker;
  });
  cdp.on('Network.dataReceived', (e: any) => { const r = recs.get(e.requestId); if (r) r.decoded += e.dataLength; });
  cdp.on('Network.loadingFinished', (e: any) => { const r = recs.get(e.requestId); if (r) r.transfer = e.encodedDataLength; });

  await page.goto(url, { waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(observeMs);
  const m = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
    return { ...(window as any).__m, ttfb: nav.responseStart - nav.requestStart, dcl: nav.domContentLoadedEventEnd, load: nav.loadEventEnd };
  });
  const dom = await page.evaluate(() => {
    const vh = window.innerHeight;
    const imgs = [...document.images];
    const over = imgs.filter((i) => i.naturalWidth && i.clientWidth && i.naturalWidth > i.clientWidth * 2 && i.naturalWidth * i.naturalHeight > 150000)
      .slice(0, 8).map((i) => ({ src: i.currentSrc.slice(0, 140), natural: `${i.naturalWidth}x${i.naturalHeight}`, shown: `${i.clientWidth}x${i.clientHeight}` }));
    return {
      renderBlocking: [...document.querySelectorAll('head script[src]:not([async]):not([defer]):not([type=module]), head link[rel=stylesheet]')].map((e) => (e as any).src || (e as any).href),
      imagesTotal: imgs.length,
      imagesNoDims: imgs.filter((i) => !i.getAttribute('width') && !i.getAttribute('height') && !i.style.aspectRatio).length,
      imagesNoLazyBelowFold: imgs.filter((i) => i.getBoundingClientRect().top > vh * 1.5 && i.loading !== 'lazy').length,
      imagesOversized: over,
      domNodes: document.getElementsByTagName('*').length,
      imgSrcs: imgs.map((i) => i.currentSrc),
    };
  });
  const tbt = (m.tasks as [number, number][]).filter(([s]) => m.fcp == null || s >= m.fcp).reduce((a, [, d]) => a + Math.max(0, d - 50), 0);
  const resources = [...recs.values()].filter((r) => r.status || r.transfer).map(({ id, ...r }) => r);
  const tp = resources.filter((r) => !r.sameOrigin);
  const sum = (f: (r: ResourceRec) => boolean, k: 'transfer' | 'decoded' = 'transfer') => resources.filter(f).reduce((a, r) => a + r[k], 0);
  const run: PerfRun = {
    ttfbMs: Math.round(m.ttfb), fcpMs: m.fcp != null ? Math.round(m.fcp) : null, lcpMs: m.lcp != null ? Math.round(m.lcp) : null, lcpElement: m.lcpEl,
    cls: +m.cls.toFixed(4), tbtProxyMs: Math.round(tbt), domContentLoadedMs: Math.round(m.dcl), loadMs: Math.round(m.load),
    requests: resources.length, transferBytes: sum(() => true), jsTransferBytes: sum((r) => r.type === 'Script'), jsDecodedBytes: sum((r) => r.type === 'Script', 'decoded'),
    imageBytes: sum((r) => r.type === 'Image'), cssBytes: sum((r) => r.type === 'Stylesheet'),
    thirdPartyRequests: tp.length, thirdPartyBytes: tp.reduce((a, r) => a + r.transfer, 0),
    failed: resources.filter((r) => r.status >= 400).length, consoleErrors: consoleErrors.slice(0, 6), resources,
  };
  if (guard.seen === 0) throw new PhaseNotRunError('el bloqueo de escrituras no llegó a ver ninguna solicitud: no se puede garantizar el solo lectura');
  await ctx.close();
  return { run, dom };
}

async function revisit(browser: Browser, cfg: AuditConfig, url: string) {
  const ctx = await newContext(browser, cfg, { viewport: { width: 1366, height: 800 }, locale: undefined }, false);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  const guard = await installCdpGuard(cdp, cfg).catch((e) => { throw new PhaseNotRunError(`no se pudo activar el bloqueo de escrituras (${(e as Error).message})`); });
  await cdp.send('Network.enable');
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForTimeout(4000);
  let n = 0, bytes = 0;
  cdp.on('Network.requestWillBeSent', () => n++);
  cdp.on('Network.loadingFinished', (e: any) => { bytes += e.encodedDataLength; });
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(4000);
  if (guard.seen === 0) throw new PhaseNotRunError('el bloqueo de escrituras no llegó a ver ninguna solicitud: no se puede garantizar el solo lectura');
  await ctx.close();
  return { requests: n, transferBytes: bytes };
}

export async function perf(cfg: AuditConfig) {
  const P = paths(cfg);
  const d = readJson<DiscoverResult>(P.ev('discover.json'));
  const pages = pickPages(d, new URL(cfg.baseUrl).origin, cfg.limits.phasePages);
  for (const u of pages) await assertAuditableUrl(u, cfg.allowPrivate);
  log('perf', `${pages.length} páginas × ${cfg.runs} corridas`);
  const browser = await chromium.launch();
  const out: PerfPage[] = [];
  for (const url of pages) {
    const runs: PerfRun[] = [];
    let dom: any = null;
    for (let i = 0; i < cfg.runs; i++) {
      checkDeadline(cfg); spend(cfg, 2);
      const r = await oneRun(browser, cfg, url, cfg.limits.observeMs);
      runs.push(r.run); dom = r.dom;
      log('perf', `${url} #${i + 1}: FCP ${r.run.fcpMs} LCP ${r.run.lcpMs} CLS ${r.run.cls} req ${r.run.requests} ${(r.run.transferBytes / 1024).toFixed(0)}KB`);
      await sleep(cfg.politenessMs);
    }
    const med = (k: keyof PerfRun) => median(runs.map((r) => r[k] as number));
    const imgs: string[] = dom.imgSrcs;
    const modern = imgs.filter((s) => /\.(webp|avif)(\?|$)/i.test(s) || /image\/(webp|avif)/.test(s)).length;
    const textBad = runs[0].resources.filter((r) => /javascript|css|json|html|svg/.test(r.mime) && r.sameOrigin && !r.encoding && r.transfer > 2000).map((r) => r.url);
    out.push({
      url, runs,
      median: Object.fromEntries((['ttfbMs', 'fcpMs', 'lcpMs', 'cls', 'tbtProxyMs', 'domContentLoadedMs', 'loadMs', 'requests', 'transferBytes', 'jsTransferBytes', 'jsDecodedBytes', 'imageBytes', 'cssBytes', 'thirdPartyRequests', 'thirdPartyBytes', 'failed'] as (keyof PerfRun)[]).map((k) => [k, med(k)])),
      dom: { renderBlocking: dom.renderBlocking, imagesTotal: dom.imagesTotal, imagesNoDims: dom.imagesNoDims, imagesNoLazyBelowFold: dom.imagesNoLazyBelowFold, imagesOversized: dom.imagesOversized, modernFormatShare: imgs.length ? +(modern / imgs.length).toFixed(2) : 0, textResourcesUncompressed: textBad, domNodes: dom.domNodes },
      cacheRevisit: await revisit(browser, cfg, url),
    });
    await sleep(cfg.politenessMs);
  }
  await browser.close();
  writeJson(P.ev('perf.json'), {
    conditions: {
      generatedAt: new Date().toISOString(),
      machine: `${os.cpus()[0].model.trim()} (${os.cpus().length} hilos), ${(os.totalmem() / 2 ** 30).toFixed(0)} GB RAM, ${os.platform()} ${os.release()}`,
      browser: 'Chromium headless (Playwright) — contexto nuevo y caché fría por corrida',
      viewport: '1366×800, locale es-AR', network: 'Sin throttling; red del equipo de auditoría (no simulada)',
      observation: `load + ${cfg.limits.observeMs / 1000} s de observación (no se usa networkidle: muchos sitios mantienen conexiones abiertas)`,
      runsPerPage: cfg.runs, aggregate: 'mediana',
      notes: ['tbtProxyMs es una aproximación de laboratorio (long tasks >50 ms posteriores a FCP); el TBT oficial proviene de Lighthouse.', 'No son datos de campo (CrUX/RUM): no representan a usuarios reales ni INP.'],
    },
    pages: out,
  });
}
