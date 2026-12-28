# Order editor

Both editable islands share the same order and pricing modules; change the quantity and submit the native GET form. The default currency comes from context, and the outer island can update it. The paragraph inside each element is projected through a standard slot.

## Test the candidate

Copy this example outside the checkout. Run the [candidate install command](../quote/README.md) in that directory, keeping this example's own package.json and scripts. Use the same installation for both Router and standalone Vite.

```sh
npm run typecheck
npm run dev
# Stop the dev server before building.
npm run build
npm run start -- --mode=preview --port 4200
# In another terminal, after installing Playwright browsers:
npx playwright install chromium firefox webkit
npm run test:browser
```

`pricing.js` is an ordinary JSDoc-checked calculation module; `order.ts` holds the typed order. `order-jsx.jsx` and `order-tsx.tsx` are paired compiled islands. The TSX route at `/` and JSDoc-typed JSX route at `/javascript` render the same order on the server; the router discovers and registers islands. The sidecar declares their properties and delivery. `order-scope.tsx` provides context and its slot projects the two children. The server and client start with CNY; the browser test changes the provider to EUR, verifies the retained text node, removes and reconnects an island, and submits the form.

The optional `npm run standalone:build` / `npm run standalone:preview` demonstrates Element's explicit Vite site mapping through `@openelement/element/vite` and `customElements.define` in `register.js`; it is a client-mounted path, without the router's SSR and claim. To run browser checks against the dev server, pass its URL to `npm run test:browser -- http://localhost:5173/`.

## Release status

This example is a manual acceptance input: it is **not part of the release gate**.
No workspace task builds it. Follow the commands above against a
packed candidate install when changing it; `test-browser.js` drives Chromium,
Firefox and WebKit. The gate status of every example is listed in
[`../README.md`](../README.md).
