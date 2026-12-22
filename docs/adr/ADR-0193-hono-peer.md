# ADR-0193: Type the optional Hono adapter against the installed peer

- Status: ACCEPTED
- Date: 2026-12-15

Alpha19 returns an opaque object to TypeScript callers and npm rejects
Hono 5. Set the optional peer and all new installations to `>=5.0.0`.
The initial dual-major trial is superseded by the Alpha20 support decision.
Existing Hono 4 applications must upgrade before adopting this adapter.
Validate both 5.0.0 and the release selected by the open range.
Return the peer's Hono type so callers can mount the app or call fetch
without casts. Do not maintain a parallel description of Hono bindings.

Plain Fetch remains sufficient for generated entries. Only the adapter needs
the host's runtime constructor. Keep its dynamic import and localize the
peer type to that subpath. Unlike host-level HEAD wrapping, Router must
cancel the original body even for direct middleware consumers. Exercise
the public subpaths in isolated installs with and without the peer.

## Amendment (2026-12-22): Hono is a regular Router dependency

The optional-peer decision above is superseded. Hono `5.0.0` ships as a regular
dependency of `@openelement/router` and is the default HTTP framework for
explicit HTTP applications and the generated server runtime; there is no
optional peer to omit and no Hono-peer reconstruction in packed consumers.
`@openelement/router/hono` (`createHonoAdapter`) remains as the bridge that
wraps a plain WinterCG handler in a Hono app for host mounting, and its
type-only contract still follows the installed Hono. The thin optional
`@openelement/router/http` layer still needs no Hono app. See
[ADR-0202](./ADR-0202-beta1-http-entry-and-shared-protocol.md) and
[ADR-0203](./ADR-0203-beta1-optional-framework-peers-and-vite-floor.md).
