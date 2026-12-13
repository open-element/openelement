---
title: 'Routing and Data'
lede: 'Choose a page type, load data and handle form submissions in a file route.'
order: 40
---

## File routes

The file path under `app/routes/` determines the URL. Choose the page type based on where the markup should render.

- For ordinary document HTML, export a **server function page** in the route file and default-export `definePage(Component, descriptor?)`. It can render loader data and include interactive islands.
- If the page component itself needs state, handlers or lifecycle hooks, import it from outside the routes directory, such as `app/components/`. Pass it to `definePage` and use `root: 'shadow'` so the compiler can emit declarative Shadow DOM for the page root.

The build registers page and island classes automatically. File routes need no manual registration. If you construct routes directly, the Alpha19 candidate replaces `RouteTable` and `RouteTableOptions` with `URLPatternRouter` and `RouteOptions` from `@openelement/router/router`.

## Metadata

Set the document title, description, canonical path and structured data with `definePage(PageComponent, { head })`. Use a static object or a pure function of the same context that `props` receives. Fetch data in the loader.

The sidebar on this documentation site uses separate navigation metadata. Your own file routes work without it.

- **Content pages** use Markdown frontmatter. Set `title` and `order`, then add `lede`, `section` or `navLabel` as needed. Translated articles use the same keys. Missing localized title or lede values fall back to English.

- **Code routes** export `const meta = { section, label, order }`. The section must exist in the site's section map for that base path. Routes without navigation metadata stay out of the sidebar.

## Data boundary

A loader runs at build time for static pages, once per `getStaticPaths()` entry, or on each request for dynamic pages. Return plain data and keep request access out of the page component.

By default, the page receives route parameters followed by the loader object's own enumerable fields. Loader fields win on a name collision. Arrays and primitives are not spread into props. The router filters unsafe keys.

To replace this mapping, supply `props` in `definePage`. It receives `{ data, actionData, params, request, route, meta }` and, with i18n, `locale`. Return the fields the page needs, including any validation feedback from `actionData` after `fail()`.

A server function page can read props directly, as in the About example below. For a compiled component page, declare each input in the component's `properties` configuration. Only strings, numbers and booleans can use HTML attributes. Set `attribute: false` for arrays and objects.

## Rendering modes

With the default `renderIntent.mode` of `'static'`, GET serves the HTML built ahead of time. If the route exports an action, form POSTs still go to `dist/server` at request time. Choose `'dynamic'` when each GET needs to run the loader, fetch fresh data or set response headers.

The response starts after the loader and page render finish. The Alpha19 candidate can encode large HTML documents in chunks on demand, but the first chunk still waits for the full render. Set headers or cookies through the loader’s `responseHeaders`. Render essential content on the server so it remains available without JavaScript.

## Server function pages

A **server function page** renders its TSX directly to HTML with escaped text and attributes. The function adds no client module. A shared layout or an island can still load JavaScript.

```tsx
// app/routes/about.tsx
import { definePage } from '@openelement/router';

export const loader = async () => ({ title: 'About' });

export function AboutPage(props: { title: string }) {
  return <main><h1>{props.title}</h1></main>;
}

export default definePage(AboutPage, { head: { title: 'About' } });
```

Declare and export a named function in the route file and pass its name to `definePage`. Inline arrows and unexported local functions are unsupported. The compiler escapes text such as `{props.title}` and reserves `props.children` for JSX children. A loader result containing a `children` key is rejected before rendering.

Use this form to keep the page's markup in the document's light DOM, where the document and page stylesheets apply directly.

Both page types share the same loader, layout, document head, redirects, not-found handling and error rendering.

## Form actions

A route may export an `action({ formData })` — plain HTML forms work without JavaScript: validation failures return `fail(4xx, data)` and re-render with the echo at `fail()`'s status (conventionally 422), successes answer 303 (PRG). Named actions dispatch via `formaction='?/name'`. Forms marked `data-open-enhance` submit via fetch and morph the returned document into place: hydrated islands whose light DOM did not change keep their state, `data-open-preserve` exempts a subtree, and the URL follows the PRG target. An action must be safe to re-run after a failed validation; these application-loop semantics are frozen.

### app/components/page-guestbook.tsx

```tsx
// A page-assembled component: the markup owns the form, the route owns the data.
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'guestbook-page',
  // A page root is a shadow root: the compiler's DSD host producer is what
  // renders it on the server, and a light root has no producer.
  root: 'shadow',
  properties: {
    // Array rows have no attribute wire, so the projector is their only channel.
    entries: { attribute: false, default: [] },
    message: { attribute: false, default: '' },
    error: { attribute: false, default: '' },
    echoed: { attribute: false, default: '' },
  },
});

export default function GuestbookPage(props: {
  entries: Array<{ id: string; text: string }>;
  message: string;
  error: string;
  echoed: string;
}) {
  return (
    <main>
      <h1>guestbook</h1>
      <form method='post' data-open-enhance>
        <input name='message' type='text' value={props.message} />
        <button type='submit'>Send</button>
        <button type='submit' formaction='?/shout'>Shout</button>
      </form>
      {props.error ? <p role='alert' data-message={props.error}>{props.error}</p> : null}
      {props.echoed ? <p data-echoed={props.echoed}>Saved.</p> : null}
      <ul>{props.entries.map((entry) => <li key={entry.id}>{entry.text}</li>)}</ul>
    </main>
  );
}
```

### app/routes/guestbook.tsx

```ts
import {
  definePage,
  fail,
  type OpenElementActionFailure,
  redirect,
} from '@openelement/router';
import GuestbookPage from '../components/page-guestbook.tsx';

interface GuestbookData {
  entries: Array<{ id: string; text: string }>;
}

interface GuestbookActionData {
  error?: string;
  message?: string;
}

export async function loader(): Promise<GuestbookData> {
  return { entries: await listEntries() }; // app data layer
}

export function action(
  ctx: { formData: FormData },
): OpenElementActionFailure<GuestbookActionData> {
  const message = String(ctx.formData.get('message') ?? '').trim();
  if (!message) {
    return fail(422, { error: 'message is required', message });
  }
  throw redirect('/guestbook?echoed=' + encodeURIComponent(message)); // 303 PRG
}

// Named actions dispatch via formaction='?/name'.
export const actions = {
  shout(ctx: { formData: FormData }): never {
    const message = String(ctx.formData.get('message') ?? '').trim() || 'silence';
    throw redirect('/guestbook?echoed=' + encodeURIComponent(message.toUpperCase()));
  },
};

// The props projector is the single deterministic seam mapping request scope
// onto the page's declared properties.
export default definePage(GuestbookPage, {
  renderIntent: { mode: 'dynamic' },
  props({ data, actionData, request }) {
    const action = actionData as GuestbookActionData | undefined;
    const echoed = request ? new URL(request.url).searchParams.get('echoed') : undefined;
    return {
      entries: data?.entries ?? [],
      message: action?.message ?? '',
      error: action?.error ?? '',
      echoed: echoed ?? '',
    };
  },
});
```

**Success data has no envelope — it travels through the PRG target.** The `actionData` in the context above is the payload of a RETURNED failure (`fail(status, data)`) and nothing else. A successful action answers 303 (PRG), so the projector runs again on the redirected GET — exactly where a no-JS submission lands — and the success state to show is whatever that GET can read: the loader's re-run and the PRG target's own query state. The `echoed` value above is that pattern; a loader-side read is the other half:

```ts
// The redirected GET re-runs the loader: success state arrives here, not
// through a success envelope on the POST.
export async function loader(ctx: { request: Request }): Promise<GuestbookData> {
  const posted = new URL(ctx.request.url).searchParams.get('posted');
  return { entries: await listEntries(), posted: posted ?? '' };
}
```

This is ADR-0120's three-state status rule, frozen: a successful non-GET action answers 303, an action endpoint never answers 200 with a success document, and validation stays a `fail(4xx)` return. The rule is about the NATIVE channel's status line — on the fetch channel the same success is HTTP **200** whose body is the `redirect` ActionResult (`{ type: 'redirect', status: 303, location }`), and the 303 is the value inside that body rather than the status of the response. The built-in enhancement follows it as a navigation; a programmatic caller reads it as data.

## Action fetch negotiation

Fetch-based action posts are recognized by the `x-openelement-action` header (exported as `ACTION_FETCH_HEADER` from `@openelement/router`): the built-in morph enhancement sends `enhance` and receives the same full-HTML responses as the no-JS path; a programmatic caller sends `true` and receives the serialized `ActionResult` union — `failure` with `status`/`data`, or `redirect` with the PRG `status`/`location`. A validation failure comes back as `422` with `application/json` and the `failure` shape — the author's status and data, not a document. `application/problem+json` (`type`/`title`/`status`/`detail`) is the channel's PROTOCOL-error shape instead: a rejected cross-site post, an unknown action, an unparseable body. No header means a plain browser form post.

## Two loader/action chains

Request-time (`'dynamic'`) loaders/actions run on the server with the Web-standard context `{ request, params, env, platform, route, responseHeaders }` and the `fail()`/`redirect()` protocol. `responseHeaders` is a mutable `Headers` channel merged into every response of the request — renders, redirects, 422 re-renders and fetch-channel JSON alike — so recipes can write session cookies; framework protocol headers always win on conflict. SPA-mode loaders/actions run client-side with `{ params, searchParams, signal }` (a `URLSearchParams` and an `AbortSignal`, plus `formData` for actions) and signal failure by throwing — a throw is normalized into action data. The names are intentionally parallel, but the contexts differ: code written against one chain cannot assume the other's context.

### Integration recipes

[Validation (Zod 4 / Valibot)](https://github.com/open-element/openelement/blob/main/docs/integrations/validation.md) — schema parse inside the action, `fail(422)` with the echo on failure; verified by the request-time fixture e2e gate.

[Auth rate limit (binding)](https://github.com/open-element/openelement/tree/main/apps/saas#status-working-product) — fixed-window per-IP limiting (`apps/saas/lib/rate-limit.ts`) applied to auth action and API requests through the `AUTH_RATE_LIMITER` binding, returning a 429 JSON failure over the limit; covered by the SaaS test suite.

[Supabase (first-party SaaS)](https://github.com/open-element/openelement/tree/main/apps/saas) — `@supabase/ssr` server client writing session cookies over the response-header channel, authorization re-checked in loaders/actions, RLS-first notes / Storage / Realtime; implemented in `apps/saas` and covered by its test suite.

## See also

- [Core Concepts](/guide/core-concepts) — the components and islands these routes compose.
- [Error Handling](/guide/error-handling) — the failure channels an action's return value feeds.
- [API Routes](/guide/api) — routes that answer requests without pages.
