/**
 * consumer-packaged-cells.ts — the verification-cell framework of the
 * packed-artifact consumer harness (tools/release/consumer-packaged-shared.ts).
 *
 * One named cell per verification step, each printing its PASS/FAIL line so the
 * support matrix can be filled from the log; a failed prerequisite blocks its
 * dependents, and a probe attempt captures its own failure without aborting the
 * surrounding session.
 */

import { formatError } from '@openelement/element';

// ─── Cell framework ─────────────────────────────────────────────────────────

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

export interface PackedAppOutcome {
  ok: boolean;
  detail: string;
}

export const outcomes = new Map<string, PackedAppOutcome>();
// Human-readable key from fixed literal sets (PackedAppRenderer ×
// PackedAppCellName), so failure reporting prints it verbatim — no
// join-then-sanitize round trip.
export const cellKey = (leg: PackedAppRenderer, cell: PackedAppCellName): string =>
  `${leg} ${cell}`;

function record(leg: PackedAppRenderer, cell: PackedAppCellName, outcome: PackedAppOutcome): void {
  outcomes.set(cellKey(leg, cell), outcome);
  const short = outcome.detail.split('\n')[0].slice(0, 240);
  console.log(`${outcome.ok ? 'PASS' : 'FAIL'} ${leg} ${cell}${short ? ` — ${short}` : ''}`);
  if (!outcome.ok && outcome.detail.includes('\n')) {
    console.error(outcome.detail);
  }
}

/** Run one verification cell, honoring prerequisites (a failed prereq blocks). */
export async function cell(
  leg: PackedAppRenderer,
  name: PackedAppCellName,
  prerequisites: PackedAppCellName[],
  fn: () => Promise<string | undefined>,
): Promise<void> {
  const blocker = prerequisites.find((p) => !outcomes.get(cellKey(leg, p))?.ok);
  if (blocker) {
    record(leg, name, { ok: false, detail: `blocked: ${blocker} failed` });
    return;
  }
  try {
    record(leg, name, { ok: true, detail: (await fn()) ?? '' });
  } catch (error) {
    record(leg, name, { ok: false, detail: formatError(error) });
  }
}

/** Attempt a probe without aborting the surrounding server session. */
export async function attempt(fn: () => Promise<string | undefined>): Promise<PackedAppOutcome> {
  try {
    return { ok: true, detail: (await fn()) ?? '' };
  } catch (error) {
    return { ok: false, detail: formatError(error) };
  }
}
