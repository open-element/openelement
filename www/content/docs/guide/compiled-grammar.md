---
title: 'The compiled module grammar'
lede: 'The authoring grammar of the generated-element lane: what the compiler admits into a component module, and what it refuses instead of falling back at runtime.'
navLabel: 'Module grammar'
order: 15
section: 'Core'
---

This guide covers modules that generate a native Custom Element. The default export defines the host component. Local and imported function components can compose inside it without registering their own tags. Unsupported constructs produce build diagnostics.

This guide uses Alpha19 as its baseline. Examples marked **Alpha20 preview** require the newer compiler. Router examples use `defineIslandConfig`. In a [standalone Vite project](/guide/getting-started) with an explicit `generatedElementSite` mapping, Alpha19 also accepts a plain `openElement` object.

## Moving TSX from Alpha19 to Alpha20

TypeScript checks the types. The component compiler also needs to determine which DOM updates to emit. These four cases failed to compile in Alpha19 and work in the Alpha20 preview.

| What you can write | What to expect |
| --- | --- |
| Nested object parameters with aliases, defaults and rest | Setup reads the values once. A default runs only for `undefined`. |
| An intrinsic JSX spread through a local conditional alias | Both branches must expose the same keys. Later attributes win. |
| A local helper with an early return inside a returning branch | Pass reactive values as arguments so updates reach the helper. |
| A function declared inside a list mapper | It can capture the current row index, including after a keyed reorder. |

Use direct reads such as `props.label` when a property can change after setup. A destructured snapshot or an object copied during setup keeps its original values. A sparse array can be a client update, but a server property seed must survive JSON serialization. Fill missing entries before sending it to the browser.

## The laws

| Law | The compiler admits | The compiler rejects |
| --- | --- | --- |
| One host per module | one default-exported function component plus its `openElement` sidecar | a class default export or a module with no default-exported function (the lane declines it); a default-exported function that is not a component (`OEC9040`) |
| The sidecar is identity | `tag`, `root: 'light' \| 'shadow' \| 'closed'` | invalid root values (`OEIR_GENERATED_ELEMENT_ROOT_INVALID`) |
| Props are a declared table | a typed props parameter (named record or one-level destructuring, including a rest binding or a matching primitive literal default) whose members match `properties` one-for-one | a typed member with no sidecar row, a sidecar row with no typed member (`OEIR_GENERATED_ELEMENT_PROPERTY_MISMATCH`), or unsupported default or nested props patterns (`OEC9042` / `OEIR_GENERATED_ELEMENT_PROPS_TYPE_UNSUPPORTED`) |
| Only primitives take the attribute channel | `string`, `number` and `boolean` rows | an array, object or `trustedHtml` row without `attribute: false` (`OEIR_GENERATED_ELEMENT_PROPERTY_INVALID`) |
| Module scope and bindings | imports, the sidecar, the component, and hoisted local function helpers in the explicit standalone Vite site described below | an unresolved or unsupported module binding (`OEIR_GENERATED_ELEMENT_UNBOUND_BINDING`) |
| Setup and guards | setup resources, ordinary locals, bounded setup-time assignments and conditional early returns | unsupported side effects or resource declarations after a guard (`OEC9041`) |
| The body has a structural root | JSX roots and admitted guard returns, including text on a branch | a text-only root with no JSX structure (`OEC9040`) |
| JSX composes by tag | intrinsic tags, custom-element hosts, a component declared in this same module, and a statically bound default or named function-component import, including aliases and barrel re-exports, from an admitted recipe module (ADR-0185) | an unsupported dynamic or unresolved component value, an uncompiled module, or an export the child module did not admit (`OEIR_LEAF_UNKNOWN_COMPONENT`, `OEIR_GENERATED_ELEMENT_COMPONENT_*`) |
| Attributes are JSX expressions | literal values, dynamic `attribute` / `boolean` / `property` / `class` / `event` / `ref` channels, and spreads whose key set is statically determinable (the typed props record or a setup object literal) | an intrinsic-element spread with an unprovable key set (`OEC9042`); a dynamic `style` channel, or a literal class next to a dynamic class (`OEIR_LEAF_UNSUPPORTED_ATTRIBUTE`, `OEC9042`) |
| Branches include JSX, text or null | supported conditional JSX and text branches | unsupported dynamic shapes receive a source-located diagnostic |
| `innerHTML` is out of this lane | nothing — see below | any `innerHTML` sink (`OEC9044`) |
| Lifecycle is intrinsic calls in root setup | `onConnect`, `onDispose`, `onPropertyChange`, `onError` in the root body | a hook no retained body owns (`OEIR_LEAF_INVALID_ARTIFACT`) |
| A page is a server function | a route component wrapped by `definePage`, with local values, guards and statically admitted imported children | event handlers or unsupported dynamic component values (`OEC9031`, `OEC9032`) |

## One host per module

Default-export the host function and name its sidecar `openElement`. Import shared helpers, tables and constants from ordinary modules. The standalone Vite example below also supports hoisted local functions.

```tsx
// app/islands/my-card.tsx
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'my-card',
  root: 'shadow',
  hydrate: 'idle',
  ssr: true,
  properties: { title: { default: '' } },
});

export default function MyCard(props: { title: string }) {
  return (
    <article>
      <h2>{props.title}</h2>
      <slot></slot>
    </article>
  );
}
```

```text
// The compiler requires a default-exported function.
export function MyCard() { return <article></article>; }

// refused: a default-exported function that returns a non-JSX value — OEC9040
export default function MyCard() { return 'not a component'; }
```

## The sidecar declares identity and root

The sidecar's `tag` names the custom element and `root` selects where its content renders. `'shadow'` is an open declarative shadow root, `'closed'` an encapsulated one, and `'light'` renders into the document tree.

```tsx
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  // Identity lives here, not on a decorator: the lane reads this table as the
  // element's whole declaration.
  tag: 'my-badge',
  root: 'light',
  properties: { tone: { default: 'neutral' } },
});

export default function MyBadge(props: { tone: string }) {
  return <span class='badge'>{props.tone}</span>;
}
```

When the compiler is given an explicit generated-element site, `export const openElement` may also be a direct object literal wrapped in parentheses, `as const`, or `satisfies`. The underlying value must still be a static object literal. Router automatic discovery continues to use its existing policy helper. Dynamic policy values remain unsupported.

`root` also decides what the build can emit for the module. A shadow root gets a compiler-owned host producer (`<Name>__ssrHost`) that the server renders into a `<template shadowrootmode>`; a light root gets none, because there is no template to produce. That asymmetry is why a light-root component can be nested in a page but cannot itself be a generated page root — a light *page* uses the server-function form below.

```text
// emitted shape, shadow root: a content-only <Name>__ssr plus a host producer
export function MyCard__ssrHost(props, lightChildren) { … }

// emitted shape, light root: no host producer at all
// (nothing to wrap — the children are ordinary document nodes)
```

## Props are a declared table

A component's inputs cross the typed `props` channel: every typed member must have a `properties` row in the sidecar, and every row must name a typed member. A locally written, non-generic object type can use a named record (`props: { start: number }`) or one-level destructuring. With simple destructuring (`{ start }: { start: number }`), member reads retain the existing live props semantics; a local initialized from one remains a setup snapshot.

A pattern with rest, such as `{ label, ...rest }: { label: string; count: number }`, instead runs native destructuring once during setup. Both the named binding and `rest` are snapshots, and `rest` excludes `label`; subsequent property updates do not refresh either binding.

**Alpha20 preview · Nested patterns.** For an object property `data` declared with `attribute: false`, you can write `{ data: { name: alias, title = alias.toUpperCase(), ...rest } }`. These bindings capture a snapshot during setup. The default runs only when `title` is `undefined`. Both `null` and the empty string keep their original values.

Without rest, a matching string, number or boolean literal default keeps direct JSX reads live. For example, `{ count = 0 }: { count?: number }` starts at zero and `<span>{count}</span>` updates after a property write. A sidecar default takes precedence. With neither default, a required primitive starts at its type’s zero value, an optional string stays `undefined` until supplied, and an optional number or boolean fails the build.

For a JavaScript `.jsx` component, declare the same props with JSDoc, for example `/** @param {{ label: string }} props */` above the function. The sidecar still needs a `label` row.

In the explicit standalone Vite generated-element site, a relative `import type` can supply a resolvable props alias without adding a runtime import. A local type explicitly exported through a named export list may be imported under its exported name, including an alias; a named import of a type exported only as default is refused. Resolution follows the applicable TypeScript project options; if the owning project cannot be determined safely, including an unresolved project reference, the build rejects the type instead of silently choosing a fallback declaration. This does not promise the same resolution for raw compiler calls, arbitrary imported types, or generic types.

```tsx
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'my-counter',
  root: 'shadow',
  properties: {
    // The server and browser start from the same explicit value.
    start: { default: 0 },
  },
});

export default function MyCounter(props: { start: number }) {
  return <div class='counter-row'><span id='count'>{props.start}</span></div>;
}
```

The destructured spelling reads the same members directly; the compiler lowers it
onto the same record, so the sidecar table and the update semantics are unchanged:

```tsx
export default function MyCounter({ start }: { start: number }) {
  const initial = start; // setup snapshot (ordinary local)
  return <div class='counter-row'><span id='count'>{start}</span><i>{initial}</i></div>;
}
```

```text
// rejected: the typed member `other` has no sidecar row — PROPERTY_MISMATCH
export default function MyCounter(props: { start: number; other: number }) { … }

// rejected: a sidecar row the props parameter never declares — same diagnostic
export const openElement = defineIslandConfig({
  tag: 'my-counter',
  properties: { start: { default: 0 }, extra: { default: '' } },
});
```

### Which rows take an attribute

A row's `attribute` channel is the attribute side of the property: `reflect: true` writes back, `attribute: false` declares a property with no attribute at all, and an omitted `attribute` derives the kebab-cased name. Only `string`, `number` and `boolean` are admitted — no converter, no array or object wire — so a non-primitive row must say `attribute: false` explicitly instead of leaving the build to guess a JSON encoding.

```tsx
import { defineIslandConfig } from '@openelement/router';

interface Row {
  id: string;
  label: string;
}

export const openElement = defineIslandConfig({
  tag: 'my-list',
  properties: {
    heading: { default: '' },
    // No attribute or JSON wire carries a row list: the value arrives through
    // the props projector, so the row declares itself property-only.
    rows: { attribute: false, default: [] },
  },
});

export default function MyList(props: { heading: string; rows: Row[] }) {
  return (
    <section>
      <h2>{props.heading}</h2>
      <ul>
        {props.rows.map((row) => <li key={row.id}>{row.label}</li>)}
      </ul>
    </section>
  );
}
```

```text
// rejected: a non-primitive row with no explicit attribute: false — PROPERTY_INVALID
export const openElement = defineIslandConfig({
  tag: 'my-list',
  properties: { rows: { default: [] } },
});
```

## Module scope and bindings

State, contexts and shared tables can live in plain `.ts` modules and be imported. A component-body read of an unsupported module-local value is refused as an unbound binding.

```ts
// app/lib/lab-context.ts — a plain module owns module-level state, the token,
// and the binding tables a compiled component cannot carry itself
import { createContext, signal } from '@openelement/element';

export const labA = signal(0);
export const LabCtx = createContext<string>(Symbol('lab-ctx'), 'lab-default');
```

```tsx
// app/islands/element-lab.tsx
import { defineIslandConfig } from '@openelement/router';
import { labA } from '../lib/lab-context.ts';

export const openElement = defineIslandConfig({
  tag: 'element-lab',
  root: 'shadow',
  properties: { summary: { default: '' } },
});

export default function ElementLab(props: { summary: string }) {
  // `labA` is imported, so the reference resolves to module scope; a `const`
  // declared in THIS file would be an unbound binding and fail the build.
  return <p>{props.summary} — lab A at {labA.value}</p>;
}
```

```text
// rejected: top-level state in the component module — the body's read of
// `count` becomes an unbound host binding, OEIR_GENERATED_ELEMENT_UNBOUND_BINDING
const count = signal(0);

```

For the standalone Vite plugin with an explicit generated-element site, a direct object policy and one directly default-exported function root, an otherwise-unbound reference can resolve to a same-module hoisted function declaration. The plugin retains the original TypeScript preamble, preserving relative import order, side effects and module evaluation order. Vite processes the retained TypeScript. This admission requires a safe preamble and collision-free generated names. Dynamic function values, unsafe references to the consumed root or policy, runtime JSX and `eval` remain outside this form. Raw compiler calls and cross-module roles do not acquire this standalone site behavior.

## Setup declares state, early-return guards, one final output

The component body is a setup function, not a general method. It may declare `signal` and `computed` values, plain `const` bindings, arrow helpers, and the lifecycle intrinsics. Then it either ends with one `return` of one JSX element — or it spells the early-return shape a business component usually needs:

```tsx
export default function CustomerList(props: { denied: boolean; empty: boolean; label: string }) {
  const label = props.label;
  if (props.denied) return <p class="denied">No access</p>;
  if (props.empty) return <p class="empty">None yet</p>;
  return <p class="full">{label}</p>;
}
```

Each `if (<condition>) return <JSX/>;` is a guard: the condition is evaluated in authored order, the first true one renders its branch, and the final `return` is the fall-through branch. An `else if` / `else return <JSX/>` chain is admitted too, and the chain may be total (no final `return`) when every path returns; a one-return block (`if (x) { return <jsx/>; }`) is the same shape with braces. Guards are lowered to the same conditional block an inline `{cond ? <A/> : <B/>}` already produces, so SSR renders the authored branch, the claim adopts it in place, and a later condition change replaces the branch and releases the previous branch's DOM and subscriptions.

A returning guard block, or the terminal continuation after an early return, can declare a plain `let` followed immediately by direct assignments to that same local before returning. Its initializer and assignment inputs must be snapshots. For example:

```tsx
if (props.active) {
  let label = String('re');
  label += 'ady';
  return <span>{label}</span>;
}
return <p>waiting</p>;
```

These operations run in authored order when the path is entered, including normal short-circuit assignment behavior. They produce setup snapshots. Writes to outer locals, nonadjacent writes, reactive inputs, nested writes, and later writes or captures in a handler or render remain unsupported.

A non-returning `if` may also update a setup-local snapshot before the final JSX return, for example `let label = props.label; if (label === 'x') label = 'y';`. The condition and assignments run in source order during setup; they do not make the local reactive. Writes that escape setup, including writes from an event callback, remain rejected.

The boundaries: a derived local stays a SNAPSHOT (a `const` read of props is evaluated once per setup, not re-run on update — use `computed` for a reactive derivation); ordinary local declarations after a guard run only on its continuation; resource declarations after a guard and standalone side effects are refused; guard returns may also produce supported text expressions; and a `return` after a total chain is refused as unreachable. A nested `function` declaration is outside the admitted statement grammar, and a component-guard `if` cannot appear inside JSX (only expressions can).

```tsx
import { computed, signal } from '@openelement/element';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ tag: 'my-profile', properties: { name: { default: '' } } });

export default function MyProfile(props: { name: string }) {
  // Signals live in setup scope: the runtime keeps this record for the whole
  // element lifetime, so a reconnect re-reads the same source.
  const visits = signal(0);
  const greeting = computed(() => `Hello, ${props.name}`);

  return (
    <section>
      <h2>{greeting.value}</h2>
      <p>visits: {visits.value}</p>
    </section>
  );
}
```

```text
// rejected: a nested function declaration — OEC9041
export default function MyProfile() { function fmt(v: number) { return String(v); } return <p>{fmt(1)}</p>; }

// admitted: a declaration after the first guard runs on its continuation
export default function P(props: { ok: boolean }) { if (props.ok) return <b>a</b>; const x = props.ok; return <p>{x}</p>; }

// rejected: a side effect in a guard branch — OEC9041 (a branch is one return)
export default function P(props: { ok: boolean }) { if (props.ok) { props.ok; return <b>a</b>; } return <i>b</i>; }

// rejected: no JSX return at all — OEC9040
export default function MyProfile() { return 'hello'; }
```

Note what is *not* restricted here: a `const` computed from props before the guards is admitted (`const text = props.label + '!'`), and an arrow helper is admitted where a `function` declaration is not. The two lanes differ on purpose — the function frontend admits expression-shaped setup, not statement-shaped setup.

**Alpha20 preview · Local helpers.** A returning branch or a list's `map` callback can declare a function with an early return. For example, declare `function display(value: string) { if (value) return value; return 'empty'; }` inside the branch and render `{display(props.label)}`. Pass reactive values explicitly. A list helper can also read the current callback's index.

## JSX composes by tag

A bounded setup-time choice can select between two same-module, parameterless passive function components: `const View = condition ? A : B;` followed by `<View />`. An inline plain object with exactly those two components is also admitted when indexed by a conditional choosing two distinct literal keys, for example `({ a: A, b: B })[condition ? 'a' : 'b']`. The key must be one of the two own entries; arbitrary dynamic lookup and special prototype names such as `__proto__` are not admitted. Either choice is evaluated once during setup and the binding may only be used as a JSX tag. It does not turn arbitrary component values, imported choices, or later reactive reselection into supported composition; write an admitted JSX conditional when the branch needs to update.

Markup names HTML tags, custom-element hosts and same-module components. A custom-element host is looked up by its registered tag, so the host module imports the child's module to register it; a sibling component declared in the same file is admitted by identifier.

A component imported from *another* module composes through the cross-module function-component slice (ADR-0185): the import must be statically resolved to an admitted function-component export; default and named imports, aliases and barrel re-exports are supported, and the child module must be one this build compiles as a component recipe module. The child module then exports frozen mount/claim/SSR entries and no element class — the island module stays the one owner of the custom element. The child itself stays inside the recipe-child grammar: a named or one-level destructured props parameter, primitive text and attribute slots, the caller-owned `props.children` projection, its own per-projection `signal`/`computed`/`local`/`ref` resources (with the `event`/`ref` DOM write channels — see *Own state* below), and JSX references to other admitted recipe modules (without a fixed composition-depth limit). It still owns no `context`/`host` resources, conditions, lists, lifecycle intrinsics or reusable JSX values. Dynamic component values, an unresolved module, a non-admitted export, a module admitted in two roles, a cyclic recipe graph, and a children-projecting child referenced with no JSX children all fail closed with a coded diagnostic at the authored tag or import.

In an island, for example, a barrel can export a default and a named alias of the same child:

```tsx
// card.tsx
export default function Card(props: { label: string }) { return <strong>{props.label}</strong>; }
// barrel.ts
export { default, default as NamedCard } from './card.tsx';
// island module (inside its JSX)
import Card from '../components/barrel.ts';
import { NamedCard as AliasCard } from '../components/barrel.ts';
// <Card label='Default' /><AliasCard label='Named' />
```

These are static recipe bindings in an island; server function pages use their own admission rules, so do not assume every barrel form works there.

**Own state.** A recipe child may declare its own `signal`, `computed`, `local` snapshot and `ref` handle resources, plus the client-only DOM write channels that make them observable (`onClick`-style event attributes and `ref={handle}`). The child has no shell instance and its caller supplies no bindings record, so each resource is created **once per projection** at the head of the child's own mount/claim body and once per render inside its SSR producer — the same evaluated-once position a setup local already has — and its tracked slots subscribe on the projection scope the parent created. Updates therefore re-render only the child's own slots, and the parent's `dispose` releases the child's subscriptions with its own. The claim re-creates the state from the *same* initializer, so an initializer whose value the server cannot reproduce (`Math.random()`, `Date.now()`, a zero-argument `new Date()`/`Date()` call) is refused with `OEIR_GENERATED_ELEMENT_RECIPE_COMPONENT_NONDETERMINISTIC` — the rendered bytes and the claimed state must describe one value. This shape adds **no setup member**: the frozen entry stays the four-member ABI v1 object and the parent side is unchanged (one static import, the shipped `{ bindings, propDeps }` child host record). Parent-prop updates still refresh the child's prop slots through the shipped per-read getter/`propDeps` channel, independently of the child's own state. `context`/`host` resources, lifecycle intrinsics, conditions, lists and reusable JSX values remain outside this slice, and the precompiled package producer keeps its pre-slice refusal of own state.

**Editing a shared child in dev.** A child-module edit re-derives the host recipe graph. When the edit changes the derived facts (for example the referenced export disappears) every consumer island and recipe module compiled from the old facts is invalidated in both dev environments and the page fails closed with the compiler's coded, source-located diagnostic until the edit is reverted — no stale import, no restart. When the edit leaves the facts identical, the child is re-compiled and takes the bounded full-reload path, so the consumer island re-renders with the new child bytes and the server and client module graphs agree (no claim mismatch). The hot-update shape comparison compiles the module with the same admission facts as the transform (`props.children`, the recipe resolver and own state), so an edit whose emitted text is unchanged keeps ordinary Vite HMR instead of forcing a reload.

`props.children` is a **caller-owned** value. The parent's JSX children are lowered into one mount recipe; the child inserts it at each `{props.children}` projection, claims the server bytes in place with the same node identity as inline JSX children, and the parent's ownership tree releases the child-owned range on dispose. SSR renders the parent's generated children renderer synchronously into the child's bytes, and an update inside the projected content is the children recipe body's own subscription work. The channel rides the ordinary `props.children` slot: the frozen entry stays the four-member ABI v1 object, `ssr(props, host)` keeps its signature, and no third phase argument is introduced. A children *prop value* (`children={…}`) is not the projection channel and is refused.

```tsx
import { defineIslandConfig } from '@openelement/router';
import './my-counter.tsx';

/** A same-module child: declared here, so the lane can read its props shape. */
function ChildCard(props: { label: string }) {
  return <b class='child'>{props.label}</b>;
}

export const openElement = defineIslandConfig({ tag: 'my-dashboard', properties: { label: { default: '' } } });

export default function MyDashboard(props: { label: string }) {
  return (
    <section>
      <ChildCard label={props.label} />
      <my-counter count={3}></my-counter>
    </section>
  );
}
```

```text
// child-card.tsx — the child module: one NAMED function-component export and no
// element class. The compiler emits its frozen recipe entry.
export function ChildCard(props) { return <p class="card">{props.label}</p>; }
export default ChildCard;

// admitted: a named import of that export. The island emits ONE static import of
// the frozen entry and calls its mount/claim/SSR phases.
import { ChildCard } from './child-card.tsx';
export default function MyDashboard() { return <div><ChildCard label="x" /></div>; }

// Also admitted when the child module has a default component export:
import ChildCard from './child-card.tsx';
export default function MyDashboard() { return <div><ChildCard label="x" /></div>; }
```

```tsx
// app/islands/customer-form.tsx — one cross-module child with JSX children
import { defineIslandConfig } from '@openelement/router';
import { CustomerFields } from '../components/customer-fields.tsx';

export const openElement = defineIslandConfig({ tag: 'crm-customer-form', properties: { name: { default: '' } } });

export default function CustomerForm(props: { name: string }) {
  return (
    <CustomerFields label='Customer'>
      <input name='name' value={props.name} />
    </CustomerFields>
  );
}
```

```text
// app/components/customer-fields.tsx — the child projects the children channel
// exactly where it is authored, with the caller's node identity.
// this module may also compose another admitted recipe module (its own static
// import of that frozen entry — the graph closure admits the grandchild module).
import { FieldGroup } from './field-group.tsx';
export function CustomerFields(props: { label: string }) {
  return <fieldset class='fields'><FieldGroup label={props.label} />{props.children}</fieldset>;
}

// rejected in the parent — OEIR_LEAF_MISSING_CHILDREN: the child projects
// props.children but this reference passes no JSX children.
// rejected in a recipe child — OEIR_GENERATED_ELEMENT_RECIPE_COMPONENT_UNSUPPORTED:
// conditions, lists, context/host resources, lifecycle intrinsics, reusable JSX
// values, a same-module component reference, non-event DOM write channels; a
// PRECOMPILED package component may not project children (the frozen package ABI
// v1 has no caller-owned children channel) and keeps refusing own state.
// rejected in a recipe child — OEIR_GENERATED_ELEMENT_RECIPE_COMPONENT_NONDETERMINISTIC:
// own-state initializers that read a wall clock or RNG (the server renderer and
// the claim would evaluate different values).
// rejected as a graph fact — OEIR_GENERATED_ELEMENT_COMPONENT_MODULE_CYCLE at the
// authored import; OEIR_GENERATED_ELEMENT_MODULE_ROLE_CONFLICT when the target is
// also admitted as an island.
```

## `innerHTML` is out of this lane

The generated lane has no `innerHTML` sink. The `trustedHtml` capability contract was a class-authoring mechanism, and the function frontend refuses the sink outright rather than shipping a weaker trust rule. A component that must inject first-party markup belongs on the server-function page lane, which does admit the sink.

```tsx
// app/routes/post.tsx — a server function page, the ONE form that admits innerHTML
import { definePage } from '@openelement/router';
import { type TrustedHtml } from '@openelement/element';

export function PostPage(props: { title: string; html: TrustedHtml }) {
  return (
    <main>
      <h1>{props.title}</h1>
      {/* post.html is markdown authored in this repo — the trust decision is
          made where the value is produced, not at the sink. */}
      <article class='post-body' innerHTML={props.html} trustedHtml></article>
    </main>
  );
}

export default definePage(PostPage, { head: { title: 'Post' } });
```

```text
// rejected in a generated component — OEC9044, the sink is not admitted there
export default function MyArticle(props: { body: TrustedHtml }) {
  return <div innerHTML={props.body} trustedHtml></div>;
}
```

## Text is an expression

A text position admits an expression: a property read, a signal read, a method call, arithmetic. The compiler lowers it into a tracked slot, so it refreshes when the value it reads changes and refreshes nothing else. Keep the expression cheap and total — it runs on every update of what it reads, and it must not throw, because a throw in an update-phase write escapes to `onError`.

```tsx
import { signal } from '@openelement/element';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ tag: 'my-total', properties: { label: { default: '' }, price: { default: 0 } } });

export default function MyTotal(props: { label: string; price: number }) {
  const quantity = signal(1);
  return (
    <p>
      {props.label.trim()}: {props.price * quantity.value}
    </p>
  );
}
```

A text expression creates a reactive slot and updates independently of its surrounding DOM. A derived value used in more than one place is still better as a `computed` so the derivation runs once.

## Branches are JSX, text, or null

One conditional-arm grammar serves every position of a function component: a child slot `{…}`, a guard arm (`if (…) return X;`), a `switch` arm, a concise expression body (`const P = (props) => X;`) and a straight-line `return`. An arm is a JSX element, a self-closing element or a fragment; nothing (`null`, `undefined` or `false`); or a text value — a string literal, a number, `true` or a text read (a declared prop, a signal read, a local, or concatenation and interpolation of text operands). A ternary arm may also be a nested conditional or `&&` whose own arms follow the same rule. In `a && b`, `a` is the test and `b` is a JSX element or nothing. Any other arm — a call, an object literal — is refused with `OEC9042`. Guard and mixed JSX/text returns preserve their authored order; a text-only root without JSX structure remains outside this element lane.

```tsx
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ tag: 'my-status', properties: { ready: { default: false } } });

export default function MyStatus(props: { ready: boolean }) {
  return (
    <div>
      {props.ready ? <b data-state='ready'>Ready</b> : <i data-state='waiting'>Waiting</i>}
    </div>
  );
}
```

```text
// admitted: a child-slot conditional whose every arm is a text value is one text expression
export default function MyStatus(props: { ready: boolean }) { return <div>{props.ready ? 'yes' : 'no'}</div>; }

```

```text
// rejected: a branch whose value is a call — OEC9042
export default function MyStatus(props: { ready: boolean }) { return <div>{props.ready ? <b data-state='ready'>Ready</b> : String(props.ready)}</div>; }
```

## Handlers are functions

Pass a function to an event attribute, for example `onClick={props.on}` or `onClick={() => props.on()}`. Writing `onClick={props.on()}` calls it during binding. You can call global `fetch` directly in an inline native event callback or in a synchronous or asynchronous handler declared inside the component with `function` or a `const` arrow. The compiler must verify that the named handler is used only as a native listener. This rule excludes module-level handlers, setup code and SSR.

```tsx
import { signal } from '@openelement/element';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ tag: 'my-toggle', properties: { enabled: { default: false } } });

export default function MyToggle(props: { enabled: boolean }) {
  const clicks = signal(0);

  const toggle = () => {
    clicks.value = clicks.value + 1;
  };

  return (
    <button type='button' onClick={toggle}>{props.enabled ? <b>on</b> : <i>off</i>}</button>
  );
}
```

In a keyed list, use `onClick={row.handler}` or an inline callback on a native element. A reused node keeps its listener and receives the current handler. You can change `row.label`. To keep handlers consistent, the compiler rejects reassignment of the captured row, index or mapper locals. List entries reject `ref`. Custom-element hosts and component references reject event and ref bindings. Server function pages cannot bind events.

## Attributes are literals or admitted channels

Intrinsic elements accept literals and six dynamic channels, `attribute`, `boolean`, `property`, `class`, `event` and `ref`. Use `class` for CSS classes. Strings and numbers become text, arrays flatten in order, and records contribute their truthy keys in sorted order. Values of `null`, `undefined` and `false` contribute no tokens. An empty result removes the attribute. Combining a literal `class` with a dynamic or spread-supplied `class` on the same element fails with `OEC9042`. Use a literal for `style`.

In Alpha19 a JSX spread is admitted only when its KEY SET is statically determinable at the
JSX site: the component's typed props record (`<input {...props} />`) or a
component-local `const attrs = { … }` object literal (`<input {...attrs} />`).
The spread lowers to explicit per-channel writes in source order, so SSR, claim
and update run the same per-attribute rules the explicit spelling does, and a
later explicit attribute (or spread key) overrides an earlier entry for the same
DOM name — a spread before `name="fixed"` never wins, a spread after it does.
Attribute values keep the channel's own removal rule (an `undefined`/`null`
spread member removes the attribute; a boolean member keeps presence semantics
and never renders `"false"`), `class` keeps the value-shape rule above (one
class carrier per element, including a spread-carried `class`), and a
function-valued spread member installs as the explicit event channel does (no
SSR bytes). An `attrs` spread is a setup SNAPSHOT: a later change to a member
does not rewrite that attribute (use the typed `props` record for live values). Everything else refuses with the existing codes: a source whose keys cannot be proven (a call, an imported
object, a destructured props member, a rest/namespace member), a computed,
method or nested-spread object member, and the reserved `key`/`ref` channels.

**Alpha20 preview · Conditional spreads.** The compiler can follow local aliases when both alternatives have the same keys. Here `attrs` captures the setup value and the later `title` always wins. Mutating the object through an alias triggers `OEC9042`.

```tsx
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'proof-spread',
  root: 'shadow',
  hydrate: 'load',
  properties: { active: { default: true } },
});

export default function Proof(props: { active: boolean }) {
  const base = { title: 'first', id: 'one' };
  const alias = base;
  const attrs = props.active ? alias : { title: 'other', id: 'two' };
  return <p {...attrs} title="last">ok</p>;
}
```

```tsx
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'my-link',
  properties: { href: { default: '/' }, active: { default: false } },
});

export default function MyLink(props: { href: string; active: boolean }) {
  return (
    // The reactive class channel: a string, the only value this example needs.
    // An array (`[props.tone, props.active && 'is-active']`) and a record
    // (`{ link: true, 'link-active': props.active }`) are admitted value shapes.
    <a class={props.active ? 'link link-active' : 'link'} title={`See ${props.href}`}
       href={props.href} data-active={props.active}>
      Docs
    </a>
  );
}
```

```text
// admitted: a typed props spread has statically known keys
export default function MyLink(props: { href: string }) { return <a {...props}>Docs</a>; }

// rejected: `style` takes a literal only — a dynamic value is outside the leaf
// slice, OEIR_LEAF_UNSUPPORTED_ATTRIBUTE
export default function MyLink(props: { color: string }) {
  return <a style={props.color}>Docs</a>;
}

// rejected: one class value per element — a literal class and a dynamic class
// on the same element are ambiguous, OEC9042
export default function MyLink(props: { active: boolean }) {
  return <a class='link' class={props.active ? 'link-active' : undefined}>Docs</a>;
}
```

```text
// rejected: a spread needs a statically determinable key set — an untyped props
// parameter, a call, an imported object or a destructured member is OEC9042
export default function MyLink(props) { return <a {...props}>Docs</a>; }

// admitted: a statically resolved component can receive a props spread
export default function MyLink(props) { return <Child {...props} />; }
```

## Lifecycle is intrinsic calls in root setup

Import lifecycle intrinsics from `@openelement/element` and call them at the top level of the component body. The compiler lowers them into the retained instance factory. `onConnect` runs on each connection before the generated body mounts fresh DOM or claims server markup. Its returned cleanup runs on disconnect. `onDispose` runs when the retained instance is torn down. The compiler admits nested hooks in retained hostless bodies and rejects hooks without a retained owner with `OEIR_LEAF_INVALID_ARTIFACT`.

```tsx
import { onConnect, onDispose, useHost } from '@openelement/element';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ tag: 'my-probe', root: 'shadow', hydrate: 'visible', ssr: true });

export default function MyProbe() {
  // This callback receives the host element.
  const host = useHost();

  onConnect((env) => {
    host.setAttribute('data-ready', '1');
    // The per-connection signal aborts before connection cleanups on disconnect.
    env.signal.addEventListener('abort', () => host.removeAttribute('data-ready'));
  });

  onDispose(() => {
    host.removeAttribute('data-ready');
  });

  return <span class='probe'>probe</span>;
}
```

`onPropertyChange(cb)` runs after a declared row commits a new value, and `onError(cb)` handles errors for the element. Read the owning element through a setup binding (`const host = useHost()`). To access a DOM node from a callback, pass a `ref()` handle to the node's JSX `ref` attribute. Its `current` is set on attach, cleared on detach, and can be read in callbacks without creating a reactive subscription.

```tsx
import { onPropertyChange, ref } from '@openelement/element';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ tag: 'my-field', properties: { value: { default: '' } } });

export default function MyField(props: { value: string }) {
  const input = ref<HTMLInputElement>();

  onPropertyChange((event) => {
    // `name` and `value` are the committed row — the change channel the class
    // lane spelled as a property setter.
    if (event.name === 'value' && input.current) input.current.value = String(event.value);
  });

  return <input ref={input} value={props.value} />;
}
```

### The error boundary is element-scoped

`onError(cb)` is the author-facing boundary of **one generated element**. It runs when a value escapes that element's own work: the connect/claim pass (mount, claim, setup and the `onConnect` replay) or an update-phase write (a tracked slot refresh, or a DOM event handler dispatched inside the compiled body). Each generated element handles its own errors.

```tsx
import { onError } from '@openelement/element';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ tag: 'my-widget', hydrate: 'idle', ssr: true });

export default function MyWidget() {
  onError((env) => {
    // `env.error` is the thrown value exactly as thrown, never wrapped; a
    // handler that itself throws REPLACES it as the error that surfaces.
    env.host.setAttribute('data-failed', '1');
  });

  return <p>widget</p>;
}
```

A catching handler changes only whether the error escapes. A connect-phase failure still leaves the element in its defined post-failure state (no projection, no listeners) and a later reconnect retries from scratch; an update-phase failure leaves the previously written DOM in place with the subscription still live. With no registered handler, the throw surfaces unchanged. The callback is client-owned: it is erased into the compiled module and never runs during a server render.

## A page is a server function

For a page, the route module declares the component itself and wraps it with `definePage`. The function is exported from this module, passed by identifier, and lowered by the server-function lane into a generative HTML constructor — so it is server-only by construction and ships no component state. This is the form a light-root page uses, because a light generated component has no DSD host producer to be a page root.

```tsx
// app/routes/about.tsx
import { definePage } from '@openelement/router';

export const loader = async () => ({ title: 'About' });

export function AboutPage(props: { title: string }) {
  return (
    <main>
      <h1>{props.title}</h1>
    </main>
  );
}

export default definePage(AboutPage, { head: { title: 'About' } });
```

You can name the props parameter `p`, `props`, or another supported identifier. The helper names `__h`, `__t`, and `__ssr` are reserved. For example, with `p` as the parameter, `{p.claim ? <form title={p.title}>{p.label}</form> : null}` renders the form only when selected. The server escapes the title and label in their respective contexts. The `null` branch emits no markup.

In a server page’s JSX children, a nested ternary can select an element or `null`. For example, `{p.hidden ? null : p.closed ? <b>Closed</b> : <i>Open</i>}` skips the read of `p.closed` when the row is hidden.

A keyed list can combine row fields and literals in escaped text, as in `{p.rows.map(row => <li key={row.id}>{row.channel + ' · ' + (row.status ?? 'Unknown')}</li>)}`. Row text supports `+`, `??`, `===`, `!==` and ternaries. If a label depends on an outer variable or a function call, compute it before rendering and include it in the row.

Keep the keyed element at the root of the mapper. Inside it, a ternary can select an element, escaped text or `null`, as in `{row.href ? <a href={row.href}>{row.title}</a> : row.hidden ? null : <span>{row.title}</span>}`. Only the selected branch runs. The test follows the same row expression rules as text. Bind dynamic attributes directly to row fields.

```ts
// The descriptor is data, not markup: head, renderIntent, props and error are
// the whole surface — there is no render() field.
export default definePage(AboutPage, {
  head: { title: 'Hello — my-app' },
});
```

```text
// admitted: a local value before the return
export function AboutPage(props: { title: string }) { const t = props.title + '!'; return <main>{t}</main>; }

// rejected: event handlers are a client-only construct — interactivity belongs
// to an island module (OEC9031)
export function AboutPage() { return <button onClick={() => {}}>x</button>; }

// admitted: Child is statically imported from its server component module
import Child from '../components/child.tsx';
export function AboutPage() { return <main><Child /></main>; }
```

An async server component can await a whole JSX text child or a whole nested server-component prop. Await in an attribute, a condition or a local initializer remains unsupported. Server composition requires an admitted static binding; a barrel is not automatically admitted.

A page that needs state, handlers or lifecycle is not a server function page: it is a route module that wraps a compiled component, and that component is an island if it must run in the browser. [Islands and SSR](/guide/islands-and-ssr) states the shipping contract each form buys.

## See also

- [Core Concepts](/guide/core-concepts) — the element and slot model these laws lower onto.
- [Error Handling](/guide/error-handling) — where the codes above are catalogued with their contracts.
- [Error codes](/errors) — the generated reference table for every `OEC9xxx` diagnostic.

### Cross-module children and composition boundaries

The candidate supports static default and named bindings, aliases and re-exports across deeper admitted recipe graphs. JSX children remain caller-owned; statically provable forwarding through `props.children` preserves their ownership and cleanup. Unknown projection values and arbitrary first-class JavaScript component values remain unsupported. Conditional lifecycle calls and unknown intrinsic DOM spread keys still fail with a source-located diagnostic. For example, adding `if (count.value > 0) onConnect(() => {});` at line 11 of the standalone `counter.tsx` type-checks, but the candidate build reports `counter.tsx:11:24`, `OEC9042`: an early-return guard branch must contain a single JSX return.
