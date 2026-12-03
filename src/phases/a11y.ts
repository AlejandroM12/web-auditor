import { createRequire } from 'node:module';
import { chromium, type Page } from 'playwright';
import type { AuditConfig } from '../types';
import type { DiscoverResult } from './discover';
import { pickPages } from '../pages';
import { checkDeadline, spend } from '../safety';
import { log, newContext, paths, readJson, sleep, writeJson } from '../util';

const require = createRequire(import.meta.url);
const AXE_PATH = require.resolve('axe-core/axe.min.js');

async function runAxe(page: Page) {
  await page.addScriptTag({ path: AXE_PATH });
  return page.evaluate(async () => {
    // @ts-expect-error axe se inyecta en runtime
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] }, resultTypes: ['violations', 'incomplete'] });
    const slim = (x: any) => ({ id: x.id, impact: x.impact, help: x.help, helpUrl: x.helpUrl, tags: x.tags.filter((t: string) => /^wcag|best/.test(t)), nodes: x.nodes.length, samples: x.nodes.slice(0, 3).map((n: any) => ({ target: n.target.join(' '), html: String(n.html).slice(0, 160), summary: String(n.failureSummary ?? '').slice(0, 220) })) });
    return { violations: r.violations.map(slim), incomplete: r.incomplete.map(slim), passes: r.passes.length };
  });
}

async function customChecks(page: Page) {
  return page.evaluate(() => {
    const vis = (e: Element) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const label = (e: Element) => (e.getAttribute('aria-label') || (e as HTMLElement).innerText || e.getAttribute('title') || (e as HTMLInputElement).placeholder || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    const interactive = [...document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=link],[tabindex]:not([tabindex="-1"])')].filter(vis);
    const small24 = interactive.filter((e) => { const r = e.getBoundingClientRect(); return r.width < 24 || r.height < 24; });
    const small44 = interactive.filter((e) => { const r = e.getBoundingClientRect(); return r.width < 44 || r.height < 44; });
    const pseudo = [...document.querySelectorAll('div,span,li,img')].filter((e) => vis(e) && getComputedStyle(e).cursor === 'pointer' && !e.closest('a,button,[role=button],[role=link]') && !e.hasAttribute('tabindex')).slice(0, 10).map((e) => `${e.tagName.toLowerCase()}.${String((e as HTMLElement).className).split(' ')[0]}: ${label(e)}`);
    const noName = interactive.filter((e) => !label(e) && !e.querySelector('img[alt]:not([alt=""])') && !e.getAttribute('aria-labelledby')).slice(0, 10).map((e) => `${e.tagName.toLowerCase()}${(e as HTMLElement).className ? '.' + String((e as HTMLElement).className).split(' ')[0] : ''}`);
    const emojiOnly = interactive.filter((e) => { const t = (e as HTMLElement).innerText?.trim(); return t && t.length <= 3 && !/[A-Za-z0-9]/.test(t) && !e.getAttribute('aria-label'); }).map((e) => (e as HTMLElement).innerText.trim());
    const overflowEls = [...document.querySelectorAll('body *')].filter((e) => vis(e) && e.getBoundingClientRect().right > window.innerWidth + 1 && !e.closest('[style*="overflow"]')).slice(0, 5).map((e) => `${e.tagName.toLowerCase()}.${String((e as HTMLElement).className).split(' ')[0]}`);
    const inputs = [...document.querySelectorAll('input:not([type=hidden]):not([type=submit]),select,textarea')].filter(vis);
    const unlabeled = inputs.filter((i) => { const id = i.id; return !(i.getAttribute('aria-label') || i.getAttribute('aria-labelledby') || (id && document.querySelector(`label[for="${id}"]`)) || i.closest('label')); }).map((i) => `${i.tagName.toLowerCase()}[${(i as HTMLInputElement).type ?? ''}] placeholder="${(i as HTMLInputElement).placeholder ?? ''}"`);
    const vp = document.querySelector('meta[name=viewport]')?.getAttribute('content') ?? '';
    return {
      interactiveCount: interactive.length, smallerThan24: small24.length, smallerThan44: small44.length,
      small24Samples: small24.slice(0, 8).map((e) => { const r = e.getBoundingClientRect(); return `${e.tagName.toLowerCase()} "${label(e)}" ${Math.round(r.width)}x${Math.round(r.height)}`; }),
      pointerWithoutKeyboard: pseudo, interactiveWithoutAccessibleName: noName, emojiOnlyControls: emojiOnly.slice(0, 12),
      horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1, scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth, overflowElements: overflowEls,
      unlabeledInputs: unlabeled, blocksZoom: /user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(\.0)?\b/.test(vp), viewportMeta: vp,
      langAttr: document.documentElement.lang || null, hasMain: !!document.querySelector('main,[role=main]'), hasNav: !!document.querySelector('nav,[role=navigation]'),
      hasSkipLink: !!document.querySelector('a[href^="#"]:not([href="#"])') && /saltar|skip|contenido/i.test(document.querySelector('a[href^="#"]:not([href="#"])')?.textContent ?? ''),
      h1Count: document.querySelectorAll('h1').length,
    };
  });
}

async function keyboardWalk(page: Page, steps = 30) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const stops: { tag: string; name: string; focusVisible: boolean; inViewport: boolean }[] = [];
  for (let i = 0; i < steps; i++) {
    await page.keyboard.press('Tab');
    const s = await page.evaluate(() => {
      const e = document.activeElement as HTMLElement | null;
      if (!e || e === document.body) return null;
      const cs = getComputedStyle(e);
      const outline = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0;
      const shadow = cs.boxShadow !== 'none';
      const r = e.getBoundingClientRect();
      return { tag: e.tagName.toLowerCase() + (e.getAttribute('type') ? `[${e.getAttribute('type')}]` : ''), name: (e.getAttribute('aria-label') || e.innerText || (e as HTMLInputElement).placeholder || '').trim().replace(/\s+/g, ' ').slice(0, 30), focusVisible: outline || shadow, inViewport: r.bottom > 0 && r.top < window.innerHeight };
    });
    if (!s) break;
    stops.push(s);
  }
  return { tabStopsSampled: stops.length, withoutVisibleFocus: stops.filter((s) => !s.focusVisible).length, offscreenFocus: stops.filter((s) => !s.inViewport).length, stops };
}

export async function a11y(cfg: AuditConfig) {
  const P = paths(cfg);
  const d = readJson<DiscoverResult>(P.ev('discover.json'));
  const urls = pickPages(d, new URL(cfg.baseUrl).origin, cfg.limits.phasePages);
  const browser = await chromium.launch();
  const out: any[] = [];
  for (const url of urls) {
    const rec: any = { url, viewports: {} };
    for (const w of [1366, 390]) {
      log('a11y', `${url} @${w}`);
      checkDeadline(cfg); spend(cfg);
      const ctx = await newContext(browser, cfg, { viewport: { width: w, height: w > 500 ? 800 : 844 }, hasTouch: w < 500 });
      await ctx.addInitScript('window.__name=(f)=>f;');
      const page = await ctx.newPage();
      await page.goto(url, { waitUntil: 'load', timeout: 45000 });
      await page.waitForTimeout(4500);
      rec.viewports[w] = { axe: await runAxe(page), custom: await customChecks(page) };
      if (w === 1366) rec.viewports[w].keyboard = await keyboardWalk(page);
      await ctx.close();
      await sleep(cfg.politenessMs);
    }
    // Desbordamiento horizontal en anchos adicionales
    rec.overflow = {};
    for (const w of cfg.limits.overflowWidths) {
      spend(cfg);
      const ctx = await newContext(browser, cfg, { viewport: { width: w, height: 800 } });
      await ctx.addInitScript('window.__name=(f)=>f;');
      const page = await ctx.newPage();
      await page.goto(url, { waitUntil: 'load', timeout: 45000 });
      await page.waitForTimeout(3000);
      const c = await customChecks(page);
      rec.overflow[w] = { overflow: c.horizontalOverflow, scrollWidth: c.scrollWidth, elements: c.overflowElements };
      await ctx.close();
    }
    out.push(rec);
  }
  await browser.close();
  writeJson(P.ev('a11y.json'), { generatedAt: new Date().toISOString(), standard: 'WCAG 2.2 AA (axe-core tags wcag2a, wcag2aa, wcag21a/aa, wcag22aa) + best-practice', axeVersion: require('axe-core/package.json').version, pages: out,
    note: 'axe detecta ~30–40 % de los problemas; las pruebas de teclado/objetivos son heurísticas automatizadas y no sustituyen una revisión manual con lector de pantalla.' });
}
