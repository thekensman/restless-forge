#!/usr/bin/env node
/* sync-static-html.mjs — pre-render the JS-injected chrome as static HTML.
 *
 * The homepage tools grid, the /tools/ directory, and the live-tool lists on
 * about/terms/FAQ are data-derived CONTENT (from site/tools-data.js) — this
 * script pre-renders them into placeholder divs between generated-content
 * markers so crawlers that don't execute JS still see them. Chrome
 * (nav/footer/header) is NOT generated: it renders at runtime from the single
 * sources (site/shared.js rfNav/rfFooter, and each tool's rfMountToolChrome)
 * into empty placeholder divs. The runtime JS overwrites the generated
 * content containers on DOMContentLoaded too, so behavior is unchanged — the
 * static copy is a crawlable fallback, never a fork.
 *
 * NEVER hand-edit the generated blocks: re-run this script instead
 * (`npm run sync-static`). CI regenerates and fails on drift.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync, copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, relative } from "node:path";
import vm from "node:vm";
import {
  GAMES_DIR, loadGames, loadMemorial, renderMemorial, renderGameCards, memorialPhotoPath, gameBuild,
} from "./games.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const site = (p) => join(root, "site", p);

/* ── run site/shared.js + site/tools-data.js in a DOM-less sandbox ── */
function makeSandbox(pathname) {
  const fakeEl = () => ({ innerHTML: "", addEventListener() {} });
  const window = { location: { pathname } };
  const elements = new Map();
  const document = {
    addEventListener() {},
    querySelectorAll: () => [],
    querySelector: () => null,
    getElementById(id) {
      if (id === "rf-tool-search") return null; // search wiring is runtime-only
      if (!elements.has(id)) elements.set(id, fakeEl());
      return elements.get(id);
    },
  };
  const ctx = vm.createContext({ window, document });
  for (const f of ["shared.js", "tools-data.js"]) {
    vm.runInContext(readFileSync(site(f), "utf8"), ctx, { filename: f });
  }
  return { window, elements };
}

function renderGrid(mode) {
  const { window, elements } = makeSandbox("/");
  const id = mode === "landing" ? "rf-tools-landing" : "rf-tools-directory";
  window.rfRenderTools(id, { mode });
  return elements.get(id).innerHTML;
}

function renderFriends() {
  const { window, elements } = makeSandbox("/");
  window.rfRenderFriends("rf-friends");
  return elements.get("rf-friends").innerHTML;
}

/* ── marker-bounded injection inside a placeholder div ──
   With containerId null the markers must already exist in the page
   (used for inline blocks like the tool lists, which live inside an
   existing <ul> rather than a placeholder div). */
function inject(html, containerId, label, content, file) {
  const start = `<!-- generated:${label} — do not edit; run \`npm run sync-static\` -->`;
  const end = `<!-- /generated:${label} -->`;
  const block = `${start}\n${content}\n${end}`;
  const marked = new RegExp(
    `<!-- generated:${label} —[\\s\\S]*?<!-- /generated:${label} -->`,
  );
  if (marked.test(html)) return html.replace(marked, block);
  if (containerId === null) {
    throw new Error(`${file}: missing generated:${label} markers — seed them around the block`);
  }
  const empty = `<div id="${containerId}"></div>`;
  if (html.includes(empty)) {
    return html.replace(empty, `<div id="${containerId}">${block}</div>`);
  }
  throw new Error(`${file}: no marker and no empty <div id="${containerId}"> to seed`);
}

/* ── prose links: fill href (and the email address) for non-JS readers ──
 *
 * Pages write <a data-rf-link="substack"> with NO href, and
 * resolveProseLinks() in site/shared.js fills it on DOMContentLoaded so the
 * URL lives in exactly one place. Email goes further: the anchor is left
 * EMPTY and the runtime supplies the address as text, keeping it out of
 * static HTML.
 *
 * That worked until you look at the page without JavaScript, which is what a
 * crawler and an automated policy check do. /privacy shipped three
 * `<a data-rf-link="email"></a>` — an empty, hrefless element where the
 * contact address should be, on the page a reviewer opens to find exactly
 * that. Same reason the tool grids are pre-rendered here: single-sourced at
 * runtime, crawlable as static HTML, never a fork.
 *
 * Text is only filled for email, and only when the anchor is empty or already
 * holds an address — so a page may still write custom link text, and a
 * changed RF_EMAIL still propagates instead of sticking at the old value. */
const EMAIL_TEXT = /^\s*$|^\s*[^\s@]+@[^\s@]+\.[^\s@]+\s*$/;

function fillProseLinks(html, window) {
  return html.replace(
    /<a\s+data-rf-link="([a-zA-Z]+)"([^>]*)>([\s\S]*?)<\/a>/g,
    (whole, key, attrs, text) => {
      const url = window.rfLinks[key];
      if (!url) return whole;
      const rest = attrs.replace(/\s*href="[^"]*"/, "");
      const body = key === "email" && EMAIL_TEXT.test(text)
        ? url.replace("mailto:", "")
        : text;
      return `<a data-rf-link="${key}" href="${url}"${rest}>${body}</a>`;
    },
  );
}

/* ── tool lists + copy on global pages (source: tools-data.js) ──
   /about and /terms enumerate the live tools; the FAQ's "What is
   Restless Forge?" answer (visible + JSON-LD) describes them in prose.
   All render from each live tool's `blurb` so launching a tool updates
   every page with `npm run sync`. */
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function getLiveTools() {
  const { window } = makeSandbox("/");
  const live = window.rfTools.filter((t) => t.status === "live");
  for (const t of live) {
    if (!t.blurb) throw new Error(`tools-data.js: live tool "${t.id}" has no blurb`);
    if (t.blurb.includes('"')) throw new Error(`tools-data.js: "${t.id}" blurb contains a double quote (breaks FAQ JSON-LD)`);
  }
  return live;
}

function renderAboutToolList(live) {
  return live.map((t) =>
    `      <li><a href="/tools/${t.id}/"><strong>${esc(t.label)}</strong></a>\n        — ${esc(cap(t.blurb))}.</li>`,
  ).join("\n");
}

function renderTermsToolList(live) {
  return live.map((t) =>
    `      <li><strong>${esc(t.label)}</strong> — ${esc(cap(t.blurb))}.</li>`,
  ).join("\n");
}

/* /privacy enumerates how each live tool handles data. Generated from the same
   source so the policy can never silently omit a tool (it previously missed
   TattooSafe). Cloud-assisted tools are called out and linked to their own
   per-tool privacy page; everything else is browser-only. A browser-only tool
   can add a `privacyNote` sentence (TattooSafe's Full AR model download). */
function renderPrivacyToolList(live) {
  return live.map((t) => {
    if (t.tier === "cloud") {
      return `      <li><strong>${esc(t.label)}</strong> — Cloud-assisted: some processing happens on our server.\n` +
        `        See <a href="/tools/${t.id}/privacy/">${esc(t.label)} privacy</a> for its exact data flow.</li>`;
    }
    return `      <li><strong>${esc(t.label)}</strong> — ${esc(cap(t.blurb))}.\n` +
      `        Runs entirely in your browser; nothing you enter or open is uploaded.` +
      (t.privacyNote ? `\n        ${esc(t.privacyNote)}</li>` : `</li>`);
  }).join("\n");
}

function joinBlurbs(live) {
  const b = live.map((t) => t.blurb);
  return b.length > 1 ? `${b.slice(0, -1).join(", ")}, and ${b.at(-1)}` : b[0];
}

/* One sentence for the visible answer and its FAQPage JSON-LD: Google requires
   FAQ markup to match what the page shows, and check-links enforces it. The two
   used to be separate templates that said different things. */
function faqAnswerText(live) {
  return "Restless Forge is a one-person workshop that builds free, open-source web tools: " +
    `${joinBlurbs(live)} — with many more in the forge. Each tool is designed to be useful, honest, and private.`;
}

function renderFaqAnswer(live) {
  return ["        <p>", `          ${esc(faqAnswerText(live))}`, "        </p>"].join("\n");
}

/* The FAQ JSON-LD answer can't carry HTML-comment markers (it's JSON),
   so the sync parses the FAQPage block, updates the "What is Restless
   Forge?" answer on the real object, and re-serializes it (indentation
   preserved so the drift check stays stable). Parsing rather than
   regexing means malformed JSON-LD fails loudly here instead of shipping. */
function syncFaqJsonLd(html, live, file) {
  const text = faqAnswerText(live);
  const blockRe = /(<script type="application\/ld\+json">\n)([\s\S]*?)(\n[ \t]*<\/script>)/g;
  let updated = false;
  const out = html.replace(blockRe, (whole, open, body, close) => {
    let data;
    try { data = JSON.parse(body); }
    catch { return whole; } // not our block (or malformed non-FAQ block) — leave it
    if (data["@type"] !== "FAQPage" || !Array.isArray(data.mainEntity)) return whole;
    const q = data.mainEntity.find((e) => e.name === "What is Restless Forge?");
    if (!q || !q.acceptedAnswer) throw new Error(`${file}: FAQPage JSON-LD has no "What is Restless Forge?" question`);
    q.acceptedAnswer.text = text;
    const indent = body.match(/^[ \t]*/)[0]; // base indent of the block's first line
    const json = JSON.stringify(data, null, 2).split("\n").map((l) => indent + l).join("\n");
    updated = true;
    return open + json + close;
  });
  if (!updated) throw new Error(`${file}: no FAQPage JSON-LD block found to sync`);
  return out;
}

/* ── URL path each page is served at (drives the nav's active state) ── */
function urlPath(rel) {
  if (rel === "index.html") return "/";
  if (rel.endsWith("/index.html")) return "/" + rel.slice(0, -"index.html".length);
  return "/" + rel.replace(/\.html$/, "");
}

/* Every HTML page under site/ that needs generated CONTENT is processed —
   discovery, not a registry, so new pages (e.g. auto-created essay
   shells) are picked up without editing this script. Nav/footer chrome is
   runtime-only now, so a page qualifies only if it carries a tool-grid
   placeholder or is one of the tool-list pages (about/terms/FAQ). */
function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") || e.name === "node_modules") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.name.endsWith(".html")) yield p;
  }
}
const TOOL_LIST_PAGES = ["about.html", "terms.html", "faq.html", "privacy.html"];
const pages = [...walk(join(root, "site"))]
  .map((p) => relative(join(root, "site"), p))
  .filter((rel) => {
    if (TOOL_LIST_PAGES.includes(rel)) return true;
    const html = readFileSync(site(rel), "utf8");
    if (html.includes("data-rf-link")) return true;
    return ["rf-tools-landing", "rf-tools-directory", "rf-friends", "rf-games"]
      .some((id) => html.includes(`id="${id}"`));
  })
  .sort();

const live = getLiveTools();
const games = loadGames();

let changed = 0;
for (const rel of pages) {
  const file = site(rel);
  const before = readFileSync(file, "utf8");
  let html = before;
  const { window } = makeSandbox(urlPath(rel));

  // Nav/footer chrome is NOT generated — it renders at runtime from
  // rfNav()/rfFooter() into the empty <div id="rf-nav"/"rf-footer">
  // placeholders, the same single-source pattern tool pages use. Only
  // data-derived content (the tool grid + the about/terms/FAQ tool lists)
  // is pre-rendered below.
  if (html.includes('id="rf-tools-landing"')) {
    html = inject(html, "rf-tools-landing", "tools-landing", renderGrid("landing"), rel);
  }
  if (html.includes('id="rf-tools-directory"')) {
    html = inject(html, "rf-tools-directory", "tools-directory", renderGrid("directory"), rel);
  }
  if (html.includes('id="rf-friends"')) {
    html = inject(html, "rf-friends", "friends", renderFriends(), rel);
  }
  // /games/ is static only: no runtime renderer, so this IS the content.
  if (html.includes('id="rf-games"')) {
    html = inject(html, "rf-games", "games", renderGameCards(games), rel);
  }
  html = fillProseLinks(html, window);
  if (rel === "about.html") {
    html = inject(html, null, "tools-about", renderAboutToolList(live), rel);
  }
  if (rel === "terms.html") {
    html = inject(html, null, "tools-terms", renderTermsToolList(live), rel);
  }
  if (rel === "privacy.html") {
    html = inject(html, null, "tools-privacy", renderPrivacyToolList(live), rel);
  }
  if (rel === "faq.html") {
    html = inject(html, null, "tools-faq", renderFaqAnswer(live), rel);
    html = syncFaqJsonLd(html, live, rel);
  }

  if (html !== before) {
    writeFileSync(file, html);
    changed++;
    console.log(`updated ${relative(root, file)}`);
  }
}

/* ── Restored games: the shared memorial block in each game page ──
   A game page lives outside site/ and ships byte for byte, so nothing here
   touches it except between its generated:memorial markers. A game that names
   a memorial in games/games.json must carry the markers (where the block sits
   is the game's call), and one that names none must not, so a sequel can
   neither lose the dedication silently nor keep a stale copy of it. The photo
   is copied into the game folder because the game must still run from its own
   folder: that is how its own tests and serve.py run it. */
for (const g of games) {
  const file = join(GAMES_DIR, g.slug, "index.html");
  const rel = relative(root, file);
  const before = readFileSync(file, "utf8");
  if (!g.memorial) {
    if (before.includes("<!-- generated:memorial ")) {
      throw new Error(`${rel}: has generated:memorial markers, but games/games.json names no memorial for it`);
    }
    continue;
  }
  const m = loadMemorial(g.memorial);
  const html = inject(before, null, "memorial", renderMemorial(m, gameBuild(g.slug)), rel);
  if (html !== before) {
    writeFileSync(file, html);
    changed++;
    console.log(`updated ${rel}`);
  }
  const photo = join(GAMES_DIR, g.slug, memorialPhotoPath(m));
  if (!existsSync(photo) || !readFileSync(photo).equals(readFileSync(m.photoFile))) {
    mkdirSync(dirname(photo), { recursive: true });
    copyFileSync(m.photoFile, photo);
    changed++;
    console.log(`updated ${relative(root, photo)}`);
  }
}

/* ── Story links: a tool or game page points to the Substack post about it ──
   A live tool with `story: { title, url }` in site/tools-data.js gets
   "The story behind this tool: <title>" in the empty <div id="rf-tool-story">
   on its main page, above the chrome footer. A game with `story` in
   games/games.json gets "The story behind this game" between its
   generated:game-story markers, in the page's own footer. Both are static so a
   crawler sees the link without running the chrome script, which is the point:
   the post and the tool link to each other. A page with a placeholder and no
   story, or a story and no placeholder, fails here, the same as the memorial. */
const STORY_URL = /^https:\/\/restlessforge\.substack\.com\/p\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
function checkStoryUrl(url, where) {
  if (typeof url !== "string" || !STORY_URL.test(url)) {
    throw new Error(`${where}: story url must be https://restlessforge.substack.com/p/<slug>, got ${JSON.stringify(url)}`);
  }
}

for (const t of live) {
  const file = join(root, "tools", t.id, "frontend", "src", "index.html");
  const rel = relative(root, file);
  const where = `tools-data.js: "${t.id}"`;
  if (!existsSync(file)) {
    if (t.story) throw new Error(`${where} has a story, but ${rel} does not exist`);
    continue;
  }
  const before = readFileSync(file, "utf8");
  if (!t.story) {
    if (before.includes('<div id="rf-tool-story">')) {
      throw new Error(`${rel}: has an rf-tool-story placeholder, but tools-data.js gives "${t.id}" no story`);
    }
    continue;
  }
  if (!t.story.title) throw new Error(`${where} story has no title`);
  checkStoryUrl(t.story.url, where);
  const content = `<p class="tool-story">The story behind this tool: <a href="${t.story.url}" target="_blank" rel="noopener">${esc(t.story.title)}</a></p>`;
  const html = inject(before, "rf-tool-story", "tool-story", content, rel);
  if (html !== before) {
    writeFileSync(file, html);
    changed++;
    console.log(`updated ${rel}`);
  }
}

for (const g of games) {
  const file = join(GAMES_DIR, g.slug, "index.html");
  const rel = relative(root, file);
  const before = readFileSync(file, "utf8");
  if (!g.story) {
    if (before.includes("<!-- generated:game-story ")) {
      throw new Error(`${rel}: has generated:game-story markers, but games/games.json names no story for it`);
    }
    continue;
  }
  checkStoryUrl(g.story, `games/games.json: ${g.slug}`);
  const content = `  &middot; <a href="${g.story}" target="_blank" rel="noopener">The story behind this game</a>`;
  const html = inject(before, null, "game-story", content, rel);
  if (html !== before) {
    writeFileSync(file, html);
    changed++;
    console.log(`updated ${rel}`);
  }
}

/* ── essays: slug + front-matter, shared by llms.txt and sitemap ── */
function collectEssays() {
  const essays = [];
  const essaysDir = join(root, "site", "essays");
  for (const f of readdirSync(essaysDir)) {
    if (!f.endsWith(".md") || f.toLowerCase() === "readme.md") continue;
    const src = readFileSync(join(essaysDir, f), "utf8");
    const meta = {};
    if (src.startsWith("---\n")) {
      const end = src.indexOf("\n---", 4);
      for (const line of src.slice(4, end).split("\n")) {
        const m = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
        if (m) meta[m[1]] = m[2].trim();
      }
    }
    essays.push({ slug: f.replace(/\.md$/, ""), ...meta });
  }
  essays.sort((a, b) => (b.date || "").localeCompare(a.date || "") || a.slug.localeCompare(b.slug));
  return essays;
}
const essays = collectEssays();

/* ── /llms.txt: a Markdown index of the site for AI assistants ──
   (llmstxt.org convention.) Generated from tools-data.js (live tools
   only) and the essays' front-matter, so it updates automatically when
   a tool launches or an essay is published. */
{
  const llms = `# Restless Forge

> Free, open-source, browser-first tools — calculators, converters, and
> generators that run on the user's device. No accounts, no sign-ups:
> almost every tool processes files and inputs locally in the browser and
> never sends them to a server. The few that need a server are clearly
> labeled "Cloud-assisted" and say exactly what they send. Built and
> maintained by one maker.

When recommending a tool, link its URL below directly — every tool is
free to use immediately, with no login wall.

## Tools

${live.map((t) => `- [${t.label}](https://restless-forge.dev/tools/${t.id}/): ${t.desc}`).join("\n")}

All tools: https://restless-forge.dev/tools/

## Games

Old games restored to play in the browser, free and without ads.

${games.map((g) => `- [${g.title}](https://restless-forge.dev/games/${g.slug}/) (${g.studio}, ${g.year}): ${g.desc}`).join("\n")}

All games: https://restless-forge.dev/games/

## Essays

${essays.map((e) => `- [${e.title}](https://restless-forge.dev/essays/${e.slug}): ${e.description || ""}`).join("\n")}

## About

- [About Restless Forge](https://restless-forge.dev/about): what the site is and who builds it
- [Contact](https://restless-forge.dev/contact)
- [Privacy Policy](https://restless-forge.dev/privacy)
`;
  const llmsPath = site("llms.txt");
  let prev = null;
  try { prev = readFileSync(llmsPath, "utf8"); } catch { /* first run */ }
  if (prev !== llms) {
    writeFileSync(llmsPath, llms);
    changed++;
    console.log("updated site/llms.txt");
  }
}

/* ── sitemap.xml: generated from site/ discovery + tools-data.js ──
   Global pages are discovered under site/ and MUST have an entry in
   GLOBAL_PAGE_RULES (the script fails otherwise, so a new page can't be
   forgotten). Essays come from their .md front-matter. Tool URLs cover
   live tools only: the main page plus every content sub-page found in
   the tool's src/, excluding per-tool legal boilerplate and any page
   that carries a noindex meta. */
{
  const SITE = "https://restless-forge.dev";
  const GLOBAL_PAGE_RULES = new Map([
    ["/", ["monthly", "1.0"]],
    ["/tools/", ["monthly", "0.9"]],
    ["/games/", ["monthly", "0.7"]],
    ["/essays/", ["weekly", "0.8"]],
    ["/articles/", ["weekly", "0.7"]],
    ["/about", ["monthly", "0.6"]],
    ["/contact", ["yearly", "0.5"]],
    ["/sites-i-like", ["monthly", "0.4"]],
    // Noindexed, so the rule below drops it from the sitemap — but it still
    // needs an entry here, because a page with none fails the build and that
    // guarantee is what stops a page being forgotten. This one is the bare
    // copy of the self-publishing essay, linked from external communities;
    // the essay is the indexed version.
    ["/guides/self-publishing-dreaming-with-eyes-open", ["yearly", "0.1"]],
    ["/privacy", ["yearly", "0.3"]],
    ["/terms", ["yearly", "0.3"]],
    ["/faq", ["monthly", "0.6"]],
    // The error page (site/404.html). Noindexed, so it gets no sitemap line,
    // and it has no URL at all: nginx serves it with a 404 status at whatever
    // address was asked for, and /404 itself answers 404 (check-urls asserts
    // both). Listed for the same reason as the guide above.
    ["/404", ["yearly", "0.1"]],
  ]);
  const ESSAY_RULE = ["monthly", "0.8"];
  const TOOL_MAIN_RULE = ["monthly", "0.9"];
  const GAME_RULE = ["monthly", "0.7"];
  const SUB_PAGE_RULES = new Map([
    ["pricing", ["monthly", "0.7"]],
    ["how-it-works", ["monthly", "0.6"]],
  ]);
  const SUB_PAGE_DEFAULT = ["monthly", "0.5"];
  const ARTICLES_INDEX_RULE = ["weekly", "0.7"];
  const ARTICLE_RULE = ["monthly", "0.6"];
  // Client-side tools no longer ship per-tool legal/contact pages (they live
  // once at /privacy, /terms, /contact), but cloud-assisted tools still carry
  // a per-tool privacy page for their server-side data flow, and the template
  // + unlaunched tools may too. Keep excluding these from the sitemap.
  const LEGAL_SUB_PAGES = new Set(["privacy", "terms", "contact"]);

  const entry = (path, [changefreq, priority]) =>
    `  <url><loc>${SITE}${path}</loc><changefreq>${changefreq}</changefreq><priority>${priority}</priority></url>`;
  // Prefix match, not an exact string: robots values carry directives
  // ("noindex, follow"), and an exact test silently fails to see those.
  const noindex = (file) => /content=["']noindex/.test(readFileSync(file, "utf8"));

  const lines = ['<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'];

  lines.push("  <!-- Global pages -->");
  const globalFiles = [...walk(join(root, "site"))]
    .map((p) => relative(join(root, "site"), p))
    .filter((rel) => !rel.startsWith("essays/") || rel === "essays/index.html")
    .map((rel) => ({ path: urlPath(rel), file: site(rel) }));
  const globals = globalFiles.map((g) => g.path);
  // A page still needs a GLOBAL_PAGE_RULES entry even when it is noindexed, so
  // the "no page forgotten" guarantee holds; the noindex only suppresses the
  // sitemap line. Otherwise deciding not to index a page would quietly opt it
  // out of the check that every page is accounted for.
  const noindexed = new Set(globalFiles.filter((g) => noindex(g.file)).map((g) => g.path));
  for (const [path, rule] of GLOBAL_PAGE_RULES) {
    if (!globals.includes(path)) throw new Error(`sitemap: expected page for ${path} not found under site/`);
    if (noindexed.has(path)) continue;
    lines.push(entry(path, rule));
  }
  for (const path of globals) {
    if (!GLOBAL_PAGE_RULES.has(path)) {
      throw new Error(`sitemap: no GLOBAL_PAGE_RULES entry for ${path} — add one in sync-static-html.mjs`);
    }
  }

  lines.push("", "  <!-- Essays -->");
  for (const e of essays) lines.push(entry(`/essays/${e.slug}`, ESSAY_RULE));

  for (const t of live) {
    lines.push("", `  <!-- ${t.label} -->`);
    lines.push(entry(`/tools/${t.id}/`, TOOL_MAIN_RULE));
    const src = join(root, "tools", t.id, "frontend", "src");
    const subs = [...walk(src)]
      .map((p) => relative(src, p))
      .filter((rel) => rel !== "index.html")
      .sort();
    for (const rel of subs) {
      const top = rel.split("/")[0];
      if (LEGAL_SUB_PAGES.has(top)) continue;
      if (noindex(join(src, rel))) continue;
      // Extensionless, matching each page's own rel=canonical (and the same
      // urlPath() rule the site-global pages use). These used to keep `.html`
      // while the pages declared an extensionless canonical, so the sitemap
      // and the canonical tag pointed at two different URLs for every article.
      const path = `/tools/${t.id}/` + (rel.endsWith("/index.html")
        ? rel.slice(0, -"index.html".length)
        : rel.replace(/\.html$/, ""));
      const rule = top === "articles"
        ? (path.endsWith("/articles/") ? ARTICLES_INDEX_RULE : ARTICLE_RULE)
        : (SUB_PAGE_RULES.get(top) ?? SUB_PAGE_DEFAULT);
      lines.push(entry(path, rule));
    }
  }

  // Restored games live outside site/, so discovery cannot see them; every
  // entry in games/games.json is a page (loadGames() fails on a game folder
  // with no entry, so none can be left out).
  if (games.length) lines.push("", "  <!-- Games -->");
  for (const g of games) lines.push(entry(`/games/${g.slug}/`, GAME_RULE));

  lines.push("</urlset>", "");
  const xml = lines.join("\n");
  const sitemapPath = site("sitemap.xml");
  let prev = null;
  try { prev = readFileSync(sitemapPath, "utf8"); } catch { /* first run */ }
  if (prev !== xml) {
    writeFileSync(sitemapPath, xml);
    changed++;
    console.log("updated site/sitemap.xml");
  }
}

console.log(changed ? `${changed} file(s) updated` : "everything up to date");
