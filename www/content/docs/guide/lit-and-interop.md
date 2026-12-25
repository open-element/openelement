---
title: 'Lit & Heterogeneous Web Components'
lede: 'Combine 0-JS Router and Oros pages, lightweight Lit T0 islands, and compiled Element T3 components in one application.'
navLabel: 'Lit & Heterogeneous WC'
order: 52
---

## Three rendering layers

OpenElement does not require every interactive widget to use the same component runtime. Because `@openelement/router` schedules islands by Custom Element tag name and hydration strategy, a single page can combine three layers:

| Layer | Technology | Admission tier | Best fit |
| --- | --- | --- | --- |
| **0-JS HTML** | `@openelement/router` + `@openelement/oros` | Static / SSR | Articles, marketing sections, `<details>` disclosures, native forms, anchor navigation. |
| **Light interaction** | `LitElement` (`lit`) | **T0** | Progressive-enhancement leaves: copy buttons, disclosure toggles, scrollspy, roving focus, mobile menus. |
| **Third-party Lit UI (DSD SSR)** | `@openelement/router/lit` + Lit / Web Awesome | **T2** | Standard Shadow DOM UI libraries (`@awesome.me/webawesome`, Material Web, custom Lit elements) rendered to Declarative Shadow DOM on the server with zero FOUC and lazy hydration. |
| **Rich stateful UI** | `@openelement/element` + `@openelement/ui` | **T3** | Declarative Shadow DOM SSR components with reactive signals and zero-CLS first paint: search dialogs, filterable registries, counters, design-system controls. |

This documentation site itself runs on every layer: Oros and Router pre-render the pages as plain HTML, Lit T0 powers five lightweight progressive-enhancement islands (`open-copy-button`, `open-source-toggle`, `open-layer-strip`, `open-site-menu`, `open-page-rail`), `@openelement/router/lit` T2 DSD SSR renders Web Awesome components (`<wa-badge>`, `<wa-callout>`, `<wa-button>`) with externalized `/wa-*.css` stylesheets and zero inline `<style>` tags, and `@openelement/element` + `@openelement/ui` power the stateful islands (`open-search`, `open-registry-lookup`, `open-counter`, theme toggle, code blocks).

## Authoring a Lit T0 island

Export a standard `LitElement` subclass as the default export from `app/islands/<tag>.ts` and declare its island boundary with `defineIslandConfig`:

```ts
import { html, LitElement } from 'lit';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'copy-snippet',
  root: 'light',
  hydrate: 'visible',
  ssr: false,
});

export default class CopySnippet extends LitElement {
  static override properties = {
    label: { type: String },
    copied: { state: true },
  };

  declare label: string;
  declare private copied: boolean;

  constructor() {
    super();
    this.label = 'Copy';
    this.copied = false;
  }

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  protected override render() {
    return html`<button type="button" @click=${() => (this.copied = true)}>
      ${this.copied ? 'Copied' : this.label}
    </button>`;
  }
}
```

Router automatically scans `app/islands/*.ts`, emits a dedicated client island chunk, shares the `lit` runtime in a single common chunk across all Lit islands, and loads the island only when its `hydrate` trigger (`'visible'`, `'idle'`, or `'load'`) fires.

## Enhancing server-rendered HTML

When a Lit T0 island wraps HTML that the server already rendered (for example, a `<details>` mobile menu or a table-of-contents scrollspy), keep the server markup untouched by overriding both `createRenderRoot()` and `shouldUpdate()`:

```ts
protected override createRenderRoot(): HTMLElement {
  return this;
}

protected override shouldUpdate(): boolean {
  return false;
}
```

Attach event listeners or observers in `connectedCallback()` and tear them down in `disconnectedCallback()`. Because `shouldUpdate()` returns `false`, `lit-html` never clears or re-renders the server-rendered children, and readers without JavaScript still get the complete HTML.

## TypeScript class fields note

With modern TypeScript targets (`ES2022+`, where `useDefineForClassFields` defaults to `true`), declare Lit reactive properties with `declare` and assign default values inside `constructor()` after `super()`. Plain class field initializers shadow Lit's prototype accessors and prevent reactive updates.

## T2 DSD SSR with `@openelement/router/lit` and Web Awesome

When you use a Shadow DOM UI library built on Lit — such as [Web Awesome](https://webawesome.com/) (`@awesome.me/webawesome`) — you do not need to rebuild buttons, badges, callouts, or dialogs from scratch, and you do not have to accept client-side FOUC either.

Install the optional peers (`lit`, `@lit-labs/ssr`, `@lit-labs/ssr-client`, and your UI library), preload component modules once on the server, and render Declarative Shadow DOM with `createLitSsrAdapter`:

```ts
// app/site-ui/web-awesome-ssr.ts
import { createLitSsrAdapter } from '@openelement/router/lit';

const waSsr = createLitSsrAdapter({
  deferHydration: true,
  minifyStyles: true,
  requireDsd: true,
});

await waSsr.preload([
  () => import('@awesome.me/webawesome/dist/components/badge/badge.js'),
  () => import('@awesome.me/webawesome/dist/components/button/button.js'),
]);

export function renderWaButton(label: string, href: string) {
  return waSsr.renderElementTrustedHtmlSync(
    'wa-button',
    { href, variant: 'neutral', appearance: 'outlined', size: 'small' },
    label,
    // Optional: link extracted CSS instead of emitting inline <style> for strict CSP.
    { externalStyleHref: () => '/wa-button.css' },
  );
}
```

Pair each server-rendered tag with a tiny client island that imports `@openelement/router/lit/hydrate` before the component module and releases `defer-hydration` when the island's `hydrate` trigger fires:

```ts
// app/islands/wa-button.ts
import '@openelement/router/lit/hydrate';
import { hydrateLitElements } from '@openelement/router/lit/hydrate';
import WaButton from '@awesome.me/webawesome/dist/components/button/button.js';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'wa-button',
  root: 'shadow',
  hydrate: 'visible',
  ssr: false,
});

hydrateLitElements('wa-button');
export default WaButton;
```

Router keeps `@lit-labs/ssr-client` in its own `lit-hydrate` chunk (so T0-only pages never download it) and isolates each Web Awesome component class into its own lazy island chunk while sharing only common base modules.

## When to choose Lit vs Element

- Choose **0-JS HTML** first whenever native `<details>`, `<form>`, `<dialog>`, or CSS `:target` covers the interaction.
- Choose **Lit (T0)** when a widget is small, client-enhanced, does not require Declarative Shadow DOM SSR, or wants full unrestricted JavaScript/TypeScript authoring.
- Choose **Lit / Web Awesome (T2)** via `@openelement/router/lit` when adopting mature Lit-based UI libraries with zero-FOUC Declarative Shadow DOM SSR and selective lazy hydration.
- Choose **Element (T3)** when authoring first-party compiled components that need fine-grained signals, DSD SSR, and build-time static analysis without bringing in an extra runtime.

## See also

- [Web Component Admission Tiers](/architecture/web-component-admission) — T0 through T3 compatibility guarantees.
- [Islands and SSR](/guide/islands-and-ssr) — hydration triggers (`load`, `idle`, `visible`) and SSR boundaries.
- [DSD Rendering](/architecture/dsd) — how Element T3 components render shadow roots on the server.
