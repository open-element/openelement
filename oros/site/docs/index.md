---
title: Get started
lang: en
order: 1
translationKey: index
---

# Your first Oros site

Build a preview from the openElement source with Node.js 24.2 or later and pnpm. You’ll install one archive in your project and turn a Markdown file into a page.

## Install the preview

Download the [Alpha20 source](https://github.com/open-element/openelement/tree/codex/alpha20-integration). Follow the [setup instructions](https://github.com/open-element/openelement/blob/codex/alpha20-integration/CONTRIBUTING.md) for Node.js and pnpm. At the repository root, run `pnpm install --frozen-lockfile`, then build the archive.

```sh
node oros/stage.js .
```

Copy `{{OROS_ARCHIVE}}` into the project that contains your `package.json`. From that directory, install the archive and check the CLI.

```sh
npm install -D ./{{OROS_ARCHIVE}}
npx oros --help
```

Check that the help lists `build` and `preview`.

## Choose an output directory

Oros writes your site to `dist` by default. If your library already uses that directory, keep it intact. Create `oros.config.mjs` beside `package.json` with the following setting, or add `output` to your existing config.

```js
export default { output: 'docs-dist' };
```

Choose an empty directory dedicated to the site. If you use this setting, replace `dist` with `docs-dist` in the steps below.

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

Keep examples of HTML in fenced code blocks. For components, see [MDX and Markdoc](./reference.md#mdx-and-markdoc).

## Build and inspect

Build and preview the site from your library root.

```sh
npx oros build
npx oros preview
```

Open the local URL printed by the preview server and visit `/index.html`. Find **Reset** in the outline. Disable JavaScript, reload, expand **On this page** and follow the link again. Check the page title, language and section IDs in `dist/articles.json` or, if you changed the output above, `docs-dist/articles.json`.

Press `Ctrl+C` to stop the server. Next, [add search and a second language](./guide.md) or explore the [public API](./reference.md).

## After publication on npm

### Add docs to a library

Once Oros 0.1.0 is on npm, install one development dependency at the root of your library.

```sh
npm install -D @openelement/oros
```

Next, [choose an output directory](#choose-an-output-directory) and write your first page or generate [an offline manual](./manual.md) on its own.

### Create a documentation site

Once the Alpha20 generator and Oros 0.1.0 are available on npm, run

```sh
npm create @openelement@latest my-docs -- --template oros
cd my-docs
npm run dev
```

Save a change to `docs/index.md` to see it reload. Run `npm run build` and `npm run preview` to check the static site. The template already includes Oros. You can now [add search](./guide.md).
