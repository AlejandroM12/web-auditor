# Aplicación local de AtajoLab Web Auditor

Herramienta personal, local y de uso individual: encontrar sitios web de empresas de Formosa, auditarlos (solo lectura) y obtener un informe comercial. No es un SaaS ni un CRM, no usa servicios en la nube ni APIs pagas y **no envía mensajes ni contacta a nadie**.

## Cómo iniciarla

```
pnpm install        # una sola vez
pnpm app            # compila la interfaz la primera vez y la inicia
```

Abrir **http://127.0.0.1:3200**. `Ctrl+C` cierra todo (si hay una auditoría en curso espera a que termine la fase actual). `pnpm app:dev` inicia en modo desarrollo.

Dos procesos locales, ambos **solo en 127.0.0.1**: la interfaz (Next.js, puerto 3200) y el motor (API, puerto 3201, lanzado por el mismo comando). Los datos quedan en `data/leads.db` (SQLite) y `data/audits/`.

## Pantallas

1. **Buscar empresas**: localidad, rubro y fuente (hoy OpenStreetMap; las demás figuran deshabilitadas como «próximamente»). Resultados con nombre, sitio web y rubro; se eligen y se mandan a «Empresas» o a auditar. También: alta manual y importación de CSV con vista previa.
2. **Empresas**: lista con filtros, URL, estado de verificación, estado de auditoría y potencial comercial; acciones Verificar y Auditar, y panel de progreso real (fase por fase) con Cancelar.
3. **Detalle de empresa**: datos, captura del sitio, resultados, problemas comprobados, oportunidades, soluciones que puedo ofrecer, generar/abrir informes, borrador de contacto (copiar), estado comercial (sin contactar / contactada / respondió / no interesada) y notas.
4. **Informes**: ejecutivo, completo, PDF, plan, evidencias y copia del borrador.

El resto de las funciones (lotes, ranking, exportación, recuperación de cola) siguen disponibles por línea de comandos: `pnpm leads …` (ver `docs/leads.md`).

## Seguridad

- Solo escucha en `127.0.0.1`; el motor rechaza cualquier `Host` ajeno (anti DNS-rebinding).
- Toda escritura exige la cabecera `x-atajolab` y, si hay `Origin`, que sea local; cuerpos limitados a 1 MB.
- Los archivos se sirven solo desde carpetas de corridas de auditoría, con lista de tipos permitidos, `nosniff` y CSP restrictiva; sin salidas de carpeta.
- Las auditorías **no envían solicitudes que modifiquen datos** (todo lo que no sea GET/HEAD/OPTIONS se bloquea hacia cualquier host), ni a destinos privados; esto rige también para el rendimiento y Lighthouse. Si una fase no puede garantizarlo queda «NO EJECUTADA» y se informa.
- Las auditorías se ejecutan de a una, y la app nunca audita sin que se pulse Auditar (con confirmación).

## Descubrimiento: alcance y límites

- Fuente activa: OpenStreetMap (Overpass), gratuita, con caché de 7 días y atribución ODbL. La cobertura en Formosa es **parcial**: muchas empresas no figuran o no tienen sitio registrado.
- «Sitio no informado» **no** significa «no tiene sitio»: se muestra así y, en el detalle, hay enlaces de búsqueda manual (Google, DuckDuckGo, Bing, Instagram/Facebook) para confirmarlo; si se encuentra, se carga a mano.
- Alternativas legítimas evaluadas: búsquedas web y directorios públicos (cámaras empresarias, guías comerciales) **se dejan como búsqueda manual asistida o importación por CSV**; no se extraen resultados de buscadores de forma automática (incumple sus condiciones) ni se usan APIs pagas. La interfaz de proveedores (`src/discovery`) permite sumar más adelante una fuente sin tocar el resto.
- Localidades: Formosa Capital activa; Clorinda, Pirané, El Colorado, Ibarreta, Las Lomitas y Laguna Blanca preparadas; Resistencia, Corrientes y Posadas definidas e inactivas (`data/localidades.json`).

## Pruebas

`pnpm test` (unitarias, incluye API y descubrimiento con red simulada), `pnpm test:fixtures` (motor sobre 7 sitios ficticios, con verificación de que el servidor nunca recibe escrituras), `pnpm test:ui` (interfaz completa + auditoría real sobre un fixture local; requiere `pnpm app:build` y los puertos 3200/3201 libres; deja capturas en `reports/_fx/app-capturas/`).
