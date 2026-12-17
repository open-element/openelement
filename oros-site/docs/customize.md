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

## Customize the default theme

Oros includes Vite and Tailwind CSS. Create `theme.css` next to `oros.config.mjs`. Reference the default theme to use its colors and spacing. Try a thicker underline with more space below each link.

```css
@reference "oros-theme";

main a {
  @apply decoration-2 underline-offset-4;
}
```

Set the theme entry and choose a site name for each language.

```js
export default {
  title: 'Counter',
  search: true,
  theme: './theme.css',
  header: ({ lang }) => lang === 'zh' ? '计数器' : 'Counter',
};
```

Restart the dev server. Edit and save `theme.css` to see the links change. Vite compiles the styles into `dist/oros.css`. For an existing stylesheet, set `stylesheet` to its URL. The header returns HTML, so escape any external text you insert.

See [this site’s configuration](https://github.com/open-element/openelement/blob/main/oros-site/oros.config.js) for a custom header and local fonts. Ready to [deploy](./deploy.md)?
