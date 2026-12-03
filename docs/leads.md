# Registro de candidatos, ranking y procesamiento por lotes (Hito 4)

Todo se maneja desde la línea de comandos: `pnpm leads <comando>` (ver `pnpm leads help`). No hay panel ni servidor.

## Persistencia
**SQLite local** (`data/leads.db`, módulo nativo `node:sqlite`, cero dependencias nuevas). Se eligió porque:
- las transacciones son atómicas y el modo WAL resiste cierres inesperados y apagados (la cola se recupera sola);
- una sola base sirve para el registro, el historial y la cola, con consultas de duplicados y ranking sin reinventarlas;
- es un archivo fácil de respaldar, y los datos se exportan a JSON/CSV para versionarlos o integrarlos.

Los datos de empresas reales **no se versionan** (`data/leads.db*` y `data/audits/` están en `.gitignore`). Cada corrida de auditoría guarda su carpeta en `data/audits/<id-empresa>/<fecha>-<nivel>-<sufijo>/`: nunca se sobrescribe un resultado anterior.

## Flujo por etapas
| Etapa | Comando | Qué hace |
|---|---|---|
| Incorporar | `leads add`, `leads import <csv\|json> [--confirm]` | Valida, normaliza, detecta duplicados por dominio y por nombre+localidad, y muestra una **vista previa sin guardar** hasta `--confirm`. Una empresa sin sitio web es válida |
| **A** Verificación | `leads verify <ref…>` o `--pending` | Solo lectura: `robots.txt`, redirección http→https, página de inicio, tecnología probable y bloqueos. Sin Lighthouse. Sugiere una clasificación (nunca definitiva) |
| **B** Preselección | `leads preselect`, `leads authorize <ref…> --level rapida` | Recomienda `auditar`, `oportunidad-sin-sitio` (sin auditoría técnica), `verificar-primero`, `investigar`, `no-auditable`, `baja-prioridad` o `excluida`. La autorización es explícita y por empresa |
| **C** Auditoría | `leads batch create --stage audit --authorized` → `leads batch run <id>` | Ejecuta el motor existente, en secuencia, solo sobre las autorizadas |
| **D** Revisión humana | `leads show <ref>`, `leads review <ref> --approve ID,ID --discard ID --classification A --priority 80` | Aprueba o descarta oportunidades (en el `review.json` de la corrida) y ajusta clasificación y prioridad |
| **E** Informes | `leads reports <ref…> --mode both --pdf` | Genera informes y borradores **solo** para las empresas indicadas, y solo si pasaron la revisión (o con `--allow-unreviewed`) |

`<ref>` es el id (`emp_…`), el dominio o el nombre exacto. Otros comandos: `list`, `dups`, `resolve`, `exclude`, `unexclude`, `rank`, `prioritize`, `history`, `export`, `services`, `batches`, `events`.

## Importación y exportación
```powershell
pnpm leads import fixtures/leads/candidatos-ficticios.csv            # vista previa: no guarda nada
pnpm leads import fixtures/leads/candidatos-ficticios.csv --confirm  # aplica (opciones: --merge, --accept-possible, --source "…")
pnpm leads add --name "Panadería X" --city Clorinda --province Formosa --sector comercio   # sin sitio web
pnpm leads export --format csv --out candidatos.csv --with-results
```
Columnas aceptadas (CSV o JSON, español o inglés): `nombre`, `sector`, `localidad`, `provincia`, `pais`, `web`, `instagram`, `facebook`, `linkedin`, `email`, `telefono`, `whatsapp`, `direccion`, `fuente`, `observaciones`. Delimitador `,` `;` o tabulación.
Los **posibles duplicados** por nombre y localidad no se insertan: se revisan a mano (`leads dups`, `leads resolve <a> <b> --distinct | --merge-into <id>`). Un dominio nunca se duplica (`www`, `http` y rutas se normalizan).

## Ranking comercial explicable
`pnpm leads rank` y `pnpm leads rank --explain <ref>`. Configuración en `data/ranking.json`.
- **La severidad técnica va aparte** y no entra al puntaje. Se mira la *mejor oportunidad* (relevante, comprobada, vendible), no la cantidad de hallazgos ni Lighthouse: una empresa con un problema importante supera a una con 30 menores.
- Factores: relevancia comercial, evidencia, viabilidad, restricciones de la plataforma, afinidad con servicios, cercanía geográfica y posibilidad de contacto.
- **Lo desconocido no puntúa ni penaliza:** se excluye del promedio, baja la *confianza* y aparece como «pendiente de confirmar». Las hipótesis (por ejemplo, «sin sitio web» como necesidad) se marcan como tales.
- `leads prioritize <ref> 90` fija una prioridad manual (se muestra junto con la calculada); `clear` la quita.

## Catálogo de servicios
`data/servicios.json`: los 12 servicios y productos de AtajoLab. Cada necesidad es *comprobada* (hallazgo comprobado que no es una limitación de la plataforma), *potencial* (razón objetiva sin problema medido, p. ej. sin sitio) o *pendiente de confirmar*. **Agendia, AtajoLab Presupuestos y QR/NFC nunca pasan de «pendiente»**: solo se sugieren por afinidad de rubro, con el motivo explícito. Las descripciones salen de los README de cada proyecto.

## Cola persistente
`leads batch create|run|status|pause|resume|cancel|retry`, `leads batches`.
- Estados de trabajo: `pendiente`, `ejecutando`, `completado`, `parcial`, `bloqueado`, `fallido`, `cancelado`, `excluido`, `omitido`.
- **Secuencial** (un navegador a la vez). Límites: `--max-jobs`, `--max-minutes`, 1 auditoría por dominio y por día, `--domain-cooldown`, `--cooldown` entre trabajos.
- **No repite** auditorías completas recientes (30 días, mismo nivel o superior): quedan `omitido`.
- Reintentos limitados (2 por defecto) solo para errores; un bloqueo (`403`, desafío anti-bot, `robots.txt`) **no se reintenta ni se elude**.
- Las **exclusiones** (tabla local y `data/exclusiones.json`) se verifican al crear el lote y otra vez antes de cada trabajo.
- **Pausar** = no inicia más trabajos (el actual termina). **Cancelar** = el trabajo en curso termina su fase actual (nunca a mitad de una navegación) y los pendientes se cancelan. `Ctrl+C` hace una interrupción segura y el trabajo queda pendiente.
- **Recuperación:** un trabajo `ejecutando` cuyo proceso murió o cuyo latido venció (60 s) vuelve a la cola al reanudar, su corrida queda `interrumpida` en el historial y el intento cuenta. Tras agotar los intentos pasa a `fallido`. Está probado con un proceso que se mata a mitad de una auditoría.

## Historial
`leads history <ref>`: por empresa y fecha, con nivel, duración, estado, solicitudes, hallazgos, informes generados y versión del motor (`package.json`). La estructura permite comparar corridas (`pnpm commercial <carpeta> --compare <otra>`), sin un sistema avanzado todavía.

## Integración futura con a separate follow-up tool
El auditor guarda lo mínimo (identidad, sitio, clasificación, prioridad y un estado de contacto básico) y **no replica un CRM**. La interfaz prevista es el JSON versionado `atajolab.leads/1` (`leads export --format json`), que también se puede volver a importar. Leads sería la fuente de empresas y el lugar del seguimiento comercial; el auditor devolvería clasificación, ranking y rutas de informes.

## Seguridad de navegación
Ver `src/navigation.ts`: lista blanca de parámetros de consulta, rutas y textos de acción, estructura del enlace (formularios, `onclick`, `data-method`, descargas) y una red de seguridad en el navegador que **aborta cualquier solicitud que no sea de lectura** hacia el propio sitio (se registra en `run.json` → `blockedWrites`). Ante la duda no se visita.
