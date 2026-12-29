---
title: 'Forms'
lede: 'Start with a form that submits natively, then enhance it with Form: actions, fail, redirect and the same validation without JavaScript.'
---

## Start with native forms

A form should work before JavaScript loads. A page exports `action` to handle POST, and the template uses `<Form>` to emit a native `<form>` with an enhancement marker:

```tsx
// app/routes/guestbook.tsx
import { Form, fail, redirect, type ActionContext, type LoaderContext, type PageProps } from '@openelement/router';

export const render = 'dynamic';
export const head = { title: 'Guestbook' };

export function loader({ searchParams }: LoaderContext) {
  return { posted: searchParams.get('posted') ?? '' };
}

export function action({ formData }: ActionContext) {
  const note = String(formData.get('note') ?? '').trim();
  if (!note) return fail(422, { error: 'Write a note first', note });
  return redirect(`/guestbook?posted=${encodeURIComponent(note)}`);
}

export default function Guestbook({ data, actionData }: PageProps<typeof loader, typeof action>) {
  return (
    <main>
      <h1>Guestbook</h1>
      <p>{data.posted ? `Saved: ${data.posted}` : ''}</p>
      <Form method="post">
        <label>
          Note
          <textarea name="note">{actionData?.note ?? ''}</textarea>
        </label>
        <p role="alert">{actionData ? actionData.error : ''}</p>
        <button type="submit">Submit</button>
      </Form>
    </main>
  );
}
```

`Form` is a small transform: it becomes a native `<form>`, defaults to `method="post"` and adds the internal enhancement marker. `method`, `action`, `enctype`, `enhance` and `class` map to the form's attributes. It must be compiled by the build plugin; calling an uncompiled `Form` in the browser throws `OE_FORM_UNCOMPILED`.

## The three action outcomes

The server distinguishes outcomes by the shape of the return value:

- **Plain data** means success, but a successful return value is not rendered. The server answers 303 for post/redirect/get, so return `redirect()` with an explicit target instead of relying on returned data.
- **`fail(status, data)`** means validation failure. `status` must be a 4xx; the page re-renders with that status and the data becomes `actionData`, carrying the error message and the values the user submitted.
- **`redirect(location, status?)`** returns or throws a redirect. Loaders keep the given status, while a 3xx from a POST action always becomes 303.

A route may export `action` or `actions`, not both (`OE-ROUTE-002`). A `fail()` status outside 400 to 499 throws `INVALID_FAIL_STATUS`. Ordinary exceptions reach the nearest `_error.tsx` and end as 500. To set response headers, write to `responseHeaders` on the action context instead of mutating a return value.

## Validation and echoing input

Client attributes such as `required` and `min` are convenience only; the server must validate again. Because the same component re-renders after a failure, `value={actionData?.note ?? ''}` on an input, or `{actionData?.note ?? ''}` as a textarea's children, echoes the submitted value. Without it, the browser resets the field to its default.

`PageProps<typeof loader, typeof action>` infers `actionData` from the action's return type. When the action returns `fail(...)` or a response, `actionData` contains only the failure payload type, so no assertion is needed. For a wider shape, declare a dedicated data interface and use `satisfies` at the `fail()` call.

## Named actions and multiple buttons

An `actions` object exposes several actions on one page. Keeping the loader from the previous example, replace `action` and the page with this version; a form's `action="?/name"` or a submit button's `formaction="?/name"` selects the matching function, and a bare POST with no `?/name` selects `action` or `actions.default`:

```tsx
import { Form, fail, redirect, type ActionContext, type PageProps } from '@openelement/router';
export const actions = {
  save({ formData }: ActionContext) {
    const note = String(formData.get('note') ?? '').trim();
    if (!note) return fail(422, { error: 'Write a note first', note });
    return redirect(`/guestbook?posted=${encodeURIComponent(note)}`);
  },
  clear() {
    return redirect('/guestbook');
  },
};

export default function Guestbook({ data, actionData }: PageProps<typeof loader, typeof actions>) {
  return (
    <main>
      <p>{data.posted ? `Saved: ${data.posted}` : ''}</p>
      <Form method="post" action="?/save">
        <input name="note" value={actionData?.note ?? ''} />
        <p role="alert">{actionData ? actionData.error : ''}</p>
        <button type="submit">Submit</button>
        <button type="submit" formaction="?/clear">Clear</button>
      </Form>
    </main>
  );
}
```

A literal `<Form action="?/save">` is checked at build time: if `actions` does not declare `save`, the build fails with `OE-ROUTE-004`. Dynamically built `?/name` values are checked at request time, and an unknown name answers 404. The `?/name` marker is read from the first search parameter key beginning with `/`; after a successful redirect the marker is removed while other query parameters stay.

## Progressive enhancement, static hosting and CSRF

`<Form>` is still a plain form in the HTML. When scripts load, the enhancement layer intercepts submission, sends the same `FormData`, receives the full HTML response and replaces the content and address bar in place; before scripts load, the browser posts directly. Both paths reach the same `action`, so do not write validation that only works on one of them. Use `<Form method="post" enhance={false}>` to turn enhancement off entirely.

GET can be generated statically, but POST always needs a server. A page with an action still emits static HTML at build time, and the build also emits `dist/server/`; deploy that server entry with your request-time host. Uploading only `dist-public/` to a static host cannot process submissions. If the form needs state across pages, use a request-time page (`render = 'dynamic'`) or a loader that reads cookies.

CSRF needs no hidden field. Router checks every non-GET/HEAD/OPTIONS page action for a same-origin request: it validates `Origin`, falls back to `Sec-Fetch-Site` and `Referer` when `Origin` is missing, and answers 403 when none proves same-origin. For a trusted cross-origin partner, set `openElement({ csrf: { allowedOrigins: ['https://partner.example'] } })`. Framework options have one home: if `openelement.config.ts` already sets options such as `head` or `tailwind`, move them into the `openElement()` call or delete the file. See [Security](/guides/security/) for proxy and exemption details.

## Test the form

Cover at least four paths in a browser: with JavaScript off, submit invalid data and confirm status 422, a visible error and a preserved value; with JavaScript off, submit valid data and confirm the 303 lands on the result GET page and that refresh does not resubmit; enable JavaScript and repeat both steps, confirming the URL and content update in place; finally remove `name` or corrupt a value with developer tools and confirm the server still rejects it. Run `npm run build && npm start` and repeat once against the production build, because the static preview and the request-time POST path are different.
