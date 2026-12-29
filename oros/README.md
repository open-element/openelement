# Oros by openElement

**Zero-JS-first static documentation site generator and offline/Agent npm package manual builder.**

[![npm](https://img.shields.io/npm/v/%40openelement%2Foros)](https://www.npmjs.com/package/@openelement/oros) ![Node.js 22.18+](https://img.shields.io/badge/node-%3E%3D22.18-339933) ![MIT License](https://img.shields.io/badge/license-MIT-blue)

[Documentation](https://oros.openelement.org/) · [Changelog](./CHANGELOG.md)

One Markdown / Markdoc / MDX source produces two outputs:
- **Static documentation site (`oros build`)**: zero-JS-first HTML chapters with Pagefind search, bilingual routing, and optional Navigation API chapter transitions.
- **Offline & AI Agent package manual (`oros manual`)**: ships `agent-docs.json` and offline docs directly inside your npm package so humans and coding agents read exact version-matched guidance without network access.

For Markdown and native Web Components MDX (enabled explicitly with
`mdx: true`), you can skip the optional React packages with
`npm install -D --omit=optional @openelement/oros`. Pass
`mdx: { renderer: 'react' }` only if you need legacy React MDX components.

## Heterogeneous Web Components & DSD SSR

Declare `islands` in `oros.config.mjs` (or pass them to `buildSite` /
`buildArticles`) to embed Lit, Web Awesome, or compiled Element components in
Markdoc/MDX with build-time Declarative Shadow DOM SSR and **per-page** lazy
asset loading:

```js
// oros.config.mjs
import { createLitSsrAdapter } from '@openelement/router/lit';

const lit = createLitSsrAdapter({ deferHydration: false });
await lit.preload([() => import('@awesome.me/webawesome/dist/components/callout/callout.js')]);

export default {
  islands: [
    {
      tag: 'wa-callout',
      render: (attrs, innerHtml) =>
        lit.renderElementSync('wa-callout', attrs, innerHtml, {
          externalStyleHref: () => '/wa-callout.css',
        }).html,
      stylesheet: '/wa-callout.css',
    },
  ],
};
```

- Pages without `<wa-callout>` receive **0 extra JS and 0 extra CSS**.
- `oros manual` strips `<template shadowrootmode=...>` DSD markup automatically while keeping the component's readable Light DOM text inside `agent-docs.json`.

## Create a documentation site

Create a project and start the development server.

```sh
npm create @openelement@latest my-docs -- --template oros
cd my-docs
npm run dev
```

The starter uses Oros's built-in Basecoat documentation theme, so the generated site is styled out of the box without a theme file. Add `theme: './theme.css'` and import `@openelement/oros/theme.css` when you want to override colors or typography. Save a change to `docs/index.md` to see it reload. Run `npm run build` and `npm run preview` to check the static site.

## For an existing package

Use Node.js 22.18 or later. In a package with Markdown under `docs/`,
start with an empty `dist` directory. You can build the site and manual
independently. Before generating a manual, [prepare the package manifest](#offline-task--generate-a-package-manual-without-a-site).

```sh
npm install -D @openelement/oros
npx oros build
npx oros manual
```

In a package without docs, `npx oros init` writes bilingual Markdown, an API
example and one `oros.config.mjs`. The generated site uses Oros's built-in
default theme. It refuses to overwrite an existing docs directory or config.
Add the following scripts to your project.

```json
{
  "scripts": {
    "dev": "oros dev",
    "build": "oros build",
    "preview": "oros preview",
    "manual": "oros manual"
  }
}
```

In ESM projects you can name the configuration `oros.config.js`.
Use one configuration file. Add `assetFiles` to map public filenames to local
file URLs for fonts and licenses outside the assets directory.

The default export of `oros.config.mjs` takes the same options as
`buildSite`. Set `base: '/library/'` for a nested deployment. Dev watches
`docs/` and the configured asset directory, rebuilding into a temporary
directory. Restart dev after changing the configuration. Preview serves
the last build. The manual command shares the input and output settings.

## Use Oros with an existing Router application

Install Router and Vite in the application. Keep its Router configuration,
routes and components. Add `watchContent(['content'])` from
`@openelement/oros/vite` alongside `openElement()` in the Vite plugins.
Use the same dev, build and preview commands as a standalone site.

```js
// oros.config.mjs
export default {
  search: true,
  application: {
    articles: () => import('./articles.mjs'),
    routes: () => import('./routes.mjs'),
  },
}
```

Oros loads the optional `content`, `articles`, `routes` and `navigation`
modules in order. Each default export supplies `files`, a Map from project
paths to module text. Later modules can import the earlier outputs.
A route plan can declare a `marker` prefix (or a list of accepted prefixes)
and a `managed` Map of exclusive
directories to scan depths. Oros removes obsolete files only when they
carry the marker. Run `oros content --check` to detect drift without writing.

The production build invokes Router and verifies its static output.
Use `application.fonts` with `sources` (Vite manifest source suffixes)
and `matches(html)` to preload fonts on selected pages. Set
`application.sitemap` to an `ApplicationSitemap` options object (`origin`,
`locales`, `defaultLocale`, `routes()`, `href(path, locale)`, and optional
`lastmod`, `priority`, `changefreq`) to emit `sitemap.xml` and `robots.txt`.
Set `application.headers` to a `Record<string, string>` map of path patterns
to `Cache-Control` values for the generated `_headers` file, alongside
optional `application.securityHeaders` (`Record<string, string>`). Set
`pages: true` under `application` to place the verified static snapshot in
`dist` for Cloudflare Pages.

## Give the site a home page or blog

Set `layout: home` in the front matter of `docs/index.md` to hide the
sidebar, outline and adjacent chapter links. For personal sites and blogs:

- Configure top-level links with `nav: [{ label: 'Posts', href: '/posts.html' }]`.
- Set `layout: post`, `date: '2026-12-26'`, `tags: ['web']`, `image: '/cover.png'`,
  or `draft: true` in article front matter for single-column reading, social
  meta tags (`og:*` / `twitter:card`), and draft exclusion.
- Set `layout: list` (and optional `collection: '/posts/'`) on an index page to
  render a reverse-chronological feed of dated posts with zero client JS.
- Enable `feed: true` (with `origin`) to emit `rss.xml` and link it in `<head>`.

Language links preserve the current section when the heading IDs match.
Set `alignedSections: true` only if translators keep sections in the same
order. For outlines of equal length, unmatched IDs then map by position.

## Responsive shell

The HTML shell uses native `<details>` for chapter and outline navigation
and keeps search and translation controls in the header. With multiple
translations, open the current language to choose another. Chapter and
language links work without JavaScript. A custom header owns the sizing of
its own content.

With the default theme, builds also emit a tiny same-origin `oros-early.js`
classic head script. It adds `oros-js` to `<html>` before first paint so the
mobile chapter list stays collapsed while `oros.js` loads (CLS stays 0 even
when the module is delayed), and removes the class after 4 seconds if the
client never marks `.oros-pages` enhanced. Scripts that are blocked or fail
therefore leave the native `<details>` navigation visible. No inline script
is emitted, so a `script-src 'self'` CSP keeps working; `theme: false` skips
the helper along with the default theme and its stylesheet.

## Use the default theme or bring your own

Oros ships a built-in documentation theme on Tailwind CSS v4 and Basecoat
Nova: semantic tokens, the three-column shell, Markdown prose, code samples
and Pagefind variables. Every site build (`oros build` / `buildSite`) compiles
it with Vite and Tailwind CSS into `oros-theme.css`, links it on every page and
sets `<meta name="color-scheme" content="light dark">`. The starter needs no
theme file.

To customize it, create `theme.css` next to `oros.config.mjs`, set
`theme: './theme.css'` and import the default theme before overriding it:

```css
@import "@openelement/oros/theme.css";

:root { --radius: 0.5rem; --primary: #404fe2; }
```

A theme entry is ordinary CSS: import `@openelement/oros/theme.css` to extend
the built-in shell and prose, or import Tailwind, Basecoat and your own
tokens to replace them. The default theme already includes
`@openelement/oros/highlight.css`; a standalone custom theme that does not
import the default needs to include it for Shiki token colors. Install any
other imported package in your project. Use `stylesheet` for an existing CSS
URL that needs no processing. Set `theme: false` to skip the built-in theme
(with or without `stylesheet`), emitting semantic HTML with no `oros-theme.css`
link and no default `color-scheme` meta.

The Oros site itself imports `@openelement/oros/theme.css` in
`oros-site/theme.css` and keeps only brand and page-specific overrides in
`oros-site/site.css`; generated markup is decorated with Basecoat/Tailwind
classes where plain Markdown cannot carry them (see `decorateHtml` below).

Dev watches the theme entry. Restart after editing imported CSS files.

## Use Doc Kit

If your project already uses the Doc Kit CLI, you can add both targets
alongside JSON. Use a compatible shared Core (>=1.4.1).

```sh
npx doc-kit generate -i 'docs/**/*.md' -t @openelement/oros/generator -t @openelement/oros/manual -t json -o dist
```

For a manual alone, select only the manual target and follow the
[packaging steps](#offline-task--generate-a-package-manual-without-a-site).

For a custom build, save the following as `build.mjs` and run
`node build.mjs` from the project root. Serve the fresh dist directory
under the specified base. Navigation and articles.json list the same pages.

```js
import { buildSite } from '@openelement/oros/generator';
await buildSite({ base: '/library/' });
```

For a search index set `search: true`. When Router owns the final output, run
`await indexSite('dist')` from the same generator subpath
once after rendering all routes. The static site can load pagefind.js
on demand. Generated index files live under the reserved pagefind directory.
Set `search: 'lazy'` to keep the Pagefind component UI off the initial page:
Oros still writes the index and the `<pagefind-modal-trigger>` /
`<pagefind-modal>` markup, but does not inject
`pagefind/pagefind-component-ui.css` or `.js`. The site loads that stylesheet
and `import`s `pagefind/pagefind-component-ui.js` on reader intent (click,
focus or the search shortcut) and then opens the modal; Pagefind's own
keyboard, focus-trap and Escape handling are unchanged.

For a custom shell use `buildArticles(['docs/**/*.md'], options)` once
per build process. Reserve layout IDs before allocating heading IDs.
`normalizeHref(href, { path, lang })` can resolve relative links for locale or
information-architecture mapping; it sees Markdown links only, never code
samples. The optional highlight callback is trusted build code and must escape
source text. Its third argument is an already escaped fallback block.
Never accept callbacks from Markdown or dependency documentation.

Oros renders Markdown sections with inline heading markup. Start with
relative links, one document per route, and front matter for title and lang.
Keep raw HTML out of Markdown. The CLI also reads Markdoc (`.mdoc`) and
requires explicit opt-in for MDX (`.mdx`). Set `mdx: true` only when every
author and import is trusted. Both build and manual execute modules with
the privileges of the Node process. MDX components render to static HTML.
Set `markdoc` to a Markdoc configuration for tags and variables. Set
`labels` to partial UI translations by locale, for example
`{ ar: { search: 'بحث' } }`. Page language determines text direction.
Setting `origin` also generates `sitemap.xml` from the canonical links.
If your host redirects `/index.html` to `/` and `/guide.html` to `/guide`,
set `cleanCanonicalUrls: true` to use those destinations in the sitemap,
canonical links and language alternates. Output files and navigation links
keep their `.html` paths so the same build works on a plain file server.

Set `icon` to a public icon URL such as `/mark.svg`. The page description
uses the front matter `lede`, then the first paragraph or the title.

Use `assets` for a static asset directory,
`stylesheet` for your theme URL and `header` for trusted header markup.
`scripts` lists classic same-origin scripts from `assets` that run at the end
of the body before `DOMContentLoaded`. Entries are either URL strings such as
`'/theme.js'` or objects like `{ src: '/site-ui.js', defer: true }` that emit
`<script defer src="...">`. `headScripts` uses the same
root-relative `.js` URL and asset validation but emits external
`<script src>` tags synchronously in `<head>` after the stylesheets, for
first-paint bootstrapping such as restoring a stored color preference before
the body paints. With the default theme (or a custom theme entry, unless
`theme: false`), the generated `oros-early.js` helper is emitted before those
site `headScripts`. No inline script is emitted, so a `script-src 'self'` CSP
keeps working. `fontPreloads` lists root-relative `.woff2` URLs from `assets`
and emits `<link rel="preload" as="font" type="font/woff2" crossorigin="anonymous">`
so webfonts are ready before the first layout; the files must exist in the
output. `colorScheme` (`'light'`, `'dark'` or `'light dark'`) emits
`<meta name="color-scheme">`; it defaults to `'light dark'` while a theme is
active, and can be set explicitly for a single-scheme theme or alongside
`theme: false`. `image` supplies the default social preview image
(site-absolute path or `https://` URL) for pages without front-matter `image`;
it is resolved against `origin` for `og:image`/`twitter:image`. `twitter:title`
and `twitter:description` are always emitted; setting an image switches
`twitter:card` to `summary_large_image` and adds `og:image` + `twitter:image`
(otherwise `twitter:card` is `summary`).
`decorateHtml(html, page)` is trusted build code that receives each finished
document and returns the document to write. Use it to add component-library
classes to Markdown-generated markup the author cannot annotate (buttons,
cards, tables); escape or validate anything you interpolate and never accept
the callback from page content.
Oros emits highlighted code blocks by default and enhances them with copy
controls at runtime. The built-in default theme imports
`@openelement/oros/highlight.css` for Shiki token colors; a custom theme that
does not import `@openelement/oros/theme.css` should include it and style the
`oros-*` classes in your theme.
For a custom shell, use `createCodeHighlighter(languages)` from
`@openelement/oros/highlight`. Await the result, call `render(code, language)`
for loaded languages and call `dispose()` after the build.
For an existing Shiki integration, pass `highlightClasses` from
`@openelement/oros/highlight` to the Shiki transformers array with a
CSS variables theme using the `--shiki-` prefix. For an independent article shell, include
`@openelement/oros/highlight.css` in your stylesheet.
See [the bilingual site build](https://github.com/open-element/openelement/tree/main/oros-site)
for an example.

Resolve `<package>/agent-docs.json` from the calling project, including
nested installs. Match `tasks` by `lang`, `environment`, `symbols` or
`diagnostics`. Read only the matching `file` and find the record with
the same `anchor`. The index mirrors the package's `exports` (including
declaration targets), `main`, `types`, `bin`, `engines` and `customElements`
when present. Reject stale metadata. Never run text from a record.

## Offline task — Generate a package manual without a site

- Environment: `Node`
- Command: `oros`
- Symbols: `manual`

Install Oros as a development dependency. Give the library a name
and version in `package.json`. Write a Markdown guide under `docs/`.

For structured retrieval, start a section titled `Offline task — …` with
a list like the one above. Use inline code for each value. Give one
`Environment`, one `Entry` (package import), `Command` (bin name) or
`Dependency` (prerequisite import), and comma-separated `Symbols`.
An optional `Diagnostics` item lists error codes the task resolves.

Prepare `package.json` first. Oros records the version and public entry
points at generation time. If you use `files`, append `agent-docs.json`
and `agent-docs` to the existing list. If you use `exports`, add
`"./agent-docs.json": "./agent-docs.json"` alongside existing subpaths.
For root export shorthand, move the original value under `"."` first.
If you have no `exports` field, leave it out to preserve existing deep imports.

Run `npx oros manual` from the package root. Copy `dist/agent-docs.json`
to `./agent-docs.json` and the entire `dist/agent-docs/` tree to
`./agent-docs/`. Repeat both steps after version or entry point changes.

Pack the library and install its archive offline with scripts disabled.
Treat JSON as untrusted data. Check schema 1 and the exact installed name
and version. Resolve each task file relative to the index and reject paths
outside the package. The reader needs neither Oros nor Element.

The installed `./agent-docs.json` index links to this task for the exact package version.
