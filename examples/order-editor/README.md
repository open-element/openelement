# Order editor

This compatibility example pins the published Alpha19 packages. It uses the Router dev server without importing Hono. Let npm resolve that version’s optional peers. Adding Hono 5 directly conflicts with the published Router. For the Hono 5 candidate, use the [local package instructions](#test-the-candidate).

Both editable islands share the same order and pricing modules; change the quantity and submit the native GET form. The default currency comes from context, and the outer island can update it. The paragraph inside each element is projected through a standard slot.

```sh
npm install --no-package-lock
npm run typecheck
npm run dev
npm run build
npm run start -- --mode=preview --port 4200
# In another terminal, after installing Playwright browsers:
npx playwright install chromium firefox webkit
npm run test:browser
```

`pricing.js` is an ordinary JSDoc-checked calculation module; `order.ts` holds the typed order. `order-jsx.jsx` and `order-tsx.tsx` are paired compiled islands. The TSX route at `/` and JSDoc-typed JSX route at `/javascript` render the same order on the server; the router discovers and registers islands. The sidecar declares their properties and delivery. `order-scope.tsx` provides context and its slot projects the two children. The server and client start with CNY; the browser test changes the provider to EUR, verifies the retained text node, removes and reconnects an island, and submits the form.

The optional `npm run standalone:build` / `npm run standalone:preview` demonstrates the compiler's explicit Vite site mapping and `customElements.define` in `register.js`; it is a client-mounted path, without the router's SSR and claim. To run browser checks against the dev server, pass its URL to `npm run test:browser -- http://localhost:5173/`.

## Test the candidate

Use a second copy outside the checkout for the Router paths. Quote has the same Router scripts and the Hono 5 development dependencies. Set `QUOTE_REPO` to the checkout root and run this in the second copy.

```sh
cp "$QUOTE_REPO/examples/quote/package.json" .
```

Run the [six-archive install command](../quote/README.md) in this copy and continue from `npm run typecheck` above. Keep the original copy for the optional standalone Vite scripts.

## Release status

This example is a manual acceptance input: it is **not part of the release gate**.
No workspace task builds it. Follow the commands above against a
published-package install when changing it; `test:browser.js` drives Chromium,
Firefox and WebKit. The gate status of every example is listed in
[`../README.md`](../README.md).
