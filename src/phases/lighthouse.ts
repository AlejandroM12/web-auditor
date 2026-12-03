import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import lighthouse from 'lighthouse';
import desktopConfig from 'lighthouse/core/config/desktop-config.js';
import type { AuditConfig } from '../types';
import type { DiscoverResult } from './discover';
import { pickPages } from '../pages';
import { assertAuditableUrl, checkDeadline, spend } from '../safety';
import { installBrowserGuard } from '../guard';
import { PhaseNotRunError } from '../types';
import { log, median, paths, readJson, sleep, slugifyUrl, writeJson } from '../util';

const AUDITS = ['first-contentful-paint', 'largest-contentful-paint', 'cumulative-layout-shift', 'total-blocking-time', 'speed-index', 'interactive', 'server-response-time'];

interface LhRun { score: Record<string, number | null>; metrics: Record<string, number | null>; file: string }

export async function lighthouseRun(cfg: AuditConfig, flags: Record<string, string> = {}) {
  const P = paths(cfg);
  const d = readJson<DiscoverResult>(P.ev('discover.json'));
  const all = pickPages(d, new URL(cfg.baseUrl).origin, cfg.limits.lighthouseTargets + 1);
  const home = all[0];
  if (!home) { log('lighthouse', 'Sin páginas disponibles'); return; }
  const targets: { url: string; mode: 'mobile' | 'desktop' }[] = [
    { url: home, mode: 'mobile' },
    ...(cfg.limits.lighthouseDesktop ? [{ url: home, mode: 'desktop' as const }] : []),
    ...all.slice(1).map((url) => ({ url, mode: 'mobile' as const })),
  ];
  for (const t of targets) await assertAuditableUrl(t.url, cfg.allowPrivate);
  const results: any[] = [];
  for (const t of targets) {
    const runs: LhRun[] = [];
    for (let i = 0; i < cfg.runs; i++) {
      checkDeadline(cfg); spend(cfg, 2);
      const port = 9400 + Math.floor(Math.random() * 400);
      const browser = await chromium.launch({ args: [`--remote-debugging-port=${port}`] });
      let guard: Awaited<ReturnType<typeof installBrowserGuard>> | null = null;
      try {
        // solo lectura garantizada también en el Chrome de Lighthouse; si no se puede garantizar, la fase no se ejecuta
        guard = await installBrowserGuard(port, cfg).catch((e) => { throw new PhaseNotRunError(`no se pudo activar el bloqueo de escrituras (${(e as Error).message})`); });
        const flags: any = { port, output: ['json', 'html'], logLevel: 'error', onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'], locale: 'es' };
        const res = await lighthouse(t.url, flags, t.mode === 'desktop' ? (desktopConfig as any) : undefined);
        if (!res) throw new Error('sin resultado');
        if (guard.seen === 0) throw new PhaseNotRunError('el bloqueo de escrituras no llegó a ver ninguna solicitud: no se puede garantizar el solo lectura');
        const lhr = res.lhr;
        const name = `${slugifyUrl(t.url)}.${t.mode}.run${i + 1}`;
        const [json, html] = res.report as string[];
        fs.writeFileSync(path.join(P.lighthouse, `${name}.json`), json);
        if (i === 0) fs.writeFileSync(path.join(P.lighthouse, `${name}.html`), html);
        runs.push({
          score: Object.fromEntries(Object.entries(lhr.categories).map(([k, v]) => [k, v.score != null ? Math.round(v.score * 100) : null])),
          metrics: Object.fromEntries(AUDITS.map((a) => [a, lhr.audits[a]?.numericValue ?? null])),
          file: `${name}.json`,
        });
        log('lighthouse', `${t.mode} ${t.url} #${i + 1}: perf ${runs.at(-1)!.score.performance} LCP ${Math.round(runs.at(-1)!.metrics['largest-contentful-paint'] ?? 0)}`);
      } catch (e) {
        if (e instanceof PhaseNotRunError) throw e;
        log('lighthouse', `ERROR ${t.url} ${t.mode}: ${(e as Error).message}`);
        runs.push({ score: {}, metrics: {}, file: `ERROR: ${(e as Error).message}` });
      } finally {
        guard?.close();
        await browser.close();
      }
      await sleep(cfg.politenessMs);
    }
    const ok = runs.filter((r) => r.score.performance != null);
    results.push({
      url: t.url, mode: t.mode, runs,
      medianScores: Object.fromEntries(['performance', 'accessibility', 'best-practices', 'seo'].map((k) => [k, median(ok.map((r) => r.score[k] as number))])),
      medianMetrics: Object.fromEntries(AUDITS.map((a) => [a, median(ok.map((r) => r.metrics[a] as number))])),
    });
  }

  // Datos de campo (CrUX) vía PageSpeed Insights API: una sola consulta al origen.
  let field: any = { available: false, note: 'No consultado' };
  if (!flags['field-data'] || cfg.allowPrivate) field = { available: false, note: 'No consultado: la consulta a la API pública de PageSpeed envía la URL a Google; se activa con --field-data.' };
  else try {
    const api = `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(home)}&category=performance&strategy=mobile`;
    const r = await fetch(api);
    if (r.ok) {
      const j: any = await r.json();
      const le = j.loadingExperience;
      field = le?.metrics
        ? { available: true, scope: le.origin_fallback ? 'origen (fallback)' : 'URL', overall: le.overall_category, metrics: Object.fromEntries(Object.entries(le.metrics).map(([k, v]: any) => [k, { p75: v.percentile, category: v.category }])) }
        : { available: false, note: 'La API respondió sin datos de campo (tráfico insuficiente en CrUX).' };
    } else field = { available: false, note: `PageSpeed API respondió HTTP ${r.status}; no se pudieron obtener datos de campo.` };
  } catch (e) { field = { available: false, note: `Error consultando PageSpeed API: ${(e as Error).message}` }; }

  writeJson(P.ev('lighthouse.json'), {
    conditions: {
      generatedAt: new Date().toISOString(), version: (await import('lighthouse/package.json', { with: { type: 'json' } })).default.version,
      mobile: 'Emulación móvil por defecto de Lighthouse (Moto G Power, 4G lenta simulada, CPU ×4)',
      desktop: 'Preset desktop de Lighthouse', runsPerTarget: cfg.runs, aggregate: 'mediana',
      note: 'Lab data. TBT es proxy de capacidad de respuesta; no es INP.',
    },
    fieldData: field, results,
  });
}
export { lighthouseRun as lighthouse };
