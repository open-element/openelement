# router-native-framework

Minimal openElement app proving the complete **Native Framework Mode**
application flow: a notes app with a static home page
(build-time data), request-time list/detail/create/edit pages, the ADR-0120
action protocol with native validation, the ADR-0129 response-header channel,
`loader notFound()`, and a styled 404. The counter island hydrates on dynamic
pages exactly like on prerendered pages — the generated request-time server
entry injects the island client entry itself.

```bash
pnpm --dir tests/fixtures/router-native-framework run build   # build
pnpm --dir tests/fixtures/router-native-framework run gate    # build + e2e (chromium/firefox/webkit)
```

The fixture uses public package specifiers and resolves them to workspace
packages when run here. The release consumer copies its `app/` and
`vite.config.ts` into a separate temporary npm project. That project runs its
own typecheck, development and production probes against installed tarballs
from the release candidate.
