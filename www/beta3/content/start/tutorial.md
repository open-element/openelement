---
title: 'Tutorial'
lede: 'Build a read-only quote page and a validated native form in one project to see static rendering, request-time rendering, loaders, actions and progressive enhancement.'
---

This tutorial builds a small quote application. `/` renders a read-only quote at build time; `/edit` reads the submitted total on each request and accepts a quantity through a native form. The form still submits when JavaScript is disabled; when scripts load, `<Form>` enhances the same submission in place.

## Share the calculation and a server component

Start with an ordinary calculation module that the pages and tests can share:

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

## Read-only quote: loader and PageProps

Create `app/routes/index.tsx`. The page default-exports a function, `loader` returns the data the page needs, and `PageProps<typeof loader>` infers `data` from that loader:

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

This route does not export `render`, so it is static by default: the build runs `loader` once and writes the HTML to the output directory. A request for `/` does not recompute the quote and loads no component script. The numbers and terms are in the HTML, so disabling JavaScript and reloading leaves the page complete. A loader can also read request information from its context; this page does not need any, so it takes no parameter, while the edit page below does.

## Edit page: request-time rendering and action

Create `app/routes/edit.tsx`. It handles each submission and reads the result from the query string after a redirect, so it exports `render = 'dynamic'`:

```tsx
// app/routes/edit.tsx
import { Form, fail, redirect, type ActionContext, type LoaderContext, type PageProps } from '@openelement/router';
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
  return redirect(`/edit?total=${calculate(unitPrice, quantity)}`);
}

export default function EditQuote({ data, actionData }: PageProps<typeof loader, typeof action>) {
  return (
    <main>
      <h1>Edit quote</h1>
      <p>{data.product}: {data.price} each; server result: {data.result || 'not calculated yet'}</p>
      <Terms {...data} />
      <Form method="post">
        <label>
          Quantity (1 to 3)
          <input name="quantity" inputMode="numeric" value={actionData?.quantity ?? '1'} />
        </label>
        <p role="alert">{actionData ? actionData.error : ''}</p>
        <button type="submit">Calculate quote</button>
      </Form>
    </main>
  );
}
```

Three pieces have separate jobs:

- `loader` runs on each GET and reads the total that the previous calculation wrote into the query string.
- `action` handles only POST. For an invalid quantity it returns `fail(422, { error, quantity })`; for a valid one it returns `redirect('/edit?total=…')`.
- The page receives `PageProps<typeof loader, typeof action>`, so `data` comes from the loader and `actionData` comes from a failed action.

`Form` is imported from `@openelement/router` and compiled by the build plugin. It outputs a native `<form>` with `method="post"` by default and an enhancement marker. `value={actionData?.quantity ?? '1'}` writes the submitted value back into the input when the failure re-renders the page, and the error appears next to the field.

## The three submission outcomes

| Submission | Server response | What the browser sees |
| --- | --- | --- |
| Quantity is empty, not a number, or outside 1 to 3 | `fail(422, …)` re-renders the page with status 422 | The page shows the error and keeps the submitted value |
| Quantity is valid | `redirect(...)` turns the POST into a 303 | The browser lands on a GET such as `/edit?total=50`; refreshing does not resubmit |
| Open `/edit` or refresh the result URL | `loader` returns 200 | The current result is shown; no action runs |

`redirect()` can be returned or thrown. In a POST action every allowed 3xx status becomes 303 (post/redirect/get), including on a hybrid page whose GET is static, so refresh is safe. The target must be a root-relative path starting with a single `/` or an absolute `http`/`https` URL; control characters, protocol-relative targets such as `//host` and other schemes are rejected.

### Submit without JavaScript

Disable JavaScript, reload `/edit`, enter a quantity and submit. The browser sends a real form POST. The server answers with either a 422 page or the 303 redirect, and the resulting page is complete HTML: no script is involved. With JavaScript enabled, `<Form>` intercepts the submission, sends the same `FormData`, receives the complete HTML response and swaps the updated content in place while updating the address bar. Both paths reach the same `action`, so validation and redirect logic has one implementation.

## Verify and continue

Check these paths on the development server:

1. Open `/` with JavaScript disabled; confirm the quote numbers, terms and link are all in the HTML.
2. Keep JavaScript disabled, submit `2` on `/edit`, and confirm the address becomes `/edit?total=50` with 50 in the result.
3. Submit `0` or `4`; confirm the page returns 422 and keeps the value you entered.
4. Enable JavaScript and repeat steps 2 and 3; confirm the page updates without a full navigation and the error appears beside the form.
5. Run `npm run build && npm start` and repeat in the production preview. POST needs `dist/server/`; uploading only static files cannot process the form.

Continue with [Forms](/guides/forms/) for named actions, multiple submit buttons and CSRF; read [Security](/guides/security/) for redirect targets and trust boundaries; read [Components](/core/components/) to move calculation and feedback into a client island. The repository's [quote example](https://github.com/open-element/openelement/tree/main/examples/quote) shares the quote, terms and loader shape and places the editable form inside a `quote-editor` shadow island; this tutorial instead uses `<Form>`, `fail(422)` and `actionData`. [Order-editor](https://github.com/open-element/openelement/tree/main/examples/order-editor) shows signal state, context and slots interacting with the server.
