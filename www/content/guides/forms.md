---
title: 'Forms'
lede: 'Start with a form that submits natively, then enhance it with Form: actions, fail, redirect and the same validation without JavaScript.'
---

## HTML-first form lifecycle

An OpenElement form follows the browser's native submission cycle, and the server adds validation and PRG on top:

1. A GET request renders complete HTML containing a `<form method="post">` and its named controls. The same page can be read and submitted with JavaScript disabled.
2. The browser sends a native POST with the entered control values as `formData` (application/x-www-form-urlencoded, multipart/form-data or text/plain, according to the form's `enctype`).
3. The route's `action` validates `formData`. On invalid input it returns `fail(422, data)` and the page re-renders with status 422, an error message and the submitted values echoed back. On success it returns `redirect(location, 303)` so the browser follows a GET to the result page (post/redirect/get).
4. The GET loader renders the resulting state, and refreshing the page repeats the safe GET instead of resubmitting the write. Errors thrown by the action reach the nearest `_error.tsx` and become a 500.

### Zero-JavaScript native forms

A page exports `action` to handle POST. With no client-side enhancement, the markup is a plain native `<form method="post">`:

```tsx
// app/routes/guestbook.tsx
import { fail, redirect } from '@openelement/router';
import type { ActionContext, LoaderContext, PageProps } from '@openelement/router';

export const render = 'dynamic';
export const head = { title: 'Guestbook' };

export function loader({ searchParams }: LoaderContext) {
  return { posted: searchParams.get('posted') ?? '' };
}

export function action({ formData }: ActionContext) {
  const note = String(formData.get('note') ?? '').trim();
  if (!note) return fail(422, { error: 'Write a note first', note });
  return redirect(`/guestbook?posted=${encodeURIComponent(note)}`, 303);
}

export default function Guestbook({ data, actionData }: PageProps<typeof loader, typeof action>) {
  const error = actionData?.error;
  return (
    <main>
      <h1>Guestbook</h1>
      <p>{data.posted ? `Saved: ${data.posted}` : ''}</p>
      <form method="post">
        <label>
          Note
          <textarea
            name="note"
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? 'note-error' : undefined}
          >
            {actionData?.note ?? ''}
          </textarea>
        </label>
        <p id="note-error" role="alert">{error ?? ''}</p>
        <button type="submit">Submit</button>
      </form>
    </main>
  );
}
```

Controls that should reach the action need a `name`; a submit button's own `name`/`value` is included when that button submits (for example a named `intent` button). Because these controls post directly, the browser handles multipart encoding, constraint validation and history on its own.

## Progressive enhancement with Form

`Form` is a compile-time transform imported from `@openelement/router`. It renders a native `<form>` with `method="post"` by default and an enhancement marker (`data-open-enhance`), so the same markup works before and after scripts load:

```tsx
// app/routes/guestbook.tsx
import { Form, fail, redirect } from '@openelement/router';
import type { ActionContext, LoaderContext, PageProps } from '@openelement/router';

export const render = 'dynamic';
export const head = { title: 'Guestbook' };

export function loader({ searchParams }: LoaderContext) {
  return { posted: searchParams.get('posted') ?? '' };
}

export function action({ formData }: ActionContext) {
  const note = String(formData.get('note') ?? '').trim();
  if (!note) return fail(422, { error: 'Write a note first', note });
  return redirect(`/guestbook?posted=${encodeURIComponent(note)}`, 303);
}

export default function Guestbook({ data, actionData }: PageProps<typeof loader, typeof action>) {
  const error = actionData?.error;
  return (
    <main>
      <h1>Guestbook</h1>
      <p>{data.posted ? `Saved: ${data.posted}` : ''}</p>
      <Form method="post">
        <label>
          Note
          <textarea
            name="note"
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? 'note-error' : undefined}
          >
            {actionData?.note ?? ''}
          </textarea>
        </label>
        <p id="note-error" role="alert">{error ?? ''}</p>
        <button type="submit">Submit</button>
      </Form>
    </main>
  );
}
```

`FormProps` has six fields:

| Prop | Type | Meaning |
| --- | --- | --- |
| `method` | `'get' \| 'post'` | Submission method. Defaults to `post` when omitted. |
| `action` | `string` | Form action URL or named-action selector such as `?/save`. |
| `enctype` | `string` | Encoding type, for example `multipart/form-data`. |
| `enhance` | `boolean` | Defaults to enabled. `enhance={false}` omits `data-open-enhance`; a truthy expression keeps the marker and a falsy one omits it. |
| `class` | `string` | Class attribute on the native form. |
| `children` | `unknown` | Form controls and markup. |

Anything else belongs on the native controls. Calling `Form` at runtime without compiling the route throws [`OE_FORM_UNCOMPILED`](/errors/#OE_FORM_UNCOMPILED); the build plugin must process the route module.

When scripts are available, the enhancement layer intercepts eligible submissions:

- It only intercepts a same-origin form whose effective submission tuple is a POST with an empty or `_self` target and an `application/x-www-form-urlencoded` or `multipart/form-data` body. Cross-origin actions, `target="_blank"`, named targets, non-POST methods and `text/plain` stay native; submitter overrides such as `formaction`, `formmethod`, `formenctype`, `formtarget` and `formnovalidate` win over the form attributes just like the browser's algorithm.
- It sends the same `FormData` (including the submitter's name and value) with the `x-openelement-action: enhance` header, receives the full HTML response and morphs the live document in place, updating the address bar. Both 200 and 422 HTML responses are morphed.
- It scans forms inside open shadow roots as well as light DOM forms (`submit` is not composed in every engine, so shadow roots are observed directly).
- A 422 response dispatches a cancelable `open:action-failure` event before morphing; a network failure dispatches a cancelable `open:action-error` event before the fallback reload. When the layer is ready it dispatches `open:enhance-ready`.
- A second submission of the same form while one is in flight is ignored. Responses that are not 200/422 HTML, or that redirect cross-origin, navigate normally.

The wire body matches the native path: if the form's effective enctype is `multipart/form-data`, `FormData` is passed to `fetch` untouched; urlencoded bodies preserve newline normalization and entry order. Both paths reach the same `action`, so never write validation that only works in one path.

## Validation with fail() and accessible errors

Client attributes such as `required` and `min` are convenience only; the server must validate again. Return `fail(422, data)` with an object carrying the error message and the raw submitted values. Because the same page component re-renders with `status` 422 and `actionData`, echo values explicitly:

- `value={actionData?.note ?? ''}` on `<input>` controls.
- `{actionData?.note ?? ''}` as the children of `<textarea>`.
- Use the same submitted value for `<select>` options and checkbox/radio checked state (for example `checked={actionData?.subscribe === 'on'}`), since the browser resets controls to defaults on a fresh response.

Make the error accessible rather than only visible:

```tsx
const error = actionData?.error;

<label>
  Note
  <input
    name="note"
    value={actionData?.note ?? ''}
    aria-invalid={error ? 'true' : undefined}
    aria-describedby={error ? 'note-error' : undefined}
  />
</label>
<p id="note-error" role="alert" aria-live="polite">{error ?? ''}</p>
```

- Keep every control associated with a `<label>` (wrapping or `htmlFor`/`id`).
- Set `aria-invalid="true"` on invalid fields and point `aria-describedby` at the error element's id.
- Render the error text in an element that exists in the DOM (for example an empty `<p id="note-error" role="alert">` populated on failure) so the message is announced when the page re-renders. `role="alert"` implies a live region; `aria-live="polite"` is an alternative when errors appear while typing or after an enhanced swap.
- `fail(status, data)` requires a 4xx status; anything outside `400`–`499` throws `INVALID_FAIL_STATUS`. `PageProps<typeof loader, typeof action>` infers `actionData` from the action's failure payload, so no cast is needed. For wider shapes, declare a dedicated data interface and use `satisfies` at the `fail()` call.

## PRG with redirect(location, 303)

A successful POST must not leave the browser on a repostable response. Return (or throw) `redirect` with a target URL:

```ts
return redirect(`/guestbook?posted=${encodeURIComponent(note)}`, 303);
```

In a POST action every allowed 3xx status (`301`, `302`, `303`, `307`, `308`) becomes `303` (post/redirect/get); passing `303` explicitly documents intent. The target must be a root-relative path starting with a single `/` (not `//host` or `/\host`) or an absolute `http`/`https` URL; control characters and other schemes such as `javascript:` or `data:` are rejected. When the target comes from user input, validate it against your own allowlist to avoid an open redirect.

If an action returns plain data instead of `fail()` or `redirect()`, the framework treats it as success and answers `303` to the current pathname with the `?/name` marker removed (other query parameters preserved); the returned data itself is not rendered. Use an explicit `redirect()` when the result should live at another URL or query string. To set cookies or other headers on the response, write them to the action context's `responseHeaders` channel.

## Named actions and multiple buttons

An `actions` object exposes several actions on one page. A form's `action="?/name"` or a submit button's `formaction="?/name"` selects the matching function; a bare POST with no `?/name` selects `action` or `actions.default`:

```tsx
// app/routes/guestbook.tsx
import { Form, fail, redirect } from '@openelement/router';
import type { ActionContext, LoaderContext, PageProps } from '@openelement/router';

export const render = 'dynamic';
export const head = { title: 'Guestbook' };

export function loader({ searchParams }: LoaderContext) {
  return { posted: searchParams.get('posted') ?? '' };
}

export const actions = {
  save({ formData }: ActionContext) {
    const note = String(formData.get('note') ?? '').trim();
    if (!note) return fail(422, { error: 'Write a note first', note });
    return redirect(`/guestbook?posted=${encodeURIComponent(note)}`, 303);
  },
  clear() {
    return redirect('/guestbook', 303);
  },
};

export default function Guestbook({
  data,
  actionData,
}: PageProps<typeof loader, typeof actions>) {
  const error =
    actionData && typeof actionData === 'object' && 'error' in actionData
      ? String(actionData.error)
      : undefined;
  const note =
    actionData && typeof actionData === 'object' && 'note' in actionData
      ? String(actionData.note)
      : '';
  return (
    <main>
      <p>{data.posted ? `Saved: ${data.posted}` : ''}</p>
      <Form method="post" action="?/save">
        <label>
          Note
          <input
            name="note"
            value={note}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? 'note-error' : undefined}
          />
        </label>
        <p id="note-error" role="alert">{error ?? ''}</p>
        <button type="submit">Submit</button>
        <button type="submit" formaction="?/clear">Clear</button>
      </Form>
    </main>
  );
}
```

- `action` and `actions` cannot both be exported ([`OE-ROUTE-002`](/errors/#OE-ROUTE-002)).
- The `?/name` selector is read from the first search parameter key beginning with `/`; the parameter's value is ignored, so ordinary query parameters may come before it. When a successful action falls back to the current-URL PRG target (a plain success return instead of an explicit `redirect()`), the `?/name` marker is stripped while other query parameters stay; an explicit `redirect()` uses its own target unchanged. An unknown named action answers 404 (JSON `application/problem+json` on the fetch channel, a status page on the native channel).
- A literal `<Form action="?/save">` is checked at build time: if `actions` does not declare `save`, the build fails with [`OE-ROUTE-004`](/errors/#OE-ROUTE-004). Dynamically built `?/name` selectors are checked at request time.
- `PageProps<typeof loader, typeof actions>` infers `actionData` as a union of the failure payload types returned by the named actions, which is why the example narrows it before reading `error` and `note`.

## Multipart uploads

Set `enctype="multipart/form-data"` when the form contains a file input:

```tsx
<Form method="post" enctype="multipart/form-data">
  <label>
    Attachment
    <input type="file" name="attachment" accept="application/pdf" />
  </label>
  <button type="submit">Upload</button>
</Form>
```

The action receives the file as a `File` on `formData`:

```ts
export async function action({ formData }: ActionContext) {
  const attachment = formData.get('attachment');
  if (!(attachment instanceof File) || attachment.size === 0) {
    return fail(422, { error: 'Choose a file' });
  }
  if (attachment.size > 2 * 1024 * 1024) {
    return fail(422, { error: 'File must be 2 MiB or smaller' });
  }
  const bytes = new Uint8Array(await attachment.arrayBuffer());
  // Store or inspect bytes. Never trust the client-provided name or type.
  return redirect(`/uploads?saved=${bytes.byteLength}`, 303);
}
```

- Native and enhanced submissions both preserve multipart encoding. On the enhanced path `FormData` is sent untouched so `fetch` sets the multipart boundary; do not set `Content-Type` manually.
- Page action POST bodies are limited to 10 MiB. An oversized body receives `413` (`Payload Too Large`): plain text on the native form channel and `application/problem+json` on the JSON/fetch channel. Larger uploads belong in an API route with explicit limits and streaming/validation, not in a page action.
- Validate file type and size on the server, choose your own storage key, and handle partial writes. CSRF applies to multipart uploads exactly as to other action writes.

## Form-associated custom elements

A compiled component becomes a form-associated custom element when it calls `useFormInternals()`:

```tsx
// app/components/quantity-stepper.tsx
import { signal, useFormInternals } from '@openelement/element';

export default function QuantityStepper() {
  const internals = useFormInternals();
  const quantity = signal(1);
  const update = (next: number) => {
    quantity.value = next;
    internals.setFormValue(String(next));
    if (next < 1) internals.setValidity({ rangeUnderflow: true }, 'Choose 1 or more');
    else internals.setValidity({});
  };

  return (
    <template shadowrootmode="open">
      <button type="button" aria-label="Decrease quantity" onClick={() => update(quantity.value - 1)}>−</button>
      <output aria-live="polite">{quantity.value}</output>
      <button type="button" aria-label="Increase quantity" onClick={() => update(quantity.value + 1)}>+</button>
    </template>
  );
}
```

`const internals = useFormInternals()` returns the platform `ElementInternals` and automatically emits `static formAssociated = true` on the generated Custom Element; no wrapper declaration is needed. Call `internals.setFormValue(...)` to participate in form submission and `internals.setValidity(...)` to expose constraint validation. Because an `ElementInternals` control cannot associate with a form before its script loads, keep the `<form>` and its native inputs in the Light DOM whenever submission must work without JavaScript; see [Components](/core/components/) and [Styling and DSD](/guides/styling/). `<Form>` enhancement scans open shadow roots, so a `<Form>` inside an open shadow component is enhanced while native submission remains the fallback.

## Static hosting and CSRF

GET can be generated statically, but POST always needs a server. A page with an action still emits static HTML at build time, and the build also emits `dist/server/index.js`; deploy that server entry with your request-time host. Uploading only `dist-public/` to a static host cannot process submissions. If the form needs state across pages, use a request-time page (`render = 'dynamic'`) or a loader that reads cookies.

CSRF needs no hidden field. Router checks every non-GET/HEAD/OPTIONS page action for a same-origin request: it validates `Origin`, falls back to `Sec-Fetch-Site` and `Referer` when `Origin` is missing, and answers 403 when none proves same-origin. Browser forms (native and enhanced) send the headers the check expects. Scripted clients such as `curl` or server-to-server tests must send a same-origin `Origin` header or `Sec-Fetch-Site: same-origin`, or use a route exemption. For a trusted cross-origin partner, set `openElement({ csrf: { allowedOrigins: ['https://partner.example'] } })`; malformed entries fail with [`OE_CSRF_INVALID_ALLOWED_ORIGIN`](/errors/#OE_CSRF_INVALID_ALLOWED_ORIGIN). `csrf: false` and `OPEN_ELEMENT_DISABLE_CSRF=1` are explicit opt-outs for writes; use them only when the application verifies credentials on every write entry itself. Framework options have one home: the single `openElement({ ... })` call in `vite.config.ts`. See [Security](/guides/security/) for proxy, origin and exemption details.

## Test the form

Cover at least four paths in a browser, plus one production run:

1. With JavaScript off, submit invalid data and confirm status 422, a visible error associated with the field, and the preserved submitted value.
2. With JavaScript off, submit valid data and confirm the 303 lands on the result GET page and that refresh does not resubmit.
3. Enable JavaScript and repeat both steps, confirming the URL and content update in place and the error remains announced.
4. Remove `name` or corrupt a value with developer tools and confirm the server still validates it.
5. Run `npm run build && npm start` and repeat once against the production build, because the static preview and the request-time POST path are different. Check `dist/server/index.js` is deployed alongside `dist-public/`.

The [tutorial](/start/tutorial/) builds this form flow end to end, and [CLI, configuration and testing](/guides/cli-and-config/) shows runnable test patterns for pages, actions and disabled-JavaScript checks. See [Security](/guides/security/) for the origin policy, [Compare](/guides/compare/) and [FAQ](/guides/faq/) for trade-offs and common questions, and [Error codes](/errors/) for every diagnostic.
