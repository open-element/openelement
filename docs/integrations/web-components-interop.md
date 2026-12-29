# Web Components Interop Contract

openElement treats standard Custom Elements as the platform boundary. A custom
element tag in JSX remains a real DOM tag; openElement does not wrap or replace
the browser's `customElements` registry.

## Guarantees

- JSX string tags are preserved as HTML tags, including unknown custom element
  names such as `<sl-button>` or `<my-widget>`.
- SSR/SSG preserves tag names, primitive attributes, boolean attributes, light
  DOM children, and named slots.
- `className` serializes to `class`, `htmlFor` serializes to `for`, and camelCase
  custom-element attributes serialize to kebab-case.
- OpenElement event props support both common JSX names such as `onClick` and
  dashed custom event names such as `on-sl-change`.
- OpenElement signal hydration only claims openElement signal markers. Third
  party Custom Elements keep ownership of their own lifecycle, shadow DOM, and
  reactivity.
- Global registration remains the default. Applications must coordinate
  names registered with `customElements.define()`.

## Scoped names in the Alpha20 preview

Two generated shadow islands can give the same local name different
constructors. Declare each owner's `scopedElements` map using static imports
that leave the global registry untouched. This also applies to transitive
imports. The owner gets a native registry per instance and reuses it on
reconnect. Defining a name twice in that registry remains an error.
See the [owner example and browser evidence](../../tests/fixtures/web-component-interop/README.md).

The [interop corpus](../../tests/fixtures/web-component-interop/README.md)
checks registry creation, scoped construction and initialization of a
deferred declarative shadow root separately. Passing the first check alone
does not establish that the browser can adopt server-rendered content.
The [Router owner tests](../../packages/router/__tests__/scoped-owners.browser.test.ts)
exercise activation in the application.

The Alpha20 preview corpus observed these results on macOS. Check the
target browser at runtime because WebKit ports can expose different APIs.

| Browser | Create registry | Construct in scope | Initialize declarative root |
| --- | --- | --- | --- |
| Chromium 147.0.7727.15 | Yes | Yes | Yes |
| Firefox 148.0.2 | No | Unavailable | Unavailable |
| WebKit 26.4 | Yes | Yes | Yes |

After a late definition, explicitly call `registry.upgrade(root)` to
upgrade existing children on WebKit. The probe checks that reconnecting
either host keeps the same child, input value, style and event behavior.

When the browser cannot isolate the tree, Router preserves readable HTML
and reports the failed activation. It does not register the local names
globally. A separate script can still upgrade matching tags on a browser
that ignores the deferral attribute. If you cannot exclude that script,
use ordinary HTML or isolate the example in a separate document.

## Non-Guarantees

- openElement does not automatically server-render arbitrary third-party shadow
  roots. Declarative shadow DOM is used only when the component/library supports
  that contract; otherwise light-DOM SSR plus browser upgrade is the expected
  fallback.
- openElement does not infer complex object/array DOM properties from attributes.
  Use a `ref`, a small local wrapper, or the third-party library's own API for
  property-only configuration.
- openElement does not generate adapters for Lit, Shoelace, Material Web, FAST,
  Stencil, React, Vue, or Svelte.

## API Preference

Runtime-free/browser-facing code should prefer native Web Platform APIs:
Custom Elements, `HTMLElement`, Shadow DOM, DOM Events, `CustomEvent`,
`AbortController`, `URL`, `URLSearchParams`, `fetch`, Streams, `FormData`,
`structuredClone`, and `queueMicrotask`.

When native APIs are not enough, prefer mature standards-compatible open source
libraries before writing a custom replacement. Custom wrappers around a Web API
need an explicit reason: compatibility, SSR isolation, package boundary, or a
stable openElement contract that the native API alone cannot provide.
