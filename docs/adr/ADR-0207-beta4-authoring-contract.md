# ADR-0207: Beta 4 authoring contract — zero-config components, platform DSD, call-site hydration, and Agent-first explainability

- Status: ACCEPTED
- Date: 2027-01-01
- Amends: ADR-0173, ADR-0187, ADR-0205 (install-tree follow-up tracked in B4-12)

## Context

Beta 3 established the three-package line (`@openelement/element`,
`@openelement/router`, `@openelement/create`), direct function pages, WCCG
`context-request` interop, and the lightweight direct-shadow driver. However,
real-world authoring in `www/` and `@openelement/create` exposed five ergonomic
and architectural regressions against OpenElement's product promise
("TSX-compatible compiler-first framework, HTML-first, Agent-friendly,
zero-VDOM"):

1. **Authoring ceremony and split models.** Router islands still required an
   `export const openElement = { root, hydrate, styles, properties }` sidecar
   and hand-written `<my-counter>` tags in pages without `import` or TypeScript
   props checking, while standalone component packages used
   `defineElement(Comp, options)`.
2. **Compiler rules leaking into user code.** Free-identifier restrictions forced
   standard ECMAScript and DOM globals to be written as `globalThis.Math.min`,
   `globalThis.Number`, and `globalThis.setInterval`.
3. **Runtime-optimization cliff distorting idioms.** Because `ref` (and
   `useContext`) caused `directElementFactory` to bail out to the generic
   driver, starter and site examples fell back to imperative
   `host.querySelector(...)` workarounds just to keep small island bundles.
4. **Imperative DOM controllers and global document event buses.** The homepage
   used a `<slot>` shell with 50 lines of `querySelectorAll` / `setAttribute`
   (`oe-xray-tabs`) and `host.ownerDocument.addEventListener('oe-quote-change')`
   with manual `source` echo filtering (`oe-quote-lane` ↔ `oe-lit-quote`).
5. **Runtime and install weight drift.** Beta 3 island closures measured
   9.7–10.4 KB gzip against the 5–6 KB target, and `@openelement/element` pulled
   ~28 MB of `typescript` and `postcss` transitively even for pure runtime
   consumers.

Beta 4 freezes one coherent authoring contract before `B4-02`–`B4-05`, `B4-11`,
`B4-16`, and `B4-17` begin implementation. This record accepts the target
contract only; implementation, tests, and release qualification proceed under
each downstream card.

## Decision

### 1. Zero-config components as the single application authoring model

- A component is a plain TypeScript/TSX function — either `export default` or a
  named export (`export function XrayTab(...)`).
- Default root mode is **Light DOM** (`root: 'light'`).
- Component stylesheets use standard ESM imports (`import './counter.css'`).
- `export const openElement = { ... }` sidecars are **deprecated** in Beta 4
  (kept working with a deprecation warning and codemod across the Beta 4
  migration window, scheduled for removal in Beta 5 / 1.0 RC).
- **Application authoring never requires `defineElement`.** Starter templates,
  homepage components, and core guides must contain zero calls to
  `defineElement`.

### 2. Automatic liveness inference (explainable and fail-closed)

The compiler classifies every component function at build time as **static**
(erased to pure server HTML, `0 B JS`) or **live** (compiled to a Custom
Element island):

- **Live triggers (sufficient conditions):**
  - Reactive primitives: `signal`, `computed`, `effect`, `batch`, `untrack`.
  - Lifecycle and DOM hooks: `onConnect`, `onDispose`, `onError`,
    `onPropertyChange`, `ref`, `useHost`, `useFormInternals`, `emit`,
    `provideContext`, `useContext`.
  - JSX event handlers (`onClick`, `onInput`, `onSubmit`, etc.) or `ref={...}`.
  - Transitive composition of an imported live component when client
    interaction crosses the module boundary (resolved via static import
    metadata / build manifest).
- **Fail-closed boundary:** If liveness or reactivity cannot be statically
  proven (for example, dynamic JSX spread of unknown event handlers
  `{...unknownProps}`, opaque external factories that hide signals without
  manifest metadata, or dynamic tag expressions), the compiler emits a located
  diagnostic (`code`, `loc`, `reason`, `fix`) rather than silently shipping
  broken HTML or over-shipping JS.
- **Dev / Build / SSR / HMR parity:** All four lanes execute the same semantic
  classifier. Every classification decision is written to the build ledger with
  source location and trigger reason, and is queryable via `oe explain`.

### 3. Platform-native Shadow DOM and Form Association

- **Shadow DOM via HTML Declarative Shadow DOM syntax (P1):**
  A component opts into Shadow DOM by returning `<template shadowrootmode="open">`
  (or `"closed"`) as its root JSX element. Standard HTML DSD attributes
  (`shadowrootdelegatesfocus`, `shadowrootclonable`, `shadowrootserializable`)
  are forwarded natively.
  - Ordinary `<template>` elements *without* `shadowrootmode` remain standard
    HTML `<template>` elements.
  - Side-effect CSS imports (`import './hero.css'`) inside a Shadow DOM
    component module automatically attach to that component's shadow root
    (DSD `<link>` / shared `CSSStyleSheet`), never polluting document head.
- **Form Association via `useFormInternals()`:**
  Calling `useFormInternals()` in a component automatically emits
  `static formAssociated = true` on the generated Custom Element class without
  requiring a wrapper declaration.

### 4. Call-site hydration control and default strategy

- **Default strategy:** Every auto-inferred live component defaults to
  `hydrate: 'load'`. Static components emit `0 B JS` and never hydrate.
- **Call-site override:** Callers control *when* a specific island instance
  hydrates directly on the JSX call site:

  ```tsx
  import QuoteLane from '../components/quote-lane';

  <QuoteLane price={24} lang={props.lang} hydrate="visible" />;
  ```

  Supported values: `'load'` (default), `'idle'`, `'visible'`, `'only'`
  (client-only, skips SSR markup for browser-only widgets; authors are still
  encouraged to SSR a stable placeholder and start timers in `effect()`).
- **Reserved prop contract:** `hydrate` is a compiler-reserved prop on live
  island call sites. Declaring a user prop named `hydrate` on a live component
  fails closed at compile time with an actionable diagnostic suggesting a
  domain-specific prop name.

### 5. Unified JSX import (`<MyCounter />`), deterministic tags, and tiered props

Pages and components import components directly and invoke them as standard JSX
(`import Counter from '../components/counter'; <Counter start={3} />`):

- **Deterministic tag generation (in-app components):**
  - Derived deterministically from module/component name in kebab-case with
    canonical prefix rules (for example, `my-counter.tsx` → `oe-my-counter` or
    collision-free short form finalized in `B4-03` ledger tests).
  - Tag collisions across directories fail closed with `code`, `loc`, `reason`,
    and `fix` (or deterministic directory qualification), never silently
    overwriting an earlier custom element registration.
  - Generated tags are recorded in the build ledger and surfaced by `oe explain`.
- **Component packages (npm distribution):**
  - Precompiled component packages built via `@openelement/compiler/package`
    **must** declare an explicit `tag` via Layer-2 `defineElement`, so consumer
    HTML, Vue, and React tags never drift across directory moves or upgrades.
- **Tiered props boundary (compile-time checked with TypeScript):**
  1. **Server page / static parent → live island boundary:** Props cross the
     HTML wire and **must be statically serializable** (primitives, plain JSON
     objects/arrays, and protocol-supported types). Passing functions,
     `Map`/`Set`, class instances, symbols, or cyclic values fails at compile
     time at the JSX call site with `code`, `loc`, `reason`, and `fix`.
  2. **Live component → live child component (client-side composition):**
     Props transfer over DOM properties in-memory; callbacks, objects, and
     `Signal`/`ReadonlySignal` values are permitted and type-checked normally.

### 6. Layer-2 escape hatch: `defineElement` scoped to component packages

`defineElement(Component, options)` remains the **sole** explicit wrapper API
(preserving Beta 3 D2 single escape hatch), narrowed to external Web Component
contract metadata that cannot live on a call site or `<template>`:

```ts
export interface DefineElementOptions<P extends Record<string, unknown>> {
  /** Required for published component packages; optional override in apps. */
  tag?: string;
  /** Default hydration strategy when caller does not pass `hydrate`. */
  hydrate?: 'load' | 'idle' | 'visible' | 'only';
  /** External attribute mapping and host reflection for CSS/HTML consumers. */
  props?: Partial<Record<keyof P, { attribute?: string | false; reflect?: boolean }>>;
  /** Explicit liveness override for opaque/third-party imperative bridges. */
  island?: boolean;
}
```

- `root` and `formAssociated` remain accepted on `defineElement` during the
  Beta 4 compatibility window (matching Beta 3), while `<template shadowrootmode>`
  and `useFormInternals()` are the canonical platform-first authoring forms.
- `styles` is never placed on `defineElement`; standard `import './x.css'` is
  the single style declaration channel (P6).

### 7. Tiered standard global allowlist (no `globalThis.*` boilerplate)

The compiler maintains one canonical allowlist (owned by
`@openelement/compiler`) partitioned into two tiers:

- **Tier 1 — Universal ECMAScript and WinterCG globals (allowed anywhere):**
  `Math`, `Number`, `String`, `Boolean`, `BigInt`, `Array`, `Object`, `JSON`,
  `Intl`, `Date`, `RegExp`, `Map`, `Set`, `WeakMap`, `WeakSet`, `Promise`,
  `Symbol`, `Error`, `TypeError`, `RangeError`, `URL`, `URLSearchParams`,
  `TextEncoder`, `TextDecoder`, `AbortController`, `AbortSignal`, `Headers`,
  `Request`, `Response`, `FormData`, `crypto`, `structuredClone`, `console`,
  `isNaN`, `isFinite`, `parseInt`, `parseFloat`, `encodeURIComponent`,
  `decodeURIComponent`.
- **Tier 2 — Browser/DOM globals (allowed only inside client-only scopes:
  event handlers, `effect`, `onConnect`, `onDispose`):**
  `window`, `document`, `navigator`, `location`, `history`, `localStorage`,
  `sessionStorage`, `performance`, `setTimeout`, `clearTimeout`, `setInterval`,
  `clearInterval`, `requestAnimationFrame`, `cancelAnimationFrame`,
  `queueMicrotask`, `customElements`, `CustomEvent`, `Event`, `HTMLElement`,
  `Element`, `Node`, `ResizeObserver`, `IntersectionObserver`,
  `MutationObserver`, `matchMedia`, `getComputedStyle`.
- Referencing a Tier 2 DOM global in top-level component setup or SSR render
  expressions fails closed at compile time with a diagnostic directing the
  author to move the access into `effect()`, `onConnect()`, or an event handler.

### 8. Cross-framework state interop and zero-JS platform patterns

- **Prefer zero-JS platform primitives first (P1/P4):** Simple disclosure,
  tab/radio switching, and form submission that work natively with HTML and CSS
  should not become JS islands (for example, homepage `oe-xray-tabs` migrates to
  native HTML/CSS radio switching with `0 B JS`).
- **Heterogeneous island state (Element ↔ Lit):** Shared state across sibling
  islands uses an ancestor WCCG `context-request` scope providing a reactive
  signal plus an opt-in, zero-dependency Lit `ReactiveController` adapter —
  never `document.addEventListener(...)` global event buses. `CustomEvent`
  remains the documented escape hatch for opaque third-party black-box elements.

### 9. Agent-first explainability and diagnostics contract

- Every compiler error and warning adheres to `openelement.diagnostics/1` with
  fixed machine-readable fields: `code`, `severity`, `loc` (`file`, `line`,
  `column`), `reason`, and actionable `fix`.
- `oe explain <file-or-route> [--json]` reports: static vs live verdict, exact
  trigger line/symbol, generated tag name, root mode, hydrate strategy,
  attached stylesheets, driver tier (direct vs sliced features), and measured
  closure bytes.
- All CLI commands (`oe explain`, `oe doctor`, codemod) are non-interactive
  under non-TTY stdin and support `--json`.

## One-page API examples and anti-examples

### Day 1 — App component (zero config)

```tsx
// app/components/counter.tsx
import { ref, signal } from '@openelement/element';
import './counter.css';

export default function Counter({ start = 0 }: { start?: number }) {
  const count = signal(start);
  const incBtn = ref<HTMLButtonElement>();

  return (
    <div>
      <button type="button" onClick={() => count.value--}>
        −
      </button>
      <output>{count.value}</output>
      <button ref={incBtn} type="button" onClick={() => count.value++}>
        +
      </button>
      <button
        type="button"
        disabled={count.value === start}
        onClick={() => {
          count.value = start;
          incBtn.current?.focus();
        }}
      >
        Reset
      </button>
    </div>
  );
}
```

```tsx
// app/routes/index.tsx
import Counter from '../components/counter';

export default function HomePage() {
  return <Counter start={3} hydrate="visible" />;
}
```

### Shadow DOM via native DSD (zero `defineElement`)

```tsx
// app/components/hero-island.tsx
import { computed, signal } from '@openelement/element';
import './hero-island.css';

export default function HeroIsland({ lang = 'en' }: { lang?: string }) {
  const name = signal('my-app');
  const valid = computed(() => /^[a-z0-9][a-z0-9._-]{0,39}$/.test(name.value));
  return (
    <template shadowrootmode="open">
      <input
        value={name.value}
        aria-invalid={!valid.value}
        onInput={(e) => (name.value = (e.currentTarget as HTMLInputElement).value)}
      />
    </template>
  );
}
```

### Layer 2 — Publishable npm Web Component package

```tsx
// src/stepper.tsx
import { defineElement, signal, useFormInternals } from '@openelement/element';
import './stepper.css';

function AcmeStepper({ disabled = false }: { disabled?: boolean }) {
  const internals = useFormInternals();
  const qty = signal(1);
  return (
    <template shadowrootmode="open">
      <button
        disabled={disabled}
        onClick={() => {
          qty.value++;
          internals.setFormValue(String(qty.value));
        }}
      >
        {qty.value}
      </button>
    </template>
  );
}

export default defineElement(AcmeStepper, {
  tag: 'acme-stepper',
  props: { disabled: { reflect: true } },
});
```

### Anti-examples (rejected at compile time)

```tsx
// Non-serializable prop crossing server page -> live island boundary
<Counter start={3} onChange={(n) => console.log(n)} />;

// Browser DOM global read during SSR setup
export default function BadWidth() {
  const w = signal(window.innerWidth);
  return <span>{w.value}</span>;
}

// Reserved prop name collision on live island
export default function BadProp({ hydrate }: { hydrate: string }) {
  const n = signal(0);
  return <button onClick={() => n.value++}>{hydrate}{n.value}</button>;
}
```

## Compatibility and migration (Beta 3 → Beta 4)

- **Dual-track window (entire Beta 4 train):**
  - `export const openElement = { ... }` sidecars continue to compile and run
    with a structured deprecation warning pointing to the codemod.
  - Hand-written `<my-counter>` tags for local components continue to resolve
    with a deprecation warning.
  - Published Beta 3 component packages retain ABI compatibility per ADR-0186
    upgrade/rollback tests (`B4-04`, `B4-12`).
- **Automated codemod (`B4-04` / `B4-11`):**
  - Converts `export const openElement` → `import './x.css'`,
    `<template shadowrootmode="open">` (for `root: 'shadow'`), and call-site
    `hydrate="..."`.
  - Converts `<my-counter foo="1" />` in routes → `import MyCounter from '...'`
    and `<MyCounter foo={1} />`.
  - Strips redundant `globalThis.` prefixes on Tier 1 and Tier 2 allowlisted
    globals.

## Design principles and P7 four-question review

1. **Can the platform do it? (P1)** — Yes: Shadow DOM uses native HTML
   `<template shadowrootmode="open">`, styles use ESM CSS imports, interop uses
   Custom Elements and WCCG `context-request`, and zero-JS UI uses native
   HTML/CSS controls.
2. **Can the cost be paid at compile time? (P2)** — Yes: liveness inference,
   deterministic tag derivation, global tier checking, props serializability
   verification, `formAssociated` detection, and feature-sliced runtime imports
   all run at compile time with `0 B` runtime interpreter overhead.
3. **If runtime code is required, does it read like platform code and honor
   WinterTC? (P3)** — Yes: generated modules emit standard `HTMLElement`
   subclasses, DSD adoption, and WinterCG-clean SSR output; Tier 2 DOM globals
   are fenced out of SSR execution.
4. **Closest mature precedents and deliberate differences (P7):**
   - *Astro*: call-site `client:visible` hydration; we adopt call-site
     `hydrate="visible"`, but default to zero-JS via automatic static/live
     proof instead of requiring every interactive component to carry a directive.
   - *Svelte / Solid*: compile-time reactive lowering with signals; we keep
     standard TSX and Custom Element / DSD boundaries rather than a custom
     template language or VDOM.
   - *Lit / WCCG*: standard Custom Elements and `context-request` interop; we
     eliminate class/decorator boilerplate for app code while preserving
     interoperable Custom Element output and `@lit/context` compatibility.

## Consequences

- **Positive:** Eliminates sidecar boilerplate, manual tag strings,
  `globalThis.*` noise, and imperative `querySelector` workarounds across app
  code, starter templates, and `www/`. Keeps `defineElement` scoped cleanly to
  component-package contracts without fragmenting metadata across parallel
  registries (P6).
- **Tradeoffs and risks:**
  - `<template shadowrootmode="open">` as a JSX root requires explicit typing in
    `@openelement/element/jsx-runtime` and clear docs noting that only the root
    element with `shadowrootmode` triggers Shadow DOM.
  - Reserving `hydrate` on live JSX call sites forbids a user prop with the
    exact same name (low collision risk, fail-closed diagnostic).
  - Allowing client-side live-to-live non-serializable props requires careful
    distinction between island roots and composed live children in `B4-03`.
- **Downstream cards governed by this ADR:** `B4-02`, `B4-03`, `B4-04`, `B4-05`,
  `B4-10`, `B4-11`, `B4-12`, `B4-14`, `B4-15`, `B4-16`, `B4-17`.

## References

- [Design principles P1–P8](../architecture/design-principles.md)
- [ADR-0173: Component execution and composition](./ADR-0173-component-execution-and-composition.md)
- [ADR-0187: Component package producer entry](./ADR-0187-component-package-producer-entry.md)
- [ADR-0205: Beta 3 three-package topology](./ADR-0205-beta3-three-package-topology.md)
- [Beta 3 locked specification](../architecture/beta3-spec.md)
