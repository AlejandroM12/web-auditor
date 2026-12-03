# AtajoLab Web Auditor

[English](README.md) · **Español**

![Node.js 24](https://img.shields.io/badge/node-24-339933?logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Playwright](https://img.shields.io/badge/Playwright-Chromium-2EAD33?logo=playwright&logoColor=white)
![Next.js 16](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)
![Local first](https://img.shields.io/badge/local--first-sin%20nube-0b6e4f)

Herramienta **local-first** para descubrir los sitios web de empresas locales, medir cómo funcionan y convertir lo encontrado en informes técnicos y comerciales. Corre por completo en tu computadora, escucha solo en `127.0.0.1` y nunca contacta a nadie: los informes y los borradores de contacto son para que una persona los revise y los envíe a mano.

Es una herramienta personal de [AtajoLab](https://atajolab.dev); no es un SaaS ni una plataforma empresarial.

## Qué problema resuelve

Un estudio web pequeño que busca clientes entre negocios locales tiene tres tareas: (1) saber qué negocios tienen sitio web, (2) comprobar, sin ser intrusivo, si esos sitios tienen problemas reales (lentitud, accesibilidad, SEO, falta de canales de contacto) y (3) explicar los problemas en lenguaje claro y con evidencia. Hacerlo a mano lleva horas por sitio y es fácil equivocarse. Este proyecto automatiza la medición y el papeleo, y deja las decisiones en manos de una persona.

**Casos de uso**
- Calificar prospectos: una auditoría rápida (unos minutos por sitio) para decidir con quién vale la pena hablar.
- Respaldar una propuesta con evidencia medida y reproducible (Lighthouse, axe-core, tiempos en Chromium real).
- Mantener un registro privado de empresas, su estado de verificación, historial de auditorías e informes generados.

## Capturas

Todas las capturas usan **empresas ficticias y fixtures locales**.

| Búsqueda (Tavily simulado) | Empresas |
|---|---|
| ![Búsqueda](docs/screenshots/1b-buscar-tavily.png) | ![Empresas](docs/screenshots/2-empresas-desktop.png) |

| Progreso real de la auditoría | Detalle de empresa |
|---|---|
| ![Progreso](docs/screenshots/3-auditoria-en-progreso.png) | ![Detalle](docs/screenshots/4-detalle-desktop.png) |

| Informe ejecutivo | Pantalla de informes |
|---|---|
| ![Informe ejecutivo](docs/screenshots/6-informe-ejecutivo-abierto.png) | ![Informes](docs/screenshots/7-informes-desktop.png) |

## Características

- **Motor de auditoría** (Playwright, Lighthouse 13, axe-core, cheerio): robots/sitemap, HTTPS/TLS, redirecciones, cabeceras, soft-404, tecnologías detectadas *con evidencia*, tiempos en navegador real (FCP, LCP, CLS, peso, terceros, caché), Lighthouse móvil/escritorio, SEO crudo vs renderizado, WCAG 2.2 AA, teclado y objetivos táctiles, y un sondeo genérico y de solo lectura de canales de contacto y formularios.
- **Tres niveles** (`rapida`, `estandar`, `exhaustiva`) con topes duros de solicitudes y tiempo que cortan la corrida en lugar de ignorarse.
- **Reglas multirrubro y perfiles**: reglas neutras para comercio electrónico, salud y gastronomía, más perfiles opcionales por sitio que solo se aplican a los dominios que declaran (ver `profiles/example`).
- **Evidencia**: JSON por fase, capturas y capturas anotadas para los informes.
- **Informes comerciales**: ejecutivo (2–3 páginas) y completo, plan de mejoras y borrador de contacto, en HTML autosuficiente, Markdown, JSON y **PDF**.
- **Persistencia local** en SQLite (`node:sqlite` integrado): empresas, verificaciones, auditorías, trabajos, uso de créditos y caché de descubrimiento. Una cola secuencial persistente sobrevive a cierres inesperados.
- **Descubrimiento de empresas**: búsqueda web con Tavily (opcional), OpenStreetMap, alta manual e importación CSV, con detección de duplicados.
- **Verificación de sitios** con estados distintos: verificado, bloqueo temporal, prohibición de `robots.txt`, error de conexión y sitio inexistente. El reintento es manual y espera un período prudente.
- **Interfaz web local** (Next.js) con cuatro pantallas: buscar, empresas, detalle de empresa e informes.
- **Pruebas automatizadas**: unitarias, de integración con navegador real sobre fixtures y una prueba de extremo a extremo de la interfaz.

## Cómo funciona el descubrimiento

1. **Búsqueda web con Tavily (opcional, principal).** Por localidad, rubro y/o texto libre. Cada búsqueda hace como máximo **3 consultas `basic` (1 crédito c/u)**. Un límite mensual local (300 por defecto, editable en la interfaz) frena el gasto, los resultados se guardan 7 días y actualizar es manual. La interfaz muestra el consumo registrado localmente y aclara que puede diferir del consumo real que informa Tavily.
2. **OpenStreetMap / Overpass (secundaria, gratis).** La cobertura es despareja; «sitio no informado» nunca significa «no tiene sitio».
3. **Alta manual e importación CSV**, con vista previa antes de guardar.

Los resultados se filtran en `src/discovery/classify.ts`: redes sociales, marketplaces, portales, directorios, buscadores, medios y sitios del Estado se excluyen como «sitio propio» (incluidos dominios parecidos a una red social, como errores de tipeo). Cada candidato queda como **plausible** o **dudoso**; mencionar la localidad no alcanza: el nombre de la empresa debe figurar en el dominio o deben coincidir varias señales locales independientes. **Confirmado** solo se alcanza con una confirmación manual. Detalle: [`docs/descubrimiento-alternativas.md`](docs/descubrimiento-alternativas.md).

La aplicación funciona **sin clave de Tavily**: usá OpenStreetMap, alta manual o CSV.

## Arquitectura

```mermaid
flowchart LR
  UI["Interfaz Next.js<br/>127.0.0.1:3200"] -->|"/api, /files (rewrites)"| API["API local<br/>127.0.0.1:3201"]
  API --> DB[("Registro SQLite<br/>data/leads.db")]
  API --> Disc["Proveedores de descubrimiento<br/>Tavily · OpenStreetMap"]
  Disc --> Cls["Clasificador<br/>sitio propio vs intermediario"]
  API --> Q["Cola secuencial de trabajos"]
  Q --> Eng["Motor de auditoría<br/>rastreo · rendimiento · Lighthouse · a11y · SEO · funcional"]
  Eng --> G["Guardia de solo lectura<br/>(route + CDP + CDP a nivel navegador)"]
  Eng --> Ev["Evidencia JSON + capturas"]
  Ev --> Rep["Generador de informes<br/>HTML · MD · JSON · PDF"]
  API --> Rep
```

Un solo proceso de Node aloja la API y el trabajador de la cola; Next.js sirve la interfaz y reenvía `/api` y `/files`. Ambos escuchan solo en `127.0.0.1`. La API valida `Host`, exige una cabecera propia (y un `Origin` local, si viene) en toda escritura, limita el tamaño del cuerpo y sirve archivos solo de las carpetas de auditorías, con una lista de tipos permitidos.

### Estructura de carpetas

```
src/                 motor de auditoría, guardia, reglas de navegación, informes
  phases/            discover · perf · lighthouse · seo · a11y · ui · functional
  report/            reglas y generadores HTML/Markdown
  commercial/        informes ejecutivo/completo, plan, borrador, PDF
  discovery/         proveedores Tavily y OpenStreetMap, clasificador, créditos
  leads/             registro SQLite, verificación, ranking, cola, CLI
  server/            API local
ui/                  interfaz Next.js 16 + React 19 + Tailwind CSS 4
profiles/example/    perfil de ejemplo (ficticio)
fixtures/            sitios locales ficticios para las pruebas
data/                configuración (localidades, pesos de ranking, catálogo de servicios)
scripts/             lanzador y herramientas de fixtures
tests/               pruebas unitarias, de integración y e2e de la interfaz
docs/                notas de diseño y capturas del README
```

## Requisitos

- **Node.js 24** (el registro usa `node:sqlite` integrado).
- **pnpm 11** (ver `devEngines` en `package.json`).
- **Chromium de Playwright** (≈ 125 MB).
- Alcanza una PC modesta: la herramienta usa **un solo navegador a la vez**.

Desarrollada y probada en **Windows 11**; otras plataformas no se probaron.

## Instalación

```bash
git clone https://github.com/AlejandroM12/web-auditor.git
cd web-auditor
pnpm install                          # instala el motor y el workspace de la interfaz
pnpm exec playwright install chromium
```

No hay nada que inicializar a mano: la base SQLite (`data/leads.db`) se crea sola la primera vez que se usa la app o la CLI.

### Variables de entorno

Copiá `.env.example` a `.env` solo si querés búsqueda con Tavily:

```
TAVILY_API_KEY=tu-clave   # opcional; plan gratuito en https://tavily.com
```

La clave se lee solo en el servidor: nunca va al navegador, ni a los logs, ni se guarda. `.env` está en `.gitignore`.

## Iniciar la aplicación

```bash
pnpm app          # compila la interfaz la primera vez y sirve http://127.0.0.1:3200
pnpm app:dev      # modo desarrollo
```

Abrí **http://127.0.0.1:3200**. El flujo: buscar empresas, elegir un sitio, auditarlo y generar el informe, con progreso real por fase y acceso a resultados anteriores. Cada auditoría pide confirmación antes de ejecutarse.

## Línea de comandos

```bash
# Auditar una URL (el nivel por defecto es "estandar")
pnpm web-audit https://example.com --level rapida --slug example

# Solo algunas fases; los servidores locales requieren permiso explícito
pnpm web-audit https://example.com --phases discover,seo,report --runs 1
pnpm web-audit http://localhost:3100 --allow-private --level rapida --slug demo

# Usar un perfil de sitio (solo funciona en los dominios que declara)
pnpm web-audit https://ejemplo-inmobiliaria.example --profile example

# Informes comerciales de una auditoría terminada (--no-capture no hace solicitudes nuevas al sitio)
pnpm commercial example --company "Nombre de la empresa" --mode both --pdf

# Registro, ranking y lotes
pnpm leads help
pnpm leads import fixtures/leads/candidatos-ficticios.csv           # vista previa; --confirm para guardar
pnpm leads verify --pending
pnpm leads preselect
pnpm leads authorize <empresa> --level rapida
pnpm leads batch create --stage audit --authorized
pnpm leads batch run <lote> --max-jobs 3
```

La salida de cada auditoría va a `reports/<slug>/` (ignorada por git): `run.json`, `evidence/`, `screenshots/`, `results.json` y los informes Markdown/HTML; los informes comerciales, a `reports/<slug>/commercial/`.

### Niveles de auditoría

| | `rapida` | `estandar` | `exhaustiva` |
|---|---|---|---|
| Uso | calificar prospectos | prospectos interesantes | trabajos estratégicos o contratados |
| Páginas rastreadas / medidas en profundidad | 4 / 2 | 12 / 6 | 40 / 15 |
| Corridas por medición | 1 | 3 | 5 |
| Anchos de captura | 390, 1366 | 360, 390, 768, 1366 | 360–1920 (6) |
| Lighthouse | solo inicio móvil | inicio móvil + escritorio + 2 páginas | inicio móvil + escritorio + 5 páginas |
| Tope de solicitudes propias / duración | 80 / 6 min | 400 / 40 min | 1500 / 180 min |

La concurrencia es siempre 1. Cuando se alcanza un tope, la corrida termina como `parcial` y lo informa.

## Informes

`pnpm commercial` convierte `results.json` en informes para el dueño del negocio, sin IA ni servicios externos:

- **Informe ejecutivo** (2–3 páginas): hasta tres oportunidades comprobadas, lenguaje claro y datos de contacto de AtajoLab desde `data/atajolab.json`.
- **Informe completo**, **plan de mejoras**, **evidencias** anotadas y **borrador de contacto** (breve, nunca se envía).
- **HTML** autosuficiente con estilos de impresión, más **PDF** (`--pdf`), Markdown y JSON.
- Los hallazgos son borradores hasta que una persona los aprueba o descarta (`review.json` o la interfaz).
- Los informes nunca cuantifican ventas ni conversiones perdidas; el impacto se redacta como posibilidad.

## Pruebas automatizadas

```bash
pnpm typecheck
pnpm test            # unitarias: seguridad, navegación, reglas, informes, registro, cola, API, descubrimiento
pnpm test:fixtures   # 7 pruebas de integración con Chromium real sobre sitios locales ficticios
pnpm app:build && pnpm test:ui   # e2e de la interfaz (puertos propios 3210/3211)
```

Las pruebas de Tavily usan respuestas simuladas y nunca gastan créditos. Los fixtures tienen virtudes y defectos diseñados; las pruebas comprueban que se detecta lo diseñado, que no se afirma lo inexistente y que no hay contaminación entre rubros.

## Seguridad y navegación no intrusiva

- **Solo lectura por construcción.** Toda solicitud que no sea `GET`/`HEAD`/`OPTIONS` se bloquea hacia **cualquier** host, en todas las fases con navegador, con tres mecanismos independientes (enrutamiento de Playwright, guardia CDP `Fetch` para rendimiento y guardia CDP a nivel de navegador para Lighthouse). Si una fase no puede demostrar que la guardia está activa, se omite y queda registrada como **no ejecutada**.
- **Navegación conservadora** (`src/navigation.ts`): lista blanca de parámetros, lista de palabras de acción (salir, comprar, cancelar, eliminar…) y revisión de la estructura del enlace (formularios, `onclick`, `data-method`, `download`, `role=button`).
- Se respeta `robots.txt`. Los desafíos anti-bot, `401/403/429` y la autenticación **nunca se eluden**: el sitio queda como bloqueado, con el motivo concreto y un período de espera para el reintento manual.
- Los destinos privados e internos (localhost, RFC 1918, enlace local y metadatos de nube, `.local`/`.internal`) se bloquean, también en redirecciones y subrecursos, salvo `--allow-private` para fixtures locales.
- Una página a la vez, al menos 1,2 s entre navegaciones, `User-Agent` honesto (`AtajoLabAuditor/1.0`) y sin suplantar buscadores.
- La API y la interfaz locales escuchan solo en `127.0.0.1`.

## Privacidad y almacenamiento local

Todo se guarda en tu máquina: el registro SQLite (`data/leads.db`), los resultados de auditorías (`reports/`, `data/audits/`) y las cachés; esas rutas están en `.gitignore`. El único tráfico saliente es: solicitudes a los sitios que auditás, consultas a Overpass (localidad y rubro), consultas a Tavily si está activado (texto de búsqueda, clave en la cabecera `Authorization`) y, solo con la opción `--field-data`, la URL auditada enviada a Google PageSpeed. No se envía nada a AtajoLab ni a otro servicio.

## Limitaciones conocidas

- La interfaz, los informes y la mayor parte de la documentación están en **español**, y los datos de descubrimiento apuntan a **Formosa, Argentina** (otras localidades están preparadas pero inactivas).
- La cobertura de OpenStreetMap para negocios chicos es escasa y el servicio público de Overpass a veces agota el tiempo.
- La relevancia de la búsqueda web se estima a partir del texto de los resultados: «plausible» y «dudoso» son heurísticas, no prueba de pertenencia.
- Los sitios que bloquean el acceso automatizado, o cuya protección es intermitente, no se pueden auditar; la herramienta informa el motivo en lugar de rodearlo.
- Bloquear todas las escrituras puede hacer que las aplicaciones de una sola página que cargan datos por `POST` se vean incompletas (se informa como limitación). El tráfico WebSocket no es interceptado por la guardia.
- Los créditos se cuentan localmente y pueden diferir de lo que informa Tavily.
- Un solo usuario y solo localhost: sin autenticación, sin multiusuario y sin destino de despliegue.
- Probado solo en Windows 11.
- Todavía no se eligió una licencia.

## Autor

Hecho por [AtajoLab](https://atajolab.dev) · GitHub: [@AlejandroM12](https://github.com/AlejandroM12) · atajolab.tools@gmail.com
