# AtajoLab Web Auditor

**English** · [Español](README.es.md)

![Node.js 24](https://img.shields.io/badge/node-24-339933?logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Playwright](https://img.shields.io/badge/Playwright-Chromium-2EAD33?logo=playwright&logoColor=white)
![Next.js 16](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)
![Local first](https://img.shields.io/badge/local--first-no%20cloud-0b6e4f)

A **local-first** tool to discover the websites of local businesses, measure how well those sites work, and turn the findings into technical and commercial reports. It runs entirely on your own machine, listens only on `127.0.0.1`, and never contacts anyone: reports and contact drafts are written for a human to review and send by hand.

It is a personal tool built by [AtajoLab](https://atajolab.dev), not a SaaS and not an enterprise platform.

## The problem it solves

A small web studio that wants to find clients among local businesses has three chores: (1) find which businesses have a website at all, (2) check, without being intrusive, whether those sites have real problems (slow, inaccessible, poor SEO, no contact path), and (3) explain the problems in plain language with evidence. Doing it by hand takes hours per site and is easy to get wrong. This project automates the measuring and the paperwork, and keeps the decisions human.

**Use cases**
- Qualify prospects: a quick audit (a few minutes per site) to decide who is worth a conversation.
- Back a proposal with measured, reproducible evidence (Lighthouse, axe-core, real Chromium timings).
- Keep a private registry of businesses, their verification state, audit history and generated reports.

## Screenshots

All screenshots use **fictional businesses and local fixtures** only.

| Search (Tavily, mocked) | Companies |
|---|---|
| ![Search](docs/screenshots/1b-buscar-tavily.png) | ![Companies](docs/screenshots/2-empresas-desktop.png) |

| Live audit progress | Company detail |
|---|---|
| ![Progress](docs/screenshots/3-auditoria-en-progreso.png) | ![Detail](docs/screenshots/4-detalle-desktop.png) |

| Executive report | Reports screen |
|---|---|
| ![Executive report](docs/screenshots/6-informe-ejecutivo-abierto.png) | ![Reports](docs/screenshots/7-informes-desktop.png) |

## Features

- **Audit engine** (Playwright, Lighthouse 13, axe-core, cheerio): robots/sitemap, HTTPS/TLS, redirects, headers, soft-404s, detected technologies *with evidence*, real-browser timings (FCP, LCP, CLS, weight, third parties, cache), Lighthouse mobile/desktop, raw vs rendered SEO, WCAG 2.2 AA checks, keyboard and touch-target checks, and a generic read-only probe of contact channels and forms.
- **Three audit levels** (`rapida`, `estandar`, `exhaustiva`) with hard request and time caps that cut a run short instead of being ignored.
- **Multi-sector rules and profiles**: neutral rules for e-commerce, health and food businesses, plus optional per-site profiles that only apply to the hosts they declare (see `profiles/example`).
- **Evidence collection**: JSON evidence per phase, screenshots, and annotated captures for the reports.
- **Commercial reports**: executive (2–3 pages) and full reports, improvement plan and contact draft, as self-contained HTML, Markdown, JSON and **PDF**.
- **Local persistence** in SQLite (built-in `node:sqlite`): companies, verifications, audit runs, jobs, credit usage and a discovery cache. A persistent sequential job queue survives crashes.
- **Business discovery**: Tavily web search (optional), OpenStreetMap, manual entry and CSV import, with duplicate detection.
- **Website verification** with distinct states: verified, temporary block, `robots.txt` prohibition, connection error, non-existent domain. Retries are manual and wait a prudent period.
- **Local web interface** (Next.js) with four screens: search, companies, company detail, reports.
- **Automated tests**: unit, fixture-based integration with a real browser, and a full UI end-to-end test.

## How business discovery works

1. **Tavily web search (optional, primary).** Search by locality, sector and/or free text. Each search runs at most **3 `basic` queries (1 credit each)**. A local monthly limit (default 300, editable in the UI) stops further spending, results are cached for 7 days, and refreshing is manual. The UI shows the locally recorded usage and states that it may differ from the real usage Tavily reports.
2. **OpenStreetMap / Overpass (secondary, free).** Coverage is uneven; "website not listed" never means "has no website".
3. **Manual entry and CSV import**, with a preview before anything is saved.

Search results are filtered in `src/discovery/classify.ts`: social networks, marketplaces, portals, directories, search engines, media and government sites are excluded as candidates for "own website" (including look-alike domains such as misspelled social networks). Each remaining candidate is labelled **plausible** or **doubtful**; a mention of the locality alone is not enough evidence: the business name must appear in the domain, or several independent local signals must agree. **Confirmed** is only reached by a manual confirmation. Details: [`docs/descubrimiento-alternativas.md`](docs/descubrimiento-alternativas.md) (Spanish).

The app works **without any Tavily key**: use OpenStreetMap, manual entry or CSV.

## Architecture

```mermaid
flowchart LR
  UI["Next.js UI<br/>127.0.0.1:3200"] -->|"/api, /files (rewrites)"| API["Local API<br/>127.0.0.1:3201"]
  API --> DB[("SQLite registry<br/>data/leads.db")]
  API --> Disc["Discovery providers<br/>Tavily · OpenStreetMap"]
  Disc --> Cls["Classifier<br/>own site vs intermediary"]
  API --> Q["Sequential job queue"]
  Q --> Eng["Audit engine<br/>crawl · perf · Lighthouse · a11y · SEO · functional"]
  Eng --> G["Read-only guard<br/>(route + CDP + browser-level CDP)"]
  Eng --> Ev["Evidence JSON + screenshots"]
  Ev --> Rep["Report generator<br/>HTML · MD · JSON · PDF"]
  API --> Rep
```

One Node process hosts the API and the job worker; Next.js serves the UI and proxies `/api` and `/files` to it. Both bind to `127.0.0.1` only. The API validates `Host`, requires a custom header (and a local `Origin`, when present) for every write, limits body size, and serves files only from audit run folders with an allow-list of types.

### Folder structure

```
src/                 audit engine, guard, navigation rules, report generator
  phases/            discover · perf · lighthouse · seo · a11y · ui · functional
  report/            rules and HTML/Markdown renderers
  commercial/        executive/full reports, plan, contact draft, PDF
  discovery/         Tavily and OpenStreetMap providers, classifier, credits
  leads/             SQLite registry, verification, ranking, queue, CLI
  server/            local API
ui/                  Next.js 16 + React 19 + Tailwind CSS 4 interface
profiles/example/    example site profile (fictional)
fixtures/            fictional local sites used by the tests
data/                configuration (localities, ranking weights, services catalog)
scripts/             launcher and fixture tooling
tests/               unit, fixture integration and UI end-to-end tests
docs/                design notes (Spanish) and README screenshots
```

## Requirements

- **Node.js 24** (the registry uses the built-in `node:sqlite`).
- **pnpm 11** (see `devEngines` in `package.json`).
- **Chromium for Playwright** (about 125 MB).
- A modest machine is enough: the tool runs **one browser at a time**.

Developed and tested on **Windows 11**. Other platforms have not been tested.

## Installation

```bash
git clone https://github.com/AlejandroM12/web-auditor.git
cd web-auditor
pnpm install                          # installs the engine and the UI workspace
pnpm exec playwright install chromium
```

There is nothing to initialise by hand: the SQLite database (`data/leads.db`) is created automatically the first time the app or the CLI runs.

### Environment variables

Copy `.env.example` to `.env` only if you want Tavily search:

```
TAVILY_API_KEY=your-key   # optional; free plan at https://tavily.com
```

The key is read on the server only; it is never sent to the browser, logged or stored. `.env` is git-ignored.

## Run the app

```bash
pnpm app          # builds the UI the first time, then serves http://127.0.0.1:3200
pnpm app:dev      # development mode
```

Open **http://127.0.0.1:3200**. The flow is: search businesses, pick a website, run an audit, generate the report, with real per-phase progress and access to previous results. Audits ask for confirmation before running.

## Command line

```bash
# Audit any URL (the level defaults to "estandar")
pnpm web-audit https://example.com --level rapida --slug example

# Only some phases; local servers need explicit permission
pnpm web-audit https://example.com --phases discover,seo,report --runs 1
pnpm web-audit http://localhost:3100 --allow-private --level rapida --slug demo

# Use a site profile (only works on the hosts the profile declares)
pnpm web-audit https://ejemplo-inmobiliaria.example --profile example

# Commercial reports from a finished audit (--no-capture makes no new requests to the site)
pnpm commercial example --company "Company name" --mode both --pdf

# Registry, ranking and batches
pnpm leads help
pnpm leads import fixtures/leads/candidatos-ficticios.csv           # preview; add --confirm to save
pnpm leads verify --pending
pnpm leads preselect
pnpm leads authorize <company> --level rapida
pnpm leads batch create --stage audit --authorized
pnpm leads batch run <batch> --max-jobs 3
```

Audit output goes to `reports/<slug>/` (git-ignored): `run.json`, `evidence/`, `screenshots/`, `results.json` and the Markdown/HTML reports; commercial reports go to `reports/<slug>/commercial/`.

### Audit levels

| | `rapida` | `estandar` | `exhaustiva` |
|---|---|---|---|
| Intended use | qualify prospects | interesting prospects | strategic or contracted work |
| Pages crawled / measured in depth | 4 / 2 | 12 / 6 | 40 / 15 |
| Runs per measurement | 1 | 3 | 5 |
| Screenshot widths | 390, 1366 | 360, 390, 768, 1366 | 360–1920 (6) |
| Lighthouse | mobile home only | mobile + desktop home + 2 pages | mobile + desktop home + 5 pages |
| Own-request cap / time cap | 80 / 6 min | 400 / 40 min | 1500 / 180 min |

Concurrency is always 1. When a cap is hit, the run ends as `parcial` and says why.

## Reports

`pnpm commercial` turns `results.json` into reports for a business owner, with no AI and no external services:

- **Executive report** (2–3 pages): up to three proven opportunities, plain language, AtajoLab contact data from `data/atajolab.json`.
- **Full report**, **improvement plan**, annotated **evidence** and a **contact draft** (short, never sent).
- Self-contained **HTML** with print styles, plus **PDF** (`--pdf`), Markdown and JSON.
- Findings are drafts until a human approves or discards them (`review.json`, or the UI).
- Reports never quantify lost sales or conversions; business impact is written as a possibility.

## Automated tests

```bash
pnpm typecheck
pnpm test            # unit tests: safety, navigation, rules, reports, registry, queue, API, discovery
pnpm test:fixtures   # 7 integration tests with real Chromium on fictional local sites
pnpm app:build && pnpm test:ui   # full UI end-to-end test (its own ports, 3210/3211)
```

The Tavily tests use mocked responses and never spend credits. The fixtures have designed strengths and defects; the tests check that what is designed is found, that nothing absent is claimed, and that sectors do not leak into one another.

## Security and non-intrusive browsing

- **Read-only by construction.** Every non-`GET`/`HEAD`/`OPTIONS` request is blocked toward **any** host, in all browser phases, through three independent mechanisms (Playwright routing, a CDP `Fetch` guard for the performance phase, and a browser-level CDP guard for Lighthouse). If a phase cannot prove the guard is active, it is skipped and recorded as **not run**.
- **Conservative navigation** (`src/navigation.ts`): a query-parameter allow-list, a whole-word action denylist (logout, buy, cancel, delete…), and link-structure checks (forms, `onclick`, `data-method`, `download`, `role=button`).
- `robots.txt` is respected. Anti-bot challenges, `401/403/429` and authentication are **never bypassed**: the site is marked as blocked, with the concrete reason and a manual-retry cooldown.
- Private and internal destinations (localhost, RFC 1918, link-local and cloud metadata, `.local`/`.internal`) are blocked, including on redirects and sub-resources, unless `--allow-private` is passed for local fixtures.
- One page at a time, at least 1.2 s between navigations, an honest `User-Agent` (`AtajoLabAuditor/1.0`), and no impersonation of search engines.
- The local API and UI bind to `127.0.0.1` only.

## Privacy and local storage

Everything is stored on your machine: the SQLite registry (`data/leads.db`), audit output (`reports/`, `data/audits/`) and caches. These paths are git-ignored. The only outbound traffic is: requests to the sites you audit, Overpass queries (locality and sector), Tavily queries when enabled (search text, key in the `Authorization` header), and, only with the opt-in `--field-data` flag, the audited URL sent to Google PageSpeed. Nothing is sent to AtajoLab or any other service.

## Known limitations

- The interface, reports and most documentation are in **Spanish**, and the discovery data targets **Formosa, Argentina** (other localities are prepared but inactive).
- OpenStreetMap coverage of small businesses is thin, and the public Overpass service sometimes times out.
- Web-search relevance is estimated from result text: "plausible" and "doubtful" are heuristics, not proof of ownership.
- Sites that block automated access, or whose protection is intermittent, cannot be audited; the tool reports the reason instead of working around it.
- Blocking all writes can make single-page apps that load data through `POST` render incompletely (reported as a limitation). WebSocket traffic is not intercepted by the guard.
- Credits are counted locally and may differ from what Tavily reports.
- Single-user and localhost only: no authentication, no multi-user support, no deployment target.
- Only tested on Windows 11.
- No license has been chosen yet.

## Author

Built by [AtajoLab](https://atajolab.dev) · GitHub: [@AlejandroM12](https://github.com/AlejandroM12) · atajolab.tools@gmail.com
