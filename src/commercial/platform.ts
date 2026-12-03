/**
 * Viabilidad de cada mejora según la plataforma del sitio. Es una ORIENTACIÓN, nunca una promesa:
 * en sitios sobre plataformas alojadas (Tiendanube, Shopify, Wix) muchas cosas dependen de lo que la plataforma y
 * las apps instaladas permiten, y solo se confirman con acceso al panel y a la plantilla.
 */
export type Via = 'configuracion' | 'plantilla' | 'integracion' | 'desarrollo' | 'plataforma' | 'por-confirmar';
export const VIA_LABEL: Record<Via, string> = {
  configuracion: 'Configuración', plantilla: 'Personalización de la plantilla', integracion: 'Integración / aplicación externa',
  desarrollo: 'Desarrollo personalizado', plataforma: 'Limitación de la plataforma', 'por-confirmar': 'Por confirmar',
};
export const VIA_HELP: Record<Via, string> = {
  configuracion: 'Se resuelve desde el panel de la tienda o con ajustes de contenido; no requiere programar.',
  plantilla: 'Requiere editar el código de la plantilla (HTML/CSS/JS), si la plataforma lo permite.',
  integracion: 'Depende de una aplicación o servicio externo: se desactiva, se reemplaza o se consulta a su proveedor.',
  desarrollo: 'Requiere desarrollo a medida (por ejemplo una función nueva o una integración propia).',
  plataforma: 'La plataforma lo define: no se puede cambiar directamente; solo se puede consultar a su soporte.',
  'por-confirmar': 'Depende de cómo esté construido el sitio; se confirma con acceso.',
};

export interface Platform { id: 'tiendanube' | 'shopify' | 'wix'; name: string }

export function platformOf(techs: { name: string; confidence?: string }[] = []): Platform | null {
  const has = (re: RegExp) => techs.find((t) => re.test(t.name) && (t.confidence ?? 'Alta') === 'Alta');
  if (has(/Tiendanube/i)) return { id: 'tiendanube', name: 'Tiendanube' };
  if (has(/^Shopify/i)) return { id: 'shopify', name: 'Shopify' };
  if (has(/^Wix/i)) return { id: 'wix', name: 'Wix' };
  return null;
}

export interface Viability { via: Via; label: string; note: string }
const CONFIRM = ' Viabilidad por confirmar con acceso al panel y a la plantilla.';

export function viabilityOf(key: string, platform: Platform | null): Viability {
  const V = (via: Via, note: string): Viability => ({ via, label: VIA_LABEL[via], note: note + CONFIRM });
  if (!platform) return V('por-confirmar', 'Depende de cómo esté construido el sitio.');
  const P = platform.name;
  if (key === 'weight' || key.startsWith('images-')) return V('configuracion', `Probablemente se mejora subiendo imágenes más livianas y revisando las apps instaladas en ${P}; no requeriría desarrollo.`);
  if (key.startsWith('lh-') || key === 'lcp' || key === 'cls') return V('plantilla', `Depende de la plantilla de ${P} y de las apps instaladas; una parte puede quedar fuera de nuestro control.`);
  if (key === 'third-party') return V('configuracion', 'Se revisan y quitan las aplicaciones, píxeles o widgets que no aporten; requiere acceso al panel.');
  if (key === 'failed-resources' || key === 'console') return V('integracion', 'Suele originarse en aplicaciones externas instaladas: se desactivan o se consulta a su proveedor.');
  if (key === 'sec-headers') return V('plataforma', `Las cabeceras de seguridad las define ${P}: no se pueden cambiar directamente; se puede consultar a su soporte.`);
  if (key === 'www') return V('configuracion', `Se resuelve en la configuración de dominios del panel de ${P}.`);
  if (['seo-dup', 'seo-desc-missing', 'seo-title-missing', 'seo-noindex'].includes(key)) return V('configuracion', `Se completan los campos de SEO de cada página o producto en el panel de ${P}.`);
  if (['seo-og', 'seo-canon', 'seo-ld', 'seo-h', 'seo-lang', 'seo-url'].includes(key)) return V('plantilla', 'Se agrega o corrige en el código de la plantilla, si la plataforma lo permite.');
  if (key === 'seo-alt') return V('configuracion', 'El texto alternativo se completa al cargar cada imagen; las imágenes de la plantilla requieren editarla.');
  if (key.startsWith('seo-sitemap')) return V('plataforma', `${P} genera el mapa del sitio; puede requerir activarlo o consultar a su soporte.`);
  if (key === 'axe-frame-title') return V('integracion', 'Proviene de contenido incrustado (apps o videos): se configura en cada aplicación.');
  if (key.startsWith('axe-') || key === 'a11y-focus' || key === 'a11y-zoom' || key.startsWith('responsive-') || key === 'form-unlabelled') return V('plantilla', 'Se corrige en el código de la plantilla; los elementos que vienen de apps de terceros quedan fuera de nuestro control.');
  if (key === 'no-contact' || key === 'no-cta' || key === 'no-whatsapp') return V('configuracion', `Suele resolverse con botones o apps de contacto disponibles para ${P}.`);
  if (key.startsWith('sector-')) return V('desarrollo', 'Podría requerir una aplicación existente o desarrollo a medida; se evalúa después de confirmar que hace falta.');
  return V('por-confirmar', 'No hay una clasificación automática para este punto.');
}
