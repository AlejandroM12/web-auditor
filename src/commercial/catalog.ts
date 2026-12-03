import type { Finding } from '../types';

/** Servicios que AtajoLab puede ofrecer. Un informe solo menciona los que están respaldados por hallazgos. */
export const SERVICES = [
  'Optimización de rendimiento', 'SEO técnico', 'Mejora responsive', 'Accesibilidad', 'Formularios', 'Sistemas de turnos',
  'Catálogos digitales', 'Automatización de procesos', 'Integraciones', 'Desarrollo de funcionalidades', 'Corrección de errores', 'Mantenimiento', 'Rediseño visual',
] as const;
export type Service = (typeof SERVICES)[number];

export type Area = 'Velocidad de carga' | 'Visibilidad en buscadores' | 'Uso en celulares y diseño' | 'Accesibilidad' | 'Contacto y consultas' | 'Seguridad y confianza' | 'Funcionamiento técnico';
export const AREAS: Area[] = ['Velocidad de carga', 'Visibilidad en buscadores', 'Uso en celulares y diseño', 'Accesibilidad', 'Contacto y consultas', 'Seguridad y confianza', 'Funcionamiento técnico'];

export type PlanGroup = 'Mejoras rápidas' | 'Correcciones técnicas' | 'Mejoras de experiencia de usuario' | 'Oportunidades comerciales' | 'Nuevas funcionalidades' | 'Evolución a mediano plazo';
export const PLAN_GROUPS: { name: PlanGroup; desc: string }[] = [
  { name: 'Mejoras rápidas', desc: 'Cambios de poco esfuerzo que se pueden resolver en horas o pocos días.' },
  { name: 'Correcciones técnicas', desc: 'Arreglos de fondo en el funcionamiento, la velocidad o la seguridad del sitio.' },
  { name: 'Mejoras de experiencia de usuario', desc: 'Cambios para que el sitio sea más claro y fácil de usar, en celular y en computadora.' },
  { name: 'Oportunidades comerciales', desc: 'Mejoras pensadas para que más visitantes se conviertan en consultas.' },
  { name: 'Nuevas funcionalidades', desc: 'Funciones que podrían sumar valor al negocio; requieren confirmar primero que hacen falta.' },
  { name: 'Evolución a mediano plazo', desc: 'Proyectos más grandes que conviene planificar por etapas.' },
];

export interface Solution { id: string; title: string; text: string; services: Service[] }
/** Soluciones reutilizables: varios hallazgos pueden resolverse con la misma solución. */
export const SOLUTIONS: Record<string, Solution> = {
  'carga-rapida': { id: 'carga-rapida', title: 'Acelerar la carga del sitio', text: 'Reducir el peso de imágenes y código, cargar solo lo necesario en cada página y aprovechar la memoria del navegador (caché), para que el contenido principal aparezca antes.', services: ['Optimización de rendimiento'] },
  'seo-base': { id: 'seo-base', title: 'Ordenar la base de posicionamiento en buscadores', text: 'Dar a cada página un título y una descripción propios, indicar a Google cuál es la versión principal de cada página, publicar un mapa del sitio y completar los datos que ayudan a que los enlaces se vean bien al compartirse.', services: ['SEO técnico'] },
  'dominio': { id: 'dominio', title: 'Unificar la dirección del sitio', text: 'Elegir una dirección principal (con o sin www) y redirigir la otra, para que buscadores y estadísticas vean un solo sitio.', services: ['SEO técnico', 'Mantenimiento'] },
  'indexacion': { id: 'indexacion', title: 'Hacer que el contenido sea visible para buscadores y vistas previas', text: 'Entregar el contenido principal ya armado desde el servidor (o preparado de antemano) para que buscadores y aplicaciones de mensajería lo lean sin depender de que se ejecute todo el código del sitio.', services: ['SEO técnico', 'Optimización de rendimiento'] },
  'movil': { id: 'movil', title: 'Adaptar el sitio a celulares', text: 'Corregir los elementos que se salen de la pantalla y asegurar que cada página se vea y se use bien en el celular.', services: ['Mejora responsive'] },
  'accesibilidad': { id: 'accesibilidad', title: 'Mejorar la accesibilidad del sitio', text: 'Corregir contrastes, etiquetas, textos alternativos y navegación con teclado para que más personas puedan usar el sitio.', services: ['Accesibilidad'] },
  'formularios': { id: 'formularios', title: 'Formularios claros y fáciles de completar', text: 'Rediseñar los formularios con etiquetas visibles, mensajes de ayuda y un envío seguro.', services: ['Formularios'] },
  'contacto': { id: 'contacto', title: 'Canales de contacto visibles en todo el sitio', text: 'Agregar botones de contacto (teléfono, WhatsApp o formulario) en lugares destacados y en las páginas clave.', services: ['Desarrollo de funcionalidades', 'Formularios'] },
  'seguridad': { id: 'seguridad', title: 'Reforzar la seguridad básica y la confianza', text: 'Forzar el uso de https, renovar certificados y agregar las protecciones estándar del servidor.', services: ['Mantenimiento', 'Corrección de errores'] },
  'errores': { id: 'errores', title: 'Corregir errores y recursos rotos', text: 'Revisar y arreglar los errores de funcionamiento, las imágenes o archivos que no cargan y las páginas inexistentes.', services: ['Corrección de errores'] },
  'turnos': { id: 'turnos', title: 'Sistema de turnos o reservas en línea', text: 'Permitir que los clientes pidan turno o reserva desde el sitio, con avisos automáticos, para ahorrar llamadas y mensajes.', services: ['Sistemas de turnos', 'Automatización de procesos'] },
  'catalogo': { id: 'catalogo', title: 'Catálogo o tienda digital más completo', text: 'Mostrar productos o servicios con precios, buscador y fichas completas, y habilitar la compra o la consulta directa.', services: ['Catálogos digitales', 'Desarrollo de funcionalidades'] },
  'datos-local': { id: 'datos-local', title: 'Información clara del local (carta, horarios y ubicación)', text: 'Publicar de forma visible la carta, los horarios y la dirección, con mapa y botón para llegar o pedir.', services: ['Catálogos digitales', 'Desarrollo de funcionalidades'] },
};

export interface Plain { title: string; problem: string; impact: string; solutionId: string; area: Area }

const num = (s: string, re: RegExp) => s.match(re)?.[1];

/**
 * Traduce un hallazgo técnico a lenguaje comprensible para el dueño del negocio.
 * El texto nunca inventa cifras: toda cantidad sale del propio hallazgo (medida) y el impacto se redacta como posibilidad.
 */
function plainProblem(f: Finding): string {
  const d = f.description, n = (re: RegExp) => d.match(re) ?? f.title.match(re);
  switch (f.key) {
    case 'seo-title-missing': return 'Hay páginas que no tienen un título propio visible para Google.';
    case 'seo-desc-missing': { const m = f.title.match(/(\d+) de (\d+) páginas/); return m ? 'En ' + m[1] + ' de ' + m[2] + ' páginas revisadas falta el breve texto que Google muestra debajo del título en los resultados.' : 'Faltan los textos breves que Google muestra en los resultados.'; }
    case 'seo-dup': { const m = d.match(/«(.+?)» en (\d+) páginas/); return m ? 'El mismo título («' + m[1] + '») se usa en ' + m[2] + ' páginas distintas.' : 'Varias páginas comparten el mismo título.'; }
    case 'seo-canon': { const m = d.match(/de (\d+) páginas/); return 'Ninguna de las ' + (m ? m[1] + ' ' : '') + 'páginas revisadas indica cuál es su dirección principal.'; }
    case 'seo-ld': { const m = d.match(/de (\d+) páginas/); return 'Las ' + (m ? m[1] + ' ' : '') + 'páginas revisadas no incluyen la información que ayuda a Google a entender qué ofrece el negocio.'; }
    case 'seo-sitemap': return 'No encontramos el mapa del sitio que ayuda a Google a descubrir todas las páginas.';
    case 'seo-og': return 'Al compartir el enlace por WhatsApp o redes, la vista previa puede salir sin imagen ni título propios.';
    case 'seo-h': { const m = f.title.match(/en (\d+) página/); return 'En ' + (m ? m[1] : 'algunas') + ' página(s) los títulos internos no siguen un orden claro.'; }
    case 'seo-lang': return 'Las páginas no indican en qué idioma están escritas.';
    case 'seo-noindex': { const m = f.title.match(/(\d+) página/); return 'Hay ' + (m ? m[1] : 'algunas') + ' página(s) marcadas para que Google no las muestre.'; }
    case 'seo-url': return 'Las direcciones de algunas páginas son códigos y no palabras que describan su contenido.';
    case 'responsive-viewport': { const m = d.match(/en (\d+) de (\d+) páginas/); return m ? 'En ' + m[1] + ' de ' + m[2] + ' páginas revisadas falta la configuración que adapta el sitio a la pantalla del celular.' : 'Falta la configuración que adapta el sitio a la pantalla del celular.'; }
    case 'a11y-zoom': return 'El sitio impide ampliar el contenido con los dedos en el celular.';
    case 'a11y-focus': return 'Al recorrer la página con el teclado, algunos botones y enlaces no muestran dónde está el cursor.';
    default: {
      if (f.key.startsWith('images-')) {
        const a = d.match(/(\d+) de (\d+) sin width\/height/), b = d.match(/solo (\d+) % en WebP/);
        const parts = ['Las imágenes de esta página pesan más de lo necesario'];
        if (a) parts.push(a[1] + ' de ' + a[2] + ' no tienen su tamaño definido, lo que hace que el contenido se mueva al cargar');
        if (b) parts.push('casi ninguna usa un formato moderno y liviano');
        return parts.join('; ') + '.';
      }
      return n(/./) ? d : d;
    }
  }
}

const where = (u: string) => { const p = u.replace(/^https?:\/\/[^/]+/, '') || '/'; return p === '/' ? 'la página de inicio' : p; };

export function describe(f: Finding): Plain {
  const k = f.key;
  const D = (title: string, problem: string, impact: string, solutionId: string, area: Area): Plain => ({ title, problem, impact, solutionId, area });
  if (k.startsWith('lh-')) {
    const score = num(f.title, /(\d+)\/100/) ?? '?';
    const mobile = /móvil/.test(f.title);
    return D(`El sitio se ve lento ${mobile ? 'en celulares' : 'en computadoras'}`, `Google Lighthouse, una herramienta de medición gratuita, calificó la velocidad ${mobile ? 'en celular' : 'en computadora'} con ${score} sobre 100 en esta página (lo recomendable es superar 90).`, 'Una página que tarda en mostrarse puede hacer que algunos visitantes se vayan antes de ver el contenido. El efecto real depende de cada negocio y habría que medirlo con datos de visitas reales.', 'carga-rapida', 'Velocidad de carga');
  }
  if (k.startsWith('images-')) return D('Las imágenes no están optimizadas', plainProblem(f), 'Las imágenes pesadas hacen que la página tarde más en cargar, sobre todo con datos móviles, y pueden mover el contenido mientras se cargan.', 'carga-rapida', 'Velocidad de carga');
  if (k.startsWith('axe-')) {
    const rule = k.slice(4);
    const names: Record<string, string> = { 'color-contrast': 'Hay textos con poco contraste y cuesta leerlos', 'target-size': 'Hay botones o enlaces demasiado pequeños para tocar con comodidad', label: 'Hay campos de formulario sin etiqueta', 'link-name': 'Hay enlaces sin texto que los describa', 'button-name': 'Hay botones sin nombre para lectores de pantalla', 'image-alt': 'Hay imágenes sin descripción para personas con discapacidad visual', 'landmark-one-main': 'La página no marca su contenido principal', 'heading-order': 'Los títulos de la página no siguen un orden lógico', 'page-has-heading-one': 'Hay páginas sin título principal', 'select-name': 'Hay listas desplegables sin nombre accesible', 'frame-title': 'Hay contenido incrustado (apps o videos) sin título accesible', 'autocomplete-valid': 'Hay campos de formulario con el autocompletado mal configurado', 'label-content-name-mismatch': 'Hay botones o enlaces cuyo nombre accesible no coincide con lo que se ve', 'landmark-unique': 'Hay regiones de la página repetidas sin un nombre que las distinga', 'landmark-no-duplicate-banner': 'La página tiene más de una cabecera principal' };
    return D(names[rule] ?? `Se detectó un problema de accesibilidad (${rule})`, `Una herramienta automática de accesibilidad lo detectó en ${f.title.match(/(\d+\/\d+) páginas/)?.[1] ?? 'varias'} páginas revisadas.`, 'Puede dificultar el uso del sitio a personas con baja visión, movilidad reducida o que usan lector de pantalla, y suele mejorar también la comodidad de todos los visitantes.', 'accesibilidad', 'Accesibilidad');
  }
  if (k.startsWith('sector-')) return { title: f.title, problem: f.description, impact: f.businessImpact, solutionId: ({ 'sector-no-booking': 'turnos', 'sector-no-cart': 'catalogo', 'sector-no-search': 'catalogo', 'sector-no-prices': 'catalogo', 'sector-no-product-data': 'catalogo', 'sector-no-menu': 'datos-local', 'sector-no-hours': 'datos-local', 'sector-no-address': 'datos-local' } as Record<string, string>)[k] ?? 'contacto', area: 'Contacto y consultas' };
  switch (k) {
    case 'https-redirect': return D('Quienes escriben la dirección sin «https» no llegan a la versión segura', f.description, 'Los datos de esa visita viajan sin cifrar y el navegador puede mostrar el sitio como «no seguro», lo que puede generar desconfianza.', 'seguridad', 'Seguridad y confianza');
    case 'tls': return D(f.title.startsWith('El certificado TLS vence') ? 'El certificado de seguridad está por vencer' : 'El certificado de seguridad no es válido', f.description, 'Si el certificado falla, los navegadores muestran una advertencia de seguridad y muchos visitantes abandonan el sitio.', 'seguridad', 'Seguridad y confianza');
    case 'sec-headers': return D('Faltan protecciones de seguridad estándar en el servidor', 'El servidor no envía varias protecciones que hoy se consideran buena práctica para sitios profesionales.', 'No significa que el sitio esté vulnerado, pero lo deja con menos defensas y transmite menos profesionalismo ante revisiones de seguridad.', 'seguridad', 'Seguridad y confianza');
    case 'soft404': return D('Las direcciones que no existen no avisan que no existen', 'Al abrir una dirección inexistente, el sitio responde como si fuera una página válida en lugar de informar que no se encontró.', 'Los buscadores pueden guardar páginas vacías o ya eliminadas y los visitantes llegan a pantallas sin contenido.', 'errores', 'Funcionamiento técnico');
    case 'www': return D('El sitio está accesible por dos direcciones distintas sin unificarlas', f.description, 'Buscadores y estadísticas pueden tratar como dos sitios lo que es uno solo, dividiendo su visibilidad y sus datos.', 'dominio', 'Visibilidad en buscadores');
    case 'console': return D('El sitio tiene errores de funcionamiento internos', f.description.split('. ')[0] + '.', 'Los errores internos pueden hacer que alguna función (menús, formularios, carrito, etc.) no responda. Conviene confirmar en cada caso si afectan al visitante.', 'errores', 'Funcionamiento técnico');
    case 'failed-resources': return D('Hay imágenes o archivos que no cargan', f.description, 'Imágenes rotas o estilos que faltan dan una impresión de descuido y pueden dejar partes de la página incompletas.', 'errores', 'Funcionamiento técnico');
    case 'weight': return D('La página de inicio es muy pesada', f.title + '.', 'Páginas pesadas consumen más datos móviles y tardan más en aparecer, especialmente con conexiones lentas.', 'carga-rapida', 'Velocidad de carga');
    case 'cls': return D('El contenido «salta» mientras la página carga', `Medimos un desplazamiento del contenido de ${(f.description.match(/= (\d+(?:[.,]\d+)?)/)?.[1] ?? '?').replace('.', ',')} en ${where(f.url)} (lo recomendable es menos de 0,1).`, 'Cuando los elementos cambian de lugar al cargar, el visitante puede tocar algo equivocado y la página se percibe inestable.', 'carga-rapida', 'Velocidad de carga');
    case 'lcp': return D('El contenido principal tarda en aparecer', `En ${where(f.url)} el contenido principal tardó ${f.description.match(/= (\d+(?:[.,]\d+)? s)/)?.[1] ?? 'más de lo recomendable'} en aparecer (lo recomendable es menos de 2,5 s) en nuestra medición de laboratorio.`, 'Quien visita la página ve el contenido principal más tarde de lo recomendado (2,5 segundos). El efecto sobre las consultas o ventas debe confirmarse con datos reales de visitas.', 'carga-rapida', 'Velocidad de carga');
    case 'cache': return D('El navegador vuelve a descargar archivos que no cambian', f.description.split('. Sin política')[0] + '.', 'Las visitas repetidas son más lentas de lo necesario y se consume más ancho de banda.', 'carga-rapida', 'Velocidad de carga');
    case 'compression': return D('Algunos archivos viajan sin comprimir', f.description, 'Se descargan más datos de los necesarios, lo que enlentece la carga.', 'carga-rapida', 'Velocidad de carga');
    case 'third-party': return D('El sitio depende de muchos servicios externos', f.title + '.', 'Cada servicio externo suma tiempo de carga y puede fallar o cambiar sin aviso; además implica compartir datos de visitas con terceros.', 'carga-rapida', 'Velocidad de carga');
    case 'unused-js': return D('Se descarga código que la página no usa', f.description, 'El navegador trabaja de más antes de mostrar la página, lo que puede notarse en celulares de gama media o baja.', 'carga-rapida', 'Velocidad de carga');
    case 'seo-title-missing': return D('Hay páginas sin título para buscadores', plainProblem(f), 'El título es lo primero que ve una persona en Google; sin él, el buscador lo inventa y suele resultar poco atractivo.', 'seo-base', 'Visibilidad en buscadores');
    case 'seo-desc-missing': return D('Faltan descripciones para los resultados de búsqueda', plainProblem(f), 'Sin descripción propia, Google elige un fragmento al azar, lo que puede hacer menos atractivo el resultado.', 'seo-base', 'Visibilidad en buscadores');
    case 'seo-dup': return D('Varias páginas se presentan igual ante Google', plainProblem(f), 'Si todas las páginas tienen el mismo título, es más difícil que cada una aparezca para lo que realmente ofrece.', 'seo-base', 'Visibilidad en buscadores');
    case 'seo-canon': return D('No se indica a Google cuál es la dirección principal de cada página', plainProblem(f), 'Cuando una misma página se puede abrir por varias direcciones, el buscador debe adivinar cuál mostrar.', 'seo-base', 'Visibilidad en buscadores');
    case 'seo-ld': return D('Faltan datos que ayudan a Google a entender el negocio', plainProblem(f), 'Esos datos pueden permitir resultados más completos (horarios, valoraciones, precios), aunque Google no lo garantiza.', 'seo-base', 'Visibilidad en buscadores');
    case 'seo-sitemap': return D('No hay un mapa del sitio para buscadores', plainProblem(f), 'Sin mapa del sitio, las páginas nuevas o menos enlazadas pueden tardar más en aparecer en Google.', 'seo-base', 'Visibilidad en buscadores');
    case 'seo-sitemap-declared': return D('El mapa del sitio existe pero no está declarado', f.description, 'Es una mejora menor: facilita que los buscadores lo encuentren.', 'seo-base', 'Visibilidad en buscadores');
    case 'seo-csr': return D('El contenido solo aparece después de ejecutar mucho código', f.description.split('. Esto no implica')[0] + '.', 'Los buscadores suelen poder leerlo, pero WhatsApp, redes y otros lectores pueden mostrar vistas previas vacías, y la carga inicial depende del dispositivo del visitante.', 'indexacion', 'Visibilidad en buscadores');
    case 'seo-og': return D('Al compartir el enlace no se ve una imagen ni un título atractivos', plainProblem(f), 'Un enlace compartido por WhatsApp o redes sin imagen ni título cuidados suele verse menos atractivo.', 'seo-base', 'Visibilidad en buscadores');
    case 'seo-h': return D('Los títulos de la página no están bien ordenados', plainProblem(f), 'Afecta ligeramente cómo los buscadores y los lectores de pantalla entienden la página.', 'seo-base', 'Visibilidad en buscadores');
    case 'seo-lang': return D('La página no declara en qué idioma está', plainProblem(f), 'Los lectores de pantalla pueden pronunciar mal el contenido y los navegadores ofrecer traducciones innecesarias.', 'accesibilidad', 'Accesibilidad');
    case 'seo-noindex': return D('Hay páginas marcadas para que Google no las muestre', plainProblem(f), 'Si no es intencional, esas páginas no aparecerán en las búsquedas. Hay que confirmarlo con el responsable del sitio.', 'seo-base', 'Visibilidad en buscadores');
    case 'seo-url': return D('Las direcciones de algunas páginas no describen su contenido', plainProblem(f), 'Direcciones descriptivas son más fáciles de recordar y compartir; el beneficio en buscadores es pequeño.', 'seo-base', 'Visibilidad en buscadores');
    case 'seo-alt': return D('Hay imágenes sin descripción', f.title + '.', 'Las personas que usan lectores de pantalla no saben qué muestran, y Google tiene menos contexto de la imagen.', 'accesibilidad', 'Accesibilidad');
    case 'responsive-viewport': return D('El sitio no está preparado para verse bien en celulares', plainProblem(f), 'Sin esa configuración, el celular muestra la versión de computadora reducida, con textos diminutos y difícil de usar.', 'movil', 'Uso en celulares y diseño');
    case 'responsive-overflow': return D('En el celular hay elementos que se salen de la pantalla', `En pantallas chicas (${f.description.match(/anchos ([\d, ]+) px/)?.[1]?.trim() ?? 'de celular'} px de ancho) el contenido se sale de la pantalla en ${(f.description.match(/en (.+?) \(anchos/)?.[1] ?? f.url).split(', ').map((p) => (p === '/' ? 'la página de inicio' : p)).join(', ')}, y hay que desplazarse hacia los costados para verlo.`, 'El visitante debe desplazarse hacia los costados para ver el contenido, lo que resulta incómodo.', 'movil', 'Uso en celulares y diseño');
    case 'a11y-zoom': return D('No se puede ampliar la pantalla en el celular', plainProblem(f), 'Las personas con baja visión no pueden agrandar el contenido, lo que incumple una pauta básica de accesibilidad.', 'accesibilidad', 'Accesibilidad');
    case 'a11y-focus': return D('Al navegar con teclado no se ve dónde se está', plainProblem(f), 'Quien usa teclado no puede saber qué botón o enlace tiene seleccionado. (Detección automática: se confirma visualmente.)', 'accesibilidad', 'Accesibilidad');
    case 'no-contact': return D('No encontramos formas directas de contactar al negocio', f.description, 'Si de verdad no hay un teléfono, correo, WhatsApp o formulario a la vista, quien quiere consultar no tiene un camino claro. No se puede estimar cuántas consultas implica.', 'contacto', 'Contacto y consultas');
    case 'no-cta': return D('No se ve una acción clara al entrar al sitio', f.description, 'Una invitación visible a contactar, reservar o comprar puede facilitar el primer paso del visitante. Hay que revisarlo visualmente.', 'contacto', 'Contacto y consultas');
    case 'no-whatsapp': return D('No hay un botón de WhatsApp', f.description, 'Si los clientes del rubro prefieren WhatsApp, un botón directo podría facilitarles el contacto. Depende del público del negocio.', 'contacto', 'Contacto y consultas');
    case 'form-unlabelled': return D('Los formularios no indican qué dato va en cada campo', f.description, 'Los campos sin etiqueta confunden a los visitantes y no los leen los lectores de pantalla; un formulario poco claro puede hacer que se abandone.', 'formularios', 'Contacto y consultas');
    case 'form-insecure': return D('Un formulario envía los datos sin cifrar', f.description, 'Los datos que ingresen las personas podrían ser interceptados; es un riesgo para ellas y para la reputación del negocio.', 'seguridad', 'Seguridad y confianza');
  }
  // Hallazgos de perfiles (texto redactado con revisión humana): se conserva su propio lenguaje.
  const area: Area = ({ 'Rendimiento': 'Velocidad de carga', 'SEO': 'Visibilidad en buscadores', 'UI/UX': 'Uso en celulares y diseño', 'Accesibilidad': 'Accesibilidad', 'Comercial': 'Contacto y consultas', 'Seguridad/Privacidad': 'Seguridad y confianza', 'Técnico': 'Funcionamiento técnico', 'Funcional': 'Funcionamiento técnico' } as Record<string, Area>)[f.category] ?? 'Funcionamiento técnico';
  const sol = ({ 'Rendimiento': 'carga-rapida', 'SEO': 'seo-base', 'UI/UX': 'movil', 'Accesibilidad': 'accesibilidad', 'Comercial': 'contacto', 'Seguridad/Privacidad': 'seguridad', 'Técnico': 'errores', 'Funcional': 'errores' } as Record<string, string>)[f.category] ?? 'errores';
  return { title: f.title, problem: f.description, impact: f.businessImpact || 'Impacto por confirmar.', solutionId: sol, area };
}
