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

The Element lane (`<oe-quote-lane>`) is a compiled Light DOM component with a range slider, steppers, Signals and bidirectional `CustomEvent` sync. The Lit lane (`<oe-lit-quote>`) uses `@openelement/router/lit` with `@lit-labs/ssr-client` hydration on the exact same controls. The Shadow DSD hero (`<oe-hero-island>`) is a server-rendered shadow component with real form controls.

| What the browser ships | Raw | gzip -9 |
| --- | ---: | ---: |
| Framework JS required for first paint | **0 B** | **0 B** |
| Element lane (`oe-quote-lane`, Light DOM) | **23,732 B** (23.7 KB) | **9,728 B** (9.7 KB) |
| Shadow DSD hero island (`oe-hero-island`) | **25,282 B** (25.3 KB) | **10,233 B** (10.2 KB) |
| Lit lane (`oe-lit-quote`, same controls) | **27,352 B** (27.4 KB) | **10,538 B** (10.5 KB) |
| Full homepage initial JS (scripts + module preloads) | **38,626 B** (38.6 KB) | **15,580 B** (15.6 KB) |
| Pre-paint theme script (site chrome, not framework runtime) | 434 B | 270 B |

With JavaScript disabled, the page still renders its full HTML and Declarative Shadow DOM at 0 B of framework JavaScript. The 434 B theme script is the site's own pre-paint preference bootstrap, not a framework dependency. The production `oe start` server serves the built output with 0 Vite runtime dependency.

**The punchline: openElement is measurably lighter than Lit on both Light DOM and Shadow DSD — while giving you a TSX compiler, fine-grained Signals, full-stack routing, native forms, CSRF, and zero-Vite production serving.**

That is not a blank-widget benchmark. The Element lane lands 23,732 B raw / 9,728 B gzip against Lit's 27,352 B raw / 10,538 B gzip — 3,620 B lighter raw and 810 B lighter gzip — with the same slider, steppers and cross-lane event protocol. The Shadow DSD hero lands 25,282 B raw / 10,233 B gzip, also below the Lit lane's 27,352 B raw / 10,538 B gzip. The compiler emits direct DOM recipes and signal bindings; it ships no virtual DOM, no template-literal runtime and no static component JavaScript. Static pages stay at 0 B, and each island pays only for its own compiled closure.

## 10/10 TSX ergonomics without VDOM or `$` magic

Beta 3 removes ceremony without introducing a virtual DOM or compiler-only magic syntax. One `vite.config.ts` owns Vite and framework options; components use ordinary TSX function declarations and TypeScript prop types.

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

export const openElement = {
  root: 'shadow',
  hydrate: 'visible',
  styles: ['./seat-picker.css'],
};

export default function SeatPicker(props: { price?: number; max?: number }) {
  const seats = signal(1);
  const total = computed(() => seats.value * (props.price ?? 24));

  effect(() => {
    globalThis.localStorage.setItem('seat-picker-seats', String(seats.value));
    emit('seat-change', { seats: seats.value, total: total.value });
    return () => globalThis.localStorage.removeItem('seat-picker-seats');
  });

  return (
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
        {seats.value} × ${props.price ?? 24} = ${total.value}
      </output>
      <button
        type="button"
        aria-label="Add one seat"
        onClick={() => {
          seats.value = Math.min(props.max ?? 12, seats.value + 1);
        }}
      >
        +
      </button>
    </section>
  );
}
```

Use it from a page with inferred attributes: `<seat-picker price="24" max="12"></seat-picker>`.

- **One config file.** `openElement({ tailwind, head })` lives in `vite.config.ts`; there is no second framework config file to keep in sync.
- **Minimal sidecar.** `root: 'shadow'` plus `hydrate: 'visible'` and `styles` is enough. `ssr: true` and `dsd: true` are redundant: a shadow root uses server rendering and Declarative Shadow DOM by default.
- **Inferred primitive props.** TypeScript `props: { price?: number; max?: number }` automatically creates reactive `price` and `max` attributes with kebab-case names and primitive coercion. `openElement.properties` is only needed to override defaults, set `reflect: true`, disable an attribute with `attribute: false`, rename an attribute, or declare non-primitive props.
- **Scoped effects, no wrapper.** A top-level `effect()` inside a compiled component automatically skips SSR, starts on connect, and disposes its subscriptions and returned cleanup on disconnect. `onConnect` remains for imperative host setup and DOM listeners.
- **One-line native events.** `emit('seat-change', { seats: seats.value, total: total.value })` compiles to `host.dispatchEvent(new CustomEvent(...))` on the element host with `bubbles: true` and `composed: true`, and adds no shared runtime helper. Pass `EmitOptions` (`bubbles`, `composed`, `cancelable`) only when you need to override those defaults.

## How `hydrate` → `upgrade` → `claim` → `signal` works

The lifecycle follows browser primitives rather than a parallel framework runtime:

1. **`hydrate` schedules delivery.** The sidecar's strategy (`load`, `idle`, `visible`, `media`, `only` or `none`) decides when the browser fetches and evaluates that island's module chunk. The HTML and Declarative Shadow DOM have already painted; `none` emits no client chunk at all, and `visible` keeps the chunk off first paint.
2. **`upgrade` is the browser's own Custom Element upgrade.** Evaluating the island module calls `customElements.define`, which upgrades existing hosts in place through the native lifecycle. Before that upgrade, document-level capture records early clicks and replays them once the element connects, so an interaction during script fetch is not dropped.
3. **`claim` adopts existing DOM with zero VDOM.** The compiler generates a claim function for each component. It validates the server-rendered structure and node identity, then attaches event listeners and reactive bindings to the existing DOM instead of clearing and rebuilding it. Input drafts, focus and selection survive because the nodes are never replaced.
4. **`signal` drives fine-grained updates.** After claim, signal reads compile to specific DOM writes. There is no component re-render and no serialized framework state tree; the DOM is the state. If the structure has been tampered with, the production happy path fails closed for unsafe shapes, and only a recoverable mid-tree mismatch dynamically imports the `claim-recovery` chunk to dispose partial subscriptions and recover safely.

This is also why openElement does not need a walled-garden resumability format. Resumability typically serializes a framework-owned event graph and application state into HTML and requires the framework runtime to replay it. openElement instead uses native `customElements.define` upgrade and compiler-generated claim, and stays interoperable with the wider platform: `:root` CSS custom properties cross shadow boundaries, native `CustomEvent`s carry plain data without a bridge, and standalone elements work anywhere through `defineElement(Comp, { root: 'shadow' })`. A Lit component, a compiled Element island and ordinary HTML can share one page without sharing a runtime.

## Get started

Beta 3 is available on the `1.0.0-beta.3` line:

```sh
npm create @openelement my-app
cd my-app
npm run dev
```

- [Getting started](/start/getting-started/) walks through the starter, your first page and a compiled island.
- [Components](/core/components/) covers the sidecar, inferred props, signals, scoped effects, `emit`, context and standalone `defineElement`.
- [Lit and standalone interop](/guides/interop/) shows shared tokens, native events, Lit DSD SSR and running Element outside Router.
