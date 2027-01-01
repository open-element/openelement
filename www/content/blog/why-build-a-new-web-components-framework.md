---
title: 'Why build a new Web Components framework: openElement'
lede: 'Web Components already ship in the browser. What they have lacked is a full-stack, HTML-first framework: openElement closes that layer with 0 B of first-paint framework JavaScript and islands that are measurably lighter than Lit.'
order: 1
---

Web Components are no longer the missing piece. Custom Elements, Shadow DOM, `<template>` and Declarative Shadow DOM ship in every modern browser. The missing layer is one level up: a native, HTML-first full-stack framework that treats Web Components as the application model instead of a widget format. That is the layer openElement exists to own.

## The missing layer of Web Components

Lit, Stencil and FAST are good component-authoring toolkits. They are not full-stack frameworks, and they were never designed to be. When a team tries to build a complete product on them, four long-standing gaps show up:

- **No native full-stack HTML-first framework.** File routing, static prerendering and request-time SSR, zero-JavaScript pages, native `<form>` actions with PRG redirects, validation and CSRF protection, and WinterCG `(request, env, platform) => Response` deployment all sit outside the component layer. Teams end up stitching together a router, a meta-framework, a form library and a host adapter — each with its own runtime and conventions.
- **Fragmented SSR, DSD and hydration.** Server-rendering a Custom Element is only one step. A real deployment also needs zero-FOUC shadow CSS before scripts arrive, lazy per-island `hydrate` delivery and browser-native `upgrade` instead of one eager bundle, pre-upgrade click capture and replay so early interactions are not lost, a compiler-generated `claim` that adopts the existing DOM in place without a virtual DOM, and production `claim-recovery` when extensions or password managers tamper with server HTML. Component libraries leave that entire pipeline to application glue.
- **Class, decorator and template-literal friction.** Class fields, decorators and tagged `html` templates make simple stateful controls read like framework plumbing. Property types typically have to be declared twice — once in TypeScript and once in a decorator or static property table — and type safety across the template boundary is mostly manual.
- **Runtime tax on static content and unused features.** A component runtime is still a runtime. Static pages often pay for component or hydration machinery they never use, and islands carry feature code that could have been erased at build time.

openElement closes those gaps with one compiler-first model: ordinary TSX pages compile to static HTML with 0 B of page JavaScript, interactive components compile to standard Custom Elements with Signals, Declarative Shadow DOM and on-demand hydration, and the Router owns routing, native forms, CSRF and WinterCG delivery.

## Lighter than Lit — measured on the exact same live widget

Size claims are cheap until they are measured on the same page. This site — `openelement.org` — is built by the repository's own Vite/Rolldown production build. The build measures every island chunk and its full static import closure in raw and `gzip -9` bytes, renders the same live quote widget twice on the homepage, and fails closed if two measurement passes disagree.

The Element lane (`<oe-quote-lane>`) is a compiled Light DOM component with a range slider, steppers, Signals and a shared `Signal<number>` from an ancestor WCCG context scope. The Lit lane (`<oe-lit-quote>`) uses `@openelement/router/lit` with `@lit-labs/ssr-client` hydration and consumes that same signal through the zero-dependency `LitContextController` adapter on the exact same controls. The Shadow DSD hero (`<oe-hero-island>`) is a server-rendered shadow component with an interactive template and package-manager scaffolder, a validated project-name field and an inline copy button. The X-Ray Inspector beside the hero is pure HTML/CSS radio and checkbox controls, so it ships **0 B** of JavaScript and works with JavaScript disabled. **This comparison is scoped to SSR/DSD-hydrated islands**: both lanes start from server-rendered HTML and hydrate it in place, so the number that matters is the full closure needed to take over that HTML, not a client-only widget.

| What the browser ships | Raw | gzip -9 |
| --- | ---: | ---: |
| Framework JS required for first paint | **0 B** | **0 B** |
| Element lane (`oe-quote-lane`, Light DOM, `visible`) | **23,724 B** (23.7 kB) | **9,643 B** (9.6 kB) |
| Shadow DSD hero island (`oe-hero-island`, interactive scaffolder) | **28,082 B** (28.1 kB) | **10,867 B** (10.9 kB) |
| Quote context scope (`oe-quote-scope`, shared signal provider) | **1,816 B** (1.8 kB) | **931 B** (0.9 kB) |
| Pure HTML/CSS X-Ray Inspector (native radios + checkbox, no island) | **0 B** | **0 B** |
| Lit lane (`oe-lit-quote`, same controls, `visible`) | **28,407 B** (28.4 kB) | **10,902 B** (10.9 kB) |
| Homepage initial module graph (`homepage`, scripts + module preloads + static imports) | **34,811 B** (34.8 kB) | **14,509 B** (14.5 kB) |
| Homepage JS on load (`homepageJs`, initial graph + eager `load` island chunks) | **48,257 B** (48.3 kB) | **19,690 B** (19.7 kB) |
| Site search trigger (part of initial graph; dialog + Pagefind load on open) | **1,029 B** | **643 B** |
| Lazy search dialog module (loaded on first open) | 5,651 B (5.7 kB) | 2,351 B (2.4 kB) |
| Pre-paint theme script (site chrome, not framework runtime) | 434 B | 270 B |

With JavaScript disabled, the page still renders its full HTML and Declarative Shadow DOM at 0 B of framework JavaScript. The 434 B theme script is the site's own pre-paint preference bootstrap, not a framework dependency. The production `oe start` server serves the built output with 0 Vite runtime dependency.

The two homepage totals are reported separately and should not be conflated. `homepage` (**34,811 B raw / 14,509 B gzip -9**) is the initial module graph fetched by scripts, module preloads and their static imports; it includes the site's own 1,029 B (643 B gzip -9) search trigger (the 5,651 B / 2,351 B gzip -9 dialog loads on open) and 434 B (270 B gzip -9) pre-paint theme chrome, neither of which is framework runtime. `homepageJs` (**48,257 B raw / 19,690 B gzip -9**) is what the homepage actually downloads on load: the initial graph plus the eager `load`-strategy island chunks (`oe-hero-island` 11,630 B raw / 4,250 B gzip -9 and the `oe-quote-scope` context provider 1,816 B raw / 931 B gzip -9, 13,446 B raw / 5,181 B gzip -9 combined), which is the figure shown on the homepage evidence strip. The X-Ray Inspector is native HTML/CSS and adds no island chunk, while the two `visible`-strategy lanes stay below the fold and are excluded from both totals.

The win is specifically on **SSR/DSD-hydrated islands**. openElement's compiler-generated `claim` attaches listeners and bindings directly to the existing DOM, so the Element closures carry no hydration framework. The Lit lane must ship `@lit-labs/ssr-client` plus its `lit-html` hydration runtime and the thin `LitContextController` adapter — the 14,469 B raw / 5,839 B gzip -9 `lit-hydrate` chunk (14.5 kB / 5.8 kB) — on top of the 13,812 B raw / 4,942 B gzip -9 `lit` runtime, and Lit embeds its `static styles` CSS inside that client JS chunk. openElement's Shadow CSS is linked from the DSD `<template>` and never enters the island JS chunk. To be fair to Lit: a client-only Lit island that skips SSR hydration does not pay for the `@lit-labs/ssr-client` hydration layer and can therefore be smaller than an openElement SSR/DSD closure. The win claimed here is on SSR/DSD-hydrated islands, where compiled `claim` replaces the hydration library.

**The punchline: on SSR/DSD-hydrated islands, openElement is measurably lighter than Lit on both Light DOM and Shadow DSD — while giving you a TSX compiler, fine-grained Signals, full-stack routing, native forms, CSRF, and zero-Vite production serving.**

That is not a blank-widget benchmark. The Element lane lands 23,724 B raw / 9,643 B gzip against Lit's 28,407 B raw / 10,902 B gzip — 4,683 B lighter raw and 1,259 B lighter gzip — with the same slider, steppers and ancestor WCCG context signal. The Shadow DSD hero lands 28,082 B raw / 10,867 B gzip, also below the Lit lane's 28,407 B raw / 10,902 B gzip. The X-Ray Inspector ships 0 B of JavaScript because its four views and snapshot toggle are native HTML/CSS controls. The compiler emits direct DOM recipes and signal bindings; it ships no virtual DOM, no template-literal runtime and no static component JavaScript. Static pages stay at 0 B, and each island pays only for its own compiled closure.

## 10/10 TSX ergonomics without VDOM or `$` magic

The Beta 4 authoring contract removes ceremony without introducing a virtual DOM or compiler-only magic syntax. One `vite.config.ts` owns Vite and framework options; components are ordinary zero-config TSX functions with TypeScript prop types, so application code needs no wrapper object.

```ts
// vite.config.ts
import { openElement } from '@openelement/router/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    openElement({
      tailwind: { theme: ['app/styles/theme.css'] },
      head: {
        title: 'Seat picker',
        description: 'A native Custom Element compiled from TSX.',
      },
    }),
  ],
});
```

```tsx
// app/components/seat-picker.tsx
import { computed, effect, emit, signal } from '@openelement/element';
import './seat-picker.css';

export default function SeatPicker({ price = 24, max = 12 }: { price?: number; max?: number }) {
  const seats = signal(1);
  const total = computed(() => seats.value * price);

  effect(() => {
    document.title = `${seats.value} seats · $${total.value}`;
    emit('seat-change', { seats: seats.value, total: total.value });
    return () => {
      document.title = 'Seat picker';
    };
  });

  return (
    <template shadowrootmode="open">
      <section part="picker" aria-label="Seat picker">
        <button
          type="button"
          aria-label="Remove one seat"
          onClick={() => {
            seats.value = Math.max(1, seats.value - 1);
          }}
        >
          −
        </button>
        <output aria-live="polite">
          {seats.value} × ${price} = ${total.value}
        </output>
        <button
          type="button"
          aria-label="Add one seat"
          onClick={() => {
            seats.value = Math.min(max, seats.value + 1);
          }}
        >
          +
        </button>
      </section>
    </template>
  );
}
```

Use it from a page by importing the component and choosing hydration at the call site:

```tsx
// app/routes/index.tsx
import SeatPicker from '../components/seat-picker';

export default function HomePage() {
  return <SeatPicker price={24} max={12} hydrate="visible" />;
}
```

- **One config file.** `openElement({ tailwind, head })` lives in `vite.config.ts`; there is no second framework config file to keep in sync.
- **Zero-config components, platform-first.** The compiler classifies each function at build time: a module with no client interaction becomes a static server component (0 B JS), while signals, lifecycle hooks, events or refs make it a live native Custom Element island. Light DOM is the default; returning `<template shadowrootmode="open">` (or `"closed"`) opts into Shadow DOM, and `import './seat-picker.css'` attaches the stylesheet inside that shadow root instead of the document head.
- **Inferred primitive props.** TypeScript `props: { price?: number; max?: number }` automatically creates reactive `price` and `max` attributes with kebab-case names, primitive coercion and defaults from destructured parameters. Application components need no property table; published packages use the Layer-2 `defineElement` escape hatch only for external contract metadata such as an explicit public `tag`, a default `hydrate` strategy, or `reflect` / `attribute` overrides.
- **Call-site hydration.** Every live component defaults to `hydrate="load"`; a caller can pass `hydrate="idle"`, `"visible"` or `"only"` on one JSX call site without changing the component. `hydrate` is compiler-reserved, so a user prop with that name fails closed; the deterministic generated tag is recorded in the build ledger and surfaced by `oe explain`.
- **Scoped effects, no wrapper.** A top-level `effect()` inside a compiled component automatically skips SSR, starts on connect, and disposes its subscriptions and returned cleanup on disconnect. `onConnect` remains for imperative host setup and DOM listeners.
- **One-line native events.** `emit('seat-change', { seats: seats.value, total: total.value })` compiles to `host.dispatchEvent(new CustomEvent(...))` on the element host with `bubbles: true` and `composed: true`, and adds no shared runtime helper. Pass `EmitOptions` (`bubbles`, `composed`, `cancelable`) only when you need to override those defaults.
- **Form association and explainability.** Calling `useFormInternals()` inside a component automatically emits `static formAssociated = true` and returns the platform `ElementInternals`. `oe explain <file-or-route>` reports the static/live verdict, trigger, generated tag, root mode, hydration, styles, driver tier and bytes; `oe doctor` checks project health; `oe cem` emits a Custom Elements Manifest.

New app code does not use sidecars: the Beta 3 `export const openElement = { ... }` object and hand-written live tags are deprecated in Beta 4, still compile with `OEC9051`/`OEC9058` warnings during the dual-track window, and are rewritten by `oe migrate beta4` (see the [Beta 3 → Beta 4 migration guide](https://github.com/open-element/openelement/blob/main/docs/architecture/beta4-migration.md)).

## How `hydrate` → `upgrade` → `claim` → `signal` works

The lifecycle follows browser primitives rather than a parallel framework runtime:

1. **`hydrate` schedules delivery.** The call-site strategy decides when the browser fetches and evaluates that island's module chunk: `load` (the default), `idle`, `visible` or `only` (browser-only, skips SSR markup). The HTML and native Declarative Shadow DOM have already painted; `visible` and `idle` keep the chunk off first paint, and static components emit no chunk at all.
2. **`upgrade` is the browser's own Custom Element upgrade.** Evaluating the island module calls `customElements.define`, which upgrades existing hosts in place through the native lifecycle. Before that upgrade, document-level capture records early clicks and replays them once the element connects, so an interaction during script fetch is not dropped.
3. **`claim` adopts existing DOM with zero VDOM.** The compiler generates a claim function for each component. It validates the server-rendered structure and node identity, then attaches event listeners and reactive bindings to the existing DOM instead of clearing and rebuilding it. Input drafts, focus and selection survive because the nodes are never replaced.
4. **`signal` drives fine-grained updates.** After claim, signal reads compile to specific DOM writes. There is no component re-render and no serialized framework state tree; the DOM is the state. If the structure has been tampered with, the production happy path fails closed for unsafe shapes, and only a recoverable mid-tree mismatch dynamically imports the `claim-recovery` chunk to dispose partial subscriptions and recover safely.

This is also why openElement does not need a walled-garden resumability format. Resumability typically serializes a framework-owned event graph and application state into HTML and requires the framework runtime to replay it. openElement instead uses native `customElements.define` upgrade and compiler-generated claim, and stays interoperable with the wider platform: `:root` CSS custom properties cross shadow boundaries, native `CustomEvent`s carry plain data without a bridge, native Shadow DOM uses `<template shadowrootmode>`, and standalone components work anywhere as standard Custom Elements. A Lit component, a compiled Element island and ordinary HTML can share one page without sharing a runtime.

## Get started

The Beta 4 authoring contract ships on the current `1.0.0-beta.3` line:

```sh
npm create @openelement my-app
cd my-app
npm run dev
```

- [Getting started](/start/getting-started/) walks through the starter, your first page and a compiled island.
- [Components](/core/components/) covers zero-config components, call-site hydration, native DSD, inferred props, signals, scoped effects, `emit`, context and the Layer-2 `defineElement` escape hatch for publishable packages.
- [Lit and standalone interop](/guides/interop/) shows shared tokens, native events, Lit DSD SSR and running Element outside Router.
- [Compare openElement](/guides/compare/) and the [FAQ](/guides/faq/) cover trade-offs and common questions; the [error guide](/errors/) documents every diagnostic code.
