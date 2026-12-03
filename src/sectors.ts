import type { Draft } from './profile';

export type SectorId = 'comercio-electronico' | 'salud' | 'gastronomia';
const ALIAS: Record<string, SectorId> = { tienda: 'comercio-electronico', ecommerce: 'comercio-electronico', 'comercio-electronico': 'comercio-electronico', salud: 'salud', servicios: 'salud', profesionales: 'salud', gastronomia: 'gastronomia', gastronomía: 'gastronomia', restaurante: 'gastronomia' };
export function parseSector(v: string | undefined): SectorId | undefined {
  if (!v) return undefined;
  const s = ALIAS[v.toLowerCase()];
  if (!s) throw new Error(`Sector desconocido "${v}". Usar: comercio-electronico | salud | gastronomia`);
  return s;
}

interface Expect { key: string; title: string; test: (sig: any[]) => boolean; what: string; impact: string; solution: string; severity?: Draft['severity'] }

/** Funciones que suelen esperarse en cada rubro. Se formulan SIEMPRE como hipótesis: «no detectado» no prueba que no exista. */
const EXPECT: Record<SectorId, Expect[]> = {
  'comercio-electronico': [
    { key: 'sector-no-search', title: 'No se detectó un buscador de productos', test: (s) => s.some((x) => x.search), what: 'un buscador interno', impact: 'En catálogos con varios productos, un buscador puede ayudar a encontrar lo que se busca más rápido.', solution: 'Evaluar un buscador con sugerencias y filtros.' },
    { key: 'sector-no-cart', title: 'No se detectó carrito ni botón de compra', test: (s) => s.some((x) => x.cart), what: 'carrito o botón de compra', impact: 'Si el negocio vende en línea, podría estar pidiendo a los clientes dar más pasos de los necesarios; si no vende en línea, no aplica.', solution: 'Confirmar el modelo de venta y evaluar compra en línea o consulta directa por producto.' },
    { key: 'sector-no-prices', title: 'No se detectaron precios visibles', test: (s) => s.some((x) => x.priceCount > 0), what: 'precios', impact: 'Mostrar precios o rangos puede reducir consultas para saber cuánto cuesta; en algunos rubros se omiten a propósito.', solution: 'Definir con el negocio si conviene publicar precios o «desde».' },
  ],
  salud: [
    { key: 'sector-no-booking', title: 'No se detectó una forma de pedir turno en línea', test: (s) => s.some((x) => x.booking), what: 'turnos o reservas', impact: 'Si hoy los turnos se piden solo por teléfono o mensaje, un sistema en línea podría ahorrar tiempo al personal y a los pacientes.', solution: 'Evaluar un sistema de turnos con confirmación y recordatorios automáticos.' },
    { key: 'sector-no-hours', title: 'No se detectaron horarios de atención', test: (s) => s.some((x) => x.hours), what: 'horarios', impact: 'Los horarios son de lo más buscado en este rubro; si no están a la vista, el visitante debe llamar para saberlos.', solution: 'Publicar horarios por servicio o profesional, en un lugar visible.' },
    { key: 'sector-no-address', title: 'No se detectó la dirección del consultorio', test: (s) => s.some((x) => x.address), what: 'dirección', impact: 'Sin dirección y mapa, quien quiere ir debe buscarla por otro lado.', solution: 'Mostrar dirección, mapa y cómo llegar.' },
  ],
  gastronomia: [
    { key: 'sector-no-menu', title: 'No se detectó una carta o menú', test: (s) => s.some((x) => x.menu), what: 'carta o menú', impact: 'La carta es lo que más consultan los clientes de un local gastronómico; si solo está en una imagen o en otra red, puede no verse bien en el celular.', solution: 'Publicar la carta en formato web, actualizable y legible en celular.' },
    { key: 'sector-no-hours', title: 'No se detectaron horarios', test: (s) => s.some((x) => x.hours), what: 'horarios', impact: 'Saber a qué hora abre es una consulta muy frecuente.', solution: 'Publicar horarios, incluidos feriados, en un lugar visible.' },
    { key: 'sector-no-address', title: 'No se detectó la dirección del local', test: (s) => s.some((x) => x.address), what: 'dirección', impact: 'Sin dirección y mapa, llegar al local exige buscarlo por otro medio.', solution: 'Mostrar dirección, mapa y botón para llegar.' },
  ],
};

/** Hallazgos «hipótesis» de rubro: se generan solo con sondeo previo y siempre quedan pendientes de revisión humana. */
export function sectorFindings(sector: SectorId | undefined, signals: any[], base: string): Draft[] {
  if (!sector || !signals?.length) return [];
  return EXPECT[sector].filter((e) => !e.test(signals)).map((e) => ({
    key: e.key, category: 'Comercial' as const, kind: 'hipotesis' as const, title: e.title, url: base, severity: 'Oportunidad de mejora' as const, complexity: 'Media' as const, confidence: 'Baja' as const, validation: 'pendiente-revision' as const,
    description: `En las ${signals.length} página(s) sondeadas no se detectó ${e.what} (sector: ${sector}). La detección es automática y por palabras; puede existir en otras páginas, en imágenes o en servicios externos.`,
    evidence: ['evidence/functional.json → signals'], steps: ['Revisar manualmente el sitio y confirmar si existe esta función'],
    technicalImpact: 'No aplica.', businessImpact: e.impact, solution: e.solution,
  }));
}
