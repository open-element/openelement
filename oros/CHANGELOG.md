# Oros by openElement

## 0.2.2

- **Built-in Basecoat theme**: Oros ships a real default documentation theme
  as `@openelement/oros/theme.css` (Tailwind CSS v4 + Basecoat Nova): semantic
  tokens, the three-column shell, Markdown prose, responsive/print rules,
  Pagefind variables and Shiki token colors. Every site build (`oros build` /
  `buildSite`) compiles it with Vite and Tailwind into `oros-theme.css`, links
  it on every page and defaults `colorScheme` to `'light dark'`. Declare
  `theme` to override or extend it (import `@openelement/oros/theme.css` first
  to keep the default), or set `theme: false` to emit semantic, unstyled HTML.
  `@openelement/oros/highlight.css` remains available for standalone shells,
  and `@reference "oros-theme"` is gone.
- **Template-backed starter**: `npm create @openelement -- --template oros` and
  `oros init` now read real template files under `oros/src/starter-templates/`
  and generate a minimal `oros.config.mjs` plus English and Chinese Markdown
  pages. The starter emits no CSS and uses the built-in default theme. The Oros
  template floor is `@openelement/oros >=0.2.2`.
- **Script-failure resilient shell**: default-theme builds now emit a tiny
  same-origin `oros-early.js` classic head script (no inline script;
  `script-src 'self'` CSP stays intact). It marks `<html>` with `.oros-js`
  before first paint so mobile chapter navigation starts collapsed with CLS 0
  even when `oros.js` is delayed, and removes the class after 4 seconds if the
  client never marks `.oros-pages` enhanced so native `<details>` navigation
  stays visible when scripts are blocked or fail. `theme: false` opts out.
- **Link resolution context**: `normalizeHref(href, { path, lang })` now
  receives the article path and language, so a custom site shell can map
  localized and information-architecture links before HTML serialization.
  Code samples stay untouched because links are resolved on the Markdown AST.
- **Beta 3 public API baseline**: renderer views are built through
  `@openelement/element/vite`'s public `compileServerComponentIfAdmitted`
  compiler bridge instead of importing the private `@openelement/compiler`
  package. Oros now builds against the Beta 3 `@openelement/element` line.
- **Node.js `>=22.18` floor**: `engines.node` is raised to `>=22.18` to align
  with the transitive `@doc-kit/core` → `cosmiconfig@10.0.1` engine range
  (`^22.18 || >=24`), and the release smoke now runs on Node 22.18.0 with
  `--engine-strict`. The framework packages remain on Node `>=22.12`.

## 0.2.1

Adds lightweight personal-site and blog primitives with zero new dependencies:

- **Timeline & RSS (`date`, `tags`, `draft`, `feed`)**: Dated pages support
  `date` (`YYYY-MM-DD`), `tags`, and `draft: true` filtering; enable
  `feed: true` (with `origin`) to emit an RSS 2.0 `rss.xml` and `<link rel="alternate">`.
- **Personal-site layouts & top navigation**: Optional `nav` links in the site
  header, single-column `layout: post` (with `<time>` and tag chips), and
  `layout: list` (automatic reverse-chronological post feed).
- **Social metadata**: Frontmatter `image` / `cover` emits Open Graph
  (`og:title`, `og:description`, `og:type`, `og:url`, `og:image`) and
  `twitter:card` meta tags.

## 0.2.0

Oros adds first-party heterogeneous Web Components support, React-free native
MDX rendering, and declarative code-copy enhancement while keeping plain
Markdown pages strictly zero-JS.

- **Heterogeneous Web Components & DSD SSR (`@openelement/oros/islands`)**:
  Declare `islands` in `oros.config.mjs`, `buildSite`, or `buildArticles` to
  embed Lit, Web Awesome, or compiled Element custom elements in Markdoc and
  MDX with build-time Declarative Shadow DOM SSR (for example via
  `@openelement/router/lit`).
- **Per-page zero-JS conservation**: Oros scans each rendered page for admitted
  island tags and injects an island's external `stylesheet` or `script` only on
  pages where that custom element appears.
- **React-free native MDX (opt-in)**: with `mdx: true`, `.mdx` compiles through
  Oros's zero-React HTML / Web Components JSX runtime, so `--omit=optional`
  installs support MDX without `react`, `react-dom`, or `@mdx-js/react`. MDX
  stays explicit opt-in; plain Markdown and Markdoc need no flag. Pass
  `mdx: { renderer: 'react' }` to opt into legacy React MDX components.
- **Clean offline & AI Agent manuals**: `oros manual` strips
  `<template shadowrootmode=...>` DSD markup before projecting into
  `agent-docs.json`, keeping readable Light DOM content without shadow-root
  noise.
- **Declarative `<oros-code-copy>`**: Replaced `<template data-copy>` and
  imperative `cloneNode` DOM stitching in `oros.js` with a lightweight standard
  custom element hidden when JavaScript is disabled.

## 0.1.3

The default header keeps search and language controls within reach on narrow
screens, even with a long site title. Sites with multiple translations get a
native language menu that works without JavaScript. With JavaScript enabled,
Escape closes the menu and returns focus to its trigger.

## 0.1.2

Oros can now build documentation inside an existing openElement Router
application. Keep your routes, components and Vite configuration. Run
`oros content` to generate content modules or `oros content --check` to
check them without writing. The application build can preload fonts, index
pages for search, generate a sitemap and prepare static output for Pages.
The standalone documentation workflow remains available.

## 0.1.1

Set `cleanCanonicalUrls: true` for hosts that redirect HTML files to clean
URLs. Canonical links, language alternates and the sitemap share the same
paths. Static files keep their original names. Pages now expose descriptions
and support a site icon. Router updates the description on chapter changes.

## 0.1.0

First release candidate for library authors. Generate static HTML, a bilingual
site or offline package records from Doc Kit Core metadata. The site and CLI
share article rendering, navigation, heading IDs and the machine index.
One install provides init, dev, build, preview and manual commands.
Element renders the TSX layout and reference pages. Router enhances chapter
links in supported browsers. Search uses Pagefind's Component UI.
Vite serves development and preview, and compiles the default Tailwind theme
with an optional local CSS entry. The Vite plugin watches content on an existing Router development server.
The reference target renders structured API and diagnostic records.

Requires Node.js 24.2 or later for generation. The HTML target uses Element.
Pagefind search is optional. Static readers need neither dependency.
The CLI supports Markdown, Markdoc and trusted MDX modules with static
component rendering. MDX execution requires explicit opt-in. Configure
localized labels, RTL navigation and canonical sitemaps. See [the package guide](./README.md).
