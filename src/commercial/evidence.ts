import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { assertAuditableUrl } from '../safety';
import { guardContext } from '../guard';
import type { Capture } from './build';

type Box = { x: number; y: number; w: number; h: number };

/** Localiza en la página los elementos afectados por un hallazgo (solo lectura del DOM). Devuelve cajas en px de página. */
const FINDERS: Record<string, { label: string; mobile: boolean; fn: () => Box[] }> = {
  'responsive-overflow': { label: 'Se sale de la pantalla', mobile: true, fn: () => {
    const vw = document.documentElement.clientWidth, out: Box[] = [];
    for (const e of document.querySelectorAll('body *')) {
      const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
      const pr = e.parentElement?.getBoundingClientRect();
      if (r.width > 0 && r.height > 8 && r.right > vw + 2 && cs.visibility !== 'hidden' && cs.display !== 'none' && !(pr && pr.right > vw + 2 && e.parentElement !== document.body)) out.push({ x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height });
    }
    return out.slice(0, 4);
  } },
  'seo-alt': { label: 'Imagen sin descripción', mobile: false, fn: () => [...document.querySelectorAll('img:not([alt])')].map((e) => { const r = e.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }; }).filter((b) => b.w > 8 && b.h > 8).slice(0, 5) },
  'form-unlabelled': { label: 'Campo sin etiqueta', mobile: false, fn: () => [...document.querySelectorAll('input:not([type=hidden]):not([type=submit]),select,textarea')].filter((x) => !(x.getAttribute('aria-label') || x.getAttribute('aria-labelledby') || x.getAttribute('title') || x.closest('label') || (x.id && document.querySelector(`label[for="${CSS.escape(x.id)}"]`)))).map((e) => { const r = e.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }; }).filter((b) => b.w > 8).slice(0, 5) },
};

/** Capturas anotadas de hasta `max` hallazgos comprobados. Requiere que el sitio esté accesible; respeta la política de destinos privados. */
export async function captureEvidence(results: any, rootDir: string, opt: { allowPrivate?: boolean; max?: number; delayMs?: number } = {}): Promise<Capture[]> {
  const dir = path.join(rootDir, 'commercial-cache');
  fs.mkdirSync(dir, { recursive: true });
  const targets = (results.findings as any[]).filter((f) => f.kind === 'comprobado' && FINDERS[f.key]).slice(0, opt.max ?? 6);
  if (!targets.length) return [];
  const browser = await chromium.launch();
  const caps: Capture[] = [];
  try {
    for (const f of targets) {
      await assertAuditableUrl(f.url, opt.allowPrivate);
      const fd = FINDERS[f.key];
      const width = fd.mobile ? 390 : 1280;
      const ctx = await browser.newContext({ viewport: { width, height: fd.mobile ? 844 : 800 }, deviceScaleFactor: 1, userAgent: 'Mozilla/5.0 AtajoLabAuditor/1.0 (auditoria externa no intrusiva)', serviceWorkers: 'block' });
      await guardContext(ctx, { allowPrivate: !!opt.allowPrivate, budget: { requests: 0, writes: [] } });
      const page = await ctx.newPage();
      try {
        await page.goto(f.url, { waitUntil: 'load', timeout: 45000 });
        await page.waitForTimeout(1500);
        const boxes = await page.evaluate(fd.fn);
        if (!boxes.length) continue;
        const full = await page.evaluate(() => document.documentElement.scrollHeight);
        const bottom = Math.max(...boxes.map((b) => b.y + b.h));
        const height = Math.round(Math.min(full, 1800, Math.max(bottom + 220, 420)));
        const file = `${f.key}-${Buffer.from(f.url).toString('base64url').slice(-8)}.png`;
        await page.screenshot({ path: path.join(dir, file), fullPage: true, clip: { x: 0, y: 0, width, height } });
        caps.push({
          findingKey: f.key, url: f.url, file, width, caption: `Página ${new URL(f.url).pathname || '/'} en ${fd.mobile ? 'celular' : 'computadora'}`,
          annotations: boxes.filter((b) => b.y < height).map((b) => ({ x: +(100 * b.x / width).toFixed(2), y: +(100 * b.y / height).toFixed(2), w: +(100 * Math.min(b.w, width - b.x) / width).toFixed(2), h: +(100 * Math.min(b.h, height - b.y) / height).toFixed(2), label: fd.label })),
        });
      } catch { /* sin captura para este hallazgo */ }
      await ctx.close();
      await new Promise((r) => setTimeout(r, opt.delayMs ?? 1200));
    }
  } finally { await browser.close(); }
  return caps;
}
