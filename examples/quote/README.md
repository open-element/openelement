# Quote acceptance example

Two routes use the same server-owned price: `/` renders a read-only quote without client scripts; `/edit` renders the terms as HTML and adds a native form island. The form selects a quantity and POSTs to the server, which validates it and calculates the result. The form also submits with JavaScript disabled.

`app/quote.ts` contains the ordinary calculation and signal/computed factory. Its `initialTotal` is a snapshot; `total` follows the quantity. `Terms` is a default-imported server component receiving a props spread. Both route components use an early return and a local total.

This is an acceptance input for the local development candidate, not an Alpha18-compatible example. The candidate supports the default-imported server child and its props spread. The unmodified sample has been exercised in production and development with Chromium, Firefox and WebKit; repeat those checks with your own candidate tarballs.

From the checkout root, create the six candidate tarballs using the repository's release task:

```sh
vp run --no-cache --fail-if-no-match --filter @openelement/tools-release pack
```

Copy this example to an empty directory outside the checkout. Set `QUOTE_REPO` to the absolute path of the checkout that produced the packs; then run the following from that copy. The paths refer to the current Alpha19 source version; use the actual pack output names if the version changes. Passing all six together ensures the consumer resolves the matching candidate, rather than a same-version registry package.

```sh
QUOTE_REPO=/absolute/path/to/openelement
npm install --no-save --package-lock=false \
  "$QUOTE_REPO/packages/protocol/openelement-protocol-1.0.0-alpha.19.tgz" \
  "$QUOTE_REPO/packages/element/openelement-element-1.0.0-alpha.19.tgz" \
  "$QUOTE_REPO/packages/compiler/openelement-compiler-1.0.0-alpha.19.tgz" \
  "$QUOTE_REPO/packages/router/openelement-router-1.0.0-alpha.19.tgz" \
  "$QUOTE_REPO/packages/ui/openelement-ui-1.0.0-alpha.19.tgz" \
  "$QUOTE_REPO/packages/create/openelement-create-1.0.0-alpha.19.tgz"
npm run typecheck
npm run build
OPEN_ELEMENT_PORT=4210 npm run start
# another terminal; install Playwright browsers first
npx playwright install chromium firefox webkit
npm run test:browser
npm run dev -- --host 127.0.0.1 --port 4211
# in another terminal
npm run test:browser -- http://127.0.0.1:4211 --dev
```

To run in the checkout itself, use `cd examples/quote` and set `QUOTE_REPO` to the checkout root before the same install command. An ordinary Alpha18 registry install does not supply the necessary candidate changes.

The browser test checks the built client assets omit the terms, records the server nodes before the client entry loads, checks claim identity and signal updates, and submits with and without JavaScript. The dev flag permits Vite's development client on the otherwise static route; the zero-script assertion applies to production.

## Release status

This example is a manual acceptance input: it is **not part of the release gate**.
It is exercised by hand against candidate tarballs as described above. The six
candidate tarball names carry the current source version and are checked by
`tools/repo/check-examples.ts` (`vp run check`), so a version bump must update
them in the same commit. The gate status of every example is listed in
[`../README.md`](../README.md).
