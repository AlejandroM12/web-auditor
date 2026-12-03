import type { BrowserContext } from 'playwright';
import { assertAuditableUrl } from './safety';
import type { AuditConfig } from './types';

/**
 * Garantía de SOLO LECTURA para todas las fases que abren un navegador.
 * Se decide por solicitud (incluidas redirecciones, subrecursos, iframes y workers):
 *  - solo GET, HEAD y OPTIONS; cualquier otro método (POST, PUT, PATCH, DELETE…) se aborta, sea cual sea el destino
 *    (también hacia terceros: balizas de analítica, formularios, APIs). Un sitio que lea datos por POST (GraphQL, Firestore)
 *    puede verse incompleto: se registra y se informa como limitación;
 *  - salvo allowPrivate, se bloquean destinos privados, locales o internos;
 *  - ante un error del guardia o si no llegó a ver ninguna solicitud, la fase NO se ejecuta (ver PhaseNotRunError).
 */
export type GuardCfg = Pick<AuditConfig, 'allowPrivate' | 'budget'>;
export interface Decision { allow: boolean; reason?: 'escritura' | 'destino-privado' | 'url-invalida'; method?: string }

const READ = new Set(['GET', 'HEAD', 'OPTIONS']);

export async function decideRequest(r: { method: string; url: string }, allowPrivate: boolean): Promise<Decision> {
  const method = r.method.toUpperCase();
  if (!READ.has(method)) return { allow: false, reason: 'escritura', method };
  if (/^(data|blob|about|chrome-extension):/i.test(r.url)) return { allow: true };
  if (!/^https?:/i.test(r.url)) return { allow: false, reason: 'url-invalida', method };
  if (!allowPrivate) { try { await assertAuditableUrl(r.url, false); } catch { return { allow: false, reason: 'destino-privado', method }; } }
  return { allow: true };
}

export class GuardStats {
  seen = 0; blocked = 0;
  record(cfg: GuardCfg, d: Decision, r: { method: string; url: string }) {
    this.seen++;
    if (d.allow) return;
    this.blocked++;
    const w = (cfg.budget.writes ??= []);
    if (w.length < 200) w.push(`${d.reason === 'escritura' ? r.method.toUpperCase() : 'DESTINO'} ${r.url.slice(0, 120)}`);
  }
}

/** Guardia para contextos de Playwright (descubrimiento, SEO, accesibilidad, capturas, flujos). */
export async function guardContext(ctx: BrowserContext, cfg: GuardCfg): Promise<GuardStats> {
  const stats = new GuardStats();
  await ctx.route('**/*', async (route) => {
    const req = route.request();
    const d = await decideRequest({ method: req.method(), url: req.url() }, cfg.allowPrivate);
    stats.record(cfg, d, { method: req.method(), url: req.url() });
    return d.allow ? route.continue() : route.abort('blockedbyclient');
  });
  return stats;
}

interface CdpLike { send(method: string, params?: object): Promise<unknown>; on(event: string, handler: (e: any) => void): unknown }

/** Guardia a nivel CDP (dominio Fetch) para la fase de rendimiento: no usa route() de Playwright para no alterar la caché ni las mediciones. */
export async function installCdpGuard(session: CdpLike, cfg: GuardCfg): Promise<GuardStats> {
  const stats = new GuardStats();
  session.on('Fetch.requestPaused', (e: any) => {
    void (async () => {
      const d = await decideRequest({ method: e.request.method, url: e.request.url }, cfg.allowPrivate).catch(() => ({ allow: false, reason: 'url-invalida' as const }));
      stats.record(cfg, d, { method: e.request.method, url: e.request.url });
      try {
        if (d.allow) await session.send('Fetch.continueRequest', { requestId: e.requestId });
        else await session.send('Fetch.failRequest', { requestId: e.requestId, errorReason: 'BlockedByClient' });
      } catch { /* la solicitud ya no existe */ }
    })();
  });
  await session.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
  return stats;
}

/**
 * Guardia para un Chrome ajeno (el que usa Lighthouse): se conecta por el puerto de depuración, se adjunta a TODAS las pestañas,
 * frames y workers (también a los que se creen después, pausándolos hasta activar el filtro) y aplica la misma decisión por solicitud.
 */
export async function installBrowserGuard(port: number, cfg: GuardCfg): Promise<GuardStats & { close(): void }> {
  const stats = new GuardStats();
  const meta = await (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(5000) })).json() as { webSocketDebuggerUrl: string };
  const ws = new WebSocket(meta.webSocketDebuggerUrl);
  await new Promise<void>((res, rej) => { ws.onopen = () => res(); ws.onerror = () => rej(new Error('no se pudo abrir la conexión de depuración')); setTimeout(() => rej(new Error('tiempo de espera al conectar')), 5000); });
  let id = 0;
  const pending = new Map<number, { res: (v: any) => void; rej: (e: Error) => void }>();
  const send = (method: string, params: object = {}, sessionId?: string) => new Promise<any>((res, rej) => {
    const n = ++id; pending.set(n, { res, rej });
    ws.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }));
    setTimeout(() => { if (pending.delete(n)) rej(new Error(`tiempo de espera en ${method}`)); }, 8000);
  });
  const attach = async (sessionId: string, waiting: boolean) => {
    try {
      await send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] }, sessionId);
      await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sessionId).catch(() => undefined);
    } finally { if (waiting) await send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => undefined); }
  };
  ws.onmessage = (m) => {
    const msg = JSON.parse(String(m.data));
    if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id)!; pending.delete(msg.id); msg.error ? p.rej(new Error(msg.error.message)) : p.res(msg.result); return; }
    if (msg.method === 'Target.attachedToTarget') void attach(msg.params.sessionId, !!msg.params.waitingForDebugger);
    if (msg.method === 'Fetch.requestPaused' && msg.sessionId) {
      const e = msg.params, sid = msg.sessionId as string;
      void (async () => {
        const d = await decideRequest({ method: e.request.method, url: e.request.url }, cfg.allowPrivate).catch(() => ({ allow: false, reason: 'url-invalida' as const }));
        stats.record(cfg, d, { method: e.request.method, url: e.request.url });
        await (d.allow ? send('Fetch.continueRequest', { requestId: e.requestId }, sid) : send('Fetch.failRequest', { requestId: e.requestId, errorReason: 'BlockedByClient' }, sid)).catch(() => undefined);
      })();
    }
  };
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  const { targetInfos } = await send('Target.getTargets');
  for (const t of targetInfos as { targetId: string; type: string }[]) {
    if (t.type !== 'page') continue;
    const { sessionId } = await send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
    await attach(sessionId, false);
  }
  return Object.assign(stats, { close: () => { try { ws.close(); } catch { /* ya cerrado */ } } });
}
