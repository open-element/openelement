---
title: Site guide
lang: en
order: 2
translationKey: guide
---

# A bilingual site with search

Give a reader who switches languages the same page in translation. Then add a header and a search index without making navigation depend on JavaScript.

## Start from the example

For a new project without a `docs` directory, install Oros and run
`npx oros init`. It creates English and Chinese pages, an API example
and one `oros.config.mjs`. Existing files stay untouched.

Run `npx oros dev` to edit Markdown. If a link breaks, correct the target
and save again. The preview reloads after a successful build. Set
`base` in the configuration to your deployment directory, such as
`/library/`. Restart dev after changing the config.

```sh
npx oros build
npx oros preview
```

Preview serves your last build. Stop it with Ctrl+C. The remaining
instructions show how to configure an existing project.

## Pair the pages

Start with the [first site](./index.md). Replace the front matter above the first heading of `docs/index.md`.

```yaml
---
title: Counter
lang: en
order: 1
translationKey: counter
---
```

Create `docs/zh/index.md` with a translated title and body. Change `lang` to `zh`, keeping the same `translationKey` and numeric `order`. Use a different key for each new topic. Link to sibling files with relative paths like `[Reset](./reset.md)` once you have written both pages.

## Add a theme

Put a stylesheet at `public/theme.css`. For a custom build, create `build.mjs` in your library root and change the origin to your own host. Oros includes the search indexer.

```js
import { buildSite } from '@openelement/oros/generator';

function header({ lang }) {
  return lang === 'zh' ? '计数器' : 'Counter';
}

await buildSite({
  base: '/',
  search: true,
  title: 'Counter',
  origin: 'https://docs.example.org',
  assets: 'public',
  stylesheet: '/theme.css',
  header,
});
```

Oros copies the contents of `public/` into the output. Keep private files out of that directory. The header callback returns trusted HTML. Use fixed strings or escape any data you insert.

## Verify the build

Run `node build.mjs` against a fresh output directory. Serve `dist` over HTTP. Visit the English page, switch to Chinese and follow the link back. Check these paths independently.

- With JavaScript off, read both pages and follow heading links.
- With JavaScript on, search for a term from the current language. Open the matching page.
- If search returns nothing, check the HTML language and inspect `dist/pagefind/pagefind-entry.json` for the language and page count.

If Router writes more pages after Oros runs, leave `search` off and call [indexSite](./reference.md) once after the final HTML is in place.

## Local archive

From an openElement checkout with dependencies installed, run this at the repository root.

```sh
node oros/stage.mjs .
```

Copy `openelement-oros-0.1.0.tgz` from the repository root to your library. Return to the library directory and run the install command for [a site](./index.md#install-the-build-tools) or [an offline manual](./manual.md#generate-the-records).
