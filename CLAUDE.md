# CLAUDE.md — Restless Forge

AI assistant guide for the Restless Forge monorepo.

## What This Is

Restless Forge is a single-domain hub (restless-forge.dev) for free,
browser-first tools. Tools are client-side by default; a small number of
clearly-labeled **cloud-assisted** tools (`tier: 'cloud'` in
`site/tools-data.js`, ☁ badge on their cards) additionally use the shared
FastAPI backend in `backend/`, served at `/api/*` (see `docs/backend.md`).

Currently live:
1. **What Is My Time Worth?** — Real hourly wage calculator (formerly whatismytimeworth.app)
2. **HoloPath** — Hologram GIF generator (formerly holopath.art)
3. **SandPath** — Image/SVG to sand table converter (formerly sandpath.art)
4. **TattooSafe** — AR tattoo scale/placement preview and pricing calculator

Restored games live in their own section, **`/games/`** (`games/`, `docs/games.md`):
currently *Foobar vs. the DEA* (Richard Cross and Tom Cruse, 1996) at
`/games/foobar-vs-the-dea/`. They carry no ads, donation or sales links, and a
game page ships byte for byte, never wrapped in the site layout.

Global support pages (about, contact, privacy, terms, FAQ, essays, articles) live at the domain root.

## Repository Layout

```
restless-forge/
├── site/                → Static HTML/CSS for global pages (landing, about, privacy, ...)
│   ├── shared.js        → `rf*` utilities (donate links, nav/footer separators)
│   └── tool-chrome.css  → Shared .site-header / .footer styles for every tool
├── data/                → Cross-tool datasets (tax.ts, mileage.ts, cpi.ts: year-keyed, append-only; subscription-presets.ts)
├── tools/
│   ├── template/frontend/    → Turnkey scaffold (copy via scripts/new-tool.sh)
│   ├── what-is-my-time-worth/frontend/
│   ├── holopath/frontend/
│   ├── sandpath/frontend/
│   └── tattoosafe/frontend/
├── games/               → Restored games (docs/games.md): games.json (single source),
│   ├── memorials/       →   memorials shared by several games (photo + dedication)
│   └── <slug>/          →   one game's full source; only its listed runtime files ship, unchanged
├── backend/             → Shared FastAPI service for cloud-assisted tools (/api/*; docs/backend.md)
├── scripts/
│   ├── new-tool.sh      → Scaffolds tools/<name>/frontend/ from tools/template/
│   └── games.mjs        → Reads games/games.json; build copy, sync renderers, dist verification
├── nginx/               → Production nginx configs (main site + 301 redirects)
├── vite.config.ts       → Root dev server (serves site/ + proxies tool servers)
├── package.json         → Root scripts: `npm run dev`, `npm test`, `npm run build`
├── build.sh             → Builds all tools → dist/
└── dist/                → Build output (gitignored)
```

### Tool frontend convention

Every tool under `tools/<name>/frontend/` follows the same layout:

```
frontend/
├── package.json          ← name: "<name>-frontend", version 1.0.0, ES modules
├── tsconfig.json         ← target ES2022, strict, bundler moduleResolution
├── vite.config.ts        ← calls defineToolConfig({ base, port, dir })
├── src/                  ← Vite root: HTML pages + TypeScript live here
│   ├── index.html        ← Main app (TypeScript SPA entry point)
│   ├── styles.css        ← Main-app styles (Vite-bundled)
│   ├── app.ts            ← TS entry
│   ├── about/index.html  ← Sub-pages use directory style (clean URLs)
│   ├── faq/index.html
│   └── ...
└── public/               ← Static assets only (NOT HTML pages)
    ├── shared.js         ← Tool-specific header/footer renderer
    ├── pages.css         ← Sub-page styles
    └── [favicons, og-image, robots.txt, sitemap.xml, ads.txt, ...]
```

**Why `src/` for HTML, not `public/`**: Vite's MPA mode (`appType: 'mpa'`) only
routes requests to HTML files found in `root` (`src/`). Files in `public/` are
static assets served verbatim — Vite does not treat them as navigable pages.

## Key Architecture Decisions

- **Monorepo**: all tool source + global pages in one repo.
- **Client-side by default**: if a tool needs heavy computation, it runs in the browser (Canvas, Workers, Wasm, etc.). A tool gets server-side help only when the feature is impossible client-side (e.g. calling the Claude API); such tools set `tier: 'cloud'` in `site/tools-data.js`, wear the ☁ Cloud-assisted badge, spell out their data flow on a per-tool privacy page, and route through the shared backend at `/api/v1/<tool>/` (`backend/`, FastAPI + SQLite, no containers — `docs/backend.md`).
- **Shared data layer**: cross-tool refreshed datasets (tax brackets, …) live in `data/` (repo root — referenced by tools, not a tool itself) as year-keyed, append-only TS modules, imported by consuming tools and bundled at build time. Tool-specific data stays in each tool's engine. Refresh procedure: `docs/automation.md`.
- **Vite base paths**: each tool's `vite.config.ts` uses `defineToolConfig({ base: '/tools/<name>', ... })` via the shared factory in `tools/vite-tool-config.ts`.
- **Shared chrome, per-tool theme**: every tool renders the same `.site-header` / `.footer` markup, produced by `window.rfMountToolChrome(config)` (in `site/shared.js`) from a small per-tool config object in each tool's `public/shared.js`, styled by the shared `site/tool-chrome.css`, themed through a set of `--rf-*` CSS custom properties each tool defines.
- **Global pages**: static HTML in `site/` — no build step, just copy to dist.

## Shared Resource Architecture

### `site/shared.js` — runtime utilities
Served at `/shared.js` in dev and prod. Single source of truth for:
- `window.rfDonateLinks` — array of `[url, label]` donation links
- `window.rfDonateHtml()` — renders the "Support Restless Forge" donate block
- `window.rfNavSep` / `window.rfFooterSep` — `<span class="nav-sep">|</span>` / `<span class="footer-sep">|</span>` separators between tool and RF links
- `window.rfGlobalNavLinks` / `window.rfGlobalFooterLinks` — the Restless Forge / All Tools (nav) and Privacy / Terms / Restless Forge / All Tools (footer) tails every tool appends after its own links
- `window.rfMountToolChrome(config)` — the shared tool header/footer engine. Every `tools/<name>/frontend/public/shared.js` calls this once with `{ base, idPrefix, brand, navLinks, footerLinks, copyrightHtml, extraSupportLinks? }` — `navLinks`/`footerLinks` are tool-specific only (the engine appends the global tails), and `extraSupportLinks` lets a tool prepend its own support link (e.g. SandPath's Ko-fi shop) before the shared Substack/Ko-fi/Buy Me a Coffee links. Returns `{ header, footer }` render functions and mounts the `<div id="<prefix>-header">`/`<div id="<prefix>-footer">` placeholders. It swaps each one for the real markup as soon as the parser has passed it (`mountPlaceholder`, a `MutationObserver` with `DOMContentLoaded` as the fallback), so the header exists before first paint and the page does not jump; the site's own `rfNav`/`rfFooter` mount the same way (`docs/frontend-pitfalls.md` §8).
- `window.rfRelatedToolsEnabled` (**currently `false`**) + `rfRelatedTools()` /
  `rfMountRelatedTools()` — the "if you enjoyed this, you might like…" section
  above every tool's footer. Scaffolding only: while the flag is false nothing
  renders and `/tools-data.js` is not even fetched on tool pages. Flipping it
  to `true` enables it on every tool at once (`rfMountToolChrome` injects it —
  no per-tool markup). It is off because all four live tools are in four
  different categories, so "related" would mean three unrelated tools; turn it
  on once a category holds more than one live tool. Styles: `.related-tools*`
  in `site/tool-chrome.css`.
- `window.rfFriendLinks` (`[url, name, desc]`) + `window.rfRenderFriends(id)` — the curated "Sites I Like" recommendations. Single data source; `rfRenderFriends` renders the list onto the `/sites-i-like` page's `<div id="rf-friends">` (pre-rendered statically by `sync-static`, re-run at runtime — same pattern as `rfRenderTools`). Linked from the site footer only (`footerNav`), not the top nav.

- `window.rfMountAdsenseSlots()` — mounts every `ins.adsbygoogle` on the page (called inline after each slot). Side-rail slots are written `<ins class="rf-ad-rail-slot">` and join only once laid out (rails are `display: none` below 1540px and AdSense throws on a hidden slot); never give a rail `<ins>` the `adsbygoogle` class, which `check-links` enforces (`docs/frontend-pitfalls.md` §4).
- `window.rfMonetisation()` — the no-monetisation override for restored games. A page sets `<meta name="rf-monetisation" content="off|on">`; without it, everything under `/games/` is off and everything else is on. Off, `rfFooter()` drops Ko-fi, Buy Me a Coffee and Books on Amazon (the entries marked `true` in `support`) and retitles the block. Pages under `/games/` load no AdSense. `check-links` fails on ad or donation markup under `/games/` and checks that switching the flag on restores the global footer exactly (`docs/games.md`).

Every tool page loads `/shared.js` first, then the tool's own `public/shared.js` (which must call `rfMountToolChrome`, not hand-roll header/footer HTML).

### `site/fonts.css` + `site/fonts/` — self-hosted web fonts
Every font the site and the tools use (IBM Plex Mono, Lora, Playfair Display,
Inter, Orbitron, Share Tech Mono, Cormorant Garamond, Outfit, DM Serif Display,
Source Sans 3), served from the domain root so no page sends its visitors' IP
addresses to Google Fonts. `site/styles.css` and `site/tool-chrome.css`
`@import` it, which covers nearly every page; the few pages that load neither
(the standalone guide, the unlaunched tools without the shared chrome) link it,
and `/fonts.css` is in the Vite sentinel list so tool builds leave it at the
root. GENERATED by `scripts/maintenance/fetch-fonts.mjs` from the files Google
serves (latin + latin-ext, content-hashed names, each family's `OFL.txt`). To
add a family or weight, add it to the script's `FAMILIES`, rerun it, commit.
`check-links` fails on any reference to fonts.googleapis.com or
fonts.gstatic.com, and on an unbusted `@import`.

### `site/tool-chrome.css` — shared header/footer CSS
Served at `/tool-chrome.css`. Owns all `.site-header*`, `.nav-toggle`,
`.site-header__support*`, `.footer__donate*`, `.footer__link*`, `.nav-sep`,
`.footer-sep` styles and the `@media (max-width: 640px)` collapsing behavior.

Tools opt in by:
1. `<link rel="stylesheet" href="/tool-chrome.css">` on every HTML page.
2. Defining the 7 `--rf-*` tokens in `:root` (in both `src/styles.css` and
   `public/pages.css`): `--rf-bg`, `--rf-text`, `--rf-muted`, `--rf-dim`,
   `--rf-accent`, `--rf-border`, `--rf-font-mono`. Alias them to the tool's
   own theme tokens.
3. Emitting `.site-header` markup from `public/shared.js` (header with brand,
   `.nav-toggle` button, `.site-header__nav`, and `.site-header__support`).

The dev middleware in `tools/vite-tool-config.ts` serves both files at their
domain-root URLs; `build.sh` cache-busts them across every HTML file in dist.

### Canonical favicon + manifest block

Every HTML page renders the same 4-tag block in `<head>`. The URLs differ
by scope, but the **shape** is invariant:

| Scope | Block |
|---|---|
| Site-global (`site/*.html`) | `/favicon.svg`, `/favicon.ico`, `/apple-touch-icon.png`, `/site.webmanifest` |
| Tool (`tools/<name>/.../index.html`, main + sub-pages) | `/tools/<name>/favicon.svg`, `/tools/<name>/favicon.ico`, `/tools/<name>/apple-touch-icon.png`, `/tools/<name>/site.webmanifest` |

```html
<link rel="icon" type="image/svg+xml" href=".../favicon.svg">
<link rel="icon" href=".../favicon.ico" sizes="any">
<link rel="apple-touch-icon" href=".../apple-touch-icon.png">
<link rel="manifest" href=".../site.webmanifest">
```

Why these four:
- **SVG**: scalable, modern browsers (overrides the .ico when both load).
- **ICO**: legacy fallback (`sizes="any"` lets browsers pick from the multi-size container).
- **apple-touch-icon**: 180×180 PNG for iOS home screen (no `sizes` attribute — iOS ignores it and modern SEO checks flag it).
- **manifest**: the PWA / Android home-screen description, replacing the deprecated inline Android `<link>` tags.

Source HTML hard-codes the scope-specific URL — no build-time path
rewriting. This matches the same convention already used for
`/tools/<name>/pages.css`, `/tools/<name>/shared.js`, og:image, and
canonical URL.

**Fallback to site root.** Tools may **omit** any of these five
fallback-eligible assets (`favicon.svg`, `favicon.ico`,
`apple-touch-icon.png`, `site.webmanifest`, `og-image.png`). When a
request for `/tools/<name>/<asset>` doesn't find a tool-specific file,
nginx (in prod, via the `try_files $uri /$1 =404;` regex location in
`nginx/restless-forge.conf`) and the Vite dev middleware (in local
dev, in `tools/vite-tool-config.ts`) both serve the corresponding
file from the domain root instead. Tools opt into per-brand artwork
by adding files to `public/`; the site-wide RF defaults cover any
gaps automatically.

The two URLs that stay at the domain root on every page are
`/shared.js` and `/tool-chrome.css` (site-global utilities; preserved
through Vite's base-path rewrite by the sentinel plugin pair in
`tools/vite-tool-config.ts`).

### og:image policy

Every HTML page must have `<meta property="og:image" content="...">` with
an absolute URL:
- Site-global pages → `https://restless-forge.dev/og-image.png`
- Tool pages → `https://restless-forge.dev/tools/<name>/og-image.png`

Each scope (site/ + every tool/public/) owns one `og-image.png`
(1200×630 recommended). Sub-pages inherit the same image as the tool's
main page.

### How Vite base-path transformation is worked around

Vite rewrites absolute URLs in HTML against `base`, which would turn
`<script src="/shared.js">` into `<script src="/tools/<name>/shared.js">` and
break cross-tool resource sharing. A pre/post `transformIndexHtml` plugin pair
in `vite-tool-config.ts` sentinel-marks `/shared.js` and `/tool-chrome.css`
before Vite runs and restores them afterwards. Do **not** edit this without
also updating the build output checks.

## Development Workflow

**Node 24** (`.nvmrc`). Every workflow reads the version from that file
(`node-version-file`), so it is the one place to change it; `engines` in the
root `package.json` states the range the toolchain accepts (Node 22.22+,
24.15+ or 26+). The toolchain is Vite 8, Vitest 5, jsdom 31 and TypeScript 6.0
in the root and in every tool, each with its own `package-lock.json`.

### Everything at once

```bash
npm install          # (first time only)
npm run dev          # starts site proxy :8080 + all tool dev servers
npm test             # runs every tool's vitest suite, then each game's own tests
npm run build        # ./build.sh — compiles all tools into dist/
npm run check-urls   # after a build: serves dist/ with the real nginx vhost and
                     # checks every page has one URL (needs nginx + openssl)
```

### Single tool in isolation

```bash
cd tools/<name>/frontend
npm install
npm run dev
```

### Port allocation

| Service                | Port | Started by                        |
|------------------------|------|-----------------------------------|
| Site proxy (serves `site/`, proxies `/tools/*`) | 8080 | `npm run dev` from repo root |
| What Is My Time Worth  | 3000 | `dev:wimtw` or root `dev`         |
| HoloPath               | 5173 | `dev:holopath` or root `dev`      |
| SandPath               | 5174 | `dev:sandpath` or root `dev`      |
| Backend API (cloud-assisted tools) | 8000 | manually: `cd backend && uvicorn main:app --reload` — both dev servers proxy `/api` to it |
| New tools              | next free ≥5199 | declared in the tool's own vite.config.ts — discovery handles the rest |

Global links like `/about`, `/tools/` resolve correctly at the root proxy
(:8080) but NOT when running a single tool's dev server (it doesn't serve
those paths). Test global navigation via the root proxy only.

### Adding a new tool

The scaffolder copies `tools/template/`, substitutes placeholders, and runs
`npm install`:

```bash
scripts/new-tool.sh <tool-name> "<tool-label>" <prefix> <port> <emoji>
# example:
scripts/new-tool.sh tattoo-safe "TattooSafe" ts 5175 "🛡️"
```

build.sh, the root dev/test scripts, and the root vite proxy all
DISCOVER tools automatically from `tools/*/frontend/` (ports and base
paths are read from each tool's `vite.config.ts` by
`scripts/tools.mjs`). Launching a finished tool (directory status flip
+ blurb, noindex removal, ads, `npm run sync`) follows the canonical
checklist in `docs/launching-a-tool.md` — sync regenerates the sitemap,
llms.txt, grids, and the about/terms/FAQ tool copy automatically.

### Generated HTML (never hand-edit; `npm run sync` regenerates both)

Two generators emit checked-in, marker-bounded HTML; CI regenerates
and fails on drift:

1. **Tool grids + site metadata** — `scripts/sync-static-html.mjs`
   (`npm run sync-static`): the tools grids on `/` and `/tools/` and the
   Sites I Like list are JS-injected at runtime, and each placeholder
   div also carries a static pre-rendered copy for crawlers, emitted by
   running the REAL renderers from `site/shared.js` +
   `site/tools-data.js` in a sandbox. **Nav, footer and tool headers are
   not pre-rendered.** Since 6d9d1f7 they exist only after JavaScript
   runs (`rfNav`/`rfFooter`, and each tool's `rfMountToolChrome`), so a
   page without JS links nowhere; Google renders JS, and
   `docs/adsense-readiness.md` records the browser check that they
   render on every page type. The same run generates
   **`site/sitemap.xml`** (site pages must have a rule in the script; it
   fails on unknown pages; live-tool sub-pages are discovered, with
   legal/noindex pages excluded), **`/llms.txt`**, and the live-tool
   lists on `/about`, `/terms`, `/privacy`, and the FAQ answer from each
   live tool's `blurb`. That answer's visible text and its FAQPage
   JSON-LD come from one sentence, and `check-links` fails on any page
   whose FAQ markup differs from the answers it shows. Re-run after
   changing tool directory data, the friends list, or launching a tool.
   From `games/games.json` it also renders the `/games/` cards, adds each
   game to `sitemap.xml` and `llms.txt`, and writes the shared memorial
   block into every game page that names one (copying its photo into the
   game). CI's drift check covers `games/` as well as `site/` and `tools/`.
2. **Prose** — `scripts/sync-content.mjs` (`npm run sync-content`):
   page copy lives in sibling Markdown files (`X.md` next to `X.html`)
   and renders into `generated:content` blocks; essay shells are
   auto-created from front-matter and the essays index cards
   regenerate. Full conventions: `docs/authoring-content.md`.
   `marked` is a **build-time root devDependency** (allowed — nothing
   ships to the browser; the runtime no-dependency rule is unchanged).

### Adding an essay

1. Write `site/essays/your-slug.md` with front-matter (`title`,
   `description`, `date`, `author`) and a body starting with `# Title`.
2. `npm run sync` — the HTML shell (metas, OG, JSON-LD Article) is
   auto-created, the essays index cards regenerate, and sitemap.xml +
   llms.txt pick up the new essay.

Full authoring conventions (tool articles, raw-HTML blocks, byline
rules): `docs/authoring-content.md`.

## Build System

- **Tools**: TypeScript → `tsc` → Vite build → `tools/<name>/frontend/dist/`.
- **Browser floor**: `build.target` in `tools/vite-tool-config.ts` (ES2020, Chrome 87, Edge 88, Firefox 78, Safari 14). It is pinned because Vite's own default is newer, and at that default the CSS minifier emits `@media (width<=520px)`, which older browsers discard, so they would get the desktop layout of every tool. Raise it on purpose, never by leaving it out (`docs/frontend-pitfalls.md` §10).
- **Global pages**: static files in `site/` — no compilation.
- **Assembly**: `build.sh` copies `site/*` + each tool's `dist/*` into top-level `dist/`, then each game's runtime files (`files` in `games/games.json`) into `dist/games/<slug>/` unchanged; `check-links` verifies the copy byte for byte.
- **Font preloads**: after assembly, `scripts/inject-font-preloads.mjs` reads each built page's CSS and writes `<link rel="preload">` for `/fonts.css` and up to four of the fonts that page uses, so text is not painted in a fallback and then swapped. Restored games are skipped. `check-links` fails on a page that uses the shared fonts without one.
- **Cache-busting**: `build.sh` computes md5 hashes and injects `?v=<hash>` on
  `/fonts.css` (in HTML and in the `@import` of `styles.css`/`tool-chrome.css`),
  `/styles.css`, `/shared.js`, `/tool-chrome.css`, `/tools-data.js`, each
  tool's `shared.js`, and each tool's `pages.css` across every HTML file.
  **Every stable-filename asset must be in that list** — nginx serves css/js
  `immutable` for a year while HTML is `no-cache`, so an unbusted file is
  served stale against new markup indefinitely (`docs/frontend-pitfalls.md`
  §1). Vite's `assets/index-<hash>.js` bundles are exempt: the hash is in the
  filename. `npm run check-links` fails the build on any unbusted reference. Nginx serves these with a 1-year
  `immutable` cache, so the query-string bust is what invalidates them after
  a deploy. `bust_cache` gracefully skips missing files (e.g. a single-page
  tool that has no `pages.css`).

## URL Routing

| URL Pattern | Source |
|---|---|
| `/` | `site/index.html` |
| `/shared.js` | `site/shared.js` |
| `/tool-chrome.css` | `site/tool-chrome.css` |
| `/about`, `/contact`, `/privacy`, `/terms`, `/faq`, `/sites-i-like` | `site/<page>.html` (nginx try_files) |
| `/tools/` | `site/tools/index.html` |
| `/tools/<name>/` | `tools/<name>/frontend/dist/` |
| `/essays/*` | `site/essays/*.html` |
| `/articles/` | `site/articles/index.html` |
| `/games/` | `site/games/index.html` |
| `/games/<slug>/` | `games/<slug>/`, runtime files only, unchanged (nginx `location /`; the slashless URL 301s) |
| `/api/*` | FastAPI service on 127.0.0.1:8000 (nginx `^~ /api/` proxy; `backend/`) |
| any URL with nothing behind it | `site/404.html`, served with a 404 status at the URL that was asked for (nginx `error_page`). It is not a page: `/404` and `/404.html` are 404s too (`docs/indexing.md`) |

Every page has exactly **one** URL, set by its file (`about.html` → `/about`,
`about/index.html` → `/about/`). Its `.html` spelling, a directory page
without its slash, retired URLs, and `http://`/`www.` all 301 there in one
hop; a URL with nothing behind it is a 404 showing the site's error page. Canonical, `og:url`,
JSON-LD, sitemap and every internal link use that one URL. Policy, the
retired-URL table, and how to add to it: `docs/indexing.md`.

## Code Conventions

When a repository's documentation and its existing code disagree on a
convention, follow the existing code, and in your final reply list each
inconsistency you found. Exception: where this file says a convention is new
or a migration is in progress, follow this file over the existing code.

- TypeScript strict mode. No runtime npm dependencies unless a tool
  genuinely can't work without one — each exception is documented here.
  Current exceptions: `pdf-lib` (pure-JS, MIT) in forgedoc, forgeinvoice,
  and forgeresume, because parsing/producing real PDFs is not
  hand-rollable. Vite bundles it per tool; nothing is fetched at runtime.
  `@mediapipe/tasks-vision` (Apache-2.0) in TattooSafe, for the opt-in Full
  AR mode only (body tracking is not hand-rollable). It is a lazy chunk that
  loads after the visitor accepts the download notice, and its WASM runtime
  and models are self-hosted under `/tools/tattoosafe/ar/`, hash-pinned and
  fetched at build time (`docs/tattoosafe-full-ar.md`).
- Vanilla DOM manipulation (no React/Vue/Angular).
- CSS custom properties for theming.
- BEM-like class naming (`.block__element--modifier`).
- Semantic HTML with ARIA attributes.
- Placeholder IDs follow `<prefix>-header` / `<prefix>-footer` where `<prefix>`
  is the tool's JS identifier (wimtw, hp, sp).

## Common Tasks

### Update global nav/footer links
- Global site pages: `site/shared.js`.
- Per-tool headers/footers: `tools/<name>/frontend/public/shared.js` — each
  defines its own `navLinks` / `footerLinks` arrays.

### Update donation links
Edit `window.rfDonateLinks` in `site/shared.js` — the single source of truth.
All tool footers read from it via `window.rfDonateHtml()`. The site footer's
own list is `support` in the same file: mark any donation, sales or affiliate
entry `true` there, or it will show on `/games/`, where restored games carry
none. `check-links` only recognises the platforms it lists in `MONETISATION`.

### Update AdSense publisher ID
Search for `ca-pub-5516736042033534` across all HTML files.

### Update copyright year
Search for `© 2026` across all HTML files.

### Fix a tool-specific bug
Work in the tool's own `frontend/` directory. Its dev server is self-contained.

### Deploy changes

**Normal path: merge to main.** The `Deploy` GitHub Action
(`.github/workflows/deploy.yml`) builds and rsyncs `dist/` to the VPS on
every push to main, deploys the backend (`backend/` →
`/opt/restless-forge/backend`, venv refresh, systemd restart, health
check — see `docs/backend.md`), then deploys `nginx/restless-forge.conf`
to `/etc/nginx/sites-available/restless-forge` (the live vhost has no
`.conf` suffix) with an `nginx -t` check, graceful reload, and automatic
rollback if validation fails. Requires the `DEPLOY_*` and
`ANTHROPIC_API_KEY` repo secrets documented in the workflow file. PRs run
the `CI` workflow (build + all tests, Node and Python) first.
The old-domain redirect vhosts (`nginx/*-redirect.conf`) are NOT deployed
automatically — install those by hand.

Manual fallback:
```bash
./build.sh
sudo cp -r dist/* /var/www/restless-forge/
sudo cp nginx/restless-forge.conf /etc/nginx/sites-available/restless-forge
sudo nginx -t && sudo systemctl reload nginx   # only needed for nginx config changes
```

## Where to look when things break

| Symptom | First place to check |
|---|---|
| Favicon doesn't show / wrong logo on a tool | Source HTML hard-codes `/tools/<name>/favicon.svg` etc. If the tool's `public/` lacks the file, the fallback (nginx regex in prod, Vite middleware in dev) serves the site-root default — add the file to the tool's `public/` to override. |
| OG image missing on link previews | Every HTML page must have `<meta property="og:image">` with an absolute URL (`https://restless-forge.dev/...`). Each scope ships one `og-image.png`. |
| Header/footer not rendering on a tool | Tool's `public/shared.js` — is it running? Is `<div id="<prefix>-header">` in the HTML? Is `/shared.js` loading (check Network)? |
| Header renders but styling is wrong | Tool's `:root` — does it define all 7 `--rf-*` tokens? Is `<link href="/tool-chrome.css">` present? |
| `/shared.js` returns the wrong content in dev | `tools/vite-tool-config.ts` — `configureServer` middleware serves it from `site/shared.js` |
| Built HTML points at `/tools/<name>/shared.js` where it should be `/shared.js` | Sentinel plugins in `tools/vite-tool-config.ts` — verify the SITE_GLOBAL_URLS list includes the URL |
| Sub-page 404s in dev | Sub-page HTML must live under `src/`, not `public/`. Vite MPA only routes files in `src/` |
| TattooSafe Full AR won't start, or the build fails in `fetch-ar-assets` | `docs/tattoosafe-full-ar.md`: the model hashes and mirror fallback, the `/tools/tattoosafe/ar/` nginx location, and the Cloudflare cache rule. |
| A game page loads nothing, or shows a red error bar | Reached at the slashless URL? Every path in a game is relative, so `/games/<slug>` must 301 to `/games/<slug>/` (`check-urls` asserts it). A red "STALE FILES" bar means the page and its `?v=` files are different builds. `docs/games.md`. |
| A game page requests `static.cloudflareinsights.com` (Cloudflare's analytics beacon) | The game-page location in `nginx/restless-forge.conf` must send `Cache-Control: … no-transform`; `check-urls` asserts it. Every other page carries the beacon on purpose, and `/privacy` describes what it sends (`docs/infrastructure.md`). |
| Ads or donation links on `/games/` | `rfMonetisation()` in `site/shared.js` and the page's `rf-monetisation` meta; `npm run check-links` names the offending page. |
| Old CSS/JS after deploy | Cache-busting in `build.sh` — did the md5 hash change in the build output? nginx serves css/js `immutable` for a year, so an unbusted stable filename is served stale until the browser is forced to refetch (`docs/frontend-pitfalls.md` §1). `npm run check-links` fails on any unbusted reference. |
| Page scrolls sideways on a phone / images jump on load / ad slot leaves a blank band | `docs/frontend-pitfalls.md` — these have all shipped before, with the cause and the rule that prevents each. |
| New tool builds locally but 404s in prod | nginx config + dist assembly in `build.sh` |
| Search Console lists `.html` or other legacy URLs, "Duplicate" / "Google chose different canonical", or a moved page 404s | `docs/indexing.md`. `npm run build && npm run check-urls` runs the real vhost against the build and names every URL that does not answer once, at its canonical address. |
| Site down / cert expiring / stale assets in prod | `site-health` issues from `.github/workflows/health-check.yml`; server runbook in `docs/infrastructure.md` (Cloudflare edge, DNS-01 cert renewal, disaster recovery) |
| `/api/*` down or erroring | `systemctl status restless-forge-api` + `journalctl -u restless-forge-api` on the droplet; backend runbook in `docs/backend.md` (cost caps, circuit breaker, key rotation) |

## Gotchas

- **Vite base paths matter**: always configure via `defineToolConfig()`. Don't
  hand-roll base paths — the sentinel plugins and MPA config depend on the
  factory.
- **`appType: 'mpa'` is baked into the factory**: sub-pages only work if the
  tool uses `defineToolConfig()`.
- **HTML pages belong in `src/`, NOT `public/`** — Vite MPA only routes files
  in `src/`. `public/` is static assets.
- **Load order matters**: `/shared.js` must load before the tool's
  `public/shared.js` or `window.rfDonateHtml` will be undefined.
- **Old domain redirects**: keep SSL certs renewed for holopath.art,
  sandpath.art, whatismytimeworth.app as long as 301 redirects are active.
- **Moving, renaming or deleting a page**: the old URL does not quietly
  keep working. Give it a 301 in the `$rf_legacy_target` table only if a page
  with the same content replaces it; otherwise let it 404
  (`docs/indexing.md`). Never link a `.html` URL or a directory page without
  its trailing slash: both are redirects, and `check-links` fails on them.
- **No per-tool `sitemap.xml` or `robots.txt`**: the root ones are generated
  and are the only ones that count. Tools used to ship stale copies that
  re-advertised retired URLs; `check-links` now fails on any.
- **Game pages are not site pages**: never wrap one in the site layout, add
  `/shared.js` to it, or let a build step rewrite it. Edit a game in its own
  folder, and the memorial in `games/memorials/`. No ads, donation or sales
  links anywhere under `/games/`. Never commit an original game archive: Foobar's
  carries an old mailing address that must not go online (`docs/games.md`).
- **Essays are real content**: `site/essays/` holds published essays
  (global philosophy / meta-project pieces only — tool-specific articles
  live with their tool). Never re-add "coming soon" stub pages; thin
  indexed content is an AdSense liability.
