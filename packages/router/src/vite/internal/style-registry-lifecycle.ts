/**
 * style-registry-lifecycle.ts — the ONE lifecycle owner of the process-level
 * style registries (audit RK-03 + RK-04).
 *
 * WHAT IT OWNS. The style pipeline keeps three process-level facts that are
 * deliberately shared across the stages of one orchestration:
 *
 * - the generated-island style declaration carrier
 *   (`island-style-declarations.ts`): written by the Phase-1 island scan, read
 *   by the same build's late phases and by every dev rescan;
 * - the compiler style-edge registry (`clearStyleRequests`): written by the
 *   compiled-element transform and by the discovery/join passes, read by the
 *   emitting/dev intercept plugins;
 * - the route→document stylesheet fact (the `route-style-links.ts` side table):
 *   written by the route derivation, read by the entry orchestrator;
 * - the dev authored-resource index (`dev-style-resource-index.ts`, audit
 *   DES-03): the digest → style-edge registry-key mapping the dev resource
 *   endpoint needs, written by the dev URL/adapter registration and read by the
 *   endpoint middleware. Its values ARE compiler registry keys, so it must be
 *   dropped by the same disposal that drops them.
 *
 * They are process-level because one orchestration's stages are separate Vite
 * plugin instances/builds; they were previously OWNERLESS, which meant a dev
 * server never cleared a previous build's edges and a second session's stale
 * declarations could be read by whatever ran next in the process.
 *
 * THE OWNER RULE. One live session owns them at a time:
 *
 * - a build claims its plugin state from `buildStart` (the scan pass's entry).
 *   The claim outlives the build's `closeBundle` on purpose: Phase 2/3 read the
 *   carrier the Phase-1 scan wrote. The next session's claim is a finished
 *   build's disposal point.
 * - a dev server claims ITS `ViteDevServer` identity from `configureServer` and
 *   releases it from the server's own `closeBundle` disposal path.
 *
 * WHAT A CLAIM DOES.
 *
 * - A session that is NOT this plugin instance's own scan pass clears all three
 *   registries: a new build/server in the same process must never read a closed
 *   session's declarations, style edges or route links (RK-04's dev-never-clears
 *   defect).
 * - A build-pass claim (`claimStyleRegistriesForBuildPass`) is a no-op when a
 *   dev server session already owns the SAME plugin context: Vite may run
 *   `buildStart` inside/after `configureServer`, and that buildStart is the dev
 *   session's own scan pass, not a new owner.
 * - A dev claim (`claimStyleRegistries`) that adopts a plugin context whose
 *   BUILD-mode scan pass already ran keeps the carrier those records describe
 *   (it is this instance's own Phase-1 output) and drops only the transient
 *   compiler edges/route fact, which the dev session's pass re-derives. That is
 *   the same-contract shape unit hosts exercise when they call `buildStart`
 *   before `configureServer` (real Vite order is the reverse).
 *
 * WHAT THIS MODULE DOES NOT OWN. A scan's own `resetIslandStyleDeclarations`
 * stays the scan's authority over the records it is about to re-derive; this
 * module only bounds the SESSION those scans live in. A dev rescan must NOT
 * clear the compiler style-edge registry: the edges of modules that are
 * already transformed still serve their `.css` imports, so the session entry
 * and exit are the only safe points for a full clear (a scan-time clear would
 * break every module the rescan did not invalidate).
 *
 * A release is IDENTITY-CHECKED: a Vite restart runs the replacement server's
 * `configureServer` BEFORE the outgoing server's `closeBundle`, and the
 * outgoing close must not wipe the facts the replacement just started
 * collecting (the same rule `plugin-watch.ts` applies to its watcher
 * registrations).
 *
 * CONCURRENCY BOUNDARY. Two LIVE sessions in one process cannot both own these
 * registries (the compiler registry and the carrier are keyed by module
 * identity, not by owner). A new claim wins and drops the previous session's
 * facts; the guard is that a later release by a replaced owner is a no-op
 * instead of a wipe. A build running concurrently with a live dev server in the
 * same process is therefore outside the supported model — the replaced dev
 * session serves from whatever its own scan/transforms re-register and never
 * from the newer session's facts (a tracked importer whose style edge is gone
 * fails closed at the intercept; it is never answered with another session's
 * sheet). A sequential build → dev server → build process is fully supported:
 * each entry point claims, and the previous session's facts are dropped.
 */

import { clearStyleRequests } from '@openelement/compiler';
import { clearDevStyleResourceEdges } from './dev-style-resource-index.ts';
import { resetIslandStyleDeclarations } from './island-style-declarations.ts';
import { clearRouteDocumentStyleLinks } from './ssg/route-style-links.ts';

/** What kind of entry point claimed the registries. */
type SessionKind = 'build' | 'dev';

/** The one session that currently owns the process-level style registries. */
let activeOwner: object | null = null;
let activeKind: SessionKind | null = null;
/** The `OpenElementBuildContext` the active session owns. */
let activeContext: object | null = null;

/**
 * Drop every process-level style fact of the session being replaced. The route
 * side table is keyed by build context, so BOTH the incoming context (residual
 * facts from an even earlier session) and the replaced session's context are
 * cleared before the new session writes anything.
 */
function dropStyleRegistries(context: object, previousContext: object | null): void {
  // The package-sheet delivery join keeps no global state of its own (its
  // bookkeeping lives on the carrier records), so the carrier reset is all the
  // join needs — there is no second map to invalidate here.
  resetIslandStyleDeclarations();
  clearStyleRequests();
  // The dev resource index points INTO the compiler style-edge registry, so it
  // is cleared with the same session disposal (a later dev session re-registers
  // its own digests; a stale digest must answer the endpoint's unknown-resource
  // 404, never a key the previous session owned).
  clearDevStyleResourceEdges();
  clearRouteDocumentStyleLinks(context);
  if (previousContext !== null && previousContext !== context) {
    clearRouteDocumentStyleLinks(previousContext);
  }
}

/**
 * Claim the registries for a BUILD's scan pass (`open:core` `buildStart`).
 *
 * A same-owner claim is a no-op (a Vite watch rebuild or a second environment
 * re-enters the same lifetime). A dev session that already owns this context
 * keeps ownership: its own `buildStart` is that session's scan pass.
 *
 * @param owner - the build's plugin state (release compares identity).
 * @param context - the `OpenElementBuildContext` whose route style links must
 *   be dropped with the rest (the side table is keyed by that object).
 */
export function claimStyleRegistriesForBuildPass(owner: object, context: object): void {
  if (activeOwner === owner) return;
  if (activeKind === 'dev' && activeContext === context) return;
  const previousContext = activeContext;
  activeOwner = owner;
  activeKind = 'build';
  activeContext = context;
  dropStyleRegistries(context, previousContext);
}

/**
 * Claim the registries for one dev server (`open:core` `configureServer`).
 *
 * A different server (a Vite restart) or an unrelated context is a NEW session
 * and drops the previous session's facts. A dev server adopting the plugin
 * context whose build-mode scan pass already ran keeps the carrier records —
 * they are this instance's own Phase-1 output — and drops only the transient
 * compiler style edges and route fact (both are re-derived by the dev pass).
 *
 * @param owner - the `ViteDevServer` identity (release compares identity).
 * @param context - the plugin instance's `OpenElementBuildContext`.
 */
export function claimStyleRegistries(owner: object, context: object): void {
  if (activeOwner === owner) return;
  const previousContext = activeContext;
  const adoptingOwnScanPass = activeKind === 'build' && previousContext === context;
  activeOwner = owner;
  activeKind = 'dev';
  activeContext = context;
  if (adoptingOwnScanPass) {
    clearStyleRequests();
    clearDevStyleResourceEdges();
    clearRouteDocumentStyleLinks(context);
    return;
  }
  dropStyleRegistries(context, previousContext);
}

/**
 * Release the registries from a closing dev server. Identity-checked: only the
 * CURRENT owner may dispose, so a Vite restart's outgoing `closeBundle` (which
 * runs after the replacement's `configureServer`) cannot wipe the replacement's
 * facts.
 *
 * Builds do not release: Phase 2/3 read the carrier that Phase 1 wrote, so the
 * build's claim must outlive its `closeBundle`; the next session's claim is the
 * build's disposal point (a build process ends after Phase 3).
 *
 * @returns true when this release owned the registries, false when a newer
 *   session has already claimed them (a no-op, never a wipe).
 */
export function releaseStyleRegistries(owner: object, context: object): boolean {
  if (activeOwner !== owner) return false;
  const previousContext = activeContext;
  activeOwner = null;
  activeKind = null;
  activeContext = null;
  dropStyleRegistries(context, previousContext);
  return true;
}

/**
 * Whether `owner` currently owns the registries. A guard for the entry points
 * and their tests: the session that writes the carrier must be the session that
 * claimed it, and a replaced session must never observe itself as owner.
 */
export function ownsStyleRegistries(owner: object): boolean {
  return activeOwner === owner;
}
