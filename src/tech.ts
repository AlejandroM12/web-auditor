import { isUnsafeUrl } from './navigation';
export interface TechHit { name: string; evidence: string[]; confidence: 'Alta' | 'Media' | 'Baja'; category: 'cms' | 'ecommerce' | 'framework' | 'analytics' | 'marketing' | 'widget' | 'infra' | 'ui' | 'payments' }

export interface TechInput { html: string; headers: Record<string, string>; hosts: string[]; scripts: string[]; bundleText?: string; setCookies?: string[] }

interface Sig { name: string; category: TechHit['category']; test: (i: TechInput) => string | null; confidence: 'Alta' | 'Media' | 'Baja' }

const html = (re: RegExp, label: string) => (i: TechInput) => (re.test(i.html) ? label : null);
const host = (re: RegExp, label?: string) => (i: TechInput) => { const h = i.hosts.find((x) => re.test(x)); return h ? `${label ?? 'Solicitudes a'} ${h}` : null; };
const header = (name: string, re: RegExp) => (i: TechInput) => (re.test(i.headers[name] ?? '') ? `Cabecera ${name}: ${i.headers[name]}` : null);
const bundle = (re: RegExp, label: string) => (i: TechInput) => (i.bundleText && re.test(i.bundleText) ? label : null);
const first = (...fs: ((i: TechInput) => string | null)[]) => (i: TechInput) => { for (const f of fs) { const r = f(i); if (r) return r; } return null; };

/** Firmas de tecnologías públicas. Cada detección declara su evidencia; sin evidencia no se afirma nada. */
const SIGS: Sig[] = [
  { name: 'WordPress', category: 'cms', confidence: 'Alta', test: first(html(/<meta[^>]+name=["']generator["'][^>]+WordPress/i, 'meta generator: WordPress'), html(/\/wp-content\/|\/wp-includes\//, 'rutas /wp-content/ o /wp-includes/ en el HTML'), header('link', /wp-json/)) },
  { name: 'WooCommerce', category: 'ecommerce', confidence: 'Alta', test: first(html(/woocommerce/i, 'referencias a woocommerce en el HTML'), html(/wc-ajax|wc_add_to_cart/, 'scripts wc-ajax')) },
  { name: 'Elementor', category: 'ui', confidence: 'Alta', test: html(/elementor-(?:section|widget|element)|\/elementor\//i, 'clases/rutas de Elementor') },
  { name: 'Shopify', category: 'ecommerce', confidence: 'Alta', test: first(host(/cdn\.shopify\.com|myshopify\.com/), html(/Shopify\.theme|cdn\.shopify\.com/, 'referencias a cdn.shopify.com / Shopify.theme'), header('x-shopid', /./)) },
  { name: 'Tiendanube / Nuvemshop', category: 'ecommerce', confidence: 'Alta', test: first(html(/tiendanube|nuvemshop/i, 'referencias a tiendanube/nuvemshop'), host(/tiendanube|nuvemshop/)) },
  { name: 'Wix', category: 'cms', confidence: 'Alta', test: first(host(/wixstatic\.com|parastorage\.com/), header('x-wix-request-id', /./), html(/wix\.com|wixstatic/i, 'referencias a Wix')) },
  { name: 'Squarespace', category: 'cms', confidence: 'Alta', test: first(host(/squarespace\.com|sqspcdn/), html(/Static\.SQUARESPACE_CONTEXT/, 'Static.SQUARESPACE_CONTEXT')) },
  { name: 'Webflow', category: 'cms', confidence: 'Alta', test: first(html(/<html[^>]+data-wf-(?:page|site)/i, 'atributos data-wf-*'), host(/webflow\.(com|io)/)) },
  { name: 'Magento / Adobe Commerce', category: 'ecommerce', confidence: 'Media', test: html(/Mage\.Cookies|\/static\/frontend\/|mage\/cookies/, 'rutas /static/frontend o Mage.Cookies') },
  { name: 'PrestaShop', category: 'ecommerce', confidence: 'Alta', test: first(html(/<meta[^>]+generator[^>]+PrestaShop/i, 'meta generator PrestaShop'), html(/prestashop/i, 'referencias a prestashop')) },
  { name: 'Mercado Shops / Mercado Libre', category: 'ecommerce', confidence: 'Media', test: host(/mercadoshops|mercadolibre|mlstatic/) },
  { name: 'Next.js', category: 'framework', confidence: 'Alta', test: first(html(/\/_next\/static|__NEXT_DATA__/, 'rutas /_next/static o __NEXT_DATA__'), header('x-powered-by', /Next\.js/i)) },
  { name: 'Nuxt', category: 'framework', confidence: 'Alta', test: html(/\/_nuxt\/|__NUXT__/, 'rutas /_nuxt o __NUXT__') },
  { name: 'Gatsby', category: 'framework', confidence: 'Alta', test: html(/id="___gatsby"|\/page-data\//, '#___gatsby o /page-data/') },
  { name: 'Angular', category: 'framework', confidence: 'Alta', test: html(/<app-root|ng-version=/, '<app-root> / ng-version') },
  { name: 'Vue', category: 'framework', confidence: 'Media', test: first(html(/data-v-[0-9a-f]{6,}|id="app"[^>]*data-server-rendered/, 'atributos data-v-*'), bundle(/__VUE__|Vue\.version/, 'cadenas de Vue en el bundle')) },
  { name: 'React', category: 'framework', confidence: 'Media', test: first(html(/data-reactroot|__REACT_DEVTOOLS_GLOBAL_HOOK__/, 'marcadores de React en el HTML'), bundle(/react-dom|\$\$typeof/, 'cadenas de React en el bundle')) },
  { name: 'jQuery', category: 'framework', confidence: 'Media', test: first((i) => (i.scripts.find((s) => /jquery/i.test(s)) ? 'script jQuery cargado' : null), html(/jquery(?:\.min)?\.js/i, 'referencia a jquery.js')) },
  { name: 'Bootstrap', category: 'ui', confidence: 'Media', test: first((i) => (i.scripts.find((s) => /bootstrap/i.test(s)) ? 'script Bootstrap cargado' : null), html(/bootstrap(?:\.min)?\.css|class="[^"]*\bcol-(?:md|lg)-\d/, 'CSS/clases de Bootstrap')) },
  { name: 'Tailwind CSS', category: 'ui', confidence: 'Baja', test: html(/class="[^"]*\b(?:flex|grid) [^"]*(?:md|lg):/, 'clases utilitarias con prefijos de breakpoint') },
  { name: 'Google Analytics 4 / GTM', category: 'analytics', confidence: 'Alta', test: host(/googletagmanager|google-analytics/) },
  { name: 'Meta Pixel', category: 'marketing', confidence: 'Alta', test: first(host(/connect\.facebook\.net/), html(/fbq\(['"]init/, 'fbq("init") en el HTML')) },
  { name: 'Google reCAPTCHA', category: 'widget', confidence: 'Alta', test: host(/recaptcha|gstatic\.com\/recaptcha/) },
  { name: 'Google Maps (embed/API)', category: 'widget', confidence: 'Alta', test: first(host(/maps\.googleapis|maps\.google\.com/), html(/google\.com\/maps\/embed/, 'iframe de Google Maps')) },
  { name: 'OpenStreetMap / Leaflet', category: 'widget', confidence: 'Media', test: first(host(/openstreetmap/), bundle(/leaflet/i, 'cadena "leaflet" en el bundle')) },
  { name: 'WhatsApp (enlaces wa.me)', category: 'widget', confidence: 'Alta', test: html(/https?:\/\/(?:wa\.me|api\.whatsapp\.com|web\.whatsapp\.com)\//, 'enlaces a wa.me / api.whatsapp.com') },
  { name: 'Calendly / reservas externas', category: 'widget', confidence: 'Alta', test: host(/calendly\.com|agendapro|reservio|mercadoturnos|timify|setmore/) },
  { name: 'Mercado Pago', category: 'payments', confidence: 'Alta', test: host(/mercadopago|mpago\.la/) },
  { name: 'Stripe / PayPal', category: 'payments', confidence: 'Alta', test: host(/stripe\.com|paypal\.com/) },
  { name: 'Chat en vivo (Tawk.to, Crisp, Intercom, Tidio…)', category: 'widget', confidence: 'Alta', test: host(/tawk\.to|crisp\.chat|intercom|tidio|zopim|livechat/) },
  { name: 'Firebase', category: 'infra', confidence: 'Alta', test: host(/firebase|firestore\.googleapis/) },
  { name: 'Cloudflare', category: 'infra', confidence: 'Alta', test: first(header('server', /cloudflare/i), header('cf-ray', /./)) },
  { name: 'Vercel', category: 'infra', confidence: 'Alta', test: first(header('server', /Vercel/i), header('x-vercel-id', /./)) },
  { name: 'Netlify', category: 'infra', confidence: 'Alta', test: first(header('server', /Netlify/i), header('x-nf-request-id', /./)) },
  { name: 'GitHub Pages', category: 'infra', confidence: 'Alta', test: header('server', /GitHub\.com/i) },
];

export function detectTech(i: TechInput): TechHit[] {
  const out: TechHit[] = [];
  for (const s of SIGS) {
    let ev: string | null = null;
    try { ev = s.test(i); } catch { ev = null; }
    if (ev) out.push({ name: s.name, category: s.category, confidence: s.confidence, evidence: [ev] });
  }
  const server = i.headers['server'];
  if (server && !out.some((o) => o.category === 'infra' && new RegExp(o.name.split(' ')[0], 'i').test(server))) out.push({ name: `Servidor web: ${server}`, category: 'infra', confidence: 'Alta', evidence: [`Cabecera Server: ${server}`] });
  return out;
}

/** Hosts que pertenecen a la propia plataforma de la tienda (CDN de medios): no cuentan como «terceros» del negocio. Solo hosts confirmados. */
export const PLATFORM_HOSTS = /(^|\.)(mitiendanube\.com|tiendanube\.com|nuvemshop\.com\.br|myshopify\.com|cdn\.shopify\.com|wixstatic\.com|parastorage\.com)$/i;
export const isPlatformHost = (h: string) => PLATFORM_HOSTS.test(h);

/** Compatibilidad: ver src/navigation.ts (política conservadora de navegación). */
export const isUnsafeCrawlUrl = (u: string) => isUnsafeUrl(u);
