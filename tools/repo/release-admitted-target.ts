/**
 * The admitted active release train — the ONE owner of the value.
 *
 * Admission is a reviewed code change: advancing the train happens here, in
 * `ADMITTED_ACTIVE_TARGET`, never by quietly editing
 * `docs/release/release-state.json` (that file RECORDS the admitted train and
 * is validated against this constant, so a JSON-only bump fails closed).
 *
 * Stamp surface: this constant is the only place the train is written by
 * hand. The version-bump knob rewrites it through the TypeScript AST
 * (`tools/repo/version-bump-rewrites.ts`), and `release-state.json`'s
 * `activeTarget` is a recorded projection validated against it by both the
 * release-state checker and the bump's consistency face. The state-machine
 * fixture imports this constant instead of re-spelling it, so a bump can never
 * leave a stale twin behind.
 */

/** The admitted active release train (tag spelling, `v`-prefixed). */
export const ADMITTED_ACTIVE_TARGET = 'v1.0.0-alpha.19';

/** The admitted train's version, without the `v` tag prefix. */
export const ADMITTED_ACTIVE_VERSION = ADMITTED_ACTIVE_TARGET.slice(1);

/**
 * Fail-closed admission check: the released train a state record names must be
 * THIS admitted train. Returns the failure message, or null when admitted.
 */
export function admittedTargetFailure(activeTarget: unknown): string | null {
  if (activeTarget === ADMITTED_ACTIVE_TARGET) return null;
  return `activeTarget must be the admitted train ${ADMITTED_ACTIVE_TARGET}`;
}
