---
title: Get started
lang: en
order: 1
translationKey: index
---

# Your first Oros site

Oros turns Markdown into a static documentation site. It can also ship the same instructions inside your npm package, so an agent can look up a task offline for the exact version a reader installed.

## Install the build tools

Start in a library with a `package.json` and an empty `dist` directory. Use Node.js 24 for this example. From an [openElement checkout](https://github.com/open-element/openelement/tree/main/oros) with dependencies installed, run `node oros/stage.mjs`. Copy the resulting archive from `oros/` into your library root as `oros.tgz`.

```sh
npm install -D ./oros.tgz @doc-kit/core@1.4.1 \
  @openelement/element@1.0.0-alpha.19
```

Doc Kit Core reads the Markdown. The HTML target uses openElement at build time. If you only need [an offline manual](./manual.md), you can skip the HTML dependency.

## Write a page

Create `docs/index.md`. Give each page a heading and use relative links to other Markdown files. Oros checks those links and their heading anchors during the build.

```md
---
lang: en
---

# Counter

Call `count(2)` to get `3`.

## Reset

Pass the starting value again to start over.
```

Keep examples of HTML in fenced code blocks. Raw HTML and MDX are unsupported.

## Build and inspect

Save this as `build.mjs` next to `package.json`.

```js
import { buildSite } from '@openelement/oros/generator';

const pages = await buildSite();
console.log(pages.map(page => page.href));
```

Run `node build.mjs`. Look for `/index.html` in the output and open `dist/index.html` to read the page. The heading **Reset** should appear in the outline. Check `dist/articles.json` for the page title, language and section IDs.

Serve `dist` at the root of a static HTTP server to test navigation with JavaScript disabled. Next, [add search and a second language](./guide.md) or explore the [public API](./reference.md).
