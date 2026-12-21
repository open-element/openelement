---
title: 'Pick an island strategy'
lede: 'Six strategies, one decision per component: when its JavaScript may load, and what the reader gets before it does.'
navLabel: 'Island strategies'
order: 122
section: 'Recipes'
---

## The default is no island

A component that renders content, layout or documentation stays `dsd-static`: serialized as DSD, no client module, ever. Only promote a component to an island when it needs runtime state or framework interop. The decision below assumes promotion already earned its keep.

## The six options

```tsx
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ hydrate: 'visible', ssr: true, dsd: true });
```

- `load` — first-screen controls: navigation, search, theme. Imported and upgraded as early as possible.
- `idle` — everything interactive but non-critical: counters, forms, tabs. Scheduled into idle opportunities; the actual timing depends on the scheduler's fallback (idle callback, animation frame, or a fixed timeout).
- `visible` — below-the-fold weight: comments, charts, embeds. The first instance near the viewport triggers one import for that tag. For an expensive per-instance effect such as starting a chart animation, observe visibility inside the component too.
- `media` — capability-gated weight: declare the media query in the island's `media` field and the chunk loads only while it matches.
- `only` — browser-only components that cannot produce reliable DSD (canvas, media, WebGL). The server emits the host tag and serialized props; SSR is skipped.
- `none` — SSR-only: the server serializes the component but the build never emits its chunk. Use it for components delivered as server HTML.

## Late hosts

The strategy decides when an island's JavaScript loads, not whether a host that appears later is ever found. A third-party component can create the host inside its own open shadow root after the page scan; the scheduler keeps a bounded search running while any declared island on the page is still unactivated — including an `'idle'` page (the search starts after the idle attempt runs) and a `'media'` page (it starts when the query turns matching). The tag still activates through its declared strategy and fires the same `open:ready`. If the 9000 ms budget is spent first, the informational `open:island-host-timeout` event names the tag and an explicit rescan can still activate it. A page that really never hosts the island still fetches nothing.

## Worked choices

- **Theme toggle** → `load`. It must answer the first click; a late toggle flashes the wrong theme.
- **Docs search** → `load`. Same reason: the header control is first-screen chrome.
- **Code-block copy buttons** → `idle`. Useful, but nothing a reader needs in the first moments on the page.
- **Comment thread under an article** → `visible`. Heavy, far down the page, often never reached.
- **Live cursor follower on the hero** → `only`. It cannot SSR meaningfully and must never delay the document.
- **Site layout chrome** → `none`. The shell renders once on the server; nothing about it changes in the browser, so it ships zero client JavaScript.

## Before any of it loads

Until the chunk arrives the element keeps its server markup and styling — DSD content, or the declared host tag for `only`. The page never depends on an island having loaded, which is exactly why the choice above is about timing, never about correctness.

## See also

- [Islands and SSR](/guide/islands-and-ssr) — declaring strategies in an application.
- [Core Concepts](/guide/core-concepts) — component contracts and where island strategies fit.
- [Glossary](/guide/glossary) — island, strategy, manifest in one place.
