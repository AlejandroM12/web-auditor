import type { Draft, Evidence } from '../../src/profile';

/** One site-specific rule. A rule that repeats the key of a generic one replaces it. */
export function findings(ev: Evidence): Draft[] {
  const pages: { url: string }[] = ev.discover?.pages ?? [];
  const listings = pages.filter((p) => /\/propiedad\/[^/]+$/.test(p.url));
  const opaque = listings.filter((p) => /\/propiedad\/[A-Za-z0-9]{16,}$/.test(p.url));
  if (!opaque.length) return [];
  return [{
    key: 'example-listing-urls', category: 'SEO', severity: 'Bajo', complexity: 'Media',
    title: 'Las fichas usan identificadores opacos en la URL',
    url: opaque[0].url, evidence: ['evidence/discover.json → pages'],
    description: `${opaque.length} de ${listings.length} fichas observadas usan un identificador sin tipo, operación ni zona.`,
    steps: ['Revisar una ficha y comparar su URL con el título visible'],
    impact: 'Las URL descriptivas ayudan a entender el resultado en buscadores.',
    recommendation: 'Agregar un tramo legible (tipo, operación, zona) antes del identificador.',
    confidence: 'Media',
  } as unknown as Draft];
}
