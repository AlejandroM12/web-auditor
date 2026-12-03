import type { DiscoverResult } from './phases/discover';

export type PageRole = 'home' | 'contact' | 'product' | 'category' | 'cart' | 'booking' | 'menu' | 'search' | 'about' | 'blog' | 'legal' | 'other';

/** Palabras (es/en) que identifican el rol de una página por URL y texto de enlace/título. Heurística sin conocimiento de sector. */
const ROLE_RULES: [PageRole, RegExp][] = [
  ['cart', /\b(carrito|cart|checkout|basket|finalizar-compra|pago)\b/i],
  ['booking', /\b(turno|turnos|reserva|reservas|reservar|agendar|agenda|cita|citas|appointment|booking|book)\b/i],
  ['contact', /\b(contacto|contactanos|contactenos|contact|escribinos|consultas?|ubicacion|donde-estamos|como-llegar)\b/i],
  ['menu', /\b(menu|carta|platos|cocina|bebidas|delivery|pedidos?)\b/i],
  ['product', /\b(producto|productos|product|products|item|articulo|p\/\d+|shop\/.+)\b/i],
  ['category', /\b(categoria|categorias|category|collections?|coleccion|catalogo|tienda|shop|store|servicios?|especialidades|profesionales)\b/i],
  ['search', /\b(buscar|busqueda|search)\b/i],
  ['about', /\b(nosotros|quienes-somos|about|empresa|equipo|historia)\b/i],
  ['blog', /\b(blog|noticias|novedades|news|articulos)\b/i],
  ['legal', /\b(terminos|condiciones|privacidad|politica|legal|cookies|terms|privacy)\b/i],
];

// Prioridad para elegir muestra: páginas que concentran conversión primero
export const ROLE_PRIORITY: PageRole[] = ['home', 'contact', 'booking', 'product', 'category', 'menu', 'cart', 'search', 'about', 'other', 'blog', 'legal'];

const strip = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function classifyPage(url: string, hint = ''): PageRole {
  let path = '/';
  try { path = new URL(url).pathname; } catch { /* usa raíz */ }
  if (path === '/' || path === '') return 'home';
  const hay = strip(decodeURIComponent(path).replace(/[\/_]/g, ' ').replace(/ +/g, ' ') + ' ' + hint);
  const hayPath = strip(decodeURIComponent(path));
  for (const [role, re] of ROLE_RULES) if (re.test(hayPath.replace(/[\/_]/g, '-')) || re.test(hay)) return role;
  return 'other';
}

export const rolePriority = (r: PageRole) => ROLE_PRIORITY.indexOf(r);

/**
 * Selecciona páginas representativas sin conocer el sector: home primero, luego una por cada rol/forma de URL
 * ordenadas por prioridad de conversión. `max` limita la cantidad.
 */
export function pickPages(d: DiscoverResult, base: string, max = Infinity): string[] {
  const ok = d.pages.filter((p) => p.status === 200 && p.url.startsWith(base));
  const withRole = ok.map((p, i) => ({ p, i, role: classifyPage(p.url, `${p.title} ${p.h1.join(' ')}`) }));
  const sorted = [...withRole].sort((a, b) => rolePriority(a.role) - rolePriority(b.role) || a.i - b.i);
  const out: string[] = [];
  const shapes = new Set<string>(), roles = new Map<PageRole, number>();
  for (const { p, role } of sorted) {
    if (shapes.has(p.shape)) continue;
    // como máximo 2 páginas del mismo rol (salvo home)
    if ((roles.get(role) ?? 0) >= 2) continue;
    shapes.add(p.shape); roles.set(role, (roles.get(role) ?? 0) + 1);
    out.push(p.url);
  }
  const home = out.find((u) => classifyPage(u) === 'home');
  const rest = out.filter((u) => u !== home);
  return (home ? [home, ...rest] : rest).slice(0, max);
}

/** URL de un sitemap. Cuenta todas las <loc>; las del mismo sitio (con o sin www) se normalizan al origen auditado. */
export function sitemapLocs(body: string, base: URL): { total: number; sameSite: string[] } {
  const all = [...body.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\s\]]+)/g)].map((m) => m[1]);
  const bare = (h: string) => h.replace(/^www\./, '');
  const sameSite: string[] = [];
  for (const u of all) {
    try { const x = new URL(u); if (bare(x.hostname) === bare(base.hostname)) { x.protocol = base.protocol; x.host = base.host; sameSite.push(x.toString()); } } catch { /* URL inválida */ }
  }
  return { total: all.length, sameSite };
}
