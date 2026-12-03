# Quote acceptance example

Two routes use the same server-owned price: `/` renders a read-only quote without client scripts; `/edit` renders the terms as HTML and adds a native form island. The form selects a quantity and POSTs to the server, which validates it and calculates the result. The form also submits with JavaScript disabled.

`app/quote.ts` contains the ordinary calculation and signal/computed factory. Its `initialTotal` is a snapshot; `total` follows the quantity. `Terms` is a default-imported server component receiving a props spread. Both route components use an early return and a local total.

This is an acceptance input for the development candidate, not an Alpha18-compatible example: the current released compiler rejects its server component composition. Candidate `d61419bd` also refuses the default-imported server child and server-side props spread; the unmodified input is kept here for regression verification. In a temporary named-import/explicit-props control, production works but dev currently fails to propagate the factory signal update. Install the six matching candidate tarballs in a fresh copy of this directory, then run:

```sh
npm run typecheck
npm run build
OPEN_ELEMENT_PORT=4210 npm run start
# another terminal; install Playwright browsers first
npm run test:browser
npm run dev -- --port 4211
npm run test:browser -- http://localhost:4211 --dev
```

The browser test checks the built client assets omit the terms, records the server nodes before the client entry loads, checks claim identity and signal updates, and submits with and without JavaScript. The dev flag permits Vite's development client on the otherwise static route; the zero-script assertion applies to production.
