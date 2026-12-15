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

## Use your own stylesheet

Create `public/theme.css`. Try changing the underline on links in the article.

```css
main a {
  text-underline-offset: 0.2em;
  text-decoration-thickness: 2px;
}
```

Add the following options to your configuration. This example serves the site at the domain root.

```js
export default {
  title: 'Counter',
  search: true,
  assets: 'public',
  stylesheet: '/theme.css',
  header: ({ lang }) => lang === 'zh' ? '计数器' : 'Counter',
};
```

Oros copies everything in `public/` into the output directory. Only put public files there. The header function returns HTML, so escape any text you insert from outside your code.

See [this site's build script](https://github.com/open-element/openelement/blob/main/oros/site/build.js) for a custom header and local fonts. Ready to [deploy](./deploy.md)?
