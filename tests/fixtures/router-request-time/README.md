# router-request-time

Clean-slate Beta 4 fixture proving request-time rendering alongside static
prerendering:

- static routes (no `render` export) are prerendered into `dist-public/`;
- dynamic routes (`export const render = 'dynamic'`) are rendered per request by
  `dist/server/entry.js`, with loaders/actions, `fail()`/`redirect()`, native and
  `<Form enhance>` submissions, streaming (`export const stream = true`), and
  error boundaries;
- islands hydrate from `app/components` (shadow/DSD and light roots, visible
  loading, stylesheet delivery, lifecycle, and Zag combobox integration);
- `app/middleware.ts` composes the fixture outer/inner layers, baseline security
  headers, and a strict per-request CSP with nonce injection;
- `/guestbook` is a hybrid route: its GET is prerendered while its POST action
  runs at request time.

```bash
pnpm --dir tests/fixtures/router-request-time run typecheck
pnpm --dir tests/fixtures/router-request-time run build
pnpm --dir tests/fixtures/router-request-time run e2e:browsers
pnpm --dir tests/fixtures/router-request-time run gate
```

Dependencies are declared in this fixture's own `package.json` and resolved by
the workspace root `pnpm-lock.yaml` — see `tests/fixtures/README.md`.
