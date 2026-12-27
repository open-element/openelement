---
title: 'Forms'
---

## Native submission

Export an action from a page and submit a native form. The Form component provides an enhancement marker for supported browser navigation. Native submission remains available before JavaScript loads.

```tsx
import { Form, fail } from '@openelement/router';

export async function action({ formData }: { formData: FormData }) {
  const name = String(formData.get('name') ?? '');
  if (!name) return fail(422, { error: 'Name is required' });
  return { saved: true };
}

export default function Page() {
  return <Form><input name="name" required /><button>Save</button></Form>;
}
```

Named actions use `?/name`. Keep the server available for POST requests when GET is prerendered.
