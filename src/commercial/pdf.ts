import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

/** Guarda un HTML local como PDF A4 (vista de impresión, sin red) y devuelve la cantidad de páginas. */
export async function printPdfs(jobs: { html: string; pdf: string }[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const browser = await chromium.launch();
  try {
    for (const j of jobs) {
      const ctx = await browser.newContext(); const page = await ctx.newPage();
      await page.goto(pathToFileURL(j.html).href);
      await page.emulateMedia({ media: 'print' });
      await page.pdf({ path: j.pdf, format: 'A4', printBackground: true, preferCSSPageSize: true });
      await ctx.close();
      out[j.pdf] = (fs.readFileSync(j.pdf).toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
    }
  } finally { await browser.close(); }
  return out;
}
