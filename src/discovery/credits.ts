import type { Db } from '../leads/db';
import { now } from '../leads/db';
import type { CreditsPort } from './types';

/** Registro LOCAL de créditos de búsqueda web. Puede diferir del consumo real que informa el proveedor (reintentos, otros usos de la clave, retrasos). */
export const DEFAULT_MONTHLY_LIMIT = 300;
export const MAX_CREDITS_PER_SEARCH = 3;
export class CreditLimitError extends Error {}

const monthStart = (d = new Date()) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01T00:00:00.000Z`;

export function getLimit(db: Db): number {
  const r = db.prepare("SELECT value FROM settings WHERE key = 'tavily_monthly_limit'").get() as { value: string } | undefined;
  const n = r ? Number(r.value) : NaN;
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_MONTHLY_LIMIT;
}
export function setLimit(db: Db, n: unknown): number {
  const v = Number(n);
  if (!Number.isInteger(v) || v < 0 || v > 100_000) throw new Error('El límite mensual debe ser un número entero entre 0 y 100000');
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('tavily_monthly_limit', ?)").run(String(v));
  return v;
}
export function usedThisMonth(db: Db, provider = 'tavily', at = new Date()): number {
  return (db.prepare('SELECT COALESCE(SUM(credits), 0) AS n FROM credit_usage WHERE provider = ? AND at >= ?').get(provider, monthStart(at)) as { n: number }).n;
}
export function creditsSummary(db: Db) {
  const used = usedThisMonth(db), limit = getLimit(db);
  return { used, limit, remaining: Math.max(0, limit - used), month: monthStart().slice(0, 7), maxPerSearch: MAX_CREDITS_PER_SEARCH,
    note: 'Consumo registrado en esta aplicación; puede diferir del consumo real que informa Tavily.' };
}
export function creditsPort(db: Db, provider = 'tavily'): CreditsPort {
  return {
    used: () => usedThisMonth(db, provider), limit: () => getLimit(db),
    record: (credits, note) => { db.prepare('INSERT INTO credit_usage (at, provider, credits, note) VALUES (?, ?, ?, ?)').run(now(), provider, credits, note); },
  };
}
