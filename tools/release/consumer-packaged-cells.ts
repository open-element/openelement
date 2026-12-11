/**
 * consumer-packaged-cells.ts — the packed-artifact consumer harness's
 * verification-cell namespace.
 *
 * The cell semantics (named cell, prerequisite blocking, PASS/FAIL line,
 * capture-not-abort) live in the shared framework
 * (tools/lib/verification-cells.ts, audit S4-10). This module only binds the
 * framework to the packed-consumer vocabulary: one session per renderer leg,
 * cell names from PACKED_APP_CELL_NAMES, and the human-readable
 * `<renderer> <cell>` key the support matrix prints.
 */

import { formatError } from '@openelement/element';
import {
  attemptCell,
  createVerificationCells,
  type VerificationCellOutcome,
} from '../lib/verification-cells.ts';

export const PACKED_APP_CELL_NAMES = [
  'install',
  'types',
  'dev',
  'build',
  'start',
  'form-422',
  'form-303',
  'browser-continuation',
  'boundary',
] as const;
export type PackedAppCellName = (typeof PACKED_APP_CELL_NAMES)[number];
export type PackedAppRenderer = 'native';

export type PackedAppOutcome = VerificationCellOutcome;

// Human-readable key from fixed literal sets (PackedAppRenderer ×
// PackedAppCellName), so failure reporting prints it verbatim — no
// join-then-sanitize round trip.
export const cellKey = (leg: PackedAppRenderer, cell: PackedAppCellName): string =>
  `${leg} ${cell}`;

export interface PackedAppCellSession {
  /** Every recorded cell of THIS leg, keyed by {@linkcode cellKey}. */
  readonly outcomes: ReadonlyMap<string, PackedAppOutcome>;
  /** Run one cell, honoring prerequisites recorded in this leg's session. */
  cell(
    name: PackedAppCellName,
    prerequisites: readonly PackedAppCellName[],
    fn: () => Promise<string | undefined> | string | undefined,
  ): Promise<void>;
  /** The failed cells of this leg, in insertion order. */
  failures(): Array<readonly [string, PackedAppOutcome]>;
}

/**
 * Create the cell session for one packed-app renderer leg. Scoped instead of a
 * module-level outcome map: the support matrix belongs to one qualification
 * run, and two runs in the same process must not share outcomes (S4-10).
 */
export function createPackedAppCellSession(leg: PackedAppRenderer): PackedAppCellSession {
  const cells = createVerificationCells({ formatError });
  return {
    outcomes: cells.outcomes,
    async cell(name, prerequisites, fn) {
      await cells.run(
        cellKey(leg, name),
        prerequisites.map((prerequisite) => cellKey(leg, prerequisite)),
        fn,
      );
    },
    failures: () => cells.failures(),
  };
}

/** Attempt a probe without aborting the surrounding server session. */
export const attempt = attemptCell;
