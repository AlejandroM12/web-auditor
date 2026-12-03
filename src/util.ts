import fs from 'node:fs';
import path from 'node:path';
import type { AuditConfig } from './types';

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function median(xs: number[]): number | null {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

export function ensureDir(p: string) {
  fs.mkdirSync(p, { recursive: true });
  return p;
}

export function writeJson(file: string, data: unknown) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

export function readJson<T>(file: string, fallback?: T): T {
  if (!fs.existsSync(file)) {
    if (fallback !== undefined) return fallback;
    throw new Error(`Falta ${file}. Ejecutá antes la fase correspondiente.`);
  }
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
}

export function paths(cfg: AuditConfig) {
  const root = path.resolve(cfg.outDir);
  return {
    root,
    evidence: ensureDir(path.join(root, 'evidence')),
    screenshots: ensureDir(path.join(root, 'screenshots')),
    lighthouse: ensureDir(path.join(root, 'lighthouse')),
    ev: (name: string) => path.join(root, 'evidence', name),
  };
}

export function slugifyUrl(u: string) {
  const x = new URL(u);
  const s = (x.pathname + x.search).replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '');
  return s || 'home';
}

export function userAgent(cfg: AuditConfig, chromeUa = '') {
  const base = chromeUa || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';
  return `${base} ${cfg.userAgentSuffix}`;
}

export function log(phase: string, msg: string) {
  console.log(`[${new Date().toISOString().slice(11, 19)}] [${phase}] ${msg}`);
}

/** Agrupa URLs por "forma" (segmentos que parecen IDs → :id) para muestrear sin recorrer catálogos. */
export function urlShape(u: string) {
  const x = new URL(u);
  const parts = x.pathname.split('/').filter(Boolean);
  const segs = parts.map((s, i) => {
    // slug descriptivo de detalle (/categoria/remera-azul-lisa): palabras en minúscula separadas por guiones
    if (i === parts.length - 1 && parts.length >= 2 && /^[a-z0-9]+(-[a-z0-9]+){2,}$/.test(s) && /[a-z]{3}/.test(s)) return ':slug';
    return /^[A-Za-z0-9_-]{16,}$/.test(s) || /^\d+$/.test(s) ? ':id' : s;
  });
  return '/' + segs.join('/');
}

import type { Browser, BrowserContext, BrowserContextOptions } from 'playwright';
import { guardContext } from './guard';

/** Contexto de navegador con UA de la herramienta y bloqueo de destinos privados (salvo cfg.allowPrivate). */
export async function newContext(browser: Browser, cfg: AuditConfig, opts: BrowserContextOptions = {}, guard = true): Promise<BrowserContext> {
  const ctx = await browser.newContext({ locale: 'es-AR', userAgent: userAgent(cfg), serviceWorkers: 'block', ...opts });
  if (guard) await guardContext(ctx, cfg);
  return ctx;
}
