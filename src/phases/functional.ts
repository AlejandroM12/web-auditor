import { chromium, type Page, type BrowserContext } from 'playwright';
import type { AuditConfig } from '../types';
import type { DiscoverResult } from './discover';
import { loadProfile } from '../profile';
import { pickPages, classifyPage } from '../pages';
import { checkDeadline, spend } from '../safety';
import { log, newContext, paths, readJson, sleep, writeJson } from '../util';

export interface TestResult {
  id: string; name: string; viewport: string; steps: string[]; expected: string; observed: string;
  status: 'pass' | 'fail' | 'warn' | 'info'; evidence: string[]; data?: Record<string, unknown>;
}

export interface TestKit {
  cfg: AuditConfig; ctx: BrowserContext; newPage: () => Promise<Page>;
  record: (r: Omit<TestResult, 'evidence'> & { evidence?: string[] }, page?: Page) => Promise<void>;
  shot: (page: Page, name: string) => Promise<string>;
  results: TestResult[];
}

/** Señales de negocio de una página, obtenidas SOLO leyendo el DOM (no se envía ni se acciona nada). */
export interface PageSignals {
  url: string; role: string;
  forms: { action: string | null; method: string; fields: number; unlabelled: number; hasSubmit: boolean; captcha: boolean; insecureAction: boolean; hasPassword: boolean }[];
  contact: { tel: number; mailto: number; whatsapp: number; contactLink: boolean };
  search: boolean; cart: boolean; booking: boolean; menu: boolean; hours: boolean; address: boolean; priceCount: number;
  ctaAboveFold: string[]; social: string[];
}

const PROBE = () => {
  const txt = (e: Element) => ((e as HTMLElement).innerText || e.getAttribute('aria-label') || e.getAttribute('title') || (e as HTMLInputElement).value || '').trim().replace(/\s+/g, ' ');
  const body = document.body.innerText;
  const links = [...document.querySelectorAll('a[href]')] as HTMLAnchorElement[];
  const buttons = [...document.querySelectorAll('button,[role=button],input[type=submit],a')];
  const has = (re: RegExp) => buttons.some((b) => re.test(txt(b)) || re.test(b.getAttribute('href') ?? ''));
  const forms = [...document.forms].map((f) => {
    const fields = [...f.querySelectorAll('input,select,textarea')].filter((x) => !['hidden', 'submit', 'button', 'image', 'reset'].includes((x as HTMLInputElement).type));
    const unlabelled = fields.filter((x) => {
      const id = x.getAttribute('id');
      return !(x.getAttribute('aria-label') || x.getAttribute('aria-labelledby') || x.getAttribute('title') || (id && document.querySelector(`label[for="${CSS.escape(id)}"]`)) || x.closest('label'));
    }).length;
    const action = f.getAttribute('action');
    return {
      action, method: (f.method || 'get').toLowerCase(), fields: fields.length, unlabelled,
      hasSubmit: !!f.querySelector('button:not([type=button]),input[type=submit]'),
      captcha: !!f.querySelector('.g-recaptcha,[data-sitekey],iframe[src*=recaptcha],iframe[src*=hcaptcha],.h-captcha'),
      insecureAction: !!action && /^http:\/\//i.test(action) && location.protocol === 'https:',
      hasPassword: !!f.querySelector('input[type=password]'),
    };
  });
  const above = [...document.querySelectorAll('a,button')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.top >= 0 && r.top < 800; })
    .map(txt).filter((t) => /contact|consult|turno|reserv|agend|comprar|cotiz|presupuesto|whatsapp|llam|pedir|sumate|inscrib/i.test(t)).slice(0, 5);
  return {
    forms,
    contact: {
      tel: links.filter((a) => /^tel:/i.test(a.getAttribute('href') ?? '')).length,
      mailto: links.filter((a) => /^mailto:/i.test(a.getAttribute('href') ?? '')).length,
      whatsapp: links.filter((a) => /wa\.me|api\.whatsapp\.com|web\.whatsapp\.com|whatsapp:\/\//i.test(a.href)).length,
      contactLink: links.some((a) => /contact/i.test(a.getAttribute('href') ?? '') || /^contacto|contactanos|contáctanos|escribinos/i.test(txt(a))),
    },
    search: !!document.querySelector('input[type=search],[role=search],input[name*=search i],input[name=q],input[placeholder*=busc i]'),
    cart: has(/carrito|agregar al carrito|añadir al carrito|add to cart|checkout|\/cart|\/carrito/i),
    booking: has(/turno|reservar|reserva|agendar|solicitar cita|appointment|book now/i),
    menu: has(/\bmen[uú]\b|\bcarta\b/i),
    hours: /horarios?\b|(lun|mar|mi[eé]|jue|vie|s[aá]b|dom)[a-zé.]*\s*(a|-|–|y)?\s*(lun|mar|mi[eé]|jue|vie|s[aá]b|dom)?[a-zé.]*\s*:?\s*\d{1,2}[:.]\d{2}/i.test(body),
    address: !!document.querySelector('address,[itemprop=streetAddress]') || /\b(av\.|avenida|calle|ruta)\s+[A-Za-zÁÉÍÓÚáéíóúñ0-9 ]{3,}\s*\d{1,5}/i.test(body),
    priceCount: (body.match(/(?:\$|ARS|USD|U\$S)\s?\d[\d.,]*/g) ?? []).length,
    ctaAboveFold: above,
    social: [...new Set(links.map((a) => a.hostname.replace(/^www\./, '')).filter((h) => /instagram|facebook|linkedin|tiktok|twitter|x\.com|youtube/.test(h)))],
  };
};

/** Sondeo genérico de formularios y canales de contacto: sin enviar nada, sin crear cuentas, sin accionar controles. */
async function genericProbe(cfg: AuditConfig, d: DiscoverResult, results: TestResult[], P: ReturnType<typeof paths>) {
  const browser = await chromium.launch();
  const urls = pickPages(d, new URL(cfg.baseUrl).origin, cfg.limits.phasePages);
  const signals: PageSignals[] = [];
  try {
    for (const [i, url] of urls.entries()) {
      checkDeadline(cfg); spend(cfg);
      const ctx = await newContext(browser, cfg, { viewport: { width: 1366, height: 900 } });
      await ctx.addInitScript('window.__name=(f)=>f;');
      const page = await ctx.newPage();
      page.setDefaultTimeout(10000);
      try {
        await page.goto(url, { waitUntil: 'load', timeout: 45000 });
        await page.waitForTimeout(2500);
        const s = await page.evaluate(PROBE);
        const sig: PageSignals = { url, role: classifyPage(url), ...s };
        signals.push(sig);
        const channels = sig.contact.tel + sig.contact.mailto + sig.contact.whatsapp;
        results.push({
          id: `GEN-${String(i + 1).padStart(2, '0')}`, name: `Canales de contacto y formularios — ${new URL(url).pathname || '/'}`, viewport: '1366',
          steps: [`Abrir ${url}`, 'Leer el DOM: enlaces tel:/mailto:/wa.me, formularios y sus campos (sin enviarlos)'],
          expected: 'La página ofrece al menos un canal de contacto o una acción clara',
          observed: `${channels} canales directos (tel ${sig.contact.tel}, mail ${sig.contact.mailto}, WhatsApp ${sig.contact.whatsapp}); ${sig.forms.length} formularios; CTA sobre el pliegue: ${sig.ctaAboveFold.join(' | ') || 'ninguno detectado'}`,
          status: 'info', evidence: ['evidence/functional.json → signals'], data: { signals: sig },
        });
      } catch (e) {
        results.push({ id: `GEN-${String(i + 1).padStart(2, '0')}`, name: `Sondeo de ${url}`, viewport: '1366', steps: [`Abrir ${url}`], expected: 'La página carga', observed: `Error: ${(e as Error).message.slice(0, 120)}`, status: 'warn', evidence: [] });
      }
      await ctx.close();
      await sleep(cfg.politenessMs);
    }
  } finally { await browser.close(); }
  return signals;
}

export async function functional(cfg: AuditConfig) {
  const P = paths(cfg);
  const d = readJson<DiscoverResult>(P.ev('discover.json'));
  const profile = await loadProfile(cfg.profile, cfg.baseUrl);
  const results: TestResult[] = [];
  let signals: PageSignals[] = [];
  let mode: 'generico' | 'perfil' = 'generico';

  if (profile?.flows) {
    mode = 'perfil';
    const browser = await chromium.launch();
    const make = async (width: number): Promise<TestKit> => {
      const ctx = await newContext(browser, cfg, { viewport: { width, height: width < 500 ? 844 : 900 }, hasTouch: width < 500 });
      await ctx.addInitScript('window.__name=(f)=>f;');
      const shot = async (page: Page, name: string) => {
        const f = `evidence/func-${name}.png`;
        await page.screenshot({ path: `${P.root}/${f}` }).catch(() => undefined);
        return f;
      };
      return {
        cfg, ctx, results, shot,
        newPage: async () => { const p = await ctx.newPage(); p.setDefaultTimeout(10000); return p; },
        record: async (r, page) => {
          const ev = r.evidence ?? [];
          if (page && r.status !== 'pass') ev.push(await shot(page, r.id));
          results.push({ ...r, evidence: ev });
          log('functional', `${r.status.toUpperCase()} ${r.id} ${r.name}: ${r.observed.slice(0, 110)}`);
        },
      };
    };
    const desktop = await make(1366);
    try { await profile.flows(desktop, make); } catch (e) { log('functional', `ERROR en flujos: ${(e as Error).message}`); }
    await browser.close();
  } else {
    log('functional', 'Sin perfil: sondeo genérico de formularios y canales de contacto (solo lectura)');
    signals = await genericProbe(cfg, d, results, P);
  }
  writeJson(P.ev('functional.json'), {
    generatedAt: new Date().toISOString(), mode, profile: profile?.id ?? null, results, signals,
    safety: 'Pruebas no intrusivas: no se envió ningún formulario, no se creó cuenta ni se modificaron datos. No se accionaron botones de envío, compra, reserva ni favoritos.',
  });
}
