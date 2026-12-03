import { makeConfig } from './config';
import { runAudit, type PhaseName } from './runner';

const PHASES = ['discover', 'perf', 'lighthouse', 'seo', 'a11y', 'ui', 'functional', 'report'];

function parseArgs(argv: string[]) {
  const [url, ...rest] = argv;
  const flags: Record<string, string> = {};
  for (let i = 0; i < rest.length; i++) {
    if (!rest[i].startsWith('--')) continue;
    const next = rest[i + 1];
    if (next === undefined || next.startsWith('--')) flags[rest[i].slice(2)] = 'true'; else { flags[rest[i].slice(2)] = next; i++; }
  }
  return { url, flags };
}

async function main() {
  const { url, flags } = parseArgs(process.argv.slice(2));
  if (!url) {
    console.error('Uso: pnpm web-audit <url> [--level rapida|estandar|exhaustiva] [--slug nombre] [--out carpeta] [--profile id] [--sector comercio-electronico|salud|gastronomia] [--phases a,b,c] [--runs N] [--pages N] [--delay ms] [--allow-private] [--field-data]');
    process.exit(1);
  }
  const cfg = makeConfig(url, {
    slug: flags.slug, level: flags.level, out: flags.out, profile: flags.profile, sector: flags.sector, allowPrivate: flags['allow-private'] === 'true',
    delay: flags.delay ? Number(flags.delay) : undefined, pages: flags.pages ? Number(flags.pages) : undefined, runs: flags.runs ? Number(flags.runs) : undefined,
  });
  const wanted = (flags.phases ? flags.phases.split(',') : cfg.limits.phases) as PhaseName[];
  for (const p of wanted) if (!PHASES.includes(p)) { console.error(`Fase desconocida: ${p}`); process.exit(1); }
  const rec = await runAudit(cfg, wanted, flags);
  console.log(`\nAuditoría ${rec.level}: ${rec.status} en ${(rec.durationMs / 1000).toFixed(0)} s, ${rec.requests} solicitudes propias${rec.reason ? ` — ${rec.reason}` : ''}`);
  console.log(`Resultados: ${cfg.outDir}`);
  if (rec.status === 'bloqueada' || rec.status === 'error') process.exit(2);
}
main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
