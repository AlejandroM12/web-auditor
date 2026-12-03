# Fuentes de descubrimiento de sitios web

Cómo encuentra la herramienta los sitios de empresas locales y qué opciones se evaluaron. Los precios y términos cambian: confirmarlos en la página de cada proveedor antes de contratar.

## Fuentes implementadas
| Fuente | Rol | Costo | Notas |
|---|---|---|---|
| **Tavily** (búsqueda web) | Principal, opcional | Plan gratuito (1.000 créditos/mes, sin tarjeta, según su sitio) | Hasta 3 consultas `basic` (1 crédito c/u) por búsqueda; límite mensual local configurable; caché de 7 días; actualización manual |
| **OpenStreetMap / Overpass** | Secundaria | Gratis | Cobertura desigual: muchas empresas figuran sin sitio. «Sitio no informado» no significa «no tiene sitio» |
| Alta manual y CSV | Siempre disponibles | — | Con vista previa y detección de duplicados |

## Alternativas evaluadas y descartadas
| Opción | Motivo |
|---|---|
| Google Custom Search JSON API | Cerrada a clientes nuevos; se apaga el 2027-01-01 |
| Bing Search API | Retirada en agosto de 2025 |
| Brave Search API | Sus términos estándar prohíben almacenar resultados; requiere plan con derechos de almacenamiento |
| Google Places API | Requiere facturación con tarjeta; sus términos limitan guardar datos |
| Serper / SerpApi | Extraen resultados de Google (zona gris de términos de servicio) |
| Extraer el HTML de buscadores | Incumple sus condiciones: no se hace |
| Directorios y portales | Sirven para encontrar nombres, no sitios propios: se excluyen como candidatos a sitio propio |

## Filtrado y confianza
Los resultados de búsqueda web pasan por `src/discovery/classify.ts`:
- Se excluyen redes sociales, marketplaces, portales, directorios, buscadores, medios y sitios del Estado (incluidos dominios parecidos a una red social, como errores de tipeo).
- Cada candidato queda como **plausible** o **dudoso** según el texto de los resultados. Que el texto diga «Formosa» no alcanza: el nombre debe figurar en el dominio o debe haber varias señales locales independientes.
- **Confirmado** solo se alcanza con una confirmación manual en la interfaz.
- El sitio nunca se asigna solo a una empresa: la verificación posterior (una solicitud de lectura) y la confirmación son manuales.

## Almacenamiento
Se guardan solo datos de la empresa (nombre, dominio, fuente y fecha). Los términos de Tavily no incluyen una cláusula sobre guardar resultados, pero conviene revisarlos antes de otros usos.
