---
title: Get started
lang: en
order: 1
translationKey: index
---

# Your first Oros site

Turn Markdown into HTML. After checking your first page, [add search](./guide.md).

## Install the build tools

Start with Node.js 24.2+, a `package.json` and an empty `dist` directory.

For this preview, [build the local archive](./guide.md#local-archive) and copy it into your library.

```sh
npm install -D ./openelement-oros-0.1.0.tgz
```

Oros uses Doc Kit Core to read Markdown and openElement to render HTML. You can also generate [an offline manual](./manual.md) on its own.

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

From the root of your library, run this command.

```sh
npx oros build
```

Look for `/index.html` in the output and open `dist/index.html` to read the page. The heading **Reset** should appear in the outline. Check `dist/articles.json` for the page title, language and section IDs.

Serve `dist` at the root of a static HTTP server to test navigation with JavaScript disabled. Next, [add search and a second language](./guide.md) or explore the [public API](./reference.md).
