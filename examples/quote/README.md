# Quote acceptance example

Two routes use the same server-owned price: `/` renders a read-only quote without client scripts; `/edit` renders the terms as HTML and adds a native form island. The form selects a quantity and POSTs to the server, which validates it and calculates the result. The form also submits with JavaScript disabled.

`app/quote.ts` contains the ordinary calculation and signal/computed factory. Its `initialTotal` is a snapshot; `total` follows the quantity. `Terms` is a default-imported server component receiving a props spread. Both route components use an early return and a local total.

Use the same local candidate for the server and browser.

From the checkout root, create the six candidate tarballs using the repository's release task:

```sh
vp run --no-cache --fail-if-no-match --filter @openelement/tools-release pack
```

Copy this example outside the checkout and run the following from that copy. Set `QUOTE_REPO` to the absolute path of the checkout that produced the packs. Read the source version from its release ledger so stale tarballs from earlier builds cannot enter the install.

```sh
QUOTE_REPO=/absolute/path/to/openelement
candidate=$(node -p "require(process.argv[1]).sourceVersion" "$QUOTE_REPO/docs/release/release-state.json")
npm install --no-save --package-lock=false \
  "$QUOTE_REPO/packages/protocol/openelement-protocol-${candidate}.tgz" \
  "$QUOTE_REPO/packages/element/openelement-element-${candidate}.tgz" \
  "$QUOTE_REPO/packages/compiler/openelement-compiler-${candidate}.tgz" \
  "$QUOTE_REPO/packages/router/openelement-router-${candidate}.tgz" \
  "$QUOTE_REPO/packages/ui/openelement-ui-${candidate}.tgz" \
  "$QUOTE_REPO/packages/create/openelement-create-${candidate}.tgz"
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

The browser test checks the built client assets omit the terms, records the server nodes before the client entry loads, checks claim identity and signal updates, and submits with and without JavaScript. The dev flag permits Vite's development client on the otherwise static route; the zero-script assertion applies to production.

## Release status

The production build and request-time form action are covered by
`packages/router/__tests__/quote-example.test.ts` (linking workspace packages
in a scratch copy). The browser walkthrough (`npm run test:browser`) against
packed candidate archives remains a manual acceptance step.
The repository checks all six archive names against the current source
version. See [example coverage](../README.md) for the other applications.
