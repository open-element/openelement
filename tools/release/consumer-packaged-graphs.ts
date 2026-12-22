/**
 * Boundary pattern shared with the Router declaration-boundary test: no
 * compiler, router-internal tooling, host or workspace leakage.
 */
// The vite/cli alternatives are anchored ((?:[/.]|$)) so a legitimate module
// name like ./internal/router/client-router.js — whose path carries the
// substring "router/cli" — is not flagged as a router/cli tooling edge. The
// anchored `router(?:\/src)?\/(?:vite|cli)` form covers both the router/src
// and plain router spellings of the vite plugins and the CLI.
export const DECLARATION_LEAK_PATTERN =
  /compiler|router(?:\/src)?\/(?:vite|cli)(?:[/.]|$)|\bvite\b|^node:|workspace:/;
