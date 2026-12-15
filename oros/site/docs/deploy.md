---
title: Deployment
lang: en
order: 4
translationKey: deploy
---

# Publish your site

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

Keep the path out of `origin`. Set `base` to `/` for a site at the root. If you added a stylesheet, use its public path, such as `/library/theme.css`.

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
| Build runtime | Node.js 24.2 or later |

For an existing project use `npx oros build` and the directory named by `output`. Upload its contents to the public path. For example, `dist/index.html` should be served at `/library/index.html`.

## Check the sitemap

Open `/library/sitemap.xml` on your domain. Each translation gets its own URL. Compare a URL with the page’s canonical link. You can inspect [this site’s sitemap](https://oros.openelement.org/sitemap.xml) for an example.

- **No sitemap?** Set `origin` and rebuild.
- **Missing styles?** Check the public path and confirm the CSS file was uploaded.
- **Empty search results?** Check the [search index](./customize.md).
