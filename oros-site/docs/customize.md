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

## Bring your own theme

Oros ships no default CSS. Create `theme.css` next to `oros.config.mjs` and declare it in the config. Oros compiles that entry with Vite and Tailwind CSS into `dist/oros-theme.css` and links it on every page. Without `theme`, the HTML is unstyled; use `stylesheet` for a ready-made CSS URL instead.

A theme entry is ordinary CSS. Import Tailwind and Basecoat (`basecoat-css/nova` on this site), set semantic tokens or style the shell classes (`oros-layout`, `oros-pages`, `oros-outline`, `sample`). Install any imported package in your project first.

```css
@import "tailwindcss";
@import "basecoat-css/nova";

:root {
  --radius: 0.5rem;
  --primary: #404fe2;
}
```

Set the theme entry, choose a site name for each language and return a header as HTML.

```js
export default {
  title: 'Counter',
  search: true,
  theme: './theme.css',
  header: ({ lang }) => lang === 'zh' ? '计数器' : 'Counter',
};
```

Restart the dev server after editing the config. Edit and save `theme.css` to see the compiled styles change. For an existing stylesheet, set `stylesheet` to its URL. The header returns HTML, so escape any external text you insert.

See [this site’s configuration](https://github.com/open-element/openelement/blob/main/oros-site/oros.config.js) for a custom header, local fonts, Basecoat Nova tokens, font preloads, `decorateHtml` for Basecoat classes on generated markup, `headScripts` for first-paint preferences and `search: 'lazy'` for on-demand search. Ready to [deploy](./deploy.md)?
