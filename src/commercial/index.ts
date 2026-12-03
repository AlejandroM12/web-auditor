import fs from 'node:fs';
import path from 'node:path';
import { buildCommercialReport, type BuildOptions, type Capture, type CommercialReport } from './build';
import { buildDraft, draftMarkdown, loadExclusions } from './draft';
import { captureEvidence } from './evidence';
import { renderHtml, renderMarkdown, renderPlanMarkdown } from './render';
import { buildExecutive, loadContact, renderExecutiveHtml, renderExecutiveMarkdown } from './executive';
import { printPdfs } from './pdf';

export * from './build';
export { buildDraft, lintDraft, loadExclusions } from './draft';
export { renderHtml, renderMarkdown } from './render';
export { buildExecutive, loadContact, pickExecutive, renderExecutiveHtml, renderExecutiveMarkdown } from './executive';
export { printPdfs } from './pdf';
export { validateRewrite, identityRewriter, type Rewriter } from './rewrite';

const readJson = (p: string) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };

export interface GenerateOptions {
  mode?: 'executive' | 'full' | 'both'; pdf?: boolean; contactFile?: string; company?: string; capture?: boolean; allowPrivate?: boolean; compareDir?: string; sender?: string; exclusionsFile?: string; now?: Date;
}

/** Lee reports/<slug> (results.json + evidence + screenshots) y escribe reports/<slug>/commercial/*. No audita nada nuevo salvo capturas anotadas (opcionales). */
export async function generateCommercial(rootDir: string, o: GenerateOptions = {}): Promise<{ dir: string; report: CommercialReport; files: string[]; pages: Record<string, number> }> {
  const results = readJson(path.join(rootDir, 'results.json'));
  if (!results) throw new Error(`No hay results.json en ${rootDir}: ejecutar antes la auditoría (fase report).`);
  const prevRes = o.compareDir ? readJson(path.join(o.compareDir, 'results.json')) : null;
  const capFile = path.join(rootDir, 'commercial-cache', 'captures.json');
  let captures: Capture[] = [];
  if (o.capture) { captures = await captureEvidence(results, rootDir, { allowPrivate: o.allowPrivate }); fs.mkdirSync(path.dirname(capFile), { recursive: true }); fs.writeFileSync(capFile, JSON.stringify(captures, null, 2)); }
  else captures = readJson(capFile) ?? [];
  const opt: BuildOptions = {
    results, rootDir, company: o.company, review: readJson(path.join(rootDir, 'review.json')) ?? undefined, captures,
    proposals: readJson(path.join(rootDir, 'propuestas-visuales.json')) ?? undefined, prev: prevRes ? { results: prevRes, rootDir: o.compareDir! } : null, now: o.now,
  };
  const report = buildCommercialReport(opt);
  const dir = path.join(rootDir, 'commercial');
  fs.rmSync(path.join(dir, 'evidencias'), { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'evidencias'), { recursive: true });
  for (const a of report.assets) { try { fs.copyFileSync(a.src, path.join(dir, a.dest)); } catch { /* captura ausente */ } }
  const draft = buildDraft(report, { exclusions: loadExclusions(o.exclusionsFile), sender: o.sender });
  const { assets: _assets, ...json } = report;
  const mode = o.mode ?? 'both';
  const files: string[] = [];
  const w = (name: string, txt: string) => { fs.writeFileSync(path.join(dir, name), txt); files.push(path.join(dir, name)); };
  if (mode === 'full' || mode === 'both') { w('informe-comercial.html', renderHtml(report)); w('informe-comercial.md', renderMarkdown(report)); w('informe-comercial.json', JSON.stringify(json, null, 2)); }
  if (mode === 'executive' || mode === 'both') { const ex = buildExecutive(report, loadContact(o.contactFile)); w('informe-ejecutivo.html', renderExecutiveHtml(ex)); w('informe-ejecutivo.md', renderExecutiveMarkdown(ex)); w('informe-ejecutivo.json', JSON.stringify(ex, null, 2)); }
  fs.writeFileSync(path.join(dir, 'plan-de-mejoras.md'), renderPlanMarkdown(report));
  fs.writeFileSync(path.join(dir, 'borrador-contacto.md'), draftMarkdown(draft, report));
  fs.writeFileSync(path.join(dir, 'borrador-contacto.json'), JSON.stringify(draft, null, 2));
  const pages = o.pdf ? await printPdfs(files.filter((f) => f.endsWith('.html')).map((f) => ({ html: path.resolve(f), pdf: path.resolve(f.replace(/\.html$/, '.pdf')) }))) : {};
  return { dir, report, files, pages };
}
