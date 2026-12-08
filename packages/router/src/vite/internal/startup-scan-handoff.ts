/**
 * The dev cold-start scan handoff (DUP-10).
 *
 * The dev `configureServer` startup package scan and the FIRST `buildStart` are
 * the same scan: the startup scan (when a host's plugin container cannot force
 * the pass itself) already classified the routes, listed the islands directory
 * and derived the package admission, and `buildStart` would redo exactly that
 * work before running its own remaining stages.
 *
 * This module is the ONE carrier of that record between the two hooks of the
 * SAME plugin instance. It is deliberately NOT a field on the public
 * `OpenElementBuildContext` (an internal lifecycle handoff must not widen the
 * published interface) and NOT a module-level table (that would be a second
 * owner of build state): the record is a SYMBOL-KEYED property of the one state
 * object that owns it, so it is garbage-collected with that state and no other
 * project can ever observe it. The lifecycle is one-shot: written by the startup
 * scan, taken by the first `buildStart`, and cleared before that pass consumes it
 * by EVERY watcher event the dev watcher observes (add/change/unlink) — including
 * an event that lands while the startup scan itself is still running — not only
 * by the events the rescan classification treats as route/island/recipe/package
 * owned, because an ordinary component edit can change the derived admission
 * too. A startup scan that FAILS clears its own published record before
 * rethrowing: a partial routes/islands snapshot must never be adopted by a
 * later pass.
 */

import type { PackageAdmission } from '../plugin-scan-packages.ts';
import type { RouteEntry } from '../framework.ts';

/**
 * The facts one dev-startup package scan produced, handed to the first pass.
 *
 * The pass ADOPTS the scanned routes, the island file list and the derived
 * admission; it does not adopt the startup scan's read/parse memo (a pass memo
 * must never serve bytes to a later pass), so `buildStart` builds a fresh memo
 * over the real files.
 *
 * The route/island half is OPTIONAL because a `packageIslands: 'manual'`
 * startup scan never produces one: manual admission is the explicit list and
 * needs no derived module graph, so the scan deliberately skips the route scan
 * and the islands listing. An EMPTY array there would be a classification the
 * scan never made — the first pass would adopt "this app has no routes and no
 * islands" and a manual-mode app would lose every page and island. The absent
 * half is therefore the same "scan it yourself" signal the absent record is.
 */
export interface StartupPackageScan {
  /**
   * The routes the startup scan classified.
   *
   * ABSENT when this scan did not classify any (manual package admission —
   * see the interface note): the consumer scans the routes dir itself.
   */
  readonly routes?: readonly RouteEntry[];
  /**
   * The islands-directory listing the startup scan produced.
   *
   * ABSENT for the same reason as {@linkcode StartupPackageScan.routes}: the
   * consumer lists the islands dir itself.
   */
  readonly islandFiles?: readonly string[];
  /**
   * The admission derivation the startup scan published.
   *
   * UNSET until `collectPackageAdmission` returns: the record is published
   * before that await so a re-entrant `buildStart` can adopt the already-scanned
   * routes and islands, and THAT pass derives its own admission (leaving
   * {@linkcode consumedByBuildStart} set). Typed as truly optional instead of
   * claimed non-optional with an `undefined` cast: the window is real and a
   * consumer must handle it.
   */
  admission?: PackageAdmission;
  /**
   * Set by the consuming `buildStart`. A startup scan that re-enters
   * `buildStart` (the admission derivation's resolver call triggers Vite's lazy
   * first pass) leaves this set and answers "consumed": the pass already owns
   * the admission, so the startup scan must not derive it a second time.
   */
  consumedByBuildStart: boolean;
}

/** The private slot name; a symbol keeps it off every public type surface. */
const STARTUP_SCAN_HANDOFF: unique symbol = Symbol('openElement.startupScanHandoff');

type HandoffHolder = {
  [STARTUP_SCAN_HANDOFF]?: StartupPackageScan;
};

/** Hand one startup scan's facts to the first pass of the same plugin instance. */
export function setStartupScanHandoff(owner: object, scan: StartupPackageScan): void {
  (owner as HandoffHolder)[STARTUP_SCAN_HANDOFF] = scan;
}

/** Peek at the pending handoff without consuming it (the fallback's own guard). */
export function peekStartupScanHandoff(owner: object): StartupPackageScan | undefined {
  return (owner as HandoffHolder)[STARTUP_SCAN_HANDOFF];
}

/** Take the pending handoff: the first pass CONSUMES it (one-shot). */
export function takeStartupScanHandoff(owner: object): StartupPackageScan | undefined {
  const holder = owner as HandoffHolder;
  const scan = holder[STARTUP_SCAN_HANDOFF];
  delete holder[STARTUP_SCAN_HANDOFF];
  return scan;
}

/** Drop the pending handoff: a changed tree must be rescanned, not adopted. */
export function clearStartupScanHandoff(owner: object): void {
  delete (owner as HandoffHolder)[STARTUP_SCAN_HANDOFF];
}
