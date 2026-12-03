import { createHash } from 'node:crypto';

const strip = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
export const clean = (s: unknown) => (s == null ? '' : String(s)).replace(/\s+/g, ' ').trim();

const LEGAL = new Set(['sa', 'srl', 'sas', 'sh', 'sociedad', 'anonima', 'responsabilidad', 'limitada', 'cia', 'ltda', 'inc', 'llc']);
/** Clave de comparación de nombres: sin acentos, minúsculas, sin puntuación ni formas societarias. */
export function nameKey(s: string): string {
  const t = strip(s).toLowerCase().replace(/[.,]/g, '').replace(/[^a-z0-9]+/g, ' ').split(' ').filter((w) => w && !LEGAL.has(w));
  return t.join(' ');
}
export const cityKey = (s: string | null | undefined) => (s ? strip(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() : '');

/** Dominio normalizado desde una URL o un dominio. Rechaza IP, localhost y dominios sin punto salvo allowPrivate (solo fixtures). */
export function normDomain(raw: unknown, allowPrivate = false): { domain: string; website: string } | { error: string } | null {
  const t = clean(raw);
  if (!t) return null;
  let host: string, port = '', proto = 'https:';
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`);
    host = u.hostname.toLowerCase();
    if (allowPrivate) { port = u.port ? `:${u.port}` : ''; proto = u.protocol; } // solo fixtures locales: se conserva el puerto y el protocolo
  } catch { return { error: `sitio web inválido: ${t}` }; }
  host = host.replace(/\.$/, '').replace(/^www\./, '');
  if (!allowPrivate) {
    if (!host.includes('.') || /^\d+(\.\d+){3}$/.test(host) || /(^|\.)(localhost|local|internal|lan|intranet)$/.test(host) || host.includes(':')) return { error: `dominio no permitido (interno o sin punto): ${host}` };
  }
  if (!/^[a-z0-9.-]+$/.test(host)) return { error: `dominio con caracteres no válidos: ${host}` };
  return { domain: host + port, website: `${proto}//${host}${port}/` };
}

export const SECTORS: Record<string, string[]> = {
  'comercio-electronico': ['comercio electronico', 'ecommerce', 'e-commerce', 'tienda online', 'tienda', 'tiendas online', 'venta online'],
  salud: ['salud', 'clinica', 'consultorio', 'medico', 'odontologia', 'odontologo', 'kinesiologia', 'psicologia', 'farmacia'],
  gastronomia: ['gastronomia', 'restaurante', 'restaurant', 'parrilla', 'bar', 'cafe', 'cafeteria', 'pizzeria', 'delivery', 'comidas'],
  hoteleria: ['hoteleria', 'hotel', 'hosteria', 'alojamiento', 'turismo', 'cabanas', 'hostel'],
  inmobiliaria: ['inmobiliaria', 'inmobiliarias', 'bienes raices', 'propiedades'],
  'servicios-profesionales': ['servicios profesionales', 'estudio contable', 'estudio juridico', 'abogado', 'abogados', 'contador', 'contadores', 'consultoria', 'arquitecto', 'escribania'],
  construccion: ['construccion', 'constructora', 'obras', 'corralon', 'ferreteria'],
  educacion: ['educacion', 'instituto', 'colegio', 'escuela', 'academia', 'capacitacion', 'universidad'],
  automotores: ['automotores', 'automotor', 'concesionaria', 'autos', 'taller mecanico', 'gomeria', 'repuestos'],
  'comercio-local': ['comercio local', 'comercio', 'negocio', 'local', 'kiosco', 'libreria', 'indumentaria', 'ropa'],
};
export function normSector(raw: unknown): { sector: string; raw: string } | null {
  const r = clean(raw);
  if (!r) return null;
  const k = strip(r).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  for (const [id, aliases] of Object.entries(SECTORS)) if (id.replace(/-/g, ' ') === k || aliases.some((a) => a === k)) return { sector: id, raw: r };
  for (const [id, aliases] of Object.entries(SECTORS)) if (aliases.some((a) => a.length >= 5 && k.includes(a))) return { sector: id, raw: r };
  return { sector: 'otro', raw: r };
}

const PROVINCES = ['Buenos Aires', 'Catamarca', 'Chaco', 'Chubut', 'Córdoba', 'Corrientes', 'Entre Ríos', 'Formosa', 'Jujuy', 'La Pampa', 'La Rioja', 'Mendoza', 'Misiones', 'Neuquén', 'Río Negro', 'Salta', 'San Juan', 'San Luis', 'Santa Cruz', 'Santa Fe', 'Santiago del Estero', 'Tierra del Fuego', 'Tucumán', 'Ciudad Autónoma de Buenos Aires'];
export function normProvince(raw: unknown): string | null {
  const r = clean(raw);
  if (!r) return null;
  const k = strip(r).toLowerCase();
  if (k === 'caba' || k === 'capital federal') return 'Ciudad Autónoma de Buenos Aires';
  if (k === 'bs as' || k === 'bs. as.') return 'Buenos Aires';
  return PROVINCES.find((p) => strip(p).toLowerCase() === k) ?? r;
}
export const normCountry = (raw: unknown) => { const r = clean(raw); if (!r) return null; return /^ar(gentina)?$/i.test(strip(r)) ? 'Argentina' : r; };

const SOCIAL_HOSTS: Record<string, RegExp> = { instagram: /(^|\.)instagram\.com$/, facebook: /(^|\.)(facebook|fb)\.com$/, linkedin: /(^|\.)linkedin\.com$/, tiktok: /(^|\.)tiktok\.com$/, youtube: /(^|\.)youtube\.com$/, x: /(^|\.)(x|twitter)\.com$/ };
export function normSocial(kind: string, raw: unknown): { url: string } | { error: string } | null {
  const t = clean(raw);
  if (!t) return null;
  if (!SOCIAL_HOSTS[kind]) return { error: `red social desconocida: ${kind}` };
  const cand = /^https?:\/\//i.test(t) ? t : /^@?[\w.]+$/.test(t) ? `https://${kind}.com/${t.replace(/^@/, '')}` : `https://${t}`;
  try {
    const u = new URL(cand);
    if (!SOCIAL_HOSTS[kind].test(u.hostname.toLowerCase())) return { error: `${kind}: la URL no corresponde a ${kind}` };
    return { url: `https://${u.hostname.toLowerCase()}${u.pathname.replace(/\/$/, '')}` };
  } catch { return { error: `${kind}: URL inválida` }; }
}

/** ID estable: se calcula una sola vez con la identidad inicial (dominio, o nombre+localidad) y no cambia si luego se agrega o corrige el sitio. */
export function companyId(domain: string | null, name: string, city: string | null | undefined): string {
  const basis = domain ? `d:${domain}` : `n:${nameKey(name)}|${cityKey(city)}`;
  return 'emp_' + createHash('sha1').update(basis).digest('hex').slice(0, 10);
}

/** ¿Nombres parecidos? Misma clave, inclusión de una en otra, o alta similitud de palabras (Jaccard ≥ 0,8). */
export function similarNames(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const A = new Set(a.split(' ')), B = new Set(b.split(' '));
  const inter = [...A].filter((x) => B.has(x)).length;
  const jac = inter / (A.size + B.size - inter);
  const contains = (a.length >= 6 && b.includes(a)) || (b.length >= 6 && a.includes(b));
  return jac >= 0.8 || contains;
}
