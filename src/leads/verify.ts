import { assertAuditableUrl, parseRobots } from '../safety';
import { platformOf } from '../commercial/platform';
import { detectTech } from '../tech';
import { logEvent, now, type Db } from './db';
import { mustGet, updateCompany, type Company } from './repo';

const UA = 'Mozilla/5.0 (compatible; AtajoLabAuditor/1.0; verificacion basica de solo lectura)';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Estados de la verificación. Los que impiden el acceso se distinguen para mostrar el motivo concreto y decidir cuándo conviene reintentar:
 *  - bloqueo-temporal: el servidor negó el acceso (401/403), limitó la frecuencia (429) o pidió un desafío anti-bot. Nunca se elude.
 *  - robots-no-permite: prohibición explícita de rastreo en robots.txt.
 *  - error-conexion: no se pudo conectar (tiempo agotado, conexión cortada).
 *  - sitio-inexistente: el dominio no se resuelve por DNS.
 * 'bloqueado' e 'inaccesible' son los nombres anteriores, que se siguen aceptando al leer datos viejos.
 */
export type VerifyStatus = 'verificado' | 'sin-sitio' | 'inaccesible' | 'respuesta-error' | 'bloqueado' | 'bloqueo-temporal' | 'robots-no-permite' | 'error-conexion' | 'sitio-inexistente' | 'error';
export const BLOCKED_STATUSES = ['bloqueado', 'bloqueo-temporal', 'robots-no-permite'];
/** Minutos de espera antes de permitir un reintento MANUAL (nunca se reintenta solo). */
const RETRY_MINUTES: Partial<Record<VerifyStatus, number>> = { 'bloqueo-temporal': 60, bloqueado: 60, 'robots-no-permite': 24 * 60, 'error-conexion': 15, inaccesible: 15, 'sitio-inexistente': 24 * 60 };
export class CooldownError extends Error { constructor(public until: string, public reason: string) { super(`Se podrá reintentar después de las ${new Date(until).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })} (${reason})`); } }
/** ¿La última verificación pide esperar antes de volver a consultar el sitio? */
export function cooldownOf(db: Db, companyId: string, at = Date.now()): { until: string; reason: string } | null {
  const last = db.prepare('SELECT at, status, result FROM verifications WHERE company_id = ? ORDER BY id DESC LIMIT 1').get(companyId) as { at: string; status: VerifyStatus; result: string } | undefined;
  const mins = last ? RETRY_MINUTES[last.status] : undefined;
  if (!last || !mins) return null;
  let r: VerifyResult | null = null; try { r = JSON.parse(last.result); } catch { /* resultado viejo */ }
  const until = r?.retryAt ?? new Date(Date.parse(last.at) + mins * 60_000).toISOString();
  return Date.parse(until) > at ? { until, reason: r?.reason ?? 'el sitio negó o no atendió la última consulta' } : null;
}
export interface VerifyResult {
  at: string; status: VerifyStatus; http?: number; urlFinal?: string; redirects: string[]; https: boolean | null; httpRedirectsToHttps: boolean | null;
  ttfbMs?: number; title?: string | null; viewport?: boolean; lang?: string | null; technologies: string[]; platform: string | null; notes: string[]; requests: number; reason?: string; retryAt?: string | null;
}
export interface VerifyOptions { allowPrivate?: boolean; politenessMs?: number; ignoreCooldown?: boolean }

async function get(url: string, allowPrivate: boolean, follow = 3): Promise<{ res: Response; finalUrl: string; hops: string[] }> {
  const hops: string[] = [];
  let u = url;
  for (let i = 0; i <= follow; i++) {
    await assertAuditableUrl(u, allowPrivate);
    const res = await fetch(u, { redirect: 'manual', headers: { 'user-agent': UA, accept: 'text/html,*/*' }, signal: AbortSignal.timeout(20000) });
    const loc = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && loc && i < follow) { await res.arrayBuffer().catch(() => null); u = new URL(loc, u).toString(); hops.push(`${res.status} → ${u}`); await sleep(800); continue; }
    return { res, finalUrl: u, hops };
  }
  throw new Error('demasiadas redirecciones');
}

/** Etapa A: verificación básica y de solo lectura (robots.txt + http + página de inicio). No ejecuta JavaScript ni Lighthouse. Nunca elude bloqueos. */
export async function verifyCompany(db: Db, ref: string, opt: VerifyOptions = {}): Promise<{ company: Company; result: VerifyResult }> {
  const c = mustGet(db, ref);
  if (!opt.ignoreCooldown) { const cd = cooldownOf(db, c.id); if (cd) throw new CooldownError(cd.until, cd.reason); }
  const R: VerifyResult & { retryAfterSec?: number } = { at: now(), status: 'error', redirects: [], https: null, httpRedirectsToHttps: null, technologies: [], platform: null, notes: [], requests: 0 };
  const done = (status: VerifyStatus): { company: Company; result: VerifyResult } => {
    R.status = status;
    const wait = RETRY_MINUTES[status]; R.retryAt = wait ? new Date(Date.parse(R.at) + (status === 'bloqueo-temporal' && R.retryAfterSec ? Math.min(Math.max(R.retryAfterSec, 900), 86400) * 1000 : wait * 60_000)).toISOString() : null;
    db.prepare('INSERT INTO verifications (company_id, at, status, result) VALUES (?, ?, ?, ?)').run(c.id, R.at, status, JSON.stringify(R));
    // Clasificación SUGERIDA (nunca definitiva): C exige dos fallos separados por ≥ 24 h
    let suggested: string;
    if (status === 'sin-sitio') suggested = 'D';
    else if (status === 'verificado') suggested = 'por-auditar';
    else if (BLOCKED_STATUSES.includes(status)) suggested = 'bloqueado';
    else {
      const fails = (db.prepare("SELECT at FROM verifications WHERE company_id = ? AND status IN ('inaccesible','respuesta-error','error-conexion','sitio-inexistente') ORDER BY at").all(c.id) as { at: string }[]).map((r) => Date.parse(r.at));
      suggested = fails.length >= 2 && fails[fails.length - 1] - fails[0] >= 24 * 3600 * 1000 ? 'C' : 'por-investigar';
    }
    const company = updateCompany(db, c.id, { verificationStatus: status, suggestedClassification: suggested });
    logEvent(db, 'info', `Verificación ${status}${R.http ? ` (HTTP ${R.http})` : ''}`, c.id);
    return { company, result: R };
  };
  if (!c.domain || !c.website) { R.notes.push('Sin sitio web informado: no se verifica ningún dominio.'); return done('sin-sitio'); }
  const allow = !!opt.allowPrivate, pause = opt.politenessMs ?? 1200;
  try {
    const rob = await get(new URL('/robots.txt', c.website).toString(), allow); R.requests += 1 + rob.hops.length;
    const body = rob.res.status === 200 ? await rob.res.text() : '';
    if (!parseRobots(body).allowed('/')) { R.reason = 'robots.txt prohíbe el acceso automatizado a todo el sitio (Disallow: /); es una prohibición explícita de rastreo.'; R.notes.push(R.reason); return done('robots-no-permite'); }
    await sleep(pause);
    // ¿http redirige a https? (una solicitud sin seguir la redirección)
    try {
      const h = await fetch(`http://${c.domain}/`, { redirect: 'manual', headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15000) }); R.requests++;
      const loc = h.headers.get('location') ?? '';
      R.httpRedirectsToHttps = h.status >= 300 && h.status < 400 && /^https:/i.test(new URL(loc, `http://${c.domain}/`).toString());
      await h.arrayBuffer().catch(() => null);
    } catch { R.httpRedirectsToHttps = null; }
    await sleep(pause);
    const t0 = Date.now();
    const { res, finalUrl, hops } = await get(c.website, allow); R.requests += 1 + hops.length;
    R.ttfbMs = Date.now() - t0; R.http = res.status; R.urlFinal = finalUrl; R.redirects = hops; R.https = finalUrl.startsWith('https:');
    const html = (await res.text()).slice(0, 400_000);
    const headers: Record<string, string> = {}; res.headers.forEach((v, k) => (headers[k] = v));
    const challenge = /<title>\s*(just a moment|attention required|access denied)/i.test(html) || /captcha-delivery|px-captcha/i.test(html.slice(0, 20000)) || /challenge/i.test(headers['cf-mitigated'] ?? '');
    if ([401, 403, 429].includes(res.status) || challenge) { const ra = Number(res.headers.get('retry-after')); if (Number.isFinite(ra) && ra > 0) R.retryAfterSec = ra;
      R.reason = challenge ? `El servidor pidió un desafío anti-bot (HTTP ${res.status}). No se elude; probar más tarde.`
        : res.status === 429 ? `El servidor limitó la frecuencia de consultas (HTTP 429${R.retryAfterSec ? `, pide esperar ${R.retryAfterSec} s` : ''}).`
        : res.status === 401 ? 'El sitio exige autenticación (HTTP 401).'
        : `El servidor negó el acceso (HTTP 403). Suele ser una protección por frecuencia o reputación de IP y a veces se levanta sola; sirve a veces y otras no.`;
      R.notes.push(`${R.reason} No se elude.`); return done('bloqueo-temporal'); }
    const hosts = [...html.matchAll(/(?:src|href)=["'](?:https?:)?\/\/([^/"']+)/gi)].map((m) => m[1]);
    const scripts = [...html.matchAll(/<script[^>]+src=["']([^"']+)/gi)].map((m) => m[1]);
    const techs = detectTech({ html, headers, hosts: [...new Set(hosts)], scripts });
    R.technologies = techs.map((t) => `${t.name} (${t.confidence})`);
    R.platform = platformOf(techs)?.name ?? null;
    R.title = html.match(/<title[^>]*>([^<]{0,160})/i)?.[1]?.trim().replace(/\s+/g, ' ') ?? null;
    R.viewport = /<meta[^>]+name=["']viewport["']/i.test(html); R.lang = html.match(/<html[^>]+lang=["']([^"']+)/i)?.[1] ?? null;
    if (/connectyourdomain|domain\s+not\s+connected|this domain is parked|dominio\s+en\s+venta/i.test(html.slice(0, 5000) + (R.title ?? ''))) R.notes.push('La página parece de dominio sin conectar o estacionado.');
    if (/\/password\/?$/.test(new URL(finalUrl).pathname)) R.notes.push('La tienda redirige a una página de contraseña (no abierta al público).');
    return done(res.status >= 400 ? 'respuesta-error' : 'verificado');
  } catch (e) {
    const msg = (e as Error).message, code = String((e as any).cause?.code ?? msg);
    R.notes.push(`No se pudo acceder: ${msg}`);
    if (/privad|interno|no autorizado|Protocolo|credenciales|inválida/i.test(msg)) return done('error');
    if (/ENOTFOUND/.test(code) || /ENOTFOUND/.test(msg)) { R.reason = 'El dominio no se resuelve por DNS: probablemente no existe (o hay una falla momentánea de DNS).'; return done('sitio-inexistente'); }
    R.reason = `No se pudo conectar con el sitio (${/timeout|abort/i.test(msg + code) ? 'tiempo agotado' : code.slice(0, 40) || 'error de conexión'}).`;
    return done('error-conexion');
  }
}
