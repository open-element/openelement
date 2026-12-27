---
title: Get started
lang: en
order: 1
translationKey: start
---

# Get started with your first documentation site

Oros turns Markdown into a static website. This guide uses the same tools that built the page you’re reading. You’ll edit a page, see it reload and preview the HTML you can deploy.

Use Node.js 22.12 or newer with npm. Choose one of the two starting points below.

## Create a new site

Run this from the directory where you keep your projects.

```sh
npm create @openelement@latest my-docs -- --template oros
cd my-docs
npm run dev
```

Open the local URL in your terminal. The starter includes English and Chinese pages, search and an example API. [Try your first edit](#edit-the-home-page).

## Add Oros to an existing project

Run this next to your `package.json`. You only need one development dependency.

```sh
npm install -D @openelement/oros
```

If you have no documentation yet, run `npx oros init` to create the starter pages and configuration. If you already have a `docs/` directory, skip initialization and keep your files. Make sure you have a `docs/index.md` with a heading.

If your project builds code into `dist/`, set a separate destination in `oros.config.mjs` before building.

```js
export default { output: 'docs-dist' };
```

Start the development server with `npx oros dev`.

## Edit the home page

Open `docs/index.md` and add this section after the page title.

```md
## Try the counter

Start at 2. Call `count(2)` and you’ll get 3.
```

Save the file. The browser reloads, and **Try the counter** appears under **On this page**. Select it and copy the address to share a link to that section.

## Preview a production build

Stop the development server with Ctrl+C. Run these commands from the project root.

```sh
npx oros build
npx oros preview
```

Open the printed URL. Preview serves the files in `dist/` (or your configured output directory). After an edit, run the build again to update them.

Next, [add a page](./guide.md), [publish your site](./deploy.md) or [ship a manual with a package](./manual.md).
