---
title: API reference
lang: en
order: 6
translationKey: reference
---

# Oros API reference

Choose a package subpath for the work your build performs. Use `@openelement/oros/generator` for pages, `@openelement/oros/reference` for HTML fragments, `@openelement/oros/manual` for the Doc Kit manual target, `@openelement/oros/islands` for custom-element island validation and expansion helpers, and `@openelement/oros/vite` for the `watchContent` watcher and `oros` Vite adapter.

## buildSite

`await buildSite(options)` writes static pages and `articles.json`. It returns an array of objects with `href`, `title`, `lang`, `outline` and the translation `group`. Call it from the directory containing your documentation.

| Option | Meaning |
| --- | --- |
| `input` | Array of document globs. Defaults to `['docs/**/*.{md,mdx,mdoc}']`. |
| `output` | Output directory. Defaults to `dist`. |
| `base` | URL directory such as `/` or `/library/`. Keep both slashes. |
| `title` | Site name for the shared page layout. |
| `origin` | Absolute site origin for canonical links. |
| `icon` | Public icon URL including the base path, such as `/mark.svg`. |
| `image` | Default social preview image for pages without front-matter `image`: a site-absolute path or absolute `https://` URL, resolved against `origin` for `og:image` and `twitter:image`. `twitter:title` and `twitter:description` are always emitted; an image switches `twitter:card` to `summary_large_image`. |
| `assets` | Directory whose contents are copied to the output. |
| `assetFiles` | Map additional public filenames to local file URLs for fonts and licenses outside `assets`. |
| `theme` | Local CSS entry compiled by Vite and Tailwind into `oros-theme.css`. Omit it for the built-in Basecoat theme; set `false` to omit theme styling. |
| `stylesheet` | URL of the stylesheet to load. |
| `colorScheme` | Value for `<meta name="color-scheme">`. Defaults to `'light dark'` while a theme is active. |
| `nav` | Top-level navigation links rendered in the site header: `[{ label, href }]`. |
| `scripts` | Ordered local scripts such as `['/library/theme.js']` or `[{ src: '/site-ui.js', defer: true }]` for a deferred script. Put the files in the assets directory and include `base` in each URL. |
| `headScripts` | Root-relative `.js` URLs from `assets`, emitted synchronously in `<head>` after the stylesheets for first-paint bootstrapping. With a theme active, `oros-early.js` is emitted first; no inline script is emitted, so a strict `script-src 'self'` CSP keeps working. |
| `fontPreloads` | Root-relative `.woff2` URLs from `assets` or `assetFiles`, emitted as `<link rel="preload" as="font" type="font/woff2" crossorigin="anonymous">`. |
| `decorateHtml` | Trusted build callback `(html, page)` receiving each finished document and its `{ path, href, lang, title, description }` metadata and returning the HTML to write; use it to add component-library classes to generated markup. Escape or validate anything you interpolate and never pass a callback from page content. |
| `header` | Trusted function receiving `lang`, `title` and `href` and returning HTML. |
| `labels` | Partial UI translations by BCP 47 locale, such as `{ ar: { search: 'بحث' } }`. |
| `feed` | `true` or `{ path, title, description }` emits an RSS 2.0 feed for dated non-draft posts (requires `origin`; defaults to `rss.xml`). |
| `drafts` | Include `draft: true` pages in the generated site. Defaults to `false`. |
| `cleanCanonicalUrls` | Use directory and extensionless URLs in canonical links, language alternates and the sitemap; output files and navigation keep `.html` paths. |
| `islands` | Admitted heterogeneous Web Component island definitions (`{ tag, render?, script?, stylesheet? }`) with build-time rendering and per-page script/stylesheet delivery. |
| `mdx` | Trusted MDX opt-in. `true` or `{ components }` uses the default zero-React native HTML/Web Components runtime; `{ renderer: 'react' }` opts into legacy React MDX. Executes modules with Node privileges. |
| `alignedSections` | Set to `true` for translations with matching section order. Language links match IDs first, then use position if the outlines have equal length. |
| `search` | Set to `true` to index the output with Pagefind and load its component UI eagerly, or `'lazy'` to emit the index and search markup while loading the Pagefind UI stylesheet and module on first search intent. Defaults to disabled. |

See [Search and themes](./customize.md) for a complete configuration. Set `origin` to generate a [sitemap](./deploy.md).

### Language and direction

Override UI strings with `labels`. For example, `labels: { ar: { search: 'بحث' } }` applies to `ar-EG` pages. Missing labels fall back to the base language and then English. Page direction follows `lang`, while code reads left to right.

### MDX and Markdoc

Enable MDX only when you trust every author and imported module. The build, dev and manual commands execute code with the privileges of the Node process. Ordinary Markdown needs no opt-in. Oros 0.2.0 renders MDX with a zero-React native HTML/Web Components runtime by default; pass `mdx: { renderer: 'react' }` only when you need legacy React MDX components.

Register a component for MDX and map a Markdoc tag to a native aside in `oros.config.mjs`.

```js
export default {
  mdx: { components: { Label: ({ value }) => value } },
  markdoc: { tags: { note: { render: 'aside' } } },
};
```

In `docs/demo.mdx`, import local components, export values and use expressions. Components render to static HTML at build time. With imported components alone you can use `mdx: true`.

```mdx
export const count = 2

# Demo

<Label value={count + 1} />

[Help](./help.mdoc)
```

Create `docs/help.mdoc`, then run `npx oros build` and `npx oros manual`.

```md
# Help

{% note %}
Open the guide.
{% /note %}
```

## buildArticles

Use this lower-level function when another tool owns the layout. It returns articles in memory. Reserve IDs used by your shell before Oros allocates heading anchors.

```js
import { buildArticles } from '@openelement/oros/generator';

const articles = await buildArticles(['docs/**/*.{md,mdx,mdoc}'], {
  reservedIds: ['content', 'menu'],
});
for (const { path, outline } of articles) {
  console.log(path, outline.map(item => item.id));
}
```

Each article also includes `metadata`, `title`, `lang`, `html` and `hasHeading`. Outline items have `id`, `label` and a heading `level` of 2 or 3. Run the Doc Kit build once per process.

### Article options

Both builders accept `language(path)`, `headingId(label, usedIds)`, `sectionAnchor(language, heading)`, `normalizeHref(href, context)` and `transformText(text)`. The context is `{ path, lang }` for the article being rendered; links are resolved on the Markdown AST, so code samples are never rewritten. The text transform also sees inline code and code blocks.

A `highlight(code, language, escapedBlock)` callback can return highlighted HTML. Escape source text. For unknown languages return the third argument unchanged. Treat callbacks as executable build code and keep them out of contributed documents.

### createCodeHighlighter

For a custom shell, import `createCodeHighlighter` from `@openelement/oros/highlight`.
Use `const painter = await createCodeHighlighter(['html', 'ts'])` once per build.
Call `painter.render(code, 'html')` for a loaded language and `painter.dispose()`
when finished. Include `@openelement/oros/highlight.css` in your theme.
The optional second argument sets the tokenization timeout in milliseconds.
Keep the default for external input. Zero removes the timeout for trusted snippets.

## indexSite

If a host writes the final pages, call `await indexSite('dist')` from the generator subpath. Pagefind reads the base URL from its script location. The returned object maps languages to `hash`, `wasm` and `page_count`. Reserve the `pagefind/` directory for index files.

## Reference renderers

Both named exports from `@openelement/oros/reference` return HTML strings. They take structured records from your build.

- `renderApiReference(packages, options)` groups exports by package and subpath. Supply a package ID, name and labelled subpaths. Each export needs a name and anchor. Include signatures, option descriptions and source locations when available.
- `renderDiagnostics(records, options)` pairs each diagnostic code and message with a `nextStep`. A guide link can point to a longer explanation.

```js
import { renderDiagnostics } from '@openelement/oros/reference';

const fragment = renderDiagnostics([{
  code: 'COUNTER_RANGE',
  message: 'Starting value is negative.',
  nextStep: 'Pass zero or a positive number.',
}]);
```

## Doc Kit targets

The generator and manual subpaths each have a default Doc Kit target. Pass either to `doc-kit generate -t`. The HTML target renders individual documents. The [manual target](./manual.md) produces an index and one record file per document.
