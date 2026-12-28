# A Native editor with Lit line items

A notebook costs 10. Open `/2` and choose **Add one**. With scripts enabled,
the total changes from 20 to 30 and the heading changes to **Draft 3**.
Choose **Reset to one** and check for **Draft 1** and a total of 10.
Adding one again should give two notebooks. With scripts disabled, the two
links navigate to `/3` and `/1` respectively from the initial page. The sample
accepts quantities from 1 through 99. Client edits last for the current
document. Reloading reads the quantity from the URL.

## Run the local candidate

Start at the repository root with the project dependencies installed.
Use the three candidate packages from one pack run. Keep the author and the app
in sibling directories; the author imports the public
`@openelement/element/vite` bridge, so it only needs the `@openelement/element`
archive.

```sh
node_modules/.bin/vp run --no-cache --fail-if-no-match --filter @openelement/tools-release pack:dry-run
version=$(node --input-type=module -e "import state from './docs/release/release-state.json' with { type: 'json' }; console.log(state.sourceVersion)")
root="$PWD"
demo="$(mktemp -d)"
cp -R examples/mixed-quote "$demo/quote"
cd "$demo/quote/author"
npm install --ignore-scripts "$root/packages/element/openelement-element-$version.tgz"
node build.js
cd ../app
npm install --ignore-scripts "$root/packages/element/openelement-element-$version.tgz" "$root/packages/router/openelement-router-$version.tgz"
npm run dev
```

Try `/2?native` to register the Native elements first. Follow **Another quote**
and go back and forward twice. One click should add exactly one notebook
each time. Stop the dev server and run `npm run build` and `npm start` to
try the production server.

## Compare the three routes

| Open | Server content | What **Add one** does after upgrade |
| --- | --- | --- |
| `/native/2` | Native editor and a fallback link | A Native quantity button sends an event to update the editor. |
| `/lit/2` | Lit total with a link | Lit updates the total and the next link in place. |
| `/2` | Native editor with Lit line items | The Native button changes both the Lit total and the editor heading. |

The links under the quote compare the same starting quantity. With scripts
disabled, **Add one** goes to the next quantity on the same route.
The Hono app in [quotes.js](./app/quotes.js) declares `/new` ahead of
`/:quantity` so it can redirect to `/1` with `c.redirect`; unmatched paths
use the app's `notFound` answer. Page handlers are `createPageHandler`
results mounted with `toHonoHandler`, and the app is exported through
`toFetchHandler(app)` as the default thin WinterCG handler. Each page uses
the same loader and selects
its own client script through a `?url` import. The server imports each
renderer on demand. An invalid quantity returns 404. If rendering fails,
the error page has no client module.

## Compare document and same-document navigation

Open `/2` and choose **Another quote**. The browser requests a new document.
Now open `/2?live` and choose **Compare 4**. Use Back and Forward twice.
Each visit reads its starting quantity from the address. Changes made with
**Add one** belong to the current visit. Watch the Network panel to see
the difference.

[The comparison module](./app/compare.js) uses `createRouter` from
`@openelement/router/client`. It loads on the mixed page with
`?live` when the browser supports the Navigation API and URLPattern.
Only the two comparison URLs match the client route. Moving between them
updates the existing components through properties. No server loader,
form action or second hydration runs on that transition. This example can
do this because the price is fixed and the URL supplies the only input.

**Native**, **Lit** and **Mixed** still request documents. Use those
links for a different renderer or when the destination needs fresh server
data. Without scripting or the required browser APIs, the comparison
links also request documents. All URLs work on direct visits and reloads.

## Where each renderer writes

1. [The author build](./author/build.js) compiles two TSX files through
   `@openelement/element/vite` and aliases the generated `ssrHostExport` as
   `renderHost`. Run it again after editing the components.
2. [The server](./app/quotes.js) passes Lit's rendered HTML into the Native
   [editor](./author/editor.tsx) as trusted slot content. Keep user data
   inside escaped template expressions. The editor owns its shadow heading
   and projects the light DOM through a slot.
3. [The client](./app/client.js) imports Lit hydration support before the
   component classes. Lit hydrates only the contents of `#lines`. The Native
   [quantity button](./author/quantity.tsx) replaces the visible fallback
   link with its own shadow content when it upgrades.
4. [The Lit component](./app/lines.js) receives a composed `quantity-change`
   event from the button’s native click handler and emits `quote-updated`.
   The page updates the editor's `order` property and the Lit component's
   `quantity` property. Lit renders the total and sets the Native button's
   `quantity` attribute. The button proposes the next value with each click.
5. Reset uses the same property updates without emitting a change event.
   At 99 notebooks the button disappears. Reset brings it back without
   replacing the component.

## Editing while the page loads

In development, open `/native/2` in another tab. While `/2` or `/lit/2`
loads, change the unit price in [price.js](./app/price.js) from 10 to 12.
Check that the total reads 24 and clicking **Add one** changes it to 36.
The Native route uses the same price. Restore 10 after the exercise.

The [Vite configuration](./app/vite.config.js) stamps the source of
`lines.js` and `total.js` before Vite rewrites imports. Each component
includes the numeric unit price in its revision. If you add another
dependency that changes the initial render, include its value too.

The page starts Vite's client early to receive saves during loading.
If the revision differs from the HTML's `data-quote-template`, the page
skips registration and retries a direct visit. A second save can reach
the server before the new tab connects to Vite. The page allows one more
reload only if the HTML caught up with the first module and the latest
module has changed again. A persistent mismatch leaves the ordinary
links usable. Refresh once editing has finished.

The [server](./app/define-quote.js) registers one factory per Lit tag.
Each build supplies its own implementation when rendering. The browser
registers component classes directly. Production pages omit the revision
and the development script.

For a Lit app without either Native component, see [Lit quote](../lit-quote/README.md).

## Compare streamed quotes

Open `/stream/2` and click **Add one** in the first quote before the
second appears. The Native quote should show 30. The Lit quote arrives
at 20 and has its own **Add one** control. With JavaScript disabled,
the links open `/native/3` and `/lit/3`.

[The page renderer](./app/stream.js) returns a standard readable stream.
It sends a complete Native host, then waits 1.5 seconds to simulate a
slow supplier before rendering the Lit quote. The first script imports
the Native client while the document is still loading. The two hosts
use distinct tags.

Open `/stream/2?repeat` to compare two Native quotes with the same tags.
Click the first, then the second. Each starts at 20 and updates its own
total. The browser can connect the second editor before its shadow
template arrives. [The streaming entry](./app/stream-client.js) waits
for the page to remove `defer-hydration` from that editor and its quantity
control after the entire section arrives. This attribute has meaning in
these two subclasses only. If the section is interrupted, already active
quotes remain usable. Reload to retry the incomplete quote.

Open `/stream/2?repeat=lit` for two Lit quotes. Click the first link
before the second quote arrives. The first total should stay at 30
when the second appears at 20. The later host uses Lit SSR's
`deferHydration` option. Lit's client waits until the end of that
section to hydrate the component. Without JavaScript, the two links
both navigate to `/lit/3`. A change to the development template between
sections leaves a retry link for the second quote.

The streamed page uses `script-src 'self'`. Serve
[`/quote-stream.js`](./app/public/quote-stream.js) with the other public
assets. This external classic script starts the first module during
parsing. Keep the first script after the initial quote and omit `async`
there. WebKit can delay an async script until the response ends. Parsing
waits for this small file, so serve it with the page. On a repeat route
the same file runs asynchronously after the second section
to release its pending hosts. If scripts fail to load, the navigation
links still work.
An error after the first chunk leaves the initial HTTP status intact
and offers a link to the second quote.

Each supplier receives the quantity, whether the host needs deferred
hydration and an abort signal. Pass the signal to any upstream fetch.
The first supplier observes the request. After the prefix, cancelling
the body or aborting the request stops the timer and signals the second
supplier. An import already in progress can still finish. The example
checks for cancellation again before rendering.

After building, run `node --test check-stream.js` from the app directory
to check the chunk boundaries, request abort, reader cancellation, HEAD
and the late supplier error.

## Compare two production builds

In the disposable app directory, set the unit price in `price.js` to 17,
run `npm run build` and rename the resulting `dist` directory to
`candidate`. Restore the price to 10 and run `npm run build` again.
Run `node check-revisions.js`. Both server modules share the same tag
registry. The check alternates requests and keeps two streamed quotes
open during the switch. Three notebooks should cost 30 in the original
build and 51 in the candidate.

The check also warms one public snapshot per build, switches to the
candidate and reads the original again. It verifies both module URLs
against each build's public manifest, checks script bytes against their
digests and rejects conflicting scripts at a shared URL. Keep one cache
instance per build. The manifest owner can stay the same across builds
in the same directory, so it cannot identify a release.

The factory selects a component only during synchronous Lit rendering
and restores its previous selection even on failure. Resolve asynchronous
data before rendering each section. This example uses synchronous
templates and a shared Lit installation. Keep both sets of hashed assets
available while old documents can still request them.

For an older build that registers the Lit classes directly, use separate
processes for the two builds. A registry with a direct definition cannot
accept the new factory for that tag. Skipping registration can silently
render an old price.

## Regenerate one public quote

After `npm run build`, run `node --expose-gc --test check-isr.js`. This
also checks that the last reader can cancel a supplier that holds only
its abort signal, even after garbage collection. The
[local experiment](./app/quote-snapshot.js) wraps the built GET handler
for one anonymous URL, `/stream/2`. By default each process owns its cache.
Normal preview and Worker routes keep their original behavior.

On a miss the first reader receives the stream as generated. The example
retains at most 16 KiB of chunks. It publishes only after the renderer
confirms both quotes succeeded and the reader reaches EOF. The built entry
is a thin WinterCG handler: [entry.js](./app/entry.js) adapts the event form
used by the checks and carries the optional application callback
`onComplete` on `env`, which the Hono app reads as `c.env.onComplete`.
Wrappers around the built handler must pass that callback through `env`
(or use `eventHandler` from `entry.js`). Dropping the
callback leaves streaming intact and prevents publication. A supplier error still returns
HTTP 200 and leaves the previous quote intact. Fresh hits reuse the
complete HTML for one minute. For the next four minutes stale readers
share a background refresh. After five minutes requests need a new
render or can join a refresh still in progress on a shared stream.
The test advances a clock and waits for each background task explicitly.

The example gives each public render 30 seconds from the first request
through EOF, including time spent waiting for a reader. Joining a render
does not restart the clock. This also bounds the wait when a proxy keeps
its upstream connection open. Before headers a timeout returns HTTP 504
with `Cache-Control: no-store`. After headers it fails the body. Neither
case publishes partial HTML. A timed-out background task rejects and
releases its claim, leaving the previous snapshot available. Suppliers
must observe the abort signal to stop their own work. Choose a budget
that allows for slow readers before adapting this example.

Calling `cache.invalidate()` discards the snapshot and stops the
background reader. A request that already joined the refresh can still
read the full response. That old response cannot repopulate the cache.
A new build starts with an empty in-memory cache. Keep private routes
outside it.

On Node, `publicQuote(serve, origin, { shareStreams: true })` allows cold
readers to join a render. Each reader can cancel separately. The last
cancellation stops the supplier. The 16 KiB limit applies to the replay
buffer's payload. The example skips empty chunks, since they could fill
a queue without ever crossing that byte limit. After 512 reads the example
yields to the host before reading again. This gives disconnects and the
render deadline a chance to run even if every read resolves immediately.
The host still needs to forward a disconnect. It copies Node Buffers
before delivery so one consumer cannot edit another response or a cache
entry. In memory and SQLite, a hit uses a byte array and the stored content
type. Reusing a Blob for each response grew the retained heap on Node 24.
If response headers rule out sharing, each waiting request gets an independent
stream. Aborting one stops its own producer. None of these streams can publish.
A stream error rejects the body even without an error reason.
Each slow reader can also queue a copy and the chunk that crosses
the limit. Beyond that point the render stops admitting new readers and
waits for all current readers before pulling more data.
Cancelling a paused reader releases it even while the supplier is
preparing the next chunk for the others.

On a local Worker, use `publicQuote(serve, origin)` once per isolate with
a configured public origin. Pass `req` and `task => req.waitUntil(task)`
to its `handle` method in the Nitro route before encoding negotiation.
Keep the default request-local streams. Sharing live I/O across request
contexts caused truncated responses in workerd. Concurrent cold misses
can render independently. Readers can reuse the first completed snapshot
and one background refresh per stale version within that isolate.

### Coordinate one public quote on local workerd

This optional [Worker experiment](./app/coordination/worker.js) uses
one SQLite-backed Durable Object per release and public URL. Only the
anonymous quote passes the object boundary. The Worker sends the fixed
public URL and the incoming request signal through the object's `fetch`
method. This lets the object remove a disconnected reader even before
response headers arrive. Concurrent readers share one render. Each gets
a separate response and the object saves the completed bytes. The direct
Wrangler build loads Lit's server DOM shim before rendering. Without it
the second quote can fall back to a retry link even on HTTP 200. The
default Nitro route has no object binding.

In the disposable app directory run `npm run build`. Use Node 24, an
empty local state directory and the same directory across restarts.
Keep the loopback origin and port as shown. No cloud account is needed.

```sh
state=$(mktemp -d)
run_quote_worker() {
  npx --yes wrangler@4.168.0 dev --local --config coordination/wrangler.json \
    --ip 127.0.0.1 --port 41927 --persist-to "$state" \
    --var "RELEASE_ID:$1" --var "TEST_TIME:$2"
}
run_quote_worker price10 1000
```

In a second terminal in the app directory, run the first check below.
Stop Wrangler after each row and start the next command in the first
terminal. The clock values are milliseconds for this local replay.
The render counter resets on each process start.

| Worker command | Check in the second terminal | Expected result |
| --- | --- | --- |
| `run_quote_worker price10 1000` | `node coordination/check.js cold` | One render, first reader cancels, eleven finish including a late join |
| `run_quote_worker price10 2000` | `node coordination/check.js restart` | Zero renders, the classic script and both modules available, private requests bypass |
| `run_quote_worker price10 62000` | `node coordination/check.js stale` | Twelve stale hits and one refresh |
| `run_quote_worker price10 63000` | `node coordination/check.js restart` | The refreshed version survived restart |

To check rollback, change the unit price in the disposable `price.js`
to 17, rebuild and repeat the first two rows with `price17`, times
64000 and 65000, and `34` after the check mode. Restore the price to
10, rebuild and check `price10` at 66000 with `restart`. Never reuse an
ID for changed output. The test clock and response counters are local
diagnostics. This trial does not measure remote object latency or
guarantee that a disconnected browser stops work behind a proxy.

### Check disconnects on a direct workerd socket

Stop Wrangler. From the built disposable app, run this separate loopback
test with fresh SQLite state. The [direct config](./app/coordination/direct.capnp)
targets workerd 2026-11-23 bundled with Wrangler 4.168.0. This check uses
the quote handler only and does not serve the static assets.

```sh
direct=$(mktemp -d)
mkdir "$direct/state"
cp coordination/direct.capnp "$direct/"
npx --yes --package wrangler@4.168.0 esbuild coordination/worker.js --bundle --platform=node --format=esm --external:'cloudflare:*' --outfile="$direct/worker.js"
cd "$direct"
npx --yes --package wrangler@4.168.0 workerd serve direct.capnp
```

From the app directory in a second terminal, run
`node coordination/check.js disconnect`. The client resets the only TCP
connection after receiving the first script. After the supplier delay,
the next request must start render two. Reset another connection while
that second render has a reader. The surviving reader must finish and the
next hit must return identical HTML without starting a third render.
Stop workerd and use a fresh directory for each run.

On the direct socket, resetting the last connection during a delayed first
quote also stopped the supplier. A second connected reader kept it running.
Cancelling a Node Fetch reader or aborting that fetch after the prefix still
allowed publication. The local Wrangler proxy kept its upstream request
alive on TCP reset, both before and after headers. Check each delivery
path separately before relying on cancellation to limit work.

### Persist the public quote on Node

Run `node --test check-storage.js` on Node 24 to exercise two connections
to a temporary database. To retain snapshots across local processes, pass
a host-owned database and a unique, immutable release ID to the example.

```js
import { DatabaseSync } from 'node:sqlite';
import serve from './entry.js';
import { publicQuote } from './quote-snapshot.js';
import { sqliteQuote } from './sqlite-quote.js';

const db = new DatabaseSync('quotes.db', { timeout: 50 });
const cache = publicQuote(serve, 'http://localhost:3000', {
  shareStreams: true,
  storage: sqliteQuote(db, process.env.RELEASE_ID),
});
```

Open the connection once during startup and close it after the last
request and background refresh. Keep the database outside the public
asset directory. Use the same ID across restarts of the same release.
The public URL and release ID select a row. Each successful replacement
or explicit `cache.invalidate()` advances its revision. A late writer
can finish streaming to its reader but cannot replace a newer revision.
Keep the row through invalidation. Deleting and recreating it can reuse
a revision while an older writer is still active.

A restarting process can reuse an existing row under another connection's
`BEGIN IMMEDIATE` lock when both tables already exist. Creating a table or
opening a new build or URL still needs a write. Startup and purge errors
reach the caller. A request-time read failure
falls back to ordinary SSR. A failed write leaves the response readable
and the prior version intact. Both report through `onError`, which
defaults to `console.error`. A future timestamp forces regeneration.
Each eligible request checks the revision synchronously. The 50 ms
SQLite busy timeout is a local example setting. Lock waits block the
Node event loop, so measure contention before choosing a timeout.

For stale hits, processes sharing the database coordinate one background
refresh per build, URL and revision. The separate `quote_refresh` table
leaves existing snapshot rows intact. A conditional write claims the
refresh for 30 seconds. Readers keep receiving the prior HTML while
the supplier runs, without an open write transaction. Failure releases
the claim. If the process exits or release fails, the next stale request
can take over once the lease expires. The same process can also replace
a stalled refresh on the next eligible request. It drops the background
reader and lets joined readers finish within the render deadline. The old owner cannot
publish or clear a replacement's claim. Purging advances the revision immediately.
Use a shared clock across processes and choose a lease longer than the
normal render time. A slow render can overlap its replacement.

Cold misses and requests past the five-minute limit do not wait for a
different process to finish rendering. Each process can start streaming
its own response while its local readers share the same supplier. The
first complete publication for a revision wins. The Worker
path does not import the Node storage module.

## Check streaming on a local Worker

In the disposable app directory, stop the production server and run these
commands with Node 24.

```sh
npm run build
node --expose-gc --test check-stream.js
npx --yes nitro@3.0.260610-beta build --preset cloudflare_module
npx --yes wrangler@4.168.0 dev --local --ip 127.0.0.1 --port 41922 --config .output/server/wrangler.json
```

Once Wrangler is ready, run `node check-worker.js` in a second shell in
the same directory. It requests all three quote combinations with gzip,
Brotli and identity accepted. When identity is allowed, the first entry
must arrive while the second supplier is still pending. Three additional
requests check explicit and wildcard exclusions and an explicit override.
The check also covers entry URLs, HEAD, an invalid quantity and gzip on
the ordinary Lit page.

The Worker uses the original `cf.clientAcceptEncoding` when available
because the incoming header can be normalized. Successful `/stream/`
responses vary on `Accept-Encoding`. Sending identity costs extra bytes
and avoids buffering small sections during local compression. When the
client excludes identity, the Worker negotiates compression and the first
quote may have to wait for the second. Check timing again behind any
proxy. The second supplier starts on demand with a zero high water
mark. An intermediary can request the tail before a browser reads it.

## Measuring the installed server

After building, run this in the isolated app directory.

```sh
QUOTE_LOAD_ROUNDS=12 node --expose-gc --test check-stream.js
```

Each round reads 1,000 complete mixed pages and 250 first chunks. It alternates
reader cancellation with aborting a pending read. The output reports completed
pages per second, median time to the first HTML chunk, and post-GC heap,
external memory and RSS in bytes. Compare warmed rounds under the same Node
version. These in-process timings exclude network and proxy buffering.

## Minimal mixed page

After the author build, try these three files in a copy of the installed app.
The server uses a Lit template to render the label and an ordinary link.
The generated Native element takes over the interaction in the browser.
With scripts disabled, follow the link to get the next quantity.

```js
// vite.config.js
import { httpApp } from '@openelement/router/vite/http';

export default { plugins: [httpApp({ server: 'server.js', client: 'client.js' })] };
```

```js
// server.js
import { Hono } from 'hono';
import { toFetchHandler } from '@openelement/router/hono';
import { html, render } from '@lit-labs/ssr';
import { collectResult } from '@lit-labs/ssr/lib/render-result.js';
import client from './client.js?url';

const app = new Hono();
app.get('/', async (c) => {
  const raw = new URL(c.req.url).searchParams.get('n');
  const n = /^[1-9]\d?$/.test(raw) ? Number(raw) : 1;
  const page = html`<html lang="en"><title>Quantity</title><main>
    <h1>Quantity: ${n}</h1>
    ${n < 99 ? html`<order-quantity quantity=${n}><a href=${'?n=' + (n + 1)}>Add one</a></order-quantity>` : ''}
  </main><script type="module" src=${client}></script></html>`;
  return new Response('<!doctype html>' + await collectResult(render(page)), {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
});

export default toFetchHandler(app);
```

Hono is an internal engine in this example. A plain WinterCG handler or any
other `.fetch` framework can replace it without changing the public entry.

```js
// client.js
import Quantity from './quantity.js';

document.addEventListener('quantity-change', ({ detail }) => {
  location.search = '?n=' + detail;
});
customElements.define('order-quantity', Quantity);
```

## Release status

This example is a manual acceptance input: it is **not part of the release gate**.
Run the local build and browser walkthrough against the packed candidate archives.
