import path from 'node:path';
import type { AuditConfig, LevelName } from './types';
import { LEVELS, parseLevel } from './levels';

export interface ConfigOptions {
  slug?: string; level?: LevelName | string; out?: string; profile?: string; sector?: string; allowPrivate?: boolean;
  delay?: number; pages?: number; runs?: number;
}

/** Construye la configuración de una corrida a partir de una URL, un nivel y sobreescrituras opcionales. */
export function makeConfig(url: string, o: ConfigOptions = {}): AuditConfig {
  const u = new URL(url);
  const level = parseLevel(o.level as string | undefined);
  const limits = { ...LEVELS[level] };
  if (o.runs) limits.runs = o.runs;
  if (o.pages) limits.crawlPages = o.pages;
  const slug = o.slug ?? u.hostname.replace(/^www\./, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  return {
    baseUrl: u.origin + '/', slug, outDir: o.out ?? path.join('reports', slug),
    politenessMs: o.delay ?? 1200, maxCrawlPages: limits.crawlPages, viewports: limits.viewports, runs: limits.runs,
    userAgentSuffix: 'AtajoLabAuditor/1.0 (auditoria externa no intrusiva)',
    level, limits, allowPrivate: !!o.allowPrivate, profile: o.profile, sector: o.sector,
    deadline: Date.now() + limits.maxDurationMs, budget: { requests: 0, writes: [] },
  };
}
