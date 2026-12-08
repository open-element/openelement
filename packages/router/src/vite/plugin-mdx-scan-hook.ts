/**
 * One replaceable registration, no imports — the pre-upgrade-replay-hook pattern.
 *
 * The open:mdx plugin (plugin-mdx.ts) PUBLISHES the lowering entry here when a
 * build composes it; the declared-tag scan (internal/ssg/
 * declared-element-tags.ts) CONSUMES the slot for its `.mdx` rows. Neither
 * side may import the other's graph:
 *
 * - a STATIC scan → plugin-mdx edge would put plugin-mdx's in-package dynamic
 *   `import('./plugin-mdx-lower.ts')` inside the bundled ./vite entry graph,
 *   and rolldown materializes its chunk-loading runtime into the packed
 *   artifact (`src/_virtual/_rolldown/runtime.js`, with a `node:*` import the
 *   artifact check fails closed on — measured 2026-11-24);
 * - a STATIC scan → plugin-mdx-lower edge would make every consumer resolve
 *   the optional `marked` peer at config load (measured the same night, in
 *   gate:packed's starter dev cell).
 *
 * The slot's function IS the registry's (same shape as the runtime's
 * pre-upgrade replay hook): a build that never composes the open:mdx plugin
 * leaves the slot empty, and the scan reports its `.mdx` rows with a note
 * instead of lowering them — an honest no-op, never a silent drop.
 *
 * LIFETIME (audit RK-07). This used to be a module-level `??=` cell: the FIRST
 * publisher won forever and nothing could ever reset it. A process hosts more
 * than one Vite composition (an SSG build's inline builds, a dev server
 * followed by a build, a test harness creating plugin arrays), and each
 * composition's lowering closure captures ITS project root and routes dir — so
 * the first-wins cell made every later composition lower `.mdx` routes under a
 * closed composition's root (or fail closed on its missing anchor), with no
 * reset path short of a process restart.
 *
 * The registration is therefore OWNER-KEYED and REVOCABLE:
 *
 * - `publishMdxScanLowering(owner, lower)` keys the entry by the publishing
 *   plugin instance and returns the disposer that revokes exactly that
 *   registration (the publisher's own close path calls it);
 * - publishing REPLACES the active entry: the composition whose config just
 *   resolved is the one whose scan is about to run (Vite resolves config before
 *   `buildStart`), so an older composition can never win again;
 * - a disposer only clears the slot when its own registration is still active,
 *   so a superseded publisher's close can never wipe its replacement.
 *
 * Missing behavior is unchanged: an empty slot is reported as a note, never a
 * silent drop.
 */

/** Lower one `.mdx` route source to its compiled page module source. */
export type MdxScanLower = (
  source: string,
  file: string,
  routesDir: string | undefined,
) => Promise<string>;

/**
 * The one ACTIVE registration. The owner identity (the publishing plugin
 * instance) is kept so a registration can be attributed and revoked by its
 * publisher; `token` makes the revocation identity-checked.
 */
let active:
  | {
      readonly owner: object;
      readonly token: object;
      readonly lower: MdxScanLower;
    }
  | undefined;

/**
 * Publish `owner`'s lowering entry and return the disposer that revokes it.
 *
 * A later publisher replaces the active registration (the live composition
 * wins). The returned disposer is safe to call after a replacement: it only
 * clears the slot when its own token is still active.
 *
 * @param owner - the publishing plugin instance (registration identity).
 * @param lower - the lowering entry the declared-tag scan consumes.
 * @returns the revocation for THIS registration.
 */
export function publishMdxScanLowering(owner: object, lower: MdxScanLower): () => void {
  const token = {};
  active = { owner, token, lower };
  return () => {
    if (active?.token !== token) return;
    active = undefined;
  };
}

/**
 * The active lowering entry, or undefined when no open:mdx plugin currently
 * claims the slot. Never resurrects a superseded or revoked registration.
 */
export function mdxScanLowering(): MdxScanLower | undefined {
  return active?.lower;
}
