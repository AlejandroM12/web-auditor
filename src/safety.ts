import dns from 'node:dns/promises';
import net from 'node:net';
import { AuditLimitError, type AuditConfig } from './types';

/** true si la IP es privada, local, link-local, multicast, reservada o metadatos de nube. */
export function isPrivateIp(ip: string): boolean {
  const v = net.isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (v === 6) {
    const x = ip.toLowerCase();
    if (x === '::' || x === '::1') return true;
    if (x.startsWith('::ffff:')) return isPrivateIp(x.slice(7));
    return /^(fc|fd|fe[89ab])/.test(x) || x.startsWith('ff');
  }
  return true; // no es una IP válida: tratar como no seguro
}

const BAD_HOST = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain)$/i;
const lookups = new Map<string, Promise<void>>();

/** Valida que una URL sea http(s), sin credenciales y que no resuelva a una red privada (salvo allowPrivate). */
export async function assertAuditableUrl(raw: string, allowPrivate = false): Promise<URL> {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error(`URL inválida: ${raw}`); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error(`Protocolo no permitido (${u.protocol}): solo http(s)`);
  if (u.username || u.password) throw new Error('La URL no puede incluir credenciales');
  if (allowPrivate) return u;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (BAD_HOST.test(host)) throw new Error(`Destino interno no autorizado: ${host}`);
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error(`Destino privado no autorizado: ${host}`);
    return u;
  }
  let p = lookups.get(host);
  if (!p) {
    p = dns.lookup(host, { all: true }).then((r) => {
      const bad = r.find((x) => isPrivateIp(x.address));
      if (bad) throw new Error(`${host} resuelve a una dirección privada (${bad.address}): no autorizado`);
    });
    lookups.set(host, p);
  }
  await p;
  return u;
}

/** Contabiliza una solicitud propia; al superar el tope o la duración, corta la corrida con un mensaje claro. */
export function spend(cfg: AuditConfig, n = 1) {
  cfg.budget.requests += n;
  if (cfg.budget.requests > cfg.limits.maxRequests) throw new AuditLimitError(`Se alcanzó el tope de ${cfg.limits.maxRequests} solicitudes del nivel "${cfg.level}"`);
  checkDeadline(cfg);
}
export function checkDeadline(cfg: AuditConfig) {
  if (Date.now() > cfg.deadline) throw new AuditLimitError(`Se alcanzó el tope de duración del nivel "${cfg.level}" (${Math.round(cfg.limits.maxDurationMs / 60000)} min)`);
}

/** Parser mínimo de robots.txt: reglas Disallow/Allow del grupo "*" (o del nuestro). Respeta el patrón más específico. */
export function parseRobots(body: string, ua = 'atajolabauditor') {
  const groups: { agents: string[]; rules: { allow: boolean; path: string }[] }[] = [];
  let cur: (typeof groups)[number] | null = null, lastWasAgent = false;
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === 'user-agent') { if (!cur || !lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); } cur.agents.push(v.toLowerCase()); lastWasAgent = true; continue; }
    lastWasAgent = false;
    if (cur && (k === 'disallow' || k === 'allow') && v) cur.rules.push({ allow: k === 'allow', path: v });
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== '*' && ua.includes(a)));
  const rules = (mine.length ? mine : groups.filter((g) => g.agents.includes('*'))).flatMap((g) => g.rules);
  const re = (p: string) => new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
  return {
    rules,
    allowed(pathAndQuery: string): boolean {
      let best: { allow: boolean; len: number } | null = null;
      for (const r of rules) if (re(r.path).test(pathAndQuery) && (!best || r.path.length > best.len || (r.path.length === best.len && r.allow))) best = { allow: r.allow, len: r.path.length };
      return best ? best.allow : true;
    },
  };
}
