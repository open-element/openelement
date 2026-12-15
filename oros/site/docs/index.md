---
title: Get started
lang: en
order: 1
translationKey: index
---

# Your first Oros site

Use Node.js 24.2 or later. Choose one path.

- **Preview today** — [build a local archive](#try-the-preview) from an openElement checkout with dependencies installed.
- **Existing library** — [install from npm](#install-the-build-tools) after Oros 0.1.0 ships.
- **New site** — [use the template](#create-a-documentation-site) after Alpha20 ships.

## Try the preview

Run this at the root of the openElement checkout.

```sh
node oros/stage.js .
```

Copy `{{OROS_ARCHIVE}}` into the project that contains your `package.json`. From that directory, install the archive and check the CLI.

```sh
npm install -D ./{{OROS_ARCHIVE}}
npx oros --help
```

When you see `build` and `preview`, reserve an empty `dist` directory and skip ahead to [write a page](#write-a-page).

## Install the build tools

Once Oros 0.1.0 is on npm, reserve an empty `dist` directory and install one development dependency at the root of your library.

```sh
npm install -D @openelement/oros
```

Next, [write a page](#write-a-page) or generate [an offline manual](./manual.md) on its own.

## Create a documentation site

Once the Alpha20 generator and Oros 0.1.0 are available on npm, run

```sh
npm create @openelement@latest my-docs -- --template oros
cd my-docs
npm run dev
```

Save a change to `docs/index.md` to see it reload. Run `npm run build` and `npm run preview` to check the static site. Your setup is complete. Skip the remaining steps and [add search](./guide.md).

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

From the root of your library, run this command.

```sh
npx oros build
```

Look for `/index.html` in the output and open `dist/index.html` to read the page. The heading **Reset** should appear in the outline. Check `dist/articles.json` for the page title, language and section IDs.

Serve `dist` at the root of a static HTTP server to test navigation with JavaScript disabled. Next, [add search and a second language](./guide.md) or explore the [public API](./reference.md).
