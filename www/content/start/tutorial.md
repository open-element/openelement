---
title: 'Tutorial'
lede: 'Build a complete quote app — static route, dynamic loader, native form, Form enhancement and an interactive island — in one project.'
---

This tutorial builds a small quote application step by step. `/` renders a read-only quote at build time and includes an interactive estimator island. `/edit` reads the submitted total on each request, accepts a quantity through a native form, and upgrades the same form with `<Form>` progressive enhancement. At every step the page works with JavaScript disabled; production verification runs against `npm run build && npm start`.

Start from the starter project (`npm create @openelement my-app`), then edit or add the files below.

## Share the calculation and a server component

Start with an ordinary calculation module that pages and tests can share:

```ts
// app/quote.ts
export const unitPrice = 25;
export function calculate(price: number, quantity: number): number {
  return price * quantity;
}
```

Next, write a component that only runs on the server. It has no `openElement` sidecar, no signal and no event handler, so it compiles to plain HTML and sends no component code to the browser:

```tsx
// app/components/terms.tsx
export default function Terms(props: { product: string }) {
  return <section><h2>Delivery terms</h2><p>{props.product} ships within five business days.</p></section>;
}
```

Import it normally and render it like a local function; a server component has no tag name and cannot carry browser events.

## Step 1: a static route with a loader

Replace `app/routes/index.tsx`. The page default-exports a function, `loader` returns the data the page needs, and `PageProps<typeof loader>` infers `data` from that loader:

```tsx
// app/routes/index.tsx
import type { PageProps } from '@openelement/router';
import Terms from '../components/terms.tsx';
import { calculate, unitPrice } from '../quote.ts';

export const head = { title: 'Read-only quote' };

export function loader() {
  return { product: 'Notebook', price: unitPrice, quantity: 1 };
}

export default function QuotePage({ data }: PageProps<typeof loader>) {
  const total = calculate(data.price, data.quantity);
  return (
    <main>
      <h1>Read-only quote</h1>
      <p>{data.product}: {data.price} each, quantity {data.quantity}</p>
      <p>Total: {total}</p>
      <Terms {...data} />
      <p><a href="/edit">Edit this quote</a></p>
    </main>
  );
}
```

This route does not export `render`, so it is static by default: the build runs `loader` once and writes the HTML to `dist-public/`. A request for `/` does not recompute the quote and loads no page script. The numbers and terms are in the HTML, so disabling JavaScript and reloading leaves the page complete. A loader can also read request information from its context (`LoaderContext`); this page does not need any, so it takes no parameter, while the edit page below does.

## Step 2: a dynamic route with a native form and action

Create `app/routes/edit.tsx`. It handles each POST submission and reads the result from the query string after a redirect, so it exports `render = 'dynamic'`. The form is a plain native `<form method="post">`:

```tsx
// app/routes/edit.tsx
import { fail, redirect } from '@openelement/router';
import type { ActionContext, LoaderContext, PageProps } from '@openelement/router';
import Terms from '../components/terms.tsx';
import { calculate, unitPrice } from '../quote.ts';

export const render = 'dynamic';
export const head = { title: 'Edit quote' };

export function loader({ searchParams }: LoaderContext) {
  const result = searchParams.get('total') ?? '';
  return { product: 'Notebook', price: unitPrice, result };
}

export function action({ formData }: ActionContext) {
  const raw = String(formData.get('quantity') ?? '');
  const quantity = Number(raw);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 3) {
    return fail(422, { error: 'Quantity must be a whole number from 1 to 3', quantity: raw });
  }
  return redirect(`/edit?total=${calculate(unitPrice, quantity)}`, 303);
}

export default function EditQuote({ data, actionData }: PageProps<typeof loader, typeof action>) {
  const error = actionData?.error;
  return (
    <main>
      <h1>Edit quote</h1>
      <p>{data.product}: {data.price} each; server result: {data.result || 'not calculated yet'}</p>
      <Terms {...data} />
      <form method="post">
        <label>
          Quantity (1 to 3)
          <input
            name="quantity"
            inputMode="numeric"
            value={actionData?.quantity ?? '1'}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? 'quantity-error' : undefined}
          />
        </label>
        <p id="quantity-error" role="alert">{error ?? ''}</p>
        <button type="submit">Calculate quote</button>
      </form>
    </main>
  );
}
```

Four pieces have separate jobs:

- `loader` runs on each GET and reads the total that the previous calculation wrote into the query string.
- `action` handles only POST. For an invalid quantity it returns `fail(422, { error, quantity })`; for a valid one it returns `redirect('/edit?total=…', 303)` for post/redirect/get.
- The page receives `PageProps<typeof loader, typeof action>`, so `data` comes from the loader and `actionData` comes from a failed action.
- `value={actionData?.quantity ?? '1'}` writes the submitted value back into the input when the failure re-renders the page, while `aria-invalid`, `aria-describedby` and `role="alert"` expose the validation error to assistive technology.

`fail()` returns an expected failure; it never throws. `redirect()` can be returned or thrown. In a POST action every allowed 3xx status becomes 303 (PRG), so refresh is safe; passing `303` explicitly documents the intent. The target must be a root-relative path starting with a single `/` or an absolute `http`/`https` URL; control characters, protocol-relative targets such as `//host` and other schemes are rejected.

### Submit without JavaScript

Disable JavaScript, reload `/edit`, enter a quantity and submit. The browser sends a real form POST. The server answers with either the 422 page (with the error and the submitted value) or the 303 redirect to `/edit?total=50`. No script is involved, and the resulting page is complete HTML.

## Step 3: enhance the same form with Form

Now replace the native `<form>` with `Form` from `@openelement/router`. The server action stays exactly the same. The route imports `Form` alongside `fail` and `redirect`:

```tsx
import { Form, fail, redirect } from '@openelement/router';
import type { ActionContext, LoaderContext, PageProps } from '@openelement/router';
import Terms from '../components/terms.tsx';
import { calculate, unitPrice } from '../quote.ts';

export const render = 'dynamic';
export const head = { title: 'Edit quote' };

export function loader({ searchParams }: LoaderContext) {
  const result = searchParams.get('total') ?? '';
  return { product: 'Notebook', price: unitPrice, result };
}

export function action({ formData }: ActionContext) {
  const raw = String(formData.get('quantity') ?? '');
  const quantity = Number(raw);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 3) {
    return fail(422, { error: 'Quantity must be a whole number from 1 to 3', quantity: raw });
  }
  return redirect(`/edit?total=${calculate(unitPrice, quantity)}`, 303);
}

export default function EditQuote({ data, actionData }: PageProps<typeof loader, typeof action>) {
  const error = actionData?.error;
  return (
    <main>
      <h1>Edit quote</h1>
      <p>{data.product}: {data.price} each; server result: {data.result || 'not calculated yet'}</p>
      <Terms {...data} />
      <Form method="post">
        <label>
          Quantity (1 to 3)
          <input
            name="quantity"
            inputMode="numeric"
            value={actionData?.quantity ?? '1'}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? 'quantity-error' : undefined}
          />
        </label>
        <p id="quantity-error" role="alert">{error ?? ''}</p>
        <button type="submit">Calculate quote</button>
      </Form>
    </main>
  );
}
```

`Form` is compiled by the build plugin into a native `<form>` with `method="post"` by default and an enhancement marker (`data-open-enhance`, unless you set `enhance={false}`). Its props are `method`, `action`, `enctype`, `enhance`, `class` and `children`; calling an uncompiled `Form` throws `OE_FORM_UNCOMPILED`.

Without scripts, the markup is still a plain form and takes the native path above. With scripts enabled, the enhancement layer intercepts the same-origin POST, sends the same `FormData` (including the submitter's name and value), receives the complete 422 or redirected HTML response, and morphs the page in place while updating the address bar. Both paths reach the same `action`, so validation and redirect logic has one implementation.

## Step 4: add an interactive island with signals and a DSD stylesheet

Now add an interactive island so the reader can try quantities locally before submitting the form. Create `app/components/quote-estimator.css`:

```css
/* app/components/quote-estimator.css */
:host {
  display: block;
  margin-block: 1rem;
}

:host(:not(:defined)) button {
  display: none;
}

.estimator {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
}

.total {
  font-variant-numeric: tabular-nums;
}
```

Create `app/components/quote-estimator.tsx`:

```tsx
// app/components/quote-estimator.tsx
import { computed, signal } from '@openelement/element';

export const openElement = {
  root: 'shadow',
  hydrate: 'idle',
  styles: ['./quote-estimator.css'],
  properties: { price: { default: 25 } },
};

export default function QuoteEstimator(props: { price: number }) {
  const quantity = signal(1);
  const total = computed(() => quantity.value * props.price);

  return (
    <section class="estimator" part="estimator" aria-label="Quote estimator">
      <button
        type="button"
        aria-label="Decrease quantity"
        onClick={() => {
          quantity.value = Math.max(1, quantity.value - 1);
        }}
      >
        -
      </button>
      <output class="total" aria-live="polite">
        {quantity.value} × {props.price} = ${total.value}
      </output>
      <button
        type="button"
        aria-label="Increase quantity"
        onClick={() => {
          quantity.value = Math.min(9, quantity.value + 1);
        }}
      >
        +
      </button>
    </section>
  );
}
```

Add the element to the read-only page in `app/routes/index.tsx`:

```tsx
// app/routes/index.tsx
import type { PageProps } from '@openelement/router';
import Terms from '../components/terms.tsx';
import { calculate, unitPrice } from '../quote.ts';

export const head = { title: 'Read-only quote' };

export function loader() {
  return { product: 'Notebook', price: unitPrice, quantity: 1 };
}

export default function QuotePage({ data }: PageProps<typeof loader>) {
  const total = calculate(data.price, data.quantity);
  return (
    <main>
      <h1>Read-only quote</h1>
      <p>{data.product}: {data.price} each, quantity {data.quantity}</p>
      <p>Total: {total}</p>
      <Terms {...data} />
      <quote-estimator price={data.price}></quote-estimator>
      <p><a href="/edit">Edit this quote</a></p>
    </main>
  );
}
```

How the island works:

- The filename `quote-estimator.tsx` derives `<quote-estimator>`, so the page uses the tag without importing or registering it. Primitive TypeScript props (`string`, `number`, `boolean`) are inferred automatically as reactive kebab-case attributes, so `props: { price: number }` already exposes `price`; `properties.price` only overrides its default to `25`. Keep `openElement.properties` for default overrides, `reflect: true`, `attribute: false`, custom attribute names or non-primitive props. The page passes `price={data.price}`.
- `signal(1)` stores the selected quantity. `computed(() => quantity.value * props.price)` derives the total. Template reads compile to individual update points, so a button click updates the output instead of rebuilding the component.
- `styles: ['./quote-estimator.css']` is resolved relative to the module. Because `root: 'shadow'` uses server rendering and Declarative Shadow DOM by default, the server emits the CSS and initial markup inside `<template shadowrootmode="open">` without needing `ssr: true` or `dsd: true`. The browser paints the initial `1 × 25 = $25` before the island script loads; `hydrate: 'idle'` waits for browser idle time, then claims the existing DOM and enables the buttons.
- With JavaScript disabled, the initial output and styles remain readable but the buttons are hidden by `:host(:not(:defined))`.

## Step 5: verify with JavaScript disabled and in production

Check these paths on the development server:

1. Open `/` with JavaScript disabled; confirm the quote numbers, terms, link and the estimator's initial output are all in the HTML and styled.
2. Keep JavaScript disabled, open `/edit`, submit `2`, and confirm the browser follows the 303 redirect to `/edit?total=50` with `50` in the result.
3. Submit `0` or `4`; confirm the page returns 422, keeps the value you entered, and renders the error message.
4. Enable JavaScript and repeat the `/edit` submissions; confirm `<Form>` updates the page and address bar in place, and that the error appears with the input marked invalid.
5. On `/`, enable JavaScript and click the estimator buttons; confirm the total updates and the server-rendered content was not replaced by a blank render.

Then verify the production build. POST needs the request-time entry, so `dist-public/` alone is not enough:

```sh
npm run typecheck
npm run build
npm start
```

Repeat steps 1–5 against the `npm start` URL. `npm run build` writes `dist-public/` (static HTML, assets and prerendered pages) and `dist/server/index.js` (request-time loader/action handler). Deploy both with `npm start` or your own WinterCG host; uploading only `dist-public/` to a static host cannot process `/edit` form posts.

## Next steps

- Read [Forms](/guides/forms/) for named actions, multiple submit buttons, uploads, accessible error markup and CSRF.
- Read [Routing](/core/routing/) for `head` functions, layouts, API routes, middleware and error boundaries.
- Read [Components](/core/components/) for the full sidecar table, lifecycle hooks, context and slots.
- Read [Styling and DSD](/guides/styling/) for document styles, shadow styles, first-paint delivery and dark mode.
- When you are ready to ship, follow [Deployment and runtimes](/guides/deployment/).
