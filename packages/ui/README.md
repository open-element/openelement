# @openelement/ui

**Accessible, Shadow DOM-encapsulated Web Component primitives built on `@openelement/element` and semantic CSS tokens.**

> **Beta 3 status:** `@openelement/ui` is workspace-private and stops publishing
> new versions from the `1.0.0-beta.3` line (ADR-0205). This README describes the
> previously published Beta 2 contract; new applications should use the public
> `@openelement/element` primitives and Router entries instead. The package is
> retained in the workspace as a fixture and for the already-published versions.

[![npm](https://img.shields.io/npm/v/%40openelement%2Fui)](https://www.npmjs.com/package/@openelement/ui) ![Node.js 24.2+](https://img.shields.io/badge/node-%3E%3D24.2-339933) ![MIT License](https://img.shields.io/badge/license-MIT-blue)

[Documentation](https://openelement.org/) · [API Reference (current public packages)](https://openelement.org/reference/) · [Customization Guide](./CUSTOMIZATION.md)

> Experimental package: maintained alongside openElement outside the 1.0 stable API promise. APIs may change before stabilization.

Use these six standard Web Components (`open-button`, `open-input`, `open-code-block`, `open-theme-toggle`, `open-dialog`, `open-dropdown`) with Router or register them directly in any browser app. They share semantic color roles from `@openelement/ui/theme.css`.

## Install

```bash
npm install @openelement/ui
```

## Site header

Import `@openelement/ui/site-header.css` for a responsive native header.
Use `.oe-header-inner` around an `.oe-brand`, optional primary `nav` and
`.oe-header-actions`. A renderer that owns the header can put
`.oe-header-identity` directly inside it instead. Keep links, search and
menu behavior in the host application.

## Components

| Component         | Tag                 | Notes                                                            |
| ----------------- | ------------------- | ---------------------------------------------------------------- |
| `OpenButton`      | `open-button`       | Button component.                                                |
| `OpenInput`       | `open-input`        | Input component.                                                 |
| `OpenCodeBlock`   | `open-code-block`   | Code block with copy behavior; highlighting is the host's build-time step. |
| `OpenThemeToggle` | `open-theme-toggle` | Theme switch island. |
| `OpenDialog`      | `open-dialog`       | Modal/non-modal dialog.                                          |
| `OpenDropdown`    | `open-dropdown`     | Popover-first dropdown.                                          |

## Observing theme changes

The theme toggle sets `data-theme` on the document root. Use
`@openelement/ui/theme.css` or map the light and dark values to
`color-scheme` in your stylesheet to match native controls.

Listen for `open:theme-change` on an `open-theme-toggle` to observe its
initial theme and later changes. Read `event.detail.theme` for `light`
or `dark`. The event bubbles across shadow boundaries, so a window listener
also receives it unless propagation is stopped.

## Form names and disabled controls

Setting `input.name` on an `open-input` updates the host attribute and
the key used by `FormData`. An empty name omits the field. For repeated
names, use `formData.getAll(name)` to read the values in document order.

Setting `input.disabled = true` on an upgraded `open-input` reflects the
native `disabled` attribute. The field leaves FormData and stops blocking
validation. Set it to false to rejoin the form. A disabled ancestor
fieldset takes precedence and preserves the field's own preference.
The first legend keeps the platform exception.

The same fieldset prevents focus on the inner button or link of an
`open-button`. Switching between button and link while disabled keeps
the control inactive. To cancel submission or reset, prevent the native
click during capture. The composed `open-click` event reports activation.
If a listener synchronously disables the button or its fieldset during
`open-click`, the button skips the form action.

Use the matching Element runtime for this UI build.

## Register a packed component without Router

Each packed component subpath offers the named constructor listed in
`custom-elements.json`. Importing it leaves registration to the application.
The default export remains the authored component. The manifest paths
resolve to the installed JavaScript modules. For example, `open-dialog`
maps the HTML attribute `close-label` to the DOM property `closeLabel`.
Only `open` reflects property changes back to the dialog's attributes.

```ts
import { OpenCodeBlockElement } from '@openelement/ui/open-code-block';

customElements.define('open-code-block', OpenCodeBlockElement);
const block = new OpenCodeBlockElement();
block.copyLabel = 'Copy code';
```

Set `copyLabel` as a property. It has no HTML attribute. For isolation,
define the constructor on the native registry associated with your shadow
root. Leave the readable code in place if the browser lacks scoped registries.

## Layering contract

Dependencies flow in one direction:

```text
@theme-derived token table (theme.css)
  -> component recipes (role names, direct)
    -> Web Component primitives
```

Tokens contain shared style values and classes and import no components.
Primitives may consume tokens but never composites. Composites may compose
primitives and tokens. Application routing and document navigation belongs to
`@openelement/router`; the site layout component (`OpenLayout`) lives in the
reference site that consumes this package, not in it.

## `open-code-block` and syntax highlighting

`open-code-block` adds a copy button to slotted content. For syntax
highlighting, generate token spans at build time and style them in the
host page. The reference site uses Shiki. The projected code stays in
light DOM.

```html
<!-- build time: markdown fences -> <pre class="shiki …"><code>…token spans…</code></pre> -->
<open-code-block>
  <pre><code>const x: number = 1;</code></pre>
</open-code-block>
```

Plain code blocks also support copying.

## Design tokens

The token layer is hand-maintained — there is no generator. One authored CSS
source, no shipped values:

- `src/theme.css` defines the semantic `--color-*` roles over the Tailwind
  scale, including dark pairs and system colors for forced-colors mode.
- The Router Tailwind entry compiles the role table and its scale. Applications
  with manual CSS delivery supply those variables through their own stylesheet.

Use [the customization surface](./CUSTOMIZATION.md) for each component's
published `::part()` selectors and consumed variables. The UI test suite
checks those declarations, role coverage, and focus and status contrast.

## Package Manifest

Router reads component declarations from `@openelement/ui/manifest`.
Enable the Router plugin in your Vite configuration.

```ts
import { openElement } from '@openelement/router/vite';

export default {
  plugins: [openElement()],
};
```

Admission is automatic (`packageIslands` defaults to `'auto'`): the build
derives the set from the app's real imports, so an ordinary
`import '@openelement/ui/open-button'` delivers the component once the
manifest above is visible to the build. The explicit list stays available for
pinning (`packageIslands: ['@openelement/ui']`) and `'manual'` turns the
derivation off.

The manifest includes attributes, events, slots, CSS parts, SSR renderability,
DSD behavior, and hydration strategy metadata.

Manifest `attributes` cover only each component's `observedAttributes` set —
that is all the generator scans. Attributes a component reads without
observing (e.g. `open-dialog`'s `label` and `mode`, read at render/open time
so no change listener is needed) are fully supported but absent from the
manifest; the per-component JSDoc is the source of truth for those.

## Subpath Exports

```text
@openelement/ui/open-button
@openelement/ui/open-input
@openelement/ui/open-code-block
@openelement/ui/open-theme-toggle
@openelement/ui/open-dialog
@openelement/ui/open-dropdown
@openelement/ui/theme                  (theme preference, storage and document helpers without component registration)
@openelement/ui/theme.css              (the @theme role source; compiled through the router Tailwind entry)
@openelement/ui/site-header.css        (optional sticky site-header shell CSS)
@openelement/ui/manifest               (generated WC package manifest; node-safe leaf)
```

## License

MIT

## Offline task — Set a code block copy label

- Environment: `Browser`
- Entry: `@openelement/ui/open-code-block`
- Symbols: `OpenCodeBlockElement`, `copyLabel`

Start with readable HTML such as
`<open-code-block><pre><code>sample</code></pre></open-code-block>`.
Use a browser module with the package imports resolved.

```js
import { OpenCodeBlockElement } from '@openelement/ui/open-code-block';
customElements.define('open-code-block', OpenCodeBlockElement);
const block = document.querySelector('open-code-block');
block.copyLabel = 'Copy sample';
```

Check the copy button and verify the code remains selectable. Setting a
`copyLabel` attribute has no effect. See the property in `custom-elements.json`.

The installed `./agent-docs.json` index links to this task for the exact package version.

## Offline task — Diagnose a missing form value

- Environment: `Browser`
- Entry: `@openelement/ui/open-input`
- Symbols: `OpenInputElement`, `FormData`, `disabled`

Use matching UI, Element and Protocol versions. In an existing form, give
`<open-input name="quantity" value="2"></open-input>` a registered
constructor. Check the visible value and `new FormData(form).get('quantity')`.
Both should read `2`. After an edit they should agree on the new value.

Disable an enclosing fieldset outside its first legend. The field should
leave the submitted data and skip keyboard focus. Enable the fieldset again
and check the original value. A missing name also excludes the value.
