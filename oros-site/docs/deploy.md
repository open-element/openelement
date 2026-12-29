---
title: Deployment
lang: en
order: 4
translationKey: deploy
---

# Deploy your documentation site

Your host needs the generated files. It can serve them from any static web server. For example, this site serves its English home page at [the root URL](https://oros.openelement.org/) and its Chinese translation at [/zh/](https://oros.openelement.org/zh/).

## Set the public URL

For a site at `https://docs.example.org/library/`, merge these settings into `oros.config.mjs`.

```js
export default {
  origin: 'https://docs.example.org',
  base: '/library/',
  search: true,
};
```

Keep the path out of `origin`. Set `base` to `/` for a site at the root. Oros compiles the active theme (the built-in default, or the `theme` entry you declared) as `oros-theme.css` under the output directory, so its public URL is `/library/oros-theme.css`; set `theme: false` to omit it. A `stylesheet` is loaded as written; give it its public path, such as `/library/site.css`.

## Build and upload

```sh
npx oros build
npx oros preview
```

Open the preview at the configured path. Follow a link from the sidebar and refresh that page. If your host runs the build, use the following settings.

| Setting | Starter project |
| --- | --- |
| Build command | `npm run build` |
| Publish directory | `dist` |
| Build runtime | Node.js 22.18 or later |

For an existing project use `npx oros build` and the directory named by `output`. Upload its contents to the public path. For example, `dist/index.html` should be served at `/library/index.html`.

## Serve the site under a subdirectory

Suppose your main site publishes `public/` at the domain root and your docs live in a separate project. Copy the **contents** of the docs build into the main site’s `public/library/`. Keep the file layout intact and leave out the enclosing `dist` directory.

After uploading, open each address in a new tab.

1. **Home page** — `/library/` should show the contents of `dist/index.html`.
2. **Article** — `/library/guide.html` maps to `dist/guide.html`. In the unmodified starter, the heading is **Preview the site**.
3. **Search index** — Open `/library/pagefind/pagefind-entry.json`. Check that the response is JSON and that `languages` includes `en`.

If you see your main site’s home page, check for a catch-all rewrite. Serve existing static files before applying the fallback route.

## Check the sitemap

Open `/library/sitemap.xml` on your domain. Each translation gets its own URL. Compare a URL with the page’s canonical link. You can inspect [this site’s sitemap](https://oros.openelement.org/sitemap.xml) for an example.

- **No sitemap?** Set `origin` and rebuild.
- **Missing styles?** Check the public path and confirm the CSS file was uploaded.
- **Empty search results?** Check the [search index](./customize.md).
