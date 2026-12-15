---
title: Get started
lang: en
order: 1
translationKey: index
---

# Your first Oros site

Turn Markdown into HTML. After checking your first page, [add search](./guide.md).

## Create a documentation site

Once the Alpha20 generator and Oros 0.1.0 are available on npm, run

```sh
npm create @openelement@latest my-docs -- --template oros
cd my-docs
npm run dev
```

Save a change to `docs/index.md` to see it reload. Run `npm run build` and `npm run preview` to check the static site.

## Install the build tools

Start with Node.js 24.2+, a `package.json` and an empty `dist` directory.

Once Oros 0.1.0 is on npm, install it as your only documentation dependency.

```sh
npm install -D @openelement/oros
```

For an unpublished preview, [build the local archive](./guide.md#local-archive), copy it to the project directory and use this command instead.

```sh
npm install -D ./{{OROS_ARCHIVE}}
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

Keep examples of HTML in fenced code blocks. For components, see [MDX and Markdoc](./reference.md#mdx-and-markdoc).

## Build and inspect

From the root of your library, run this command.

```sh
npx oros build
```

Look for `/index.html` in the output and open `dist/index.html` to read the page. The heading **Reset** should appear in the outline. Check `dist/articles.json` for the page title, language and section IDs.

Serve `dist` at the root of a static HTTP server to test navigation with JavaScript disabled. Next, [add search and a second language](./guide.md) or explore the [public API](./reference.md).
