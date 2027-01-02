# router-native-framework

Minimal openElement Beta 4 Clean-Slate app proving the complete **Native
Framework Mode** application flow: a notes app with a static prerendered home
page (build-time data), request-time list/detail/create/edit pages, clean
route `loader`/`action` modules (`fail(422)`, `redirect(303)`, loader 404
responses, `ErrorBoundary`), `<Form enhance>` morphing, WCCG context and keyed
list islands, `hydrate="visible"` deferred activation, and a styled 404.

Components are plain TSX functions in `app/components/` with no sidecars;
hydration is chosen at the call site and shadow roots use
`<template shadowrootmode="open">`. Public counters are exposed through
`app/middleware.ts` on dynamic responses.

```bash
pnpm --dir tests/fixtures/router-native-framework run build   # build
pnpm --dir tests/fixtures/router-native-framework run gate    # build + e2e (chromium/firefox/webkit)
```

The fixture uses public package specifiers and resolves them to workspace
packages when run here. The release consumer copies its `app/` and
`vite.config.ts` into a separate temporary npm project. That project runs its
own typecheck, development and production probes against installed tarballs
from the release candidate.
