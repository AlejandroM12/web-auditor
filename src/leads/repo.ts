import fs from 'node:fs';
import { logEvent, now, tx, type Db } from './db';
import { cityKey, companyId, nameKey, normDomain, similarNames } from './normalize';

export type ServiceState = 'comprobada' | 'potencial' | 'pendiente';
export interface Need { serviceId: string; state: ServiceState; reason: string; evidence: string[]; product?: boolean }

export interface Company {
  id: string; name: string; sector: string | null; sectorRaw: string | null; city: string | null; province: string | null; country: string | null;
  website: string | null; domain: string | null; socials: Record<string, string>; source: string | null; publicData: Record<string, any>;
  addedAt: string; updatedAt: string; verificationStatus: string; classification: string; suggestedClassification: string | null;
  notes: string | null; potentialServices: Need[]; contactStatus: string; priorityOverride: number | null; authorizedLevel: string | null;
  selectedForReport: boolean; excluded: boolean; exclusionReason: string | null;
}

export interface NewCompany {
  name: string; sector?: string | null; sectorRaw?: string | null; city?: string | null; province?: string | null; country?: string | null;
  website?: string | null; domain?: string | null; socials?: Record<string, string>; source?: string | null; publicData?: Record<string, any>; notes?: string | null;
}

const j = (s: unknown, fallback: any) => { try { return JSON.parse(String(s)); } catch { return fallback; } };
export function rowToCompany(r: any): Company {
  return {
    id: r.id, name: r.name, sector: r.sector, sectorRaw: r.sector_raw, city: r.city, province: r.province, country: r.country, website: r.website, domain: r.domain,
    socials: j(r.socials, {}), source: r.source, publicData: j(r.public_data, {}), addedAt: r.added_at, updatedAt: r.updated_at,
    verificationStatus: r.verification_status, classification: r.classification, suggestedClassification: r.suggested_classification, notes: r.notes,
    potentialServices: j(r.potential_services, []), contactStatus: r.contact_status, priorityOverride: r.priority_override, authorizedLevel: r.authorized_level,
    selectedForReport: !!r.selected_for_report, excluded: !!r.excluded, exclusionReason: r.exclusion_reason,
  };
}

export function getCompany(db: Db, ref: string): Company | null {
  let r = db.prepare('SELECT * FROM companies WHERE id = ?').get(ref);
  if (!r) { const d = normDomain(ref, true); if (d && 'domain' in d) r = db.prepare('SELECT * FROM companies WHERE domain = ?').get(d.domain); }
  if (!r) { const rows = db.prepare('SELECT * FROM companies WHERE name_key = ?').all(nameKey(ref)); if (rows.length === 1) r = rows[0]; }
  return r ? rowToCompany(r) : null;
}
export function mustGet(db: Db, ref: string): Company {
  const c = getCompany(db, ref);
  if (!c) throw new Error(`No existe la empresa «${ref}» (usar el id, el dominio o el nombre exacto si es único)`);
  return c;
}

export function listCompanies(db: Db, f: { sector?: string; province?: string; verification?: string; classification?: string; includeExcluded?: boolean } = {}): Company[] {
  const where: string[] = [], args: string[] = [];
  if (f.sector) { where.push('sector = ?'); args.push(f.sector); }
  if (f.province) { where.push('province = ?'); args.push(f.province); }
  if (f.verification) { where.push('verification_status = ?'); args.push(f.verification); }
  if (f.classification) { where.push('classification = ?'); args.push(f.classification); }
  if (!f.includeExcluded) where.push('excluded = 0');
  return db.prepare(`SELECT * FROM companies ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY added_at, id`).all(...args).map(rowToCompany);
}

export function insertCompany(db: Db, n: NewCompany): Company {
  const base = companyId(n.domain ?? null, n.name, n.city);
  // dos empresas distintas con el mismo nombre y localidad (posible duplicado aceptado) reciben ids distintos y estables
  let id = base;
  for (let k = 2; db.prepare('SELECT 1 FROM companies WHERE id = ?').get(id); k++) id = `${base}-${k}`;
  const t = now();
  db.prepare(`INSERT INTO companies (id, name, name_key, sector, sector_raw, city, city_key, province, country, website, domain, socials, source, public_data, added_at, updated_at, notes)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, n.name, nameKey(n.name), n.sector ?? null, n.sectorRaw ?? null, n.city ?? null, cityKey(n.city), n.province ?? null, n.country ?? null,
    n.website ?? null, n.domain ?? null, JSON.stringify(n.socials ?? {}), n.source ?? null, JSON.stringify(n.publicData ?? {}), t, t, n.notes ?? null);
  logEvent(db, 'info', `Empresa incorporada: ${n.name}${n.domain ? ` (${n.domain})` : ' (sin sitio web)'}`, id);
  return mustGet(db, id);
}

const PATCHABLE: Record<string, string> = {
  name: 'name', sector: 'sector', sectorRaw: 'sector_raw', city: 'city', province: 'province', country: 'country', website: 'website', domain: 'domain', source: 'source', notes: 'notes',
  verificationStatus: 'verification_status', classification: 'classification', suggestedClassification: 'suggested_classification', contactStatus: 'contact_status',
  priorityOverride: 'priority_override', authorizedLevel: 'authorized_level',
};
export function updateCompany(db: Db, id: string, patch: Partial<Company>): Company {
  const sets: string[] = [], args: any[] = [];
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'socials' || k === 'publicData' || k === 'potentialServices') { sets.push(`${k === 'socials' ? 'socials' : k === 'publicData' ? 'public_data' : 'potential_services'} = ?`); args.push(JSON.stringify(v)); continue; }
    if (k === 'selectedForReport' || k === 'excluded') { sets.push(`${k === 'excluded' ? 'excluded' : 'selected_for_report'} = ?`); args.push(v ? 1 : 0); continue; }
    if (k === 'exclusionReason') { sets.push('exclusion_reason = ?'); args.push(v ?? null); continue; }
    const col = PATCHABLE[k];
    if (!col) throw new Error(`Campo no modificable: ${k}`);
    sets.push(`${col} = ?`); args.push(v ?? null);
    if (k === 'name') { sets.push('name_key = ?'); args.push(nameKey(String(v))); }
    if (k === 'city') { sets.push('city_key = ?'); args.push(cityKey(v as string)); }
  }
  if (!sets.length) return mustGet(db, id);
  db.prepare(`UPDATE companies SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).run(...args, now(), id);
  return mustGet(db, id);
}

export const findByDomain = (db: Db, domain: string): Company | null => { const r = db.prepare('SELECT * FROM companies WHERE domain = ?').get(domain); return r ? rowToCompany(r) : null; };

/** Posibles duplicados por nombre y localidad (revisión manual): nombre parecido y misma localidad (o localidad faltante en alguno). */
export function findPossibleDups(db: Db, name: string, city: string | null | undefined, excludeId?: string): Company[] {
  const nk = nameKey(name), ck = cityKey(city);
  return db.prepare('SELECT * FROM companies').all().map(rowToCompany).filter((c) => c.id !== excludeId && similarNames(nk, nameKey(c.name))
    && (!ck || !c.city || cityKey(c.city) === ck));
}

export function flagPossible(db: Db, a: string, b: string, reason: string) {
  const [x, y] = [a, b].sort();
  db.prepare("INSERT OR IGNORE INTO dup_flags (a, b, status, reason, at) VALUES (?, ?, 'pendiente', ?, ?)").run(x, y, reason, now());
}
export const listFlags = (db: Db, status = 'pendiente') => db.prepare('SELECT * FROM dup_flags WHERE status = ? ORDER BY at').all(status) as { a: string; b: string; status: string; reason: string; at: string }[];
export function resolveFlag(db: Db, a: string, b: string, how: 'distintas' | 'fusionadas') {
  const [x, y] = [a, b].sort();
  db.prepare('UPDATE dup_flags SET status = ? WHERE a = ? AND b = ?').run(how, x, y);
}

/** Fusiona `drop` dentro de `keep`: completa solo campos vacíos y reasigna historial, verificaciones y trabajos. */
export function mergeCompanies(db: Db, keepId: string, dropId: string) {
  tx(db, () => {
    const k = mustGet(db, keepId), d = mustGet(db, dropId);
    const patch: Partial<Company> = {};
    for (const f of ['sector', 'sectorRaw', 'city', 'province', 'country', 'source', 'notes'] as const) if (!k[f] && d[f]) (patch as any)[f] = d[f];
    patch.socials = { ...d.socials, ...k.socials };
    patch.publicData = { ...d.publicData, ...k.publicData };
    if (!k.domain && d.domain) { db.prepare('UPDATE companies SET domain = NULL, website = NULL WHERE id = ?').run(d.id); patch.domain = d.domain; patch.website = d.website; }
    for (const t of ['verifications', 'audit_runs', 'jobs']) db.prepare(`UPDATE ${t} SET company_id = ? WHERE company_id = ?`).run(k.id, d.id);
    db.prepare('DELETE FROM dup_flags WHERE a = ? OR b = ?').run(d.id, d.id);
    db.prepare('DELETE FROM companies WHERE id = ?').run(d.id);
    updateCompany(db, k.id, patch);
    logEvent(db, 'info', `Empresa fusionada: ${d.name} → ${k.name}`, k.id);
  });
}

/** Exclusiones: tabla local + data/exclusiones.json (la misma lista que usa el borrador de contacto). */
export function isExcludedDomain(db: Db, domain: string | null | undefined, file = 'data/exclusiones.json'): { excluded: boolean; reason?: string } {
  if (!domain) return { excluded: false };
  const r = db.prepare('SELECT reason FROM exclusions WHERE ? = domain OR ? LIKE \'%.\' || domain').get(domain, domain) as { reason?: string } | undefined;
  if (r) return { excluded: true, reason: r.reason ?? 'exclusión registrada' };
  try {
    const list = JSON.parse(fs.readFileSync(file, 'utf8')) as { domain: string; motivo?: string }[];
    const m = list.find((e) => domain === e.domain.replace(/^www\./, '') || domain.endsWith('.' + e.domain));
    if (m) return { excluded: true, reason: m.motivo ?? 'exclusión en data/exclusiones.json' };
  } catch { /* sin archivo */ }
  return { excluded: false };
}
export function isExcluded(db: Db, c: Company, file?: string) {
  if (c.excluded) return { excluded: true, reason: c.exclusionReason ?? 'empresa excluida' };
  return isExcludedDomain(db, c.domain, file);
}
export function addExclusion(db: Db, domainOrId: string, reason: string) {
  const c = getCompany(db, domainOrId);
  const dom = c?.domain ?? (normDomain(domainOrId, true) as any)?.domain;
  if (!dom && !c) throw new Error(`No se pudo interpretar «${domainOrId}» como dominio ni como empresa`);
  tx(db, () => {
    if (dom) db.prepare('INSERT OR REPLACE INTO exclusions (domain, reason, added_at) VALUES (?, ?, ?)').run(dom, reason, now());
    if (c) updateCompany(db, c.id, { excluded: true, exclusionReason: reason });
    else db.prepare('UPDATE companies SET excluded = 1, exclusion_reason = ? WHERE domain = ?').run(reason, dom);
    logEvent(db, 'info', `Exclusión: ${dom ?? c?.name} — ${reason}`, c?.id);
  });
}
export function removeExclusion(db: Db, domain: string) {
  const d = normDomain(domain, true);
  if (!d || !('domain' in d)) throw new Error('Dominio inválido');
  db.prepare('DELETE FROM exclusions WHERE domain = ?').run(d.domain);
  db.prepare('UPDATE companies SET excluded = 0, exclusion_reason = NULL WHERE domain = ?').run(d.domain);
}
