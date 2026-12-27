---
title: 'Components'
---

## Declare a component

Element provides signals and a Vite compiler for native custom elements. Light DOM is the default. This example runs in a standalone Vite application with the Element plugin enabled.

```tsx
import { defineElement, signal } from '@openelement/element';

function Counter() {
  const count = signal(0);
  return <button onClick={() => count.value++}>{count.value}</button>;
}

export default defineElement(Counter, { tag: 'my-counter' });
```

Import the module from the browser entry to register the tag. Add `<my-counter></my-counter>` to the document. Set `shadow: true` to use an open shadow root.

## Vite

```ts
import { element } from '@openelement/element/vite';
import { defineConfig } from 'vite';

export default defineConfig({ plugins: [element()] });
```

Use native slots for content projection in a shadow root. Component registration happens when the module loads.
