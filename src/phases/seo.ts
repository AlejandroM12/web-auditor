import { chromium } from 'playwright';
import * as cheerio from 'cheerio';
import type { AuditConfig } from '../types';
import type { DiscoverResult } from './discover';
import { checkDeadline, spend } from '../safety';
import { pickPages } from '../pages';
import { log, newContext, paths, readJson, sleep, userAgent, writeJson } from '../util';

export interface SeoSnapshot {
  title: string | null; description: string | null; canonical: string | null; robotsMeta: string | null; lang: string | null;
  og: Record<string, string>; twitter: Record<string, string>; hreflang: string[]; jsonLd: { type: string; valid: boolean }[];
  headings: { level: number; text: string }[]; internalLinks: number; externalLinks: number; linksWithoutHref: number;
  imgTotal: number; imgNoAlt: number; textLength: number; viewport: string | null;
}
export interface SeoPage { url: string; raw: SeoSnapshot; rendered: SeoSnapshot; urlSlugQuality: string }

function snapshot($: cheerio.CheerioAPI, origin: string): SeoSnapshot {
  const meta = (n: string) => $(`meta[name="${n}"]`).attr('content') ?? null;
  const og: Record<string, string> = {}, tw: Record<string, string> = {};
  $('meta[property^="og:"]').each((_, e) => { og[$(e).attr('property')!] = $(e).attr('content') ?? ''; });
  $('meta[name^="twitter:"]').each((_, e) => { tw[$(e).attr('name')!] = $(e).attr('content') ?? ''; });
  const jsonLd: SeoSnapshot['jsonLd'] = [];
  $('script[type="application/ld+json"]').each((_, e) => {
    try { const j = JSON.parse($(e).text()); jsonLd.push({ type: String(j['@type'] ?? (j['@graph']?.map((x: any) => x['@type']).join(',')) ?? '?'), valid: true }); }
    catch { jsonLd.push({ type: '?', valid: false }); }
  });
  const headings = $('h1,h2,h3,h4,h5,h6').map((_, e) => ({ level: Number(e.tagName[1]), text: $(e).text().replace(/\s+/g, ' ').trim().slice(0, 90) })).get();
  let internal = 0, external = 0;
  $('a[href]').each((_, e) => {
    const h = $(e).attr('href')!;
    if (/^(mailto:|tel:|javascript:|#)/.test(h)) return;
    try { new URL(h, origin).origin === origin ? internal++ : external++; } catch { /* ignore */ }
  });
  const body = $('body').clone();
  body.find('script,style,noscript').remove();
  return {
    title: $('title').first().text().trim() || null, description: meta('description'), canonical: $('link[rel=canonical]').attr('href') ?? null,
    robotsMeta: meta('robots'), lang: $('html').attr('lang') ?? null, og, twitter: tw,
    hreflang: $('link[rel=alternate][hreflang]').map((_, e) => $(e).attr('hreflang')!).get(), jsonLd, headings,
    internalLinks: internal, externalLinks: external, linksWithoutHref: $('a:not([href])').length,
    imgTotal: $('img').length, imgNoAlt: $('img').filter((_, e) => $(e).attr('alt') === undefined).length,
    textLength: body.text().replace(/\s+/g, ' ').trim().length, viewport: meta('viewport'),
  };
}

export async function seo(cfg: AuditConfig) {
  const P = paths(cfg);
  const d = readJson<DiscoverResult>(P.ev('discover.json'));
  const origin = new URL(cfg.baseUrl).origin;
  const urls = pickPages(d, origin, cfg.limits.phasePages * 2);
  const browser = await chromium.launch();
  const ctx = await newContext(browser, cfg, { viewport: { width: 1366, height: 800 } });
  const pages: SeoPage[] = [];
  for (const url of urls) {
    log('seo', url);
    checkDeadline(cfg); spend(cfg, 2);
    const rawHtml = await (await fetch(url, { headers: { 'user-agent': userAgent(cfg) } })).text();
    const raw = snapshot(cheerio.load(rawHtml), origin);
    const page = await ctx.newPage();
    await page.goto(url, { waitUntil: 'load', timeout: 45000 });
    await page.waitForTimeout(4000);
    const rendered = snapshot(cheerio.load(await page.content()), origin);
    await page.close();
    const segs = new URL(url).pathname.split('/').filter(Boolean);
    const last = segs.at(-1) ?? '';
    const urlSlugQuality = !last ? 'raíz' : /^[A-Za-z0-9]{16,}$/.test(last) ? 'ID opaco (sin palabras clave)' : /-/.test(last) ? 'descriptiva (slug con palabras)' : 'corta';
    pages.push({ url, raw, rendered, urlSlugQuality });
    await sleep(cfg.politenessMs);
  }
  await browser.close();

  const dup = (pick: (s: SeoSnapshot) => string | null) => {
    const m = new Map<string, string[]>();
    for (const p of pages) { const v = pick(p.rendered); if (v) m.set(v, [...(m.get(v) ?? []), p.url]); }
    return [...m.entries()].filter(([, u]) => u.length > 1).map(([value, u]) => ({ value, count: u.length, urls: u }));
  };
  writeJson(P.ev('seo.json'), {
    generatedAt: new Date().toISOString(), pages,
    duplicates: { title: dup((s) => s.title), description: dup((s) => s.description), h1: dup((s) => s.headings.find((h) => h.level === 1)?.text ?? null) },
    note: 'raw = HTML recibido por HTTP (antes de JS). rendered = DOM tras ejecutar JS en Chromium. No se suplantaron user-agents de buscadores.',
  });
}
