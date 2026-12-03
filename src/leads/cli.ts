import fs from 'node:fs';
import { logEvent, openDb, type Db } from './db';
import { exportCompanies } from './export';
import { applyImport, mapRow, previewImport, readRows, type ImportPreview } from './import';
import { CLASSES, authorize, generateReports, history, preselect, rankAll, refresh, review, revoke } from './pipeline';
import { sortRankings } from './ranking';
import { addExclusion, getCompany, insertCompany, listCompanies, listFlags, mergeCompanies, mustGet, removeExclusion, resolveFlag, updateCompany } from './repo';
import { createBatch, cancelBatch, pauseBatch, progress, resumeBatch, retryBatch, runBatch } from './queue';
import { loadServices } from './services';

const [cmd, ...rest] = process.argv.slice(2);
const pos: string[] = [], f: Record<string, string> = {};
for (let i = 0; i < rest.length; i++) {
  if (!rest[i].startsWith('--')) { pos.push(rest[i]); continue; }
  const k = rest[i].slice(2), n = rest[i + 1];
  if (n === undefined || n.startsWith('--')) f[k] = 'true'; else { f[k] = n; i++; }
}
const multi = (k: string) => (f[k] ? f[k].split(',').map((s) => s.trim()).filter(Boolean) : []);
const allowPrivate = f['allow-private-hosts'] === 'true' || process.env.ATAJOLAB_ALLOW_PRIVATE === '1';
const pad = (s: unknown, n: number) => String(s ?? '').slice(0, n).padEnd(n);

function table(rows: unknown[][], head: string[], widths: number[]) {
  console.log(head.map((h, i) => pad(h, widths[i])).join(' '));
  for (const r of rows) console.log(r.map((c, i) => pad(c, widths[i])).join(' '));
}

function printPreview(p: ImportPreview) {
  console.log(`Vista previa (no se guardó nada): ${p.total} filas → ${p.counts.nuevo} nuevas, ${p.counts['duplicado-dominio']} duplicadas por dominio, ${p.counts['posible-duplicado']} posibles duplicados, ${p.counts['duplicado-en-archivo']} repetidas en el archivo, ${p.counts.invalido} inválidas`);
  for (const it of p.items) {
    const name = it.company?.name ?? '(sin nombre)';
    const extra = it.company ? ` ${it.company.domain ?? 'sin sitio web'}${it.company.city ? ' · ' + it.company.city : ''}` : '';
    console.log(`  fila ${String(it.line).padStart(3)} ${pad(it.status, 20)} ${name}${extra}`);
    for (const e of it.errors) console.log(`      ✖ ${e}`);
    for (const w of it.warnings) console.log(`      ! ${w}`);
    for (const m of it.matches) console.log(`      ≈ ${m.name} (${m.id}) — ${m.reason}`);
  }
}

function refs(db: Db): string[] {
  if (pos.length) return pos;
  if (f.authorized) return listCompanies(db).filter((c) => c.authorizedLevel).map((c) => c.id);
  if (f.pending) return listCompanies(db).filter((c) => c.verificationStatus === 'sin-verificar').map((c) => c.id);
  if (f.ids) return multi('ids');
  return [];
}

async function main() {
  if (!cmd || cmd === 'help') {
    console.log(`Uso: pnpm leads <comando>
  Registro:   add | import <archivo> [--confirm] | export | list | show <ref> | dups | resolve <a> <b> | exclude <ref> | unexclude <dominio> | services
  Etapas:     verify <ref...>|--pending   → preselect → authorize <ref...>|--recommended [--level]   → batch create --stage audit --authorized
              batch run <id> | status <id> | pause | resume | cancel | retry | batches        → review <ref> → reports <ref...>
  Ranking:    rank [--explain <ref>] | prioritize <ref> <0-100|clear> | history <ref> | events
  <ref> = id, dominio o nombre exacto. Opción global: --allow-private-hosts (solo fixtures locales).`);
    return;
  }
  const db = openDb();
  switch (cmd) {
    case 'add': {
      if (!f.name) throw new Error('Falta --name');
      const p = mapRow({ nombre: f.name, sector: f.sector, localidad: f.city, provincia: f.province, pais: f.country, web: f.website, instagram: f.instagram, facebook: f.facebook, linkedin: f.linkedin, email: f.email, telefono: f.phone, whatsapp: f.whatsapp, fuente: f.source ?? 'alta manual', observaciones: f.notes }, 1, { allowPrivate });
      if (!p.company) throw new Error(p.errors.join('; '));
      const prev = previewImport(db, [{ nombre: f.name, sector: f.sector, localidad: f.city, provincia: f.province, pais: f.country, web: f.website, instagram: f.instagram, facebook: f.facebook, linkedin: f.linkedin, email: f.email, telefono: f.phone, whatsapp: f.whatsapp, fuente: f.source ?? 'alta manual', observaciones: f.notes }], { allowPrivate });
      const it = prev.items[0];
      if (it.status === 'duplicado-dominio') throw new Error(`Ya existe una empresa con ese dominio: ${it.matches[0].name} (${it.matches[0].id})`);
      if (it.status === 'posible-duplicado' && f['accept-possible'] !== 'true') { console.log('Posible duplicado (revisar):'); for (const m of it.matches) console.log(`  ≈ ${m.name} (${m.id}) — ${m.reason}`); throw new Error('No se agregó. Si es otra empresa, repetir con --accept-possible'); }
      const r = applyImport(db, prev, { acceptPossible: true });
      for (const w of p.warnings) console.log('! ' + w);
      console.log(`Agregada: ${r.inserted[0].name} → ${r.inserted[0].id}${r.inserted[0].domain ? '' : ' (sin sitio web)'}`);
      return;
    }
    case 'import': {
      const file = pos[0]; if (!file) throw new Error('Falta el archivo (.csv o .json)');
      const prev = previewImport(db, readRows(file), { allowPrivate, defaultSource: f.source ?? `importación ${file}` });
      printPreview(prev);
      if (f.confirm !== 'true') { console.log('\nNo se importó nada. Revisar y repetir con --confirm (opciones: --merge, --accept-possible).'); return; }
      const r = applyImport(db, prev, { merge: f.merge === 'true', acceptPossible: f['accept-possible'] === 'true' });
      console.log(`\nImportadas: ${r.inserted.length}. Completadas: ${r.merged.length}. Omitidas: ${r.skipped.length}.`);
      for (const s of r.skipped) console.log(`  omitida fila ${s.line}: ${s.reason}`);
      for (const fl of r.flagged) console.log(`  a revisar (posible duplicado): ${fl.id} ≈ ${fl.with.join(', ')}  → pnpm leads dups`);
      return;
    }
    case 'export': {
      const out = exportCompanies(db, { format: (f.format ?? 'json') as 'json' | 'csv', withResults: f['with-results'] === 'true', includeExcluded: f['include-excluded'] === 'true' });
      if (f.out) { fs.writeFileSync(f.out, out); console.log(`Exportado en ${f.out}`); } else process.stdout.write(out);
      return;
    }
    case 'list': {
      const l = listCompanies(db, { sector: f.sector, province: f.province, verification: f.status, classification: f.class, includeExcluded: f['include-excluded'] === 'true' });
      table(l.map((c) => [c.id, c.name, c.sector, c.city, c.domain ?? '(sin sitio)', c.verificationStatus, c.classification, c.contactStatus]), ['id', 'nombre', 'sector', 'localidad', 'dominio', 'verificación', 'clasif.', 'contacto'], [14, 28, 22, 14, 26, 16, 10, 14]);
      console.log(`${l.length} empresas`);
      return;
    }
    case 'show': {
      const c = mustGet(db, pos[0]); const { ranking, needs, summary } = refresh(db, c);
      console.log(JSON.stringify({ ...c, potentialServices: undefined }, null, 2));
      console.log('\nNecesidades / servicios:'); for (const n of needs) console.log(`  - ${n.serviceId} [${n.state}${n.product ? ', producto' : ''}] ${n.reason}`);
      console.log('\n' + ranking.explain);
      if (summary) { console.log('\nOportunidades (para revisar con «leads review --approve/--discard <id>»):'); for (const o of summary.all) console.log(`  ${o.id}  [${o.priority}/${o.kind}] ${o.title}  (${o.via})`); }
      return;
    }
    case 'dups': {
      const fl = listFlags(db); if (!fl.length) { console.log('Sin posibles duplicados pendientes.'); return; }
      for (const x of fl) console.log(`${getCompany(db, x.a)?.name} (${x.a})  ≈  ${getCompany(db, x.b)?.name} (${x.b})  — ${x.reason}`);
      console.log('\nResolver: pnpm leads resolve <a> <b> --distinct   |   pnpm leads resolve <a> <b> --merge-into <idAConservar>');
      return;
    }
    case 'resolve': {
      const [a, b] = [mustGet(db, pos[0]), mustGet(db, pos[1])];
      if (f.distinct === 'true') { resolveFlag(db, a.id, b.id, 'distintas'); console.log('Marcadas como empresas distintas.'); }
      else if (f['merge-into']) { const keep = mustGet(db, f['merge-into']); const drop = keep.id === a.id ? b : a; mergeCompanies(db, keep.id, drop.id); console.log(`Fusionadas: ${drop.name} → ${keep.name}`); }
      else throw new Error('Indicar --distinct o --merge-into <id>');
      return;
    }
    case 'exclude': addExclusion(db, pos[0], f.reason ?? 'sin motivo informado'); console.log('Excluida: no se audita ni se genera material.'); return;
    case 'unexclude': removeExclusion(db, pos[0]); console.log('Exclusión quitada.'); return;
    case 'services': for (const s of loadServices().servicios) console.log(`${pad(s.id, 22)} ${pad(s.tipo, 9)} ${s.nombre} — ${s.descripcion}`); return;
    case 'verify': {
      const ids = refs(db); if (!ids.length) throw new Error('Indicar empresas o --pending');
      const b = createBatch(db, { stage: 'verify', companyIds: ids, name: 'verificación' });
      for (const r of b.refused) console.log(`  rechazada ${r.id}: ${r.reason}`);
      await runBatch(db, b.batchId, { allowPrivate, onProgress: (m) => console.log('  ' + m) });
      for (const j of progress(db, b.batchId).jobs) { const c = mustGet(db, j.companyId); console.log(`${pad(c.name, 30)} ${pad(c.verificationStatus, 18)} sugerida: ${c.suggestedClassification ?? '—'}`); }
      return;
    }
    case 'preselect': {
      const rows = preselect(db, refs(db));
      table(rows.map((r) => [r.company.id, r.company.name, r.ranking.score ?? '—', r.ranking.confidence + '%', r.recommendation, r.reason.slice(0, 70)]), ['id', 'nombre', 'puntaje', 'conf.', 'recomendación', 'motivo'], [14, 26, 8, 6, 22, 70]);
      return;
    }
    case 'authorize': {
      const ids = f.recommended ? preselect(db).filter((r) => r.recommendation === 'auditar').map((r) => r.company.id) : refs(db);
      const r = authorize(db, ids, f.level ?? 'rapida');
      for (const c of r.ok) console.log(`Autorizada ${f.level ?? 'rapida'}: ${c.name}`);
      for (const x of r.refused) console.log(`Rechazada ${x.id}: ${x.reason}`);
      return;
    }
    case 'revoke': revoke(db, pos[0]); console.log('Autorización retirada.'); return;
    case 'batch': {
      const [sub, id] = [pos[0], pos[1]];
      if (sub === 'create') {
        const stage = (f.stage ?? 'audit') as 'verify' | 'audit'; const ids = f.authorized ? listCompanies(db).filter((c) => c.authorizedLevel).map((c) => c.id) : multi('ids');
        if (!ids.length) throw new Error('Indicar --authorized o --ids a,b,c');
        const b = createBatch(db, { stage, companyIds: ids, level: f.level, name: f.name });
        console.log(`Lote ${b.batchId}: ${b.jobs.length} trabajos`); for (const r of b.refused) console.log(`  rechazada ${r.id}: ${r.reason}`);
        return;
      }
      if (sub === 'run') {
        let stop = false;
        process.on('SIGINT', () => { if (stop) process.exit(130); stop = true; console.log('\nInterrupción pedida: se termina la fase en curso y el trabajo queda pendiente (se reanuda con «batch run»). Ctrl+C otra vez para forzar.'); });
        const r = await runBatch(db, id, { allowPrivate, maxJobs: f['max-jobs'] ? Number(f['max-jobs']) : undefined, maxMinutes: f['max-minutes'] ? Number(f['max-minutes']) : undefined, betweenJobsMs: f.cooldown ? Number(f.cooldown) : 0,
          domainCooldownMs: f['domain-cooldown'] ? Number(f['domain-cooldown']) : 0, shouldStop: () => stop, onProgress: (m) => console.log(m) });
        console.log(`Procesados: ${r.processed} — detenido por: ${r.stoppedBy}`);
        return;
      }
      if (sub === 'status') { const p = progress(db, id); console.log(`${p.batchId}: ${p.status} — ${p.finished}/${p.total} (${Object.entries(p.counts).map(([k, v]) => `${k} ${v}`).join(', ')})`); for (const j of p.jobs) console.log(`  ${pad(j.company, 28)} ${pad(j.stage + (j.level ? ' ' + j.level : ''), 16)} ${pad(j.status, 11)} intentos ${j.attempts}/${j.maxAttempts} ${j.note ?? ''}${j.error ? ' ERROR: ' + j.error : ''}`); return; }
      if (sub === 'pause') { pauseBatch(db, id); console.log('Lote en pausa: el trabajo en curso termina y no se inician otros.'); return; }
      if (sub === 'resume') { resumeBatch(db, id); console.log('Lote reanudable: ejecutar «batch run».'); return; }
      if (sub === 'cancel') { cancelBatch(db, id); console.log('Cancelación pedida: la fase en curso termina y los pendientes se cancelan.'); return; }
      if (sub === 'retry') { retryBatch(db, id, f.all === 'true' ? ['fallido', 'parcial', 'bloqueado', 'cancelado'] : ['fallido']); console.log('Trabajos reencolados.'); return; }
      throw new Error('batch create|run|status|pause|resume|cancel|retry');
    }
    case 'batches': for (const b of db.prepare('SELECT * FROM batches ORDER BY created_at DESC LIMIT 20').all() as any[]) console.log(`${pad(b.id, 26)} ${pad(b.stage, 7)} ${pad(b.status, 11)} ${b.name ?? ''}`); return;
    case 'review': {
      const priority = f.priority === 'clear' ? 'clear' : f.priority != null ? Number(f.priority) : undefined;
      const r = review(db, pos[0], { approve: multi('approve'), discard: multi('discard'), note: f.note, classification: f.classification, priority, contactStatus: f['contact-status'] });
      console.log(`Revisión guardada para ${r.company.name} (clasificación ${r.company.classification}${r.company.priorityOverride != null ? `, prioridad manual ${r.company.priorityOverride}` : ''}). Clasificaciones válidas: ${CLASSES.join(', ')}`);
      return;
    }
    case 'prioritize': { const v = pos[1] === 'clear' ? null : Number(pos[1]); if (v != null && (Number.isNaN(v) || v < 0 || v > 100)) throw new Error('La prioridad va de 0 a 100 o «clear»'); updateCompany(db, mustGet(db, pos[0]).id, { priorityOverride: v }); console.log(v == null ? 'Prioridad manual quitada.' : `Prioridad manual: ${v}`); return; }
    case 'rank': {
      if (f.explain) { console.log(refresh(db, mustGet(db, f.explain)).ranking.explain); return; }
      const rs = f.sector || f.province ? rankAll(db, { sector: f.sector, province: f.province }) : rankAll(db);
      table(sortRankings(rs).map((r, i) => [i + 1, r.name, r.score ?? '—', r.confidence + '%', r.source, r.technical.index ?? '—', r.pending.length]), ['#', 'empresa', 'puntaje', 'conf.', 'origen', 'sev.téc.', 'pendientes'], [4, 30, 8, 6, 10, 9, 10]);
      console.log('Las empresas con confianza < 50 % (datos insuficientes) van al final: su puntaje es orientativo.');
      console.log('Detalle: pnpm leads rank --explain <ref>   (la severidad técnica es informativa y NO entra en el puntaje)');
      return;
    }
    case 'history': { const h = history(db, mustGet(db, pos[0]).id); table(h.map((r) => [r.id, r.level, r.status, r.startedAt.slice(0, 16), r.durationMs != null ? Math.round(r.durationMs / 1000) + 's' : '—', r.requests ?? '—', r.findingsProven ?? '—', r.engineVersion, r.reviewed ? 'sí' : 'no']), ['corrida', 'nivel', 'estado', 'inicio', 'dur.', 'solic.', 'compr.', 'motor', 'revisada'], [30, 11, 12, 17, 7, 7, 7, 7, 8]); for (const r of h) console.log(`  ${r.id}: ${r.outDir}${r.reports.length ? '  informes: ' + r.reports.length : ''}`); return; }
    case 'reports': {
      const r = await generateReports(db, pos, { mode: (f.mode ?? 'both') as 'executive' | 'full' | 'both', pdf: f.pdf === 'true', capture: f['no-capture'] !== 'true' && f.capture === 'true', allowUnreviewed: f['allow-unreviewed'] === 'true', allowPrivate });
      for (const d of r.done) { console.log(`${d.company.name}:`); for (const x of d.files.filter((y) => y.endsWith('.html'))) console.log('  ' + x); for (const [p, n] of Object.entries(d.pages)) console.log(`  PDF ${p} — ${n} páginas`); }
      for (const x of r.refused) console.log(`Rechazada ${x.id}: ${x.reason}`);
      return;
    }
    case 'events': for (const e of (db.prepare('SELECT * FROM events ORDER BY id DESC LIMIT ?').all(Number(f.limit ?? 30)) as any[]).reverse()) console.log(`${e.at.slice(0, 19)} ${pad(e.level, 5)} ${e.company_id ?? ''} ${e.message}`); return;
    default: throw new Error(`Comando desconocido «${cmd}». Ver: pnpm leads help`);
  }
}
main().catch((e) => { console.error('Error: ' + (e.message ?? e)); process.exit(1); });
void logEvent; void insertCompany;
