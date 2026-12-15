# ADR-0193: Type the optional Hono adapter against the installed peer

- Status: ACCEPTED
- Date: 2026-12-15

Alpha19 returns an opaque object to TypeScript callers and npm rejects
Hono 5. Support Hono 4 from 4.13.16 and Hono 5 on the opt-in adapter.
Return the peer's Hono type so callers can mount the app or call fetch
without casts. Do not maintain a parallel description of Hono bindings.

Plain Fetch remains sufficient for generated entries. Only the adapter needs
the host's runtime constructor. Keep its dynamic import and localize the
peer type to that subpath. Unlike host-level HEAD wrapping, Router must
cancel the original body even for direct middleware consumers. Exercise
the public subpaths in isolated installs with and without the peer.
