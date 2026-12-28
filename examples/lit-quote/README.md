# A Lit quote with openElement Router

This example uses the local Beta 3 candidate. The server renders a notebook
quote using Lit. Select two notebooks before the module loads. The original
select stays in place and the estimate becomes 50 after upgrade. With scripts
disabled the form still posts to the server and displays the calculated price
on a new page.

## Run outside the workspace

Start at the repository root with the project dependencies installed.
Use the `@openelement/element` and `@openelement/router` archives from the same pack run.

```sh
node_modules/.bin/vp run --no-cache --fail-if-no-match --filter @openelement/tools-release pack:dry-run
version=$(node --input-type=module -e "import state from './docs/release/release-state.json' with { type: 'json' }; console.log(state.sourceVersion)")
root="$PWD"
demo="$(mktemp -d)"
cp -R examples/lit-quote "$demo/app"
cd "$demo/app"
npm install --ignore-scripts "$root/packages/element/openelement-element-$version.tgz" "$root/packages/router/openelement-router-$version.tgz"
npm run dev
```

Open `/` on the printed origin. Choose **New quote** to visit `/edit`.
Enter a short public reference, select a quantity and submit. The reference
appears in the URL, so leave out personal data. Follow **Printable quote**
to view the total on a separate page. Stop the dev server, then run
`npm run build` and `npm start`. The Node app needs its installed runtime
dependencies. Serve static files from `dist-public` only. The private
`dist/server/index.js` entry is a thin WinterCG handler exported by
`toFetchHandler(app)`; the Nitro route forwards `context.env` and
`context.platform` to it.

## How the pieces fit

- [vite.config.js](./vite.config.js) declares the server and browser modules
  and [stylesheet](./styles/quote.css). The document links `/style.css`
  directly, so the notebook icon and layout load with scripts disabled.
  The application defines its routes and middleware on a `new Hono()` app
  inside the server module and exports the thin WinterCG handler
  `toFetchHandler(app)`; the public entry stays `Request`/`Response`. The
  project uses no OE compiler or Element runtime.
- The price list at `/` is public. The build writes `dist-public/index.html`
  with prices and links, without a script. The editor at `/edit` renders on
  every request. Hono middleware marks it private and prevents caching.
  Both pages use ordinary links and full document navigation. Missing
  routes use the app's `notFound` answer.
- [quotes.js](./quotes.js) binds each function page to GET with
  `createPageHandler` and mounts it on Hono routes with `toHonoHandler`; the
  Hono app is exported through `toFetchHandler` as the default thin WinterCG
  handler. The loader reads the query, the page returns a Lit
  template, and two layouts wrap the template before serialization. The
  document uses the server-only Lit template tag for its dynamic title.
  POST validates quantity, computes the result from the server price on the
  redirected GET and returns a 422 form with a retry action for invalid
  submissions. The retry works without JavaScript.
- [client.js](./client.js) installs Lit hydration support and registers
  [the editor](./editor.js). The first update
  reads the quantity selected before upgrade. The native text field keeps
  the reference, focus and selection.
- [print.js](./print.js) enables a print button on `/print/:quantity`.
  The page is readable and printable from the browser menu without scripts.
  Each handler selects one module through a `?url` import. The shared Lit
  serializer renders the resulting `head.clientScripts` descriptors. The
  print page loads no editor or Lit runtime in the browser.

In development, change the border width in the stylesheet while editing
a quantity. The selection should survive the style update. Editing the Lit
module reloads the page. Before Vite reloads, the example saves the quantity,
public reference, focused control and text selection in the current history
entry. The next editor consumes them once. It leaves focused fields and
values changed from their HTML defaults alone. If you focus another control
while JavaScript loads, it keeps that focus. This also works after correcting a syntax error. Keep sensitive data
out of history. The production build omits this development helper.

The [development server helper](./define-quote.js)
keeps one registration and constructs the edited class on the next render.
The browser and production server register the editor directly.

One development case needs a fresh host. If you change `editor.js` after the
form arrives but before its module loads, the new template can disagree
with the HTML. The [client](./client.js) checks the source revision, copies
the live quantity and reference into a fresh editor, and restores focus
and text selection when the field still exists. It stays on the same
document. With matching revisions, Lit upgrades the original controls.

This is request-time HTML with normal browser navigation. The quote is
stateless. Refreshing the URL recalculates the price without storing an order.

## Local Nitro Node output

After `npm run build`, stop any running server and run the following in the
example directory.

```sh
npx --yes nitro@3.0.260610-beta build --dir "$PWD" --preset node-server
HOST=127.0.0.1 PORT=4173 node .output/server/index.mjs
```

Open `http://127.0.0.1:4173/edit`. The Nitro route passes the request to
the same built handler. Only files in `dist-public` become static assets.

## Minimal Lit page

For a read-only page, use the installed app's dependencies with just these
two files in a separate copy. Run `npm run dev` or `npm run build` followed by
`npm start`. There is no browser entry.

```js
// vite.config.js
import { httpApp } from '@openelement/router/vite/http';

export default { plugins: [httpApp({ server: 'server.js' })] };
```

```js
// server.js
import { Hono } from 'hono';
import { toFetchHandler } from '@openelement/router/hono';
import { html, render } from '@lit-labs/ssr';
import { collectResult } from '@lit-labs/ssr/lib/render-result.js';

const app = new Hono();
app.get('/', async (c) => {
  const name = new URL(c.req.url).searchParams.get('name') || 'Notebook';
  const page = html`<html lang="en"><title>Quote</title><main><h1>${name}</h1></main></html>`;
  return new Response('<!doctype html>' + await collectResult(render(page)), {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
});

export default toFetchHandler(app);
```

Hono is an internal engine in this example. A plain WinterCG handler or any
other `.fetch` framework can replace it without changing the public entry.

## Release status

This example is a manual acceptance input: it is **not part of the release gate**.
Run the local build and browser walkthrough against the packed candidate archives.
