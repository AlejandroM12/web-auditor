// Auditoría completa de un fixture local + informe comercial, midiendo tiempos reales.
// Uso: node --import tsx scripts/fixture-audit.ts <tienda|salud|gastronomia> [nivel] [salida]
import path from 'node:path';
import { makeConfig } from '../src/config';
import { runAudit } from '../src/runner';
import { generateCommercial } from '../src/commercial/index';
import { serveFixture } from '../tests/helpers/server';

const PORTS: Record<string, number> = { tienda: 4101, salud: 4102, gastronomia: 4103 };
const NAMES: Record<string, string> = { tienda: 'Tienda Luna', salud: 'Centro Médico Aurora', gastronomia: 'Parrilla El Fogón' };
const [sector, level = 'rapida', out, only] = process.argv.slice(2);
const fx = await serveFixture(path.join('fixtures', sector), undefined, PORTS[sector]);
try {
  const root = out ?? path.join('reports', '_fx', `${sector}-${level}`);
  const cfg = makeConfig(fx.origin + '/', { level, allowPrivate: true, out: root, slug: sector, delay: 1200, sector });
  const rec = only === 'informe' ? { status: 'omitida', durationMs: 0, requests: 0, phases: [] } : await runAudit(cfg);
  console.log(`RESULT ${sector} ${level} ${rec.status} ${(rec.durationMs / 1000).toFixed(0)}s req=${rec.requests} ` + rec.phases.map((p) => `${p.phase}:${p.status}:${(p.ms / 1000).toFixed(0)}s`).join(' '));
  const t = Date.now();
  const { dir, report } = await generateCommercial(root, { company: NAMES[sector], capture: true, allowPrivate: true, sender: '[Tu nombre]' });
  console.log(`COMMERCIAL ${sector} ${((Date.now() - t) / 1000).toFixed(0)}s ${dir} oportunidades=${report.opportunities.length} porConfirmar=${report.toConfirm.length} capturas=${report.visuals.annotated.length}`);
} finally { await fx.close(); }
