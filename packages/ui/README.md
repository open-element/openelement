# @openelement/ui

> Experimental product: maintained in the OpenElement repository, outside the
> 1.0 stable API promise. APIs may change during Alpha.

Docs and guides: <https://openelement.org>.

Use these six Web Components to add controls to an OpenElement app. They
share semantic color roles from `@openelement/ui/theme.css`. See
[customization](./CUSTOMIZATION.md) for CSS parts and styling.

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

## Native registration in the Alpha20 candidate

Each packed component subpath offers the named constructor listed in
`custom-elements.json`. Importing it leaves registration to the application.
The default export remains the authored component.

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
