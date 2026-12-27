---
title: 'Tutorial'
---

## Render a page

Create `app/routes/hello.tsx`.

```tsx
export const head = { title: 'Hello' };

export default function Hello() {
  return <main><h1>Hello, OpenElement</h1></main>;
}
```

## Load data

```tsx
import type { PageProps } from '@openelement/router';

export const loader = async () => ({ message: 'Hello' });

export default function Hello({ data }: PageProps<typeof loader>) {
  return <main><h1>{data.message}</h1></main>;
}
```

The router infers the data type from the loader. Static routes run the loader during the build.
