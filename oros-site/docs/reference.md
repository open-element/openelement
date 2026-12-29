---
title: API reference
lang: en
order: 6
translationKey: reference
---

# Oros API reference

Choose a package subpath for the work your build performs. Use `@openelement/oros/generator` for pages, `@openelement/oros/reference` for HTML fragments and `@openelement/oros/manual` for the Doc Kit manual target.

## buildSite

`await buildSite(options)` writes static pages and `articles.json`. It returns an array of objects with `href`, `title`, `lang`, `outline` and the translation `group`. Call it from the directory containing your documentation.

| Option | Meaning |
| --- | --- |
| `input` | Array of document globs. Defaults to `['docs/**/*.{md,mdx,mdoc}']`. |
| `output` | Output directory. Defaults to `dist`. |
| `base` | URL directory such as `/` or `/library/`. Keep both slashes. |
| `title` | Site name for the shared page layout. |
| `origin` | Absolute site origin for canonical links. |
| `assets` | Directory whose contents are copied to the output. |
| `theme` | Local CSS entry compiled by Vite and Tailwind into `oros-theme.css`. Omit it for the built-in Basecoat theme; set `false` to omit theme styling. |
| `stylesheet` | URL of the stylesheet to load. |
| `colorScheme` | Value for `<meta name="color-scheme">`. Defaults to `'light dark'` while a theme is active. |
| `scripts` | Ordered local scripts such as `['/library/theme.js']` or `[{ src: '/site-ui.js', defer: true }]` for a deferred script. Put the files in the assets directory and include `base` in each URL. |
| `header` | Trusted function receiving `lang`, `title` and `href` and returning HTML. |
| `alignedSections` | Set to `true` for translations with matching section order. Language links match IDs first, then use position if the outlines have equal length. |
| `search` | Set to `true` to index the output with Pagefind. |

See [Search and themes](./customize.md) for a complete configuration. Set `origin` to generate a [sitemap](./deploy.md).

### Language and direction

Override UI strings with `labels`. For example, `labels: { ar: { search: 'بحث' } }` applies to `ar-EG` pages. Missing labels fall back to the base language and then English. Page direction follows `lang`, while code reads left to right.

### MDX and Markdoc

Enable MDX only when you trust every author and imported module. The build, dev and manual commands execute code with the privileges of the Node process. Ordinary Markdown needs no opt-in.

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
