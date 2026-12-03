import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;
export const SCHEMA_VERSION = 3;

/**
 * Persistencia: SQLite local (módulo nativo node:sqlite, sin dependencias).
 * Motivos: transacciones atómicas y modo WAL (sobreviven a cierres inesperados y apagados), un solo archivo fácil de respaldar,
 * consultas para duplicados, ranking y cola sin reinventarlas, y acceso seguro entre el CLI y un worker.
 * Los datos de empresas reales viven en data/leads.db (no se versiona); se exportan a JSON/CSV cuando hace falta.
 */
export function openDb(file = process.env.ATAJOLAB_DB ?? 'data/leads.db'): Db {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 8000;');
  migrate(db);
  return db;
}

const V1 = `
CREATE TABLE companies (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL,
  sector TEXT, sector_raw TEXT, city TEXT, city_key TEXT, province TEXT, country TEXT,
  website TEXT, domain TEXT UNIQUE, socials TEXT NOT NULL DEFAULT '{}', source TEXT, public_data TEXT NOT NULL DEFAULT '{}',
  added_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'sin-verificar', classification TEXT NOT NULL DEFAULT 'pendiente', suggested_classification TEXT,
  notes TEXT, potential_services TEXT NOT NULL DEFAULT '[]', contact_status TEXT NOT NULL DEFAULT 'sin-contactar',
  priority_override REAL, authorized_level TEXT, selected_for_report INTEGER NOT NULL DEFAULT 0,
  excluded INTEGER NOT NULL DEFAULT 0, exclusion_reason TEXT
);
CREATE INDEX idx_companies_name ON companies(name_key, city_key);
CREATE TABLE dup_flags (a TEXT NOT NULL, b TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pendiente', reason TEXT, at TEXT NOT NULL, PRIMARY KEY (a, b));
CREATE TABLE verifications (id INTEGER PRIMARY KEY AUTOINCREMENT, company_id TEXT NOT NULL REFERENCES companies(id), at TEXT NOT NULL, status TEXT NOT NULL, result TEXT NOT NULL);
CREATE TABLE audit_runs (
  id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id), level TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT,
  duration_ms INTEGER, status TEXT NOT NULL, requests INTEGER, findings_total INTEGER, findings_proven INTEGER, engine_version TEXT NOT NULL,
  out_dir TEXT NOT NULL, summary TEXT, reports TEXT NOT NULL DEFAULT '[]', error TEXT, reviewed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_runs_company ON audit_runs(company_id, started_at);
CREATE TABLE batches (id TEXT PRIMARY KEY, name TEXT, created_at TEXT NOT NULL, status TEXT NOT NULL, stage TEXT NOT NULL, level TEXT, config TEXT NOT NULL DEFAULT '{}');
CREATE TABLE jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, batch_id TEXT NOT NULL REFERENCES batches(id), company_id TEXT NOT NULL REFERENCES companies(id),
  stage TEXT NOT NULL, level TEXT, status TEXT NOT NULL DEFAULT 'pendiente', attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 2,
  created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT, lease_pid INTEGER, lease_at TEXT, error TEXT, run_id TEXT, note TEXT
);
CREATE INDEX idx_jobs_status ON jobs(batch_id, status);
CREATE TABLE exclusions (domain TEXT PRIMARY KEY, reason TEXT, added_at TEXT NOT NULL);
CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, level TEXT NOT NULL, company_id TEXT, message TEXT NOT NULL);
`;

const V2 = `
CREATE TABLE discovery_cache (key TEXT PRIMARY KEY, at TEXT NOT NULL, json TEXT NOT NULL);
`;

const V3 = `
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE credit_usage (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, provider TEXT NOT NULL, credits INTEGER NOT NULL, note TEXT);
`;

function migrate(db: Db) {
  const v = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  if (v >= SCHEMA_VERSION) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    if (v < 1) db.exec(V1);
    if (v < 2) db.exec(V2);
    if (v < 3) db.exec(V3);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

export const now = () => new Date().toISOString();
export function tx<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}
export function logEvent(db: Db, level: 'info' | 'warn' | 'error', message: string, companyId?: string) {
  db.prepare('INSERT INTO events (at, level, company_id, message) VALUES (?, ?, ?, ?)').run(now(), level, companyId ?? null, message);
}
