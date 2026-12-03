/**
 * Clasificación de URLs devueltas por una búsqueda web: ¿es el sitio propio de una empresa local o un intermediario?
 * Puro y sin red. Las listas son conservadoras: lo que no figura se considera «candidato» y recién se acepta tras verificarlo.
 */

const AR_SECOND_LEVEL = new Set(['com.ar', 'org.ar', 'net.ar', 'gob.ar', 'gov.ar', 'edu.ar', 'tur.ar', 'mil.ar', 'int.ar', 'coop.ar', 'mutual.ar', 'com.br', 'co.uk']);

/** Dominio registrable: «www.hotel.com.ar» → «hotel.com.ar». */
export function registrable(host: string): string {
  const h = host.toLowerCase().replace(/^www\d?\./, '').replace(/\.$/, '');
  const p = h.split('.');
  if (p.length <= 2) return h;
  const sl = p.slice(-2).join('.');
  return AR_SECOND_LEVEL.has(sl) || (p[p.length - 1].length === 2 && ['com', 'org', 'net', 'gob', 'gov', 'edu', 'co', 'mil', 'gub', 'tur', 'int', 'coop'].includes(p[p.length - 2])) ? p.slice(-3).join('.') : sl;
}

export type Kind = 'propio-candidato' | 'red-social' | 'portal' | 'directorio' | 'marketplace' | 'gobierno' | 'medio' | 'plataforma-gratuita' | 'otro';

const SOCIAL = ['facebook.com', 'fb.com', 'fb.me', 'instagram.com', 'linkedin.com', 'twitter.com', 'x.com', 'tiktok.com', 'youtube.com', 'youtu.be', 'linktr.ee', 'wa.me', 'whatsapp.com', 'pinterest.com', 'telegram.me', 't.me', 'threads.net', 'linkin.bio', 'beacons.ai', 'bio.site', 'taplink.cc', 'flickr.com'];
const MARKETPLACE = ['mercadolibre.com.ar', 'mercadolibre.com', 'mercadoshops.com.ar', 'olx.com.ar', 'tiendanube.com', 'articulo.mercadolibre.com.ar', 'amazon.com', 'alibaba.com', 'cuspide.com'];
const PORTAL = [
  // inmuebles y autos
  'zonaprop.com.ar', 'argenprop.com', 'properati.com.ar', 'inmuebles24.com', 'remax.com.ar', 'autocosmos.com.ar', 'deruedas.com.ar', 'elcerokm.com', 'demotores.com.ar', 'kavak.com', 'carsmarket.com.ar', 'elmejortrato.com.ar',
  // turismo
  'booking.com', 'tripadvisor.com', 'tripadvisor.com.ar', 'tripadvisor.es', 'hotels.com', 'expedia.com', 'despegar.com.ar', 'despegar.com', 'atrapalo.com', 'kayak.com', 'es.kayak.com', 'trivago.com.ar', 'trivago.com', 'airbnb.com', 'airbnb.com.ar', 'momondo.es', 'momondo.com', 'welcomeargentina.com', 'cvent.com', 'viamichelin.fr', 'viamichelin.it', 'wyndhamhotels.com', 'easyjet.com', 'meetings-conventions.com', 'travelweekly-asia.com', 'agoda.com', 'planetofhotels.com', 'hostelworld.com', 'tripadvisor.com.ar',
  // salud, educación, empleo
  'doctoralia.com.ar', 'buscofacil.com', 'universia.net', 'universidades.com.ar', 'zonajobs.com.ar', 'computrabajo.com.ar', 'bumeran.com.ar', 'indeed.com', 'jooble.org',
];
const DIRECTORIO = ['educaedu.com.ar', 'buscouniversidad.com.ar', 'medicosenargentina.com', 'hotels-argentina.net', 'com-website.com', 'carros.com', 'homu.com.ar', 'scribd.com', 'minorhotels.com', 'doctoralia.com.ar', 'tuugo.com.ar', 'cybo.com', 'tavily.com', 'infoisinfo-ar.com', 'paginasamarillas.com.ar', 'guialocal.com.ar', 'cylex.com.ar', 'cybo.com', 'yelp.com', 'foursquare.com', 'indicadores.ar', 'cuitonline.com', 'dateas.com', 'argentina.gob.ar', 'infocif.es', 'empresite.eleconomista.es', 'guiaargentina.com', 'guiaindustrial.com.ar', 'cuitonline.com', 'mapcarta.com', 'waze.com', 'google.com', 'goo.gl', 'maps.app.goo.gl', 'bing.com', 'duckduckgo.com', 'wikipedia.org', 'wikidata.org', 'openstreetmap.org', 'tomtom.com', 'hotfrog.com.ar', 'infoisinfo.com.ar', 'solofutbol.com', 'argentinaturismo.com', 'tuguiaonline.com.ar', 'clubes.com.ar', 'colegios.com.ar', 'buscacolegio.com', 'educacion.gob.ar', 'tripadvisor.com.ar'];
const DIRECTORY_WORD_RX = /(^|[.-])(directorio|guia|guias|clasificados|buscador|buscouni|encuentra|portal)([.-]|\d|$)|(medicos|hoteles|inmuebles|autos|propiedades)(en|-en-)argentina/i;
const MEDIO_RX = /(^|\.)(lanacion|clarin|infobae|pagina12|perfil|ambito|cronista|eldia|losandes|lavoz|diarioepoca|elterritorio|diariochaco|ahoraformosa|laopinionformosa|formosanoticias|diariolaMa(ñ|n)ana|fmcomunicacion|radioformosa)\./i;
const FREE_PLATFORM_RX = /(^|\.)(sites\.google\.com|wixsite\.com|wix\.com|blogspot\.com|blogspot\.com\.ar|wordpress\.com|weebly\.com|godaddysites\.com|mitiendanube\.com|negocio\.site|business\.site|carrd\.co|webnode\.com\.ar|jimdosite\.com|myshopify\.com|squarespace\.com)$/i;

const inList = (dom: string, list: string[]) => list.some((d) => dom === d || dom.endsWith(`.${d}`));
/** Distancia de edición simple, para detectar dominios sociales mal escritos («facebok.com»). */
function lev(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
const SOCIAL_NAMES = ['facebook', 'instagram', 'linkedin', 'twitter', 'tiktok', 'youtube', 'whatsapp', 'mercadolibre'];
const looksLikeSocialTypo = (dom: string) => { const n = dom.split('.')[0]; return !SOCIAL_NAMES.includes(n) && SOCIAL_NAMES.some((s) => n.length >= 6 && lev(n, s) <= 2); };

export interface Classified { url: string; host: string; domain: string; kind: Kind; reason: string }

export function classifyUrl(raw: string): Classified {
  let host = '';
  try { host = new URL(/^https?:\/\//i.test(raw) ? raw : `http://${raw}`).hostname.toLowerCase(); } catch { return { url: raw, host: '', domain: '', kind: 'otro', reason: 'URL inválida' }; }
  const domain = registrable(host);
  const mk = (kind: Kind, reason: string): Classified => ({ url: raw, host, domain, kind, reason });
  if (inList(domain, SOCIAL)) return mk('red-social', 'red social');
  if (looksLikeSocialTypo(domain)) return mk('red-social', 'dominio parecido a una red social (posible error de tipeo)');
  if (inList(domain, MARKETPLACE) || /(^|\.)mercadolibre\./.test(host)) return mk('marketplace', 'marketplace');
  if (inList(domain, PORTAL)) return mk('portal', 'portal intermediario');
  if (DIRECTORY_WORD_RX.test(domain)) return mk('directorio', 'el nombre del dominio indica un directorio o buscador');
  if (FREE_PLATFORM_RX.test(host)) return { url: raw, host, domain: host, kind: 'plataforma-gratuita', reason: 'subdominio de una plataforma gratuita (puede ser propio; confirmar)' };
  if (/(^|.)google.[a-z.]{2,}$/.test(host)) return mk('directorio', 'buscador');
  if (inList(domain, DIRECTORIO)) return mk('directorio', 'directorio o buscador');
  if (/\.(gob|gov)\.ar$/.test(domain) || domain === 'gob.ar') return mk('gobierno', 'sitio oficial del Estado (no es una empresa)');
  if (MEDIO_RX.test(host)) return mk('medio', 'medio de comunicación');
  return mk('propio-candidato', 'dominio no listado como intermediario');
}

/** Lista de dominios a excluir en la búsqueda misma (ahorra lugares de resultado sin costo extra). */
export const EXCLUDE_DOMAINS = [...SOCIAL, ...MARKETPLACE, ...PORTAL, ...DIRECTORIO].filter((d, i, a) => a.indexOf(d) === i && !d.includes('maps.app') && d !== 'google.com' ? true : false).slice(0, 140);

const STOP = new Set(['hotel', 'hoteles', 'apart', 'de', 'del', 'la', 'el', 'los', 'las', 'y', 'e', 'sa', 'srl', 'sas', 'formosa', 'hospedaje', 'residencial', 'inmobiliaria', 'propiedades', 'automotores', 'club', 'centro', 'instituto', 'colegio', 'escuela', 'clinica', 'sanatorio', 'estudio', 'constructora', 'servicios', 'sociedad', 'anonima', 'ltda', 'com', 'ar']);
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** Palabras distintivas del nombre de una empresa (sin rubros ni formas societarias). */
export function distinctiveTokens(name: string): string[] {
  return norm(name).replace(/[^a-z0-9ñ ]+/g, ' ').split(/\s+/).filter((t) => t.length >= 3 && !STOP.has(t));
}
/** Proporción de palabras distintivas del nombre presentes en el texto (título, contenido, dominio). */
export function nameMatch(name: string, text: string): { tokens: string[]; hit: string[]; ratio: number } {
  const tokens = distinctiveTokens(name), t = norm(text).replace(/[^a-z0-9 ]+/g, ' ');
  const squashed = t.replace(/\s+/g, '');
  const hit = tokens.filter((k) => t.includes(k) || squashed.includes(k));
  return { tokens, hit, ratio: tokens.length ? hit.length / tokens.length : 0 };
}
/** ¿El texto sugiere que la empresa es de Formosa? (localidad o característica telefónica 370). */
export const looksLocal = (text: string) => /formosa|\b0?370\b|\(0?370\)|\+?54\s?9?\s?370/i.test(text);

export type Confidence = 'confirmado' | 'plausible' | 'dudoso';
/** Primer tramo del título de una página, sin lemas («Aurora Propiedades | Inmobiliaria en Formosa» → «Aurora Propiedades»). */
export function cleanTitle(title: string): string {
  const first = title.split(/\s+[|–—-]\s+|\s*[|:]\s*/)[0]?.trim() ?? '';
  return (first.length >= 3 ? first : title.trim()).slice(0, 80);
}
const PHONE_370 = /(\(0?370\)|\+?54\s?9?\s?370|\b0?370\s?[-)]?\s?4\d{2})/;
/**
 * Qué tan probable es que el dominio sea el sitio propio de una empresa local. Que el texto diga «Formosa» NO alcanza por sí solo:
 * hace falta además que el nombre de la empresa figure en el dominio, o varias señales locales independientes.
 * «confirmado» solo se alcanza con una corroboración externa (misma empresa en otra fuente, teléfono coincidente o confirmación manual).
 */
export function assessSite(i: { domain: string; kind: Kind; title: string; content: string; corroborated?: boolean }): { confidence: Confidence; signals: string[]; doubts: string[] } {
  const signals: string[] = [], doubts: string[] = [];
  const name = cleanTitle(i.title), squashed = i.domain.replace(/[^a-z0-9]/g, '');
  const identity = distinctiveTokens(name).some((t) => squashed.includes(t));
  if (identity) signals.push('el nombre figura en el dominio');
  let local = 0;
  if (looksLocal(i.title)) { local++; signals.push('Formosa en el título'); }
  if (looksLocal(i.content)) { local++; signals.push('Formosa en el texto'); }
  if (PHONE_370.test(`${i.title} ${i.content}`)) { local++; signals.push('teléfono con característica 370'); }
  if (/formosa|fsa/.test(i.domain)) { local++; signals.push('Formosa en el dominio'); }
  if (i.kind === 'plataforma-gratuita') doubts.push('subdominio de una plataforma gratuita');
  if (!identity) doubts.push('el nombre no se reconoce en el dominio');
  if (local === 0) doubts.push('sin señales locales');
  else if (local === 1 && !identity) doubts.push('una sola mención de Formosa no alcanza');
  let confidence: Confidence = (identity && local >= 1) || local >= 3 ? 'plausible' : 'dudoso';
  if (i.kind === 'plataforma-gratuita' && confidence === 'plausible' && !identity) confidence = 'dudoso';
  if (i.corroborated && confidence === 'plausible') { confidence = 'confirmado'; signals.push('corroborado por otra fuente'); }
  return { confidence, signals, doubts };
}
