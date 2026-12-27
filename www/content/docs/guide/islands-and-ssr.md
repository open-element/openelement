---
title: 'Islands and SSR'
lede: 'SSR and DSD provide the document baseline. Islands add client behavior at declared boundaries.'
order: 90
---

## Light DOM, DSD, SSR and islands

The terms that run through this guide are not competing defaults: they answer two different questions — **where a component's markup lives** (a root choice: light DOM or shadow DOM) and **what happens in the browser after the HTML arrives** (DSD, SSR, islands).

| Term | What it is | What it decides |
| --- | --- | --- |
| Light DOM | the component renders its children into the document tree itself | no style boundary: the page's styles reach the children directly |
| Shadow DOM | the component renders into a shadow root it owns | a style boundary: outside class selectors do not reach the component's children |
| DSD (Declarative Shadow DOM) | the platform HTML format that carries a shadow root as markup — a `<template shadowrootmode="open">` the browser parses natively | the shadow content exists before any client JavaScript loads, with no framework involved |
| SSR | rendering a page to HTML on the server: at build time for static routes, per request for `renderIntent: { mode: 'dynamic' }` routes | what the first response contains |
| Islands | a per-module opt-in for client delivery, declared next to the component | whether and when a component's chunk is fetched and its behavior binds |

**Root: light or shadow.** A generated element pairs a default-exported function component with a `defineIslandConfig` sidecar. Its `root` field chooses where the content renders: `light` is the default, `shadow` declares an open shadow root, and `closed` declares an encapsulated shadow root. Server-rendered shadow roots are delivered as Declarative Shadow DOM. The choice of root controls styling reach.

**DSD is a browser format, not a client framework.** Declarative Shadow DOM is a platform HTML format: `<template shadowrootmode="open">` is parsed into a real shadow root by the HTML parser, without script; a closed root uses `shadowrootmode="closed"`. The generated markup uses DSD as the wire format for shadow-root components, so it is readable and styled before any client module is fetched. DSD says nothing about interactivity: a DSD component can be completely static.

**Server HTML, then browser upgrade.** The server serializes the compiled component to HTML — at build time for static routes, per request for dynamic ones. Light DOM is already part of the document; DSD is parsed into a shadow root. For a declared island, the generated client module defines its Custom Element and the browser upgrades it: the compiled claim applies the same program to the DOM that is already there and binds the handlers the template declared. The sidecar's `properties` rows define any host-facing property and attribute channels. No tree is rebuilt, no binding is looked up by string, and no event is synthesized from a `data-*` attribute. Components without a client module keep their server-rendered markup and styling.

**Island delivery.** In `defineIslandConfig`, `ssr` controls whether the server serializes component content, and `root` determines whether that content is light DOM or DSD. The build carries `dsd` as compatibility metadata. `hydrate` controls browser delivery, including server-only delivery with `'none'` and browser-only rendering with `'only'`. The build records which islands each page reaches, so a page fetches only the chunks its own manifest names. An island adds browser-side state, handlers and lifecycle behavior.

The whole path, one stage per line:

```text
1  request
   │
   ▼
2  server render — at build time for a static
   route, per request for a dynamic one
   │  emits
   ▼
3  HTML — light DOM, or DSD for a declared
   shadow root
   │
   ▼
4  browser parse — DSD becomes a real shadow
   root with no script
   │
   ▼
5  Custom Element upgrade — only for an island
   whose generated client module ships: the
   claim reuses its existing DOM
   │
   ▼
6  interaction — the island chunk loads per
   its declared strategy, then state and
   handlers run
```

Steps 1–4 reuse what the server produced: no client work, and the HTML is already the page. Step 5 needs a client module only for a declared island — and it reuses the existing DOM rather than rebuilding it. Step 6 is the only island-specific step: it runs where a module declared a `hydrate` strategy, and a page with no interactive island executes no island chunk of its own.

Pages that use only static islands and native browser features can ship without framework JavaScript. When an interactive island upgrades, it reuses the server-rendered DOM. Subsequent signal changes update only the DOM bindings that read the value.

## Server first

Static pages render at build time. The browser can display their light DOM or declarative shadow roots before any island module loads. A static page remains readable with JavaScript disabled. [API routes](/guide/api) handle requests and are never prerendered.

Page-scope components — compiled modules that live outside the islands directory and are composed into pages by tag — are server-rendered only, and that is the contract, not a degradation. None of their component code ships to the client: the browser receives their server-rendered markup, in light DOM or DSD according to the sidecar root, and never upgrades them, so they have no lifecycle, handlers or context at runtime. Anything that must react in the browser takes the island form and pays for exactly that boundary. The [compiled module grammar](/guide/compiled-grammar) covers how each form is discovered — page-scope components through the route import chain as default exports, islands through the page/island template scan with no import needed.

A page that genuinely cannot be prerendered declares `renderIntent: { mode: 'dynamic' }` and renders per request through the generated `dist/server` entry. It is still the same compiled program — a loader supplies the data instead of the build — so moving a page between static and dynamic changes where it renders, not how the markup is produced. A page that keeps a static GET but exports an action stays prerendered and dispatches only its POSTs to the server.

## Streaming SSR, islands and public page regeneration

The [mixed quote example](https://github.com/open-element/openelement/tree/main/examples/mixed-quote) serves explicit HTML routes through a thin WinterCG handler wrapped around a Hono app. On `/stream/2`, the first quote arrives while the second is still rendering. Disable JavaScript to check the HTML and links. With scripts enabled, change the first quote before the second arrives. The later HTML must preserve the edit.

The public HTTP boundary is plain WinterCG `Request`/`Response`. The example keeps a `new Hono()` app inside and exports `toFetchHandler(app)`; page handlers come from `createPageHandler` and are mounted on Hono routes with `toHonoHandler(...)`, so the route table, `notFound`, redirects and cache headers stay Hono's own while the entry and page handlers remain framework-neutral. An application that prefers no framework can export a plain fetch handler and use the optional `@openelement/router/http` middleware; exporting a Hono app (or any `.fetch` framework) directly is an escape hatch. With `createPageHandler` from the internal `@openelement/router/internal/document` module, the application's `render` can return a `ReadableStream`. Decide status and headers first. Finish the host and its declarative shadow tree before loading its external script. Registering one tag may upgrade several instances. Pass the request signal to upstream work and release resources on stream cancellation.

The example opts into incremental static regeneration (ISR) in application code. Ordinary preview does not cache the stream automatically. Only one anonymous GET URL can populate the shared snapshot. Both quotes must succeed and the stream must finish. Cookies, authorization headers and query strings bypass this cache. If the second quote fails, keep the first quote and a retry link. Never replace a complete snapshot with partial HTML.

## Declared islands

An island declares its loading strategy alongside the component it exports. This counter reads its label from the host and keeps a separate count for each instance.

```tsx
import { signal } from '@openelement/element';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'profile-counter',
  properties: { label: { default: 'Views' } },
  hydrate: 'visible',
  ssr: true,
  root: 'shadow',
});

export default function ProfileCounter(props: { label: string }) {
  const count = signal(0);
  return (
    <button type='button' onClick={() => (count.value = count.value + 1)}>
      {props.label}: {count.value}
    </button>
  );
}
```

The default export is a function component. The `defineIslandConfig` sidecar declares its tag, root, host properties and delivery policy. `hydrate` selects when the module is imported — `'load'` for first-screen controls, imported and upgraded as early as possible, `'idle'` for work that can wait, `'visible'` for components that matter as they approach the viewport, `'media'` for capability-gated loading (the chunk loads only while the query declared in the island's `media` field matches), and `'only'` for browser-only components that skip SSR. Set `ssr: true` with `hydrate: 'none'` to deliver the component as server HTML with an island manifest entry and zero client JavaScript. The build records the result per page, so an island that a page never reaches is never executed.

The upgrade itself is the browser's Custom Element mechanism. The compiled server renderer produces Declarative Shadow DOM. Once the browser defines the generated element, the claim function binds the template's handlers to the existing DOM. Attribute-backed values come from the sidecar's `properties` declarations. No tree is rebuilt, no binding is discovered by string lookup, and no event is synthesized from an attribute.

**Experimental · Scoped custom element registries.** Two islands can use different constructors for the same `<x-card>` tag. Suppose `app/card.ts` exports a `Card` class and neither the module nor its dependencies register elements globally. In `app/islands/account-panel.tsx`, write the following.

```tsx
import { defineIslandConfig } from '@openelement/router';
import { Card } from '../card.ts';

export const openElement = defineIslandConfig({
  root: 'shadow',
  hydrate: 'load',
  ssr: true,
  scopedElements: { 'x-card': Card },
});

export default function Panel() {
  return <x-card>Account details</x-card>;
}
```

`scopedElements` requires a single `root: 'shadow'` owner and statically imported constructors. When the browser supports scoped registries and deferred upgrade in declarative shadow roots, each instance gets its own native registry and reuses it on reconnect. The server-rendered text stays readable with scripts disabled.

To use a second card implementation, import its constructor in a different shadow island and map the same local tag there. Give the two outer islands distinct tags. Only the child name is local. The server preserves the child's HTML attributes and content. Router loads its constructor when the owning island activates.

Check the actual shadow root in each target browser. Editing a constructor in development reloads the page because a native definition cannot be replaced.

If isolation is unavailable, Router preserves the content and reports the activation failure. A third-party script that registers the same tag globally can still cause the browser to upgrade those elements. Use ordinary HTML or a separate document if you cannot exclude such scripts.

## Late hosts

A declared island's host does not have to exist when the page's ready scan runs. A third-party component, another island's render, or application code after an async fetch may create it later — inside an open shadow root or in the light DOM. While this page still has a declared island whose factory nobody has consumed, the scheduler re-runs the same page-scope scan on a bounded schedule: at most six attempts per 3000 ms window, at most three windows renewed only by island-module load activity, and a 9000 ms absolute cap checked at every probe entry and every continuation window. A suspended or throttled page therefore cannot activate a host past the cap. A host found inside the budget activates through its declared strategy and fires the same `open:ready` event; the scheduler only re-asks for the host, so `load()`'s host gate — and with it "an island a page never reaches is never fetched" — stays the only activation decision.

Both strategies that otherwise get a single chance are covered. After an `'idle'` page's idle attempt runs without a host, the deferred step arms the same bounded search (the load itself still goes through the browser's idle scheduling); a `'media'` page whose query turns matching while the host is still missing arms it from the query's change listener. If the budget expires with declared islands still unactivated, the scheduler dispatches one informational `CustomEvent('open:island-host-timeout')` on `document` whose `detail.pending` names the tags. That event is a hint, not an error — declaring an island a page never hosts is legitimate — and a later explicit rescan or media change can still activate those tags.

## Light islands

An island declares its root in the `defineIslandConfig` sidecar. `root: 'light'` puts its children in the document tree. `root: 'shadow'` and `root: 'closed'` place them in an open or closed shadow root, respectively. The server uses Declarative Shadow DOM for those roots when it serializes the component. The root also controls the component's style boundary:

```tsx
export const openElement = defineIslandConfig({
  tag: 'status-panel',
  hydrate: 'visible',
  root: 'light',
});
```

The sidecar is the authored root declaration used by the generated-element compiler and the Router's island delivery path, so the build stages share one tag and root fact.

Generated light roots can project named and default children during SSR, including the selected output of a conditional or list. That server HTML is correct, and an unexpanded nested host keeps the original `oe:when` and `oe:each` fallback markers. Interactive projection through a generated light root is not supported yet: the parent and child claims would both need to adopt the same nodes. SSR marks the projected host, and either island upgrade stops with `OEIR_LEAF_UNSUPPORTED_LIGHT_SLOT_PROJECTION` before claiming it. The guard also applies when a conditional or list is initially empty but can produce children after an update. For interactive projected content, give the child a shadow root and use native `<slot>` elements; otherwise keep the composition server-rendered only.

Light islands are the practical route for utility-first styling. A shadow root is a style boundary — class selectors authored outside it do not reach the component's children — so a shadow island needs compiler-side utility extraction to bridge it, while a light island's children are ordinary document nodes that the page's compiled sheet already styles. What it gives up in exchange is the isolation the shadow root would have provided.

## Small runtime

Interactive documents use a shared bootstrap. Production HTML can preload the bootstrap’s direct JavaScript dependencies so the browser discovers them alongside the entry. The document tells the bootstrap which island hosts can activate, including generated children the build can identify. An author-provided script or an enhanced form can introduce additional hosts, so the document can retain the full set of activation metadata. Browsers request an island chunk when its activation is due. For islands scheduled at load or idle, the build can preload their shared runtime dependencies. Visible and media islands request their island dependencies when their scheduling conditions are met. Ordinary links leave the destination’s island chunks for navigation. Use the Router’s explicit `speculation` option to opt in to browser speculation for destination documents.

That budget is the reason the static surface matters. Anything that can be expressed as markup — content, layout, documentation, even fully styled interactive-looking components — should stay static DSD; islands are reserved for state and browser APIs. Component code is identical in both cases, so the decision is a one-line declaration rather than a rewrite, and it can be revisited when the component's real requirements become clear.

## See also

- [DSD Rendering](/architecture/dsd) — the platform contract behind the server output.

## Architecture: Islands and SSR

## Static surface

The server emits a complete document: page markup, style sheets scoped to their hosts, and each component's content inside a Declarative Shadow DOM template (`<template shadowrootmode="open">`) — or directly in the DOM when the component declares a light root. The browser parses all of it natively, so the page is readable, styled and crawlable before any framework module is fetched.

Every component is classified into one of four layers, and the layer decides what the server writes and what a client module later claims:

- `dsd-static` — serialized as DSD; no client module ever loads it.
- `dsd-interactive` — serialized as DSD; the compiled claim binds behavior on upgrade.
- `light-dom` — compiled light root; no shadow boundary, so document styles apply directly.
- `pure-island` — browser-only; the server writes the host tag and its serialized props, and the client owns rendering.

The same classification admits third-party elements (standard Custom Elements, Lit, FAST, Stencil) at build time with actionable diagnostics, rather than letting an unrenderable component through.

## Hydration boundary

An island module declares its delivery strategy next to the component it exports with `defineIslandConfig({ hydrate, ssr, root })`. The build records the outcome per page in an island manifest, a JSON artifact with the route and each island's tag, chunk URL when emitted, layer and strategy. The generated client entry imports only the modules that page admits.

Because the manifest is emitted next to the HTML, the built output answers "which JavaScript does this page load, and when?" without opening the client bundle.

## Progressive behavior

The generated claim function binds the template's handlers to existing DOM and reads host attributes declared in the sidecar. A client-only island mounts for the first time.

The strategy decides when the chunk is fetched — `load`, `idle`, `visible`, `media` or `only`. A `media` island declares its query in the island's `media` field, and the chunk loads only while that query matches. Until it arrives, the element keeps its server markup and its styling: the page never depends on an island having loaded, and an island that is never reached costs nothing beyond its own chunk.

## Upgrade Model

The compiler emits server rendering, client mounting and claim functions from the same component. Each island has its own loading strategy. The app can also load a shared bootstrap.

openElement uses the browser Custom Element upgrade mechanism. SSG writes HTML first, then the generated client entry imports only the island modules used by the current page and registers their compiled classes.

## Four Layers

### Layer 1 — `dsd-static` — No client JavaScript

Static components with a shadow root render as DSD during SSG. Their content remains visible without a client module.

### Layer 2 — `dsd-interactive` — DSD plus compiled claim

The generated server renderer emits DSD. On upgrade, the generated claim function binds event handlers to existing DOM.

### Layer 3 — `pure-island` — Client rendering

With `hydrate: 'only'` or `ssr: false`, the server emits the host tag and any serializable initial values. The client mounts the component in light DOM or shadow DOM according to its `root` setting.

### Layer 4 — `light-dom` — No shadow boundary

A component that declares a light root renders its content into light DOM with no DSD encapsulation, so document-level styles apply directly. The compiled default is a light root; a shadow root is opt-in per component. Hydration strategies still apply to such islands.

## Strategies

- `load` — Import immediately for first-paint controls such as navigation and theme.
- `idle` — Import during idle time for non-critical interactive components.
- `visible` — Import once when any instance of the tag approaches the viewport. Registration upgrades all connected instances in that registry, including those still off screen.
- `media` — Import while the declared media query matches.
- `only` — Skip SSR for browser-only components that cannot produce reliable DSD.
- `none` — Omit the client chunk. Use with `ssr: true` to deliver server HTML alone.

## Props Are Not Events

The component reads props through its function parameter. The counter declares `label` in `openElement.properties`, so `<profile-counter label="Reads">` supplies `Reads` as `props.label`. Omitting the attribute gives the default `Views`. On upgrade, the runtime restores declared props from host attributes and any applicable JSON seed. The generated claim function binds the JSX `onClick` handler to the existing button.

## Dynamic Content

Each `ProfileCounter` instance stores its own count in `signal(0)`. Clicking the button updates `count.value`, which updates the text that reads it. When inserting HTML directly, use `trustedHtml` only for pre-sanitized, non-interactive content.
