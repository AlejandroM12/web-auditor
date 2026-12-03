/**
 * Política de navegación CONSERVADORA. Principio: el rastreo solo debe visitar páginas de lectura; ante la duda, NO se visita.
 * Capas (ninguna depende de conocer todas las palabras peligrosas):
 *  1. Lista blanca de parámetros de consulta: una URL con query solo se visita si TODOS sus parámetros son de navegación conocidos.
 *  2. Rutas y textos de acción (cancelar, salir, agregar, comprar, cuenta, admin…) por palabra completa, en español e inglés.
 *  3. Estructura del enlace: solo <a href> simples; se descartan los que declaran método, tienen onclick, descarga,
 *     están dentro de un <form> o abren fuera del sitio.
 *  4. Red de seguridad en el navegador (src/safety.ts): cualquier solicitud que no sea de lectura hacia el propio sitio se aborta.
 */
export interface LinkInfo {
  href: string; label?: string; rel?: string | null; download?: boolean; onclick?: boolean; dataMethod?: string | null;
  inForm?: boolean; role?: string | null; target?: string | null;
}
export interface Verdict { ok: boolean; reason?: string }

// Parámetros de navegación de solo lectura que sí se aceptan. Todo lo demás se considera potencialmente de acción.
export const SAFE_QUERY_PARAMS = new Set(['page', 'pagina', 'p', 'paged', 'pg', 'lang', 'idioma', 'categoria', 'category', 'cat']);

const ACTION_WORDS = new Set([
  'cancel', 'cancelar', 'cancelacion', 'cancellation', 'arrepentimiento', 'delete', 'eliminar', 'borrar', 'remove', 'quitar', 'clear', 'vaciar', 'destroy',
  'logout', 'signout', 'salir', 'login', 'signin', 'ingresar', 'acceder', 'register', 'registrarse', 'registro', 'signup', 'account', 'cuenta', 'perfil', 'profile',
  'admin', 'administrador', 'wp-admin', 'wp-login', 'dashboard', 'panel',
  'checkout', 'pagar', 'pago', 'pagos', 'payment', 'comprar', 'buy', 'purchase', 'agregar', 'anadir', 'add', 'cart', 'carrito', 'basket', 'bag', 'bolsa', 'wishlist', 'favoritos', 'favorite',
  'unsubscribe', 'baja', 'desuscribir', 'subscribe', 'suscribir', 'suscribirse', 'newsletter',
  'confirm', 'confirmar', 'confirmacion', 'activate', 'activar', 'reset', 'password', 'contrasena', 'recuperar', 'verify', 'verificar',
  'download', 'descargar', 'export', 'exportar', 'import', 'importar', 'upload', 'subir',
  'api', 'ajax', 'callback', 'webhook', 'oauth', 'auth', 'token', 'session', 'sesion',
  'order', 'orders', 'pedido', 'pedidos', 'reorder', 'devolucion', 'return', 'refund', 'reembolso',
  'like', 'vote', 'votar', 'follow', 'seguir', 'share', 'compartir', 'print', 'imprimir', 'send', 'enviar', 'submit', 'apply', 'aplicar', 'redeem', 'canjear',
]);

const strip = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const words = (s: string) => strip(s).split(/[^a-z0-9]+/).filter(Boolean);

/** ¿La URL, por sí sola, es segura para visitar? (parámetros de consulta en lista blanca y ninguna palabra de acción en la ruta) */
export function classifyUrl(raw: string): Verdict {
  let u: URL;
  try { u = new URL(raw); } catch { return { ok: false, reason: 'URL inválida' }; }
  if (!/^https?:$/.test(u.protocol)) return { ok: false, reason: 'protocolo no http(s)' };
  for (const [k, v] of u.searchParams) {
    if (!SAFE_QUERY_PARAMS.has(k.toLowerCase())) return { ok: false, reason: `parámetro de consulta no permitido (${k})` };
    if (!/^[\w.-]{0,40}$/.test(v)) return { ok: false, reason: `valor de parámetro no permitido (${k})` };
  }
  for (const seg of decodeURIComponent(u.pathname).split('/')) {
    for (const w of words(seg)) if (ACTION_WORDS.has(w)) return { ok: false, reason: `ruta de acción o área privada («${w}»)` };
  }
  if (u.username || u.password) return { ok: false, reason: 'URL con credenciales' };
  return { ok: true };
}

/** ¿El enlace, con su texto y atributos, es seguro? Combina URL, texto visible y estructura. */
export function classifyLink(l: LinkInfo): Verdict {
  const u = classifyUrl(l.href);
  if (!u.ok) return u;
  if (l.inForm) return { ok: false, reason: 'enlace dentro de un formulario' };
  if (l.onclick) return { ok: false, reason: 'enlace con acción de JavaScript (onclick)' };
  if (l.dataMethod && !/^get$/i.test(l.dataMethod)) return { ok: false, reason: `enlace con método ${l.dataMethod}` };
  if (l.download) return { ok: false, reason: 'enlace de descarga' };
  if (l.role && /button/i.test(l.role)) return { ok: false, reason: 'enlace con rol de botón' };
  if (l.rel && /\b(nofollow|ugc|sponsored)\b/i.test(l.rel)) return { ok: false, reason: 'enlace marcado nofollow/ugc/sponsored' };
  for (const w of words(l.label ?? '')) if (ACTION_WORDS.has(w)) return { ok: false, reason: `texto de acción («${w}»)` };
  return { ok: true };
}

/** Compatibilidad: true si la URL NO es segura. */
export const isUnsafeUrl = (u: string) => !classifyUrl(u).ok;
