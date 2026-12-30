---
title: Search and themes
lang: en
order: 3
translationKey: customize
---

# Configure search and themes

Try searching for **Reset** after [adding the reset page](./guide.md). The starter already enables search. For an existing site, add `search: true` to the default export in `oros.config.mjs`.

```js
export default {
  title: 'Counter',
  search: true,
};
```

Restart the dev server after changing the configuration. To test the production index, run `npx oros build` followed by `npx oros preview`.

## Check the index

Press ⌘K on macOS or Ctrl+K elsewhere, or use the search button. Search for a phrase in the current language. Select a result to jump to its heading.

Oros uses Pagefind to build the index locally. Upload the whole `pagefind/` directory with the HTML. If a page is missing, check its `lang` field and the language counts in `pagefind/pagefind-entry.json` under your output directory. With JavaScript disabled, the sidebar and links still work.

If your own router writes more pages after Oros runs, leave search off during the first build. Call [indexSite](./reference.md#indexsite) once after the last page is written.

## Give your site a home page

Add `layout: home` between the two `---` lines at the top of `docs/index.md`. This hides the sidebar, outline and previous and next links. Write `[Read the guide](./guide.md)` in the body so readers can enter the tutorial. Repeat for each language’s `index.md`.

## Use the default theme and customize it

Oros ships a built-in documentation theme on Tailwind CSS v4 and Basecoat Nova. A site build compiles it with Vite and Tailwind CSS into `dist/oros-theme.css`, links it on every page, and sets `<meta name="color-scheme" content="light dark">`. The starter needs no theme file.

To customize colors, typography or spacing, create `theme.css` next to `oros.config.mjs`, declare `theme: './theme.css'` in the config, and import the default theme before overriding its tokens:

```css
@import "@openelement/oros/theme.css";

:root {
  --radius: 0.5rem;
  --primary: light-dark(#404fe2, #a8b2ff);
}
```

Use `light-dark()` (or a theme token such as `var(--key)`) for colour overrides so both colour schemes keep their intended contrast; a bare hex value would pin the light-mode colour in dark mode.

A theme entry is ordinary CSS. Import `@openelement/oros/theme.css` to extend the built-in shell and prose, or import Tailwind and Basecoat (`basecoat-css/base/base.css` plus the component modules you use) directly to replace them and style the shell classes (`oros-layout`, `oros-pages`, `oros-outline`, `sample`). The default theme already includes `@openelement/oros/highlight.css`; a standalone theme that does not import it needs to include it for Shiki token colors. Install any other imported package in your project first.

Set the theme entry, choose a site name for each language and return a header as HTML.

```js
export default {
  title: 'Counter',
  search: true,
  theme: './theme.css',
  header: ({ lang }) => lang === 'zh' ? '计数器' : 'Counter',
};
```

Restart the dev server after editing the config. Edit and save `theme.css` to see the compiled styles change. For an existing stylesheet, set `stylesheet` to its URL; also set `theme: false` to omit the built-in theme and its default `color-scheme` meta. `theme: false` alone emits semantic, unstyled HTML. The header returns HTML, so escape any external text you insert.

See [this site’s configuration](https://github.com/open-element/openelement/blob/main/oros-site/oros.config.js) for a custom header, local fonts, Basecoat Nova overrides, font preloads, `decorateHtml` for Basecoat classes on generated markup, `headScripts` for first-paint preferences and `search: 'lazy'` for on-demand search. Ready to [deploy](./deploy.md)?
