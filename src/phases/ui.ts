import path from 'node:path';
import { chromium, type Page } from 'playwright';
import type { AuditConfig } from '../types';
import type { DiscoverResult } from './discover';
import { pickPages } from '../pages';
import { checkDeadline, spend } from '../safety';
import { log, newContext, paths, readJson, sleep, slugifyUrl, writeJson } from '../util';

const MAX_FULL_HEIGHT = 14000;

async function settle(page: Page) {
  await page.waitForTimeout(3500);
  // scroll escalonado para disparar imágenes diferidas y volver arriba
  const h = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y < Math.min(h, 6000); y += 800) { await page.evaluate((yy) => window.scrollTo(0, yy), y); await page.waitForTimeout(150); }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(500);
}

const top = (m: Map<string, number>, n = 8) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([value, count]) => ({ value, count }));

export async function ui(cfg: AuditConfig) {
  const P = paths(cfg);
  const d = readJson<DiscoverResult>(P.ev('discover.json'));
  const urls = pickPages(d, new URL(cfg.baseUrl).origin, cfg.limits.phasePages);
  const browser = await chromium.launch();
  const shots: { url: string; width: number; kind: 'fold' | 'full'; file: string; height?: number; clipped?: boolean }[] = [];
  const styles: Record<string, unknown> = {};

  for (const url of urls) {
    const slug = slugifyUrl(url);
    for (const w of cfg.viewports) {
      log('ui', `${slug} @${w}`);
      checkDeadline(cfg); spend(cfg);
      const ctx = await newContext(browser, cfg, { viewport: { width: w, height: w < 500 ? 844 : w < 1000 ? 1024 : w > 1600 ? 1080 : 800 }, deviceScaleFactor: 1, hasTouch: w < 800 });
      await ctx.addInitScript('window.__name=(f)=>f;');
      const page = await ctx.newPage();
      try {
        await page.goto(url, { waitUntil: 'load', timeout: 45000 });
        await settle(page);
        const fold = `${slug}.${w}.fold.png`;
        await page.screenshot({ path: path.join(P.screenshots, fold) });
        shots.push({ url, width: w, kind: 'fold', file: fold });
        const height = await page.evaluate(() => document.documentElement.scrollHeight);
        const full = `${slug}.${w}.full.jpg`;
        const clipped = height > MAX_FULL_HEIGHT;
        await page.screenshot({ path: path.join(P.screenshots, full), fullPage: !clipped, type: 'jpeg', quality: 70, ...(clipped ? { clip: { x: 0, y: 0, width: w, height: MAX_FULL_HEIGHT } } : {}) });
        shots.push({ url, width: w, kind: 'full', file: full, height, clipped });

        if (w === 1366) {
          styles[url] = await page.evaluate(() => {
            const fonts = new Map<string, number>(), colors = new Map<string, number>(), bgs = new Map<string, number>(), sizes = new Map<string, number>(), radii = new Map<string, number>(), gaps = new Map<string, number>();
            const inc = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
            const els = [...document.querySelectorAll('body *')].slice(0, 2500);
            for (const e of els) {
              const cs = getComputedStyle(e);
              if (cs.display === 'none') continue;
              const hasText = [...e.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? '').trim());
              if (hasText) { inc(fonts, `${cs.fontFamily.split(',')[0].replace(/["']/g, '').trim()} ${cs.fontWeight}`); inc(colors, cs.color); inc(sizes, cs.fontSize); }
              if (cs.backgroundColor !== 'rgba(0, 0, 0, 0)') inc(bgs, cs.backgroundColor);
              if (cs.borderRadius !== '0px') inc(radii, cs.borderRadius);
              for (const p of [cs.paddingTop, cs.paddingLeft, cs.marginTop, cs.rowGap]) if (p && p !== '0px' && p !== 'normal') inc(gaps, p);
            }
            const rootVars: Record<string, string> = {};
            const rs = getComputedStyle(document.documentElement);
            for (const sheet of [...document.styleSheets]) { try { for (const r of [...sheet.cssRules]) if ((r as CSSStyleRule).selectorText === ':root') for (const n of [...(r as CSSStyleRule).style]) if (n.startsWith('--')) rootVars[n] = rs.getPropertyValue(n).trim(); } catch { /* cross-origin sheet */ } }
            const top = (m: Map<string, number>, n = 8) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([value, count]) => ({ value, count }));
            return { fonts: top(fonts), textColors: top(colors), backgrounds: top(bgs), fontSizes: top(sizes, 10), radii: top(radii, 5), spacing: top(gaps, 10), cssVariables: rootVars, bodyFont: getComputedStyle(document.body).fontFamily, h1: (() => { const h = document.querySelector('h1'); if (!h) return null; const c = getComputedStyle(h); return { size: c.fontSize, weight: c.fontWeight, color: c.color, font: c.fontFamily.split(',')[0] }; })() };
          });
        }
      } catch (e) {
        log('ui', `ERROR ${slug}@${w}: ${(e as Error).message}`);
      }
      await ctx.close();
      await sleep(cfg.politenessMs / 2);
    }
  }
  await browser.close();
  writeJson(P.ev('ui.json'), { generatedAt: new Date().toISOString(), widths: cfg.viewports, shots, styles,
    note: 'Los archivos de captura se generan automáticamente; el análisis visual debe documentarse aparte tras revisarlos (ver ui-ux-review.md).' });
}
