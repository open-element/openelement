# Validation recipe (zod / valibot)

> Status: **verified by the `tests/fixtures/router-request-time#e2e:browsers` gate in
> the CI release gate (three engines)** — both shapes are exercised end-to-end by
> the request-time fixture
> (`tests/fixtures/router-request-time/`: `/register` with
> zod, `/subscribe` with valibot, 422/303 asserted in three engines).

The framework is deliberately validation-agnostic: an action receives the
standard `FormData`, and any schema library runs inside it. The contract is
the [action protocol](../adr/ADR-0120-0-42-0-wc-application-loop-scope.md) and works with either library:

1. Parse `ctx.formData` with your schema.
2. On failure `return fail(422, { error, ...submittedValues })` — the page
   re-renders with the message and the echo (no JavaScript required).
3. On success `redirect(...)` (or return data for the default 303 PRG).
4. Validate before mutating application state.

This example uses the Zod 4 API. The fixture verifies Zod 4.6.6.

```ts
import { fail, redirect } from '@openelement/router';
import { z } from 'zod';

const schema = z.object({ email: z.email({ error: 'a valid email is required' }) });

export function action(ctx: { formData: FormData }) {
  const email = String(ctx.formData.get('email') ?? '');
  const parsed = schema.safeParse({ email });
  if (!parsed.success) {
    return fail(422, {
      error: parsed.error.issues[0]?.message ?? 'invalid input',
      email,
    });
  }
  redirect(`/register?welcome=${encodeURIComponent(parsed.data.email)}`);
}
```

valibot is interchangeable (`v.safeParse(schema, input)`); see the fixture
for both. Install the library your application uses as a dependency. The package boundary is
recorded in [packages and distribution](../architecture/packages-and-distribution.md).
The page reads the failure through its descriptor's `props`
projector (`actionData` on the projector context, mapped onto the compiled
page properties); mark the form
`data-open-enhance` to get the morph-based enhanced path for free.
