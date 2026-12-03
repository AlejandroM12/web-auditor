import path from 'node:path';
import fs from 'node:fs';
import { generateCommercial } from './index';

const [target, ...rest] = process.argv.slice(2);
const f: Record<string, string> = {};
for (let i = 0; i < rest.length; i++) {
  if (!rest[i].startsWith('--')) continue;
  const n = rest[i + 1];
  if (n === undefined || n.startsWith('--')) f[rest[i].slice(2)] = 'true'; else { f[rest[i].slice(2)] = n; i++; }
}
if (!target) { console.error('Uso: pnpm commercial <slug|carpeta> [--company "Nombre"] [--compare <carpeta anterior>] [--mode executive|full|both] [--pdf] [--contact data/atajolab.json] [--no-capture] [--allow-private] [--sender "Tu nombre"]'); process.exit(1); }
const root = fs.existsSync(target) ? target : path.join('reports', target);
const mode = (f.mode ?? 'both') as 'executive' | 'full' | 'both';
if (!['executive', 'full', 'both'].includes(mode)) { console.error('--mode debe ser executive, full o both'); process.exit(1); }
const { dir, report, files, pages } = await generateCommercial(root, { mode, pdf: f.pdf === 'true', contactFile: f.contact, company: f.company, capture: f['no-capture'] !== 'true', allowPrivate: f['allow-private'] === 'true', compareDir: f.compare, sender: f.sender });
for (const x of files.filter((y) => y.endsWith('.html'))) console.log(`Informe (${path.basename(x)}): ${x}`);
for (const [p, n] of Object.entries(pages)) console.log(`PDF: ${p} — ${n} páginas`);
if (report.meta.draft) console.log(`BORRADOR: ${report.meta.draftReason}`);
console.log(`Borrador de contacto (no enviado): ${path.join(dir, 'borrador-contacto.md')}`);
