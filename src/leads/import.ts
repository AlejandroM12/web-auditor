import fs from 'node:fs';
import { logEvent, tx, type Db } from './db';
import { clean, normCountry, normDomain, normProvince, normSector, normSocial, nameKey, cityKey, similarNames } from './normalize';
import { findByDomain, findPossibleDups, flagPossible, insertCompany, updateCompany, type Company, type NewCompany } from './repo';

/** Lector CSV propio (sin dependencias): comillas, comillas escapadas, saltos de línea dentro de campos, BOM y delimitador , ; o tabulación. */
export function parseCsv(text: string): Record<string, string>[] {
  const src = text.replace(/^﻿/, '');
  const first = src.split(/\r?\n/, 1)[0] ?? '';
  const delim = [';', '\t', ','].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [], cur = '', q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) { if (ch === '"') { if (src[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === delim) { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && src[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some((c) => c.trim() !== '')) rows.push(row); row = []; }
    else cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); if (row.some((c) => c.trim() !== '')) rows.push(row); }
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

export function readRows(file: string): Record<string, unknown>[] {
  const text = fs.readFileSync(file, 'utf8');
  if (/\.json$/i.test(file)) {
    const j = JSON.parse(text);
    const arr = Array.isArray(j) ? j : Array.isArray(j?.empresas) ? j.empresas : Array.isArray(j?.companies) ? j.companies : null;
    if (!arr) throw new Error('El JSON debe ser un arreglo de empresas (o un objeto con «empresas»)');
    return arr;
  }
  return parseCsv(text);
}

const ALIAS: Record<string, string[]> = {
  name: ['nombre', 'nombre comercial', 'empresa', 'razon social', 'name', 'company'],
  sector: ['sector', 'rubro', 'industria', 'industry'],
  city: ['localidad', 'ciudad', 'city', 'town'],
  province: ['provincia', 'province', 'state'],
  country: ['pais', 'country'],
  website: ['web', 'sitio', 'sitio web', 'website', 'url', 'dominio', 'domain', 'pagina web'],
  source: ['fuente', 'source', 'origen'],
  notes: ['observaciones', 'notas', 'notes', 'comentarios'],
  siteConfidence: ['confianza sitio'], siteEvidence: ['evidencia sitio'],
  email: ['email', 'correo', 'mail', 'e-mail'], phone: ['telefono', 'tel', 'phone', 'celular'], whatsapp: ['whatsapp', 'wa'], address: ['direccion', 'domicilio', 'address'],
  instagram: ['instagram', 'ig'], facebook: ['facebook', 'fb'], linkedin: ['linkedin'], tiktok: ['tiktok'], youtube: ['youtube'], x: ['x', 'twitter'],
};
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
function pick(raw: Record<string, unknown>, field: string): unknown {
  const keys = Object.keys(raw);
  for (const a of [field === 'name' ? 'name' : field, ...ALIAS[field]]) { const k = keys.find((x) => norm(x) === norm(a)); if (k !== undefined && clean(raw[k]) !== '') return raw[k]; }
  // JSON con estructura anidada
  const nested = (raw as any).socials ?? (raw as any).redes;
  if (nested && typeof nested === 'object' && field in nested) return nested[field];
  return undefined;
}

export interface ParsedRow { line: number; company?: NewCompany; errors: string[]; warnings: string[] }
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Valida y normaliza una fila. Solo el nombre es obligatorio: una empresa sin sitio web es un registro válido. */
export function mapRow(raw: Record<string, unknown>, line: number, opt: { allowPrivate?: boolean; defaultSource?: string } = {}): ParsedRow {
  const errors: string[] = [], warnings: string[] = [];
  const name = clean(pick(raw, 'name'));
  if (!name) errors.push('falta el nombre de la empresa');
  const w = normDomain(pick(raw, 'website'), opt.allowPrivate);
  let domain: string | null = null, website: string | null = null;
  if (w && 'error' in w) errors.push(w.error); else if (w) { domain = w.domain; website = w.website; }
  const sec = normSector(pick(raw, 'sector'));
  if (sec?.sector === 'otro') warnings.push(`sector no reconocido («${sec.raw}»): se guarda como «otro»`);
  const socials: Record<string, string> = {};
  for (const k of ['instagram', 'facebook', 'linkedin', 'tiktok', 'youtube', 'x']) {
    const s = normSocial(k, pick(raw, k));
    if (s && 'error' in s) warnings.push(s.error); else if (s) socials[k] = s.url;
  }
  const contact: Record<string, string> = {};
  const email = clean(pick(raw, 'email')); if (email) { if (EMAIL.test(email)) contact.email = email.toLowerCase(); else warnings.push(`correo inválido ignorado: ${email}`); }
  const phone = clean(pick(raw, 'phone')); if (phone) { const d = phone.replace(/[^\d+]/g, ''); if (d.replace(/\D/g, '').length >= 6) contact.phone = phone; else warnings.push(`teléfono inválido ignorado: ${phone}`); }
  const wa = clean(pick(raw, 'whatsapp')); if (wa) { const d = wa.replace(/[^\d+]/g, ''); if (d.replace(/\D/g, '').length >= 8) contact.whatsapp = d; else warnings.push(`whatsapp inválido ignorado: ${wa}`); }
  const addr = clean(pick(raw, 'address')); if (addr) contact.address = addr;
  const province = normProvince(pick(raw, 'province')), country = normCountry(pick(raw, 'country')), city = clean(pick(raw, 'city')) || null;
  if (!errors.length) {
    return { line, errors, warnings, company: {
      name, sector: sec?.sector ?? null, sectorRaw: sec?.raw ?? null, city, province, country, website, domain, socials, source: clean(pick(raw, 'source')) || opt.defaultSource || null,
      publicData: { ...(Object.keys(contact).length ? { contact } : {}), ...(['confirmado', 'plausible', 'dudoso'].includes(clean(pick(raw, 'siteConfidence'))) ? { siteConfidence: clean(pick(raw, 'siteConfidence')), siteEvidence: clean(pick(raw, 'siteEvidence')) } : {}) }, notes: clean(pick(raw, 'notes')) || null } };
  }
  return { line, errors, warnings };
}

export type PreviewStatus = 'nuevo' | 'duplicado-dominio' | 'posible-duplicado' | 'duplicado-en-archivo' | 'invalido';
export interface PreviewItem { line: number; status: PreviewStatus; company?: NewCompany; errors: string[]; warnings: string[]; matches: { id: string; name: string; reason: string }[] }
export interface ImportPreview { items: PreviewItem[]; counts: Record<PreviewStatus, number>; total: number }

/** Vista previa SIN escribir: clasifica cada fila (nuevo, duplicado por dominio, posible duplicado por nombre y localidad, inválido). */
export function previewImport(db: Db, rows: Record<string, unknown>[], opt: { allowPrivate?: boolean; defaultSource?: string } = {}): ImportPreview {
  const items: PreviewItem[] = [];
  const seenDomain = new Map<string, number>(), seenName: { nk: string; ck: string; line: number }[] = [];
  rows.forEach((raw, i) => {
    const p = mapRow(raw, i + 2, opt);
    if (!p.company) { items.push({ line: p.line, status: 'invalido', errors: p.errors, warnings: p.warnings, matches: [] }); return; }
    const c = p.company;
    if (c.domain) {
      const ex = findByDomain(db, c.domain);
      if (ex) { items.push({ line: p.line, status: 'duplicado-dominio', company: c, errors: [], warnings: p.warnings, matches: [{ id: ex.id, name: ex.name, reason: `mismo dominio (${c.domain})` }] }); return; }
      if (seenDomain.has(c.domain)) { items.push({ line: p.line, status: 'duplicado-en-archivo', company: c, errors: [], warnings: p.warnings, matches: [{ id: '-', name: `fila ${seenDomain.get(c.domain)}`, reason: `mismo dominio que la fila ${seenDomain.get(c.domain)}` }] }); return; }
      seenDomain.set(c.domain, p.line);
    }
    const poss = findPossibleDups(db, c.name, c.city).map((x) => ({ id: x.id, name: x.name, reason: `nombre parecido${x.city ? ` en ${x.city}` : ''}` }));
    const inFile = seenName.find((s) => similarNames(s.nk, nameKey(c.name)) && (!s.ck || !c.city || s.ck === cityKey(c.city)));
    if (inFile) poss.push({ id: '-', name: `fila ${inFile.line}`, reason: 'nombre parecido y misma localidad que otra fila del archivo' });
    seenName.push({ nk: nameKey(c.name), ck: cityKey(c.city), line: p.line });
    items.push({ line: p.line, status: poss.length ? 'posible-duplicado' : 'nuevo', company: c, errors: [], warnings: p.warnings, matches: poss });
  });
  const counts = { nuevo: 0, 'duplicado-dominio': 0, 'posible-duplicado': 0, 'duplicado-en-archivo': 0, invalido: 0 } as Record<PreviewStatus, number>;
  for (const it of items) counts[it.status]++;
  return { items, counts, total: items.length };
}

export interface ApplyOptions { merge?: boolean; acceptPossible?: boolean }
export interface ApplyResult { inserted: Company[]; merged: string[]; flagged: { id: string; with: string[] }[]; skipped: { line: number; reason: string }[] }

/** Aplica una vista previa confirmada. Los posibles duplicados NO se insertan salvo acceptPossible (y quedan marcados para revisión manual). */
export function applyImport(db: Db, prev: ImportPreview, opt: ApplyOptions = {}): ApplyResult {
  const res: ApplyResult = { inserted: [], merged: [], flagged: [], skipped: [] };
  tx(db, () => {
    for (const it of prev.items) {
      const c = it.company;
      if (it.status === 'invalido' || !c) { res.skipped.push({ line: it.line, reason: it.errors.join('; ') }); continue; }
      if (it.status === 'duplicado-en-archivo') { res.skipped.push({ line: it.line, reason: it.matches[0].reason }); continue; }
      if (it.status === 'duplicado-dominio') {
        if (!opt.merge) { res.skipped.push({ line: it.line, reason: `ya existe (${it.matches[0].name}); usar --merge para completar campos vacíos` }); continue; }
        const ex = findByDomain(db, c.domain!)!, patch: Partial<Company> = {};
        for (const f of ['sector', 'sectorRaw', 'city', 'province', 'country', 'source', 'notes'] as const) if (!ex[f] && (c as any)[f]) (patch as any)[f] = (c as any)[f];
        patch.socials = { ...c.socials, ...ex.socials }; patch.publicData = { ...c.publicData, ...ex.publicData };
        updateCompany(db, ex.id, patch); res.merged.push(ex.id); continue;
      }
      if (it.status === 'posible-duplicado' && !opt.acceptPossible) { res.skipped.push({ line: it.line, reason: `posible duplicado de ${it.matches.map((m) => m.name).join(', ')}: revisar a mano o usar --accept-possible` }); continue; }
      const created = insertCompany(db, c);
      res.inserted.push(created);
      if (it.status === 'posible-duplicado') {
        const ids = it.matches.filter((m) => m.id !== '-').map((m) => m.id);
        for (const id of ids) flagPossible(db, created.id, id, 'nombre y localidad parecidos (importación)');
        res.flagged.push({ id: created.id, with: ids });
      }
    }
    logEvent(db, 'info', `Importación: ${res.inserted.length} nuevas, ${res.merged.length} completadas, ${res.skipped.length} omitidas`);
  });
  return res;
}
