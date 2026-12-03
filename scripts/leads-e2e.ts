// Validación de extremo a extremo del Hito 4 con candidatos FICTICIOS y los fixtures locales (nunca terceros reales).
// Uso: node --disable-warning=ExperimentalWarning --import tsx scripts/leads-e2e.ts [carpeta-de-trabajo]
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from '../src/leads/db';
import { applyImport, previewImport } from '../src/leads/import';
import { authorize, generateReports, history, latestRun, preselect, rankAll, refresh, review } from '../src/leads/pipeline';
import { createBatch, progress, runBatch } from '../src/leads/queue';
import { addExclusion, listCompanies, mustGet, updateCompany } from '../src/leads/repo';
import { verifyCompany } from '../src/leads/verify';
import { serveFixture } from '../tests/helpers/server';

const work = process.argv[2] ?? path.join('reports', '_fx', 'leads-e2e');
fs.rmSync(work, { recursive: true, force: true }); fs.mkdirSync(work, { recursive: true });
const db = openDb(path.join(work, 'leads.db'));
const auditsDir = path.join(work, 'audits');
const log = (...a: unknown[]) => console.log(...a);

const servers = [
  { name: 'Tienda Luna (ficticia)', dir: 'tienda', port: 4101, sector: 'tienda online', city: 'Formosa', province: 'Formosa' },
  { name: 'Centro Médico Aurora (ficticio)', dir: 'salud', port: 4102, sector: 'clínica', city: 'Resistencia', province: 'Chaco' },
  { name: 'Parrilla El Fogón (ficticia)', dir: 'gastronomia', port: 4103, sector: 'restaurante', city: 'Posadas', province: 'Misiones' },
];
const fx = await Promise.all(servers.map((s) => serveFixture(path.join('fixtures', s.dir), undefined, s.port)));
const blocked = await serveFixture(path.join('fixtures', 'tienda'), (u) => (u === '/robots.txt' ? null : { status: 403, body: 'prohibido' }), 4104);

try {
  const rows: Record<string, unknown>[] = [
    ...servers.map((s) => ({ nombre: s.name, sector: s.sector, localidad: s.city, provincia: s.province, pais: 'Argentina', web: `http://127.0.0.1:${s.port}`, fuente: 'fixture local', email: s.dir === 'salud' ? 'info@aurora-ficticio.test' : '' })),
    { nombre: 'Sitio Bloqueado (ficticio)', sector: 'comercio', localidad: 'Formosa', provincia: 'Formosa', web: 'http://127.0.0.1:4104', fuente: 'fixture local' },
    { nombre: 'Sitio Caído (ficticio)', sector: 'comercio', localidad: 'Formosa', provincia: 'Formosa', web: 'http://127.0.0.1:9', fuente: 'fixture local' },
    { nombre: 'Panadería La Espiga (ficticia)', sector: 'comercio', localidad: 'Clorinda', provincia: 'Formosa', fuente: 'fixture local' },
    { nombre: 'Taller Excluido (ficticio)', sector: 'taller mecanico', localidad: 'Formosa', provincia: 'Formosa', web: 'http://127.0.0.1:4105', fuente: 'fixture local' },
  ];
  const prev = previewImport(db, rows, { allowPrivate: true });
  log('IMPORTACIÓN (vista previa):', JSON.stringify(prev.counts));
  applyImport(db, prev);
  const taller = listCompanies(db).find((c) => c.name.startsWith('Taller'))!;
  addExclusion(db, taller.id, 'pidió no ser contactado (ficticio)');
  log('Empresas:', listCompanies(db, { includeExcluded: true }).length, '(1 excluida)');

  // Etapa A: verificación por la cola (sin Lighthouse)
  const vb = createBatch(db, { stage: 'verify', companyIds: listCompanies(db, { includeExcluded: true }).map((c) => c.id) });
  log('Verificación: rechazadas', vb.refused.map((r) => r.reason));
  await runBatch(db, vb.batchId, { allowPrivate: true });
  for (const c of listCompanies(db)) log(`  ${c.name.padEnd(36)} ${c.verificationStatus.padEnd(18)} sugerida: ${c.suggestedClassification ?? '—'}`);

  // Etapa B: preselección
  log('\nPRESELECCIÓN:');
  for (const p of preselect(db)) log(`  ${p.company.name.padEnd(36)} ${String(p.ranking.score ?? '—').padStart(4)}  ${p.recommendation.padEnd(22)} ${p.reason.slice(0, 80)}`);
  const auth = authorize(db, preselect(db).filter((p) => p.recommendation === 'auditar').map((p) => p.company.id), 'rapida');
  log('Autorizadas:', auth.ok.map((c) => c.name), 'rechazadas:', auth.refused.length);

  // Etapa C: auditoría rápida en lote, con una pausa a mitad (cierre seguro) y reanudación
  const ab = createBatch(db, { stage: 'audit', companyIds: listCompanies(db).filter((c) => c.authorizedLevel).map((c) => c.id) });
  log(`\nLOTE DE AUDITORÍA ${ab.batchId}: ${ab.jobs.length} trabajos`);
  let started = 0;
  const t0 = Date.now();
  const r1 = await runBatch(db, ab.batchId, { allowPrivate: true, onProgress: (m) => { log('  ' + m); if (/rapida/.test(m)) started++; }, shouldStop: () => started >= 1 });
  log(`  → primera tanda: ${r1.stoppedBy}, ${r1.processed} trabajo(s). Estado:`, JSON.stringify(progress(db, ab.batchId).counts));
  const r2 = await runBatch(db, ab.batchId, { allowPrivate: true, onProgress: (m) => log('  ' + m) });
  log(`  → reanudado: ${r2.stoppedBy}. Total ${Math.round((Date.now() - t0) / 1000)} s. Estado:`, JSON.stringify(progress(db, ab.batchId).counts));
  for (const c of listCompanies(db).filter((x) => x.authorizedLevel)) { const h = history(db, c.id)[0]; log(`  ${c.name.padEnd(36)} ${h.status} ${Math.round((h.durationMs ?? 0) / 1000)}s ${h.requests} solic. ${h.findingsProven} comprobados · motor ${h.engineVersion}`); }

  // Rankings
  log('\nRANKING COMERCIAL (tras auditar):');
  for (const r of rankAll(db)) log(`  ${r.name.padEnd(36)} ${String(r.score ?? '—').padStart(4)}/100 conf ${String(r.confidence).padStart(3)} %   sev.técnica ${r.technical.index ?? '—'}`);
  const best = rankAll(db)[0];
  log('\nEXPLICACIÓN DEL PRIMERO:\n' + best.explain);

  // Etapa D y E
  const target = listCompanies(db).find((c) => c.name.startsWith('Tienda Luna'))!;
  const run = latestRun(db, target.id)!;
  log('\nREVISIÓN HUMANA de', target.name, '→ aprueba la primera oportunidad:', run.summary!.top[0]?.title);
  review(db, target.id, { approve: run.summary!.top.slice(0, 1).map((o) => o.id), classification: 'A', note: 'revisión de prueba (ficticia)' });
  const rep = await generateReports(db, [target.id], { mode: 'both', pdf: true });
  log('INFORMES (solo para la empresa elegida):');
  for (const d of rep.done) { for (const f of d.files.filter((x) => x.endsWith('.html'))) log('  ' + f); for (const [p, n] of Object.entries(d.pages)) log(`  PDF ${p} — ${n} páginas`); }
  const others = listCompanies(db).filter((c) => c.id !== target.id && latestRun(db, c.id));
  for (const c of others) log(`  ${c.name}: ${fs.existsSync(path.join(latestRun(db, c.id)!.outDir, 'commercial')) ? 'CON informes (inesperado)' : 'sin informes (correcto: no fue elegida)'}`);
  log('\nHistorial de', target.name); for (const h of history(db, target.id)) log(`  ${h.id} ${h.level} ${h.status} informes: ${h.reports.length}`);
  void mustGet; void updateCompany; void refresh; void verifyCompany;
} finally { await Promise.all([...fx, blocked].map((s) => s.close())); }
