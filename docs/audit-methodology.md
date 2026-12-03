# Metodología de auditoría

## 1. Principios
1. **Evidencia primero.** Cada afirmación remite a un archivo (`evidence/`, `lighthouse/`, `screenshots/`) o a un comando reproducible. Si no hay evidencia, se declara como hipótesis.
2. **Separar** lo comprobado, lo hipotético y lo recomendado. Un hallazgo `comprobado` se reprodujo; una `hipótesis` es plausible pero no verificada (se indica cómo verificarla); una `recomendación` es una mejora propuesta.
3. **Lo que no se probó se dice.** Que una funcionalidad no aparezca en las rutas públicas revisadas no prueba que no exista tras un login.
4. **No intrusivo.** Auditoría externa, pública y de bajo volumen (sección 6).

## 2. Fases y técnicas
| Fase | Técnica | Qué se mide / revisa |
|---|---|---|
| Descubrimiento | `fetch` con redirección manual, `tls.connect`, rastreo con Playwright (BFS acotado, ≤ 12 páginas, muestreo por "forma" de URL), lectura del bundle principal | Disponibilidad, HTTPS/TLS, saltos de redirección, cabeceras, robots/sitemap/manifest, respuesta ante rutas inexistentes, tecnologías, tipo de renderizado, hosts externos, navegación |
| Rendimiento | Chromium (Playwright) con CDP; contexto nuevo y caché fría por corrida; `load` + 6 s de observación; 3 corridas, **mediana** | TTFB, FCP, LCP (+elemento), CLS, TBT proxy, peso y solicitudes por tipo, JS transferido/descomprimido, terceros, compresión, caché, recursos bloqueantes, imágenes (formato, dimensiones, sobredimensionadas) |
| Lighthouse | API de Node sobre el mismo Chromium (puerto de depuración); móvil (emulación por defecto) y escritorio; 3 corridas, mediana | Puntajes, FCP, LCP, TBT, Speed Index, TTI, auditorías de oportunidad |
| SEO | HTML crudo (HTTP) vs DOM renderizado (Chromium) | Title, description, canonical, robots, OG/Twitter, JSON-LD, encabezados, enlaces, alt, texto disponible sin JS, duplicados entre páginas, calidad de URL |
| Accesibilidad | axe-core (`wcag2a`, `wcag2aa`, `wcag21a/aa`, `wcag22aa`, `best-practice`) en 1366 y 390 px + scripts propios | Violaciones, objetivos táctiles (< 24 y < 44 px), etiquetas, nombres accesibles, foco por teclado (heurística), desbordamiento a 360/390/768, bloqueo de zoom |
| UI/UX | Capturas a 360/390/768/1366/1920 (pliegue y completa) + estilos computados + **revisión visual humana** | Identidad, tipografías, paleta, espaciados, navegación, estados de carga/vacío, tarjetas, galería |
| QA funcional | Flujos guiados con Playwright (perfil del sitio) | Filtros, orden, paginación, ficha, galería, mapa, contacto (sin enviar), atrás/recarga, estados vacíos y de error |
| Comercial | Matriz de funcionalidades con estado (existe / ausente comprobado / no verificable) + contraste con referencias públicas | Conversión, visitas, alertas, favoritos, comparador, simuladores, corredores, SEO, móvil |

## 3. Condiciones de prueba
- Equipo: AMD Ryzen 5 5600G, 12 hilos, 15 GB RAM, Windows 11. Un navegador a la vez.
- Chromium headless de Playwright (Chrome Headless Shell 159), viewport 1366×800 (escritorio) o 390×844 con touch (móvil), `es-AR`.
- Sin throttling de red/CPU en Playwright (la red es la del equipo); Lighthouse usa su throttling simulado estándar (móvil: 4G lenta, CPU ×4).
- Corridas: 3 por página y modo; se reporta la **mediana** (y los puntajes individuales de Lighthouse, para mostrar variabilidad).
- Espera: `load` + 6 s. No se usa `networkidle` porque el sitio mantiene conexiones long-polling con Firestore y nunca queda inactivo.
- Fecha de ejecución: 2026-12-01. El catálogo es dinámico: los conteos pueden variar.

## 4. Laboratorio vs. campo
- **Datos de laboratorio**: reproducibles, pero de un equipo y una red concretos. Todo lo de rendimiento aquí lo es.
- **Datos de campo** (CrUX/RUM): representan usuarios reales. Se intentó una consulta puntual a la API de PageSpeed y devolvió HTTP 429; **no hay datos de campo**.
- **TBT ≠ INP.** TBT (Lighthouse) y el proxy de long tasks son indicadores de laboratorio sobre el bloqueo del hilo principal; INP solo se mide en campo y no se midió.
- El puntaje de Lighthouse móvil varía entre corridas (hasta ≈ 30 puntos entre corridas: 15/27/47 en la ficha); se interpreta como orden de magnitud.

## 5. Criterios de clasificación
**Severidad** (impacto en usuarios/negocio, no esfuerzo):
- *Crítico*: impide usar el sitio o expone datos/seguridad de forma explotable. (Ninguno en esta auditoría.)
- *Alto*: degrada de forma marcada una función central (descubrimiento, velocidad, contacto, uso por teclado) o afecta a la mayoría de las páginas.
- *Medio*: problema real con impacto acotado o con alternativa.
- *Bajo*: pulido, deuda técnica o riesgo menor.
- *Oportunidad de mejora*: capacidad que no es un defecto (nuevas funciones).

**Complejidad** (estimación gruesa): *Baja* ≈ horas a pocos días; *Media* ≈ 1–3 semanas; *Alta* ≈ proyecto o cambio de arquitectura.

**Confianza**: *Alta* = reproducido con evidencia directa; *Media* = evidencia directa con inferencia sobre la causa o frecuencia desconocida; *Baja* = indicios.

**Priorización del backlog**: `severidad×10 − complejidad×3 (+2 si confianza alta)`. Es una ayuda para discutir, no una decisión.

## 6. Seguridad y ética
- Solo solicitudes GET y navegación de lectura a rutas públicas; `robots.txt` permite todo (`Disallow:` vacío). Una página a la vez y ≥ 1,2 s entre navegaciones; unas pocas decenas de páginas cargadas varias veces en total.
- No se enviaron formularios (ni consulta, ni alerta), no se crearon cuentas, no se ingresó a `/login`, no se accionaron favoritos (podrían escribir datos), no se intentó explotar ni forzar nada.
- No se descargó el catálogo: la familia `/propiedad/:id` se muestreó con ≤ 2 ejemplos por rastreo; la evidencia no contiene datos de contacto completos (los teléfonos se truncan).
- Identificadores técnicos de clientes web visibles en el HTML (claves públicas de Firebase, IDs de GA/Pixel) no se reproducen en los informes salvo lo necesario para identificar la tecnología.
- No se suplantaron user-agents de buscadores.
- Una búsqueda `site:` y una consulta a la API pública de PageSpeed se hicieron una vez cada una; ambas se mencionan como limitaciones.

## 7. Verificación y errores corregidos durante el trabajo
Se contrastaron los hallazgos con pruebas adicionales; esto evitó afirmaciones erróneas:
- La ficha que parecía "sin h1" sí lo tenía: el rastreo esperó muy poco (la ficha tarda en cargar).
- "No hay paginación" era falso: sí existe (1…21, 24 por página); mi primera prueba confundió "Más filtros" con "ver más".
- "El lightbox no cierra con Esc" se verificó dos veces con detección de overlay a pantalla completa (la primera detección contaba el header fijo).
- La opción de "3+ dormitorios" es un `<select>`, no un botón; los "fallos" de red de `/nosotros` eran teselas de mapa abortadas al navegar.
- La inexistencia de resultados de `site:<dominio>` **no** se tomó como prueba de no indexación.

## 8. Limitaciones generales
No se auditó el área privada; las pruebas automáticas de accesibilidad son parciales y no incluyen lectores de pantalla; la heurística de foco puede dar falsos positivos; el CLS y el LCP de las fichas dependen de la latencia de Firestore en el momento de la prueba; la calidad de datos se vio en una muestra pequeña; no se midió el impacto real de ninguna mejora (la estimación de impacto comercial es cualitativa).

## 9. Reproducibilidad
```powershell
pnpm install; pnpm exec playwright install chromium
pnpm web-audit https://example.com --slug example
```
Los resultados variarán con la hora, la red y el estado del catálogo. Los registros de ejecución están en `reports/<slug>/evidence/logs/`.
