---
title: 'Tutorial: Your First App'
navLabel: 'Tutorial'
lede: 'Build one small app from an empty directory: create the project, add a page, an island and a form action, then build and serve it — result at every step.'
order: 2
---

> {{SOURCE_LINE_NOTE}}

## Before you start

You need **Node.js 24.2+** and a terminal; any package manager works (npm, pnpm, yarn, or bun — this guide spells the commands as `npm run …`). The one bootstrap command is a plain Node invocation (ADR-0161) — no second runtime is involved, and everything after it is plain Node tooling.

The tutorial builds one app in five steps, and every step ends with something you can see:

1. **Create the project** — the starter on disk, running in dev.
2. **Add a page** — a new URL that answers with HTML.
3. **Add an island** — one component that wakes up in the browser.
4. **Add a form action** — a POST that either validates or saves and redirects.
5. **Build and serve** — the public files and request-time server you deploy.

## Step 1: Create the project

If the npm release differs from the source version above, [preview the source checkout](https://github.com/open-element/openelement/blob/main/README.md#preview-the-source-checkout) and skip to Step 2 after starting that app. Use the equivalent pnpm commands in the source-preview project.

```bash
{{INSTALL_COMMAND}}
cd my-app
npm run dev
```

The create command uses npm’s `latest` tag and installs the starter dependencies.

The create CLI lists the files, then prints the generator version and the next commands.

```text
openElement project created at ./my-app/ (template: showcase)
  initialized git repository (with .gitignore)

openElement project ready
(@openelement/create <version>)

cd my-app
npm run dev      # start the dev server

Docs: https://openelement.org
```

`npm run dev` starts the Vite dev server and prints the URL to open:

```text
  ➜  Local:   http://localhost:5173/
```

That page is the starter's home route. Its layout is the whole architecture:

```text
my-app/
  package.json      dependencies + scripts: dev, build, start, test, typecheck
  openelement.config.ts  framework options (tokens, head, shell conventions)
  vite.config.ts    Vite configuration; the plugin call takes no arguments
  app/routes/       one file per URL
  app/components/   page-scope components and their style sheets
  app/islands/      modules that opt into client delivery
  public/           authored assets copied to the public output
```

`npm run typecheck` type-checks the starter's `app/` directory together with `vite.config.ts` and `openelement.config.ts`; new routes are picked up automatically.

## Step 2: Add your first page

A URL is a file: `app/routes/hello.tsx` answers `/hello`. A page whose markup is static text needs only that one file — the route module exports a component and wraps it with `definePage`.

```tsx
// app/routes/hello.tsx
import { definePage } from '@openelement/router';

export function HelloPage() {
  return (
    <section>
      <h1>Hello from a page</h1>
      <p>This markup is server-rendered HTML, with no client JavaScript.</p>
    </section>
  );
}

export default definePage(HelloPage, {
  head: {
    title: 'Hello — my-app',
    description: 'The tutorial page.',
  },
});
```

Two things about that module are worth knowing now:

- It is a *server function page*: the compiler lowers the exported function into a generative HTML constructor, so the page renders on the server by construction — no Part Program and no property machinery, and the browser never receives the function.
- `definePage` accepts only `route`, `head`, `renderIntent`, `props` and `error`. There is no `render()` field, and no `route.path` — the file name owns the URL.

Expected result: the dev server picks the new file up with no restart. Open `/hello` at the dev server URL, or check the response:

```bash
BASE=http://localhost:5173  # use the Local URL printed by your dev server
curl -s "$BASE/hello" | grep -o 'Hello from a page'
```

```text
Hello from a page
```

The server response contains the heading. This route adds no islands.

## Step 3: Add your first island

An island is a module in `app/islands/`. That directory *is* the registration surface: nothing imports it, because the build scans the directory and derives the tag from the file name (`hello-counter.tsx` → `<hello-counter>`).

`app/islands/hello-counter.tsx`:

```tsx
import { signal } from '@openelement/element';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'hello-counter',
  // A shadow root is what makes the counter's markup a DSD template the browser
  // parses before any script runs.
  root: 'shadow',
  hydrate: 'idle',
  ssr: true,
  dsd: true,
});

export default function HelloCounter() {
  // The count is a signal, so the text and the two buttons read one source and
  // only the slots that read it refresh.
  const count = signal(0);

  return (
    <div class='counter-row'>
      <button type='button' onClick={() => { count.value = count.value - 1; }}>-</button>
      <span id='count'>{count.value}</span>
      <button type='button' onClick={() => { count.value = count.value + 1; }}>+</button>
    </div>
  );
}
```

Now host it from the page you already have. `app/routes/hello.tsx` becomes:

```tsx
import { definePage } from '@openelement/router';

export function HelloPage() {
  return (
    <section>
      <h1>Hello from a page</h1>
      <p>This markup is server-rendered HTML, with no client JavaScript.</p>
      <section class='demo'>
        <p>The server sent this counter's markup; the browser upgrades it on idle.</p>
        <hello-counter></hello-counter>
      </section>
    </section>
  );
}

export default definePage(HelloPage, { head: { title: 'Hello — my-app' } });
```

Expected result — reload `/hello`:

- Before any JavaScript runs, the response already contains the counter's markup with `0` in it: the island rendered on the server through the same compiled component.
- Click `+` and `-` and the number changes. `hydrate: 'idle'` told the browser to fetch the island's chunk once the page settled, upgrade the element, and bind the handlers the compiled component declared.
- An island no route references is never delivered — the build derives reachable tags from your route sources, so a module parked in `app/islands/` adds no JavaScript to any page.

## Step 4: Add a form action

A route module can also export `action`. The form itself is plain HTML, so the notes page needs no client behavior and stays a server function page.

```tsx
// app/routes/notes.tsx
import { definePage, fail, redirect, type OpenElementActionFailure } from '@openelement/router';

interface NotesActionData {
  error?: string;
  note?: string;
}

export function action(ctx: { formData: FormData }): OpenElementActionFailure<NotesActionData> {
  const note = String(ctx.formData.get('note') ?? '').trim();
  if (!note) {
    return fail(422, { error: 'a note is required', note });
  }
  throw redirect(`/notes?saved=${encodeURIComponent(note)}`);
}

export function NotesPage(props: { note: string; error: string; saved: string }) {
  return (
    <section>
      <h1>Notes</h1>
      <form action='/notes' method='post' data-open-enhance>
        <label for='note'>Write a note</label>
        <input id='note' name='note' type='text' value={props.note} aria-describedby='error' />
        <button type='submit'>Save</button>
      </form>
      <p id='error' role='alert'>{props.error}</p>
      <p id='saved' role='status'>{props.saved}</p>
    </section>
  );
}

export default definePage(NotesPage, {
  renderIntent: { mode: 'dynamic' },
  head: { title: 'Notes — my-app' },
  props({ request, actionData }) {
    const saved = request ? new URL(request.url).searchParams.get('saved') : undefined;
    const result = actionData as NotesActionData | undefined;
    return {
      note: result?.note ?? '',
      error: result?.error ?? '',
      saved: saved ?? '',
    };
  },
});
```

What each part does:

- The form is plain HTML and works without JavaScript. That submission runs `action` on the server; `fail(422, …)` re-renders the same page with the message and the value the user typed.
- A native form submission receives a `303` to a GET URL from `redirect()`. Reloading that GET leaves the original submission alone.
- `renderIntent: { mode: 'dynamic' }` is deliberate here: the GET reads `?saved=` from the request and must run per request. A page whose GET does not need the request can stay `'static'` and still export an action; only the POST is then handled at request time.
- `props` is the only seam between request scope and the compiled markup. It returns one object, and each key sets the matching declared property of the page component.

`data-open-enhance` submits by `fetch`, follows any redirect and updates the page with the returned HTML. To request the JSON action protocol directly, send the header below.

```bash
BASE=http://localhost:5173  # use the Local URL printed by your dev server
curl -i -H "Origin: $BASE" -H 'x-openelement-action: true' --data 'note=' "$BASE/notes"
```

```text
HTTP/1.1 422 Unprocessable Entity
content-type: application/json

{"type":"failure","status":422,"data":{"error":"a note is required","note":""}}
```

```bash
curl -i -H "Origin: $BASE" -H 'x-openelement-action: true' --data 'note=hello' "$BASE/notes"
```

```text
HTTP/1.1 200 OK
content-type: application/json

{"type":"redirect","status":303,"location":"/notes?saved=hello"}
```

Without the `x-openelement-action` header, a native submission receives a re-rendered HTML page on validation failure or an HTTP `303` on success. A route can also export `actions` when one form needs several submit buttons, dispatched by `formaction='?/name'`.

## Step 5: Build and serve

Stop the dev server, then build and verify the upload directory.

```bash
npm run build
npx oe publish --check
```

The build prerenders static routes, bundles reachable islands and writes a server entry for request-time routes such as `/notes`.

The entries this tutorial's work produced:

```text
dist-public/index.html        prerendered /
dist-public/hello/index.html  prerendered /hello
dist-public/client/islands/   browser modules
dist-public/island-manifests/  which islands each page loads
dist/server/index.js          request-time handler for /notes and the styled 404
```

Serve the artifact:

```bash
npm start
```

```text
[openElement start] request-time server entry loaded (dynamic routes enabled)
[openElement start] http://localhost:4173
```

The port comes from `OPEN_ELEMENT_PORT`, then `PORT`, defaulting to 4173. Verify the artifact rather than the log:

```bash
curl -i http://localhost:4173/hello | head -1
```

```text
HTTP/1.1 200 OK
```

`/hello` is a file on disk; `/notes` reached the server entry — as does the styled 404 for an unmatched path. A project whose build has no request-time route can be served static-only with `npm start -- --mode=preview`, which is why this one, which has one, is served with `npm start`.

You now have a project, a page, an island, a form action, and a build you can deploy.

## Next steps

- [Routing and Data](/guide/routing-and-data) — loaders, named actions, and the two loader/action chains.
- [Islands and SSR](/guide/islands-and-ssr) — delivery strategies and what actually ships to the browser.
- [Deployment](/guide/deployment) — the full output contract and the Nitro presets.

## See also

- [Core Concepts](/guide/core-concepts) — the component model behind the sidecar and its properties.
- [Styling](/guide/styling) — where page styles live and what crosses a shadow boundary.
- [Testing](/guide/testing) — the checks worth running against a build.
