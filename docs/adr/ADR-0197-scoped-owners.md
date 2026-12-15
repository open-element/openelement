# ADR-0197 — Native registries for generated shadow owners

- Status: ACCEPTED
- Date: 2026-12-15

This decision extends [ADR-0195](ADR-0195-ui-constructors.md)
and the [web component admission tiers](ADR-0157-web-component-admission-tiers.md).

## Evidence and alternatives

A plain HTML probe loaded two declarative roots with the same local name and a
global control. On macOS, Chromium 147.0.7727.15 and WebKit 26.4 could
define each constructor, initialize its deferred root and reconnect without
replacing the child. Firefox 148.0.2 ignored the deferral attribute. A late
global definition upgraded both fallback trees, even with inert on a child.
The [HTML registry algorithms](https://html.spec.whatwg.org/multipage/custom-elements.html#custom-element-registries)
give the browser control of that upgrade.

The Linux WebKit port in the [integration run](https://github.com/open-element/openelement/actions/runs/49494884492)
exposed no registry on the shadow root and kept the readable fallback.
Test browser capabilities separately from application behavior. Require
native isolation on Chromium and macOS WebKit and exercise the fallback
in ports without the necessary APIs.

Plain HTML consumers keep direct native registration. Router needs a build
fact because its imports are scheduled before the owner connects. Rewriting
every catalogue key as a pair would duplicate the scheduler for components
that share their owner's lifetime. A registration polyfill cannot prevent
the parser from upgrading an already defined name. Following the explicit
constructor imports in ADR-0195 also keeps package and local imports alike.

## Contract

A local generated shadow island can supply a static map of local names to
default or named imports of registration-free native constructors.

```tsx
import { defineIslandConfig } from '@openelement/router';
import { Card } from 'example-library';

export const openElement = defineIslandConfig({
  root: 'shadow',
  scopedElements: { 'x-card': Card },
});

export default function ExamplePanel() {
  return <x-card>Readable without JavaScript</x-card>;
}
```

The existing globally unique island name and hydration strategy own the
whole example. Each instance gets its own native registry and reuses it on
reconnect. Scoped imports must be safe to evaluate without registering
globally, including transitive imports. Router validates the map statically,
loads constructors on activation and keeps local names out of global
registration. Native duplicate definitions remain errors. The SSR host
emits the standard deferral flag and preserves the authored attributes and
children of native leaves under the T0 contract. No foreign renderer,
registry object or private producer export crosses into HTML. A local tag
cannot invoke an unrelated global server producer. The separate injected
registry path still supports paired generated SSR producers.

On browsers without isolation Router leaves the example readable and
diagnoses unavailable activation. It must also avoid activating a competing
global definition under its own control. Independently loaded, self-registering
scripts can upgrade matching HTML on these browsers. Use ordinary HTML or a
separate document when such a script cannot be excluded. Constructor edits
use the existing dev reload path because native definitions cannot be
replaced. CSS and page text updates retain their existing owners.
