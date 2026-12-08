/**
 * S4-08 guard: the admitted release train has ONE owner.
 *
 * Consumer form: the release-state checker validates a state record against
 * the owner constant (a drift is refused naming the admitted train), and the
 * version-bump knob stamps exactly the owner module — the state-machine
 * fixture imports the constant, so no hand-written twin copy can fall stale.
 * Structural form: no implementation file other than the owner declares the
 * value.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import projectConstants from '../../docs/release/release-state.json' with { type: 'json' };
import {
  ADMITTED_ACTIVE_TARGET,
  ADMITTED_ACTIVE_VERSION,
  admittedTargetFailure,
} from './release-admitted-target.ts';
import { validateReleaseState, type ReleaseStateV4 } from './check-release-state-machine.ts';
import { ADMITTED_TARGET_SOURCE } from './version-bump-targets.ts';

const repoRoot = join(import.meta.dirname!, '..', '..');
const OWNER = 'tools/repo/release-admitted-target.ts';

function read(relativePath: string): Promise<string> {
  return readFile(join(repoRoot, relativePath), 'utf8');
}

test('S4-08: the owner constant is the single admitted-train declaration', async () => {
  const owner = await read(OWNER);
  expect(owner).toContain(`export const ADMITTED_ACTIVE_TARGET = '${ADMITTED_ACTIVE_TARGET}';`);
  expect(ADMITTED_ACTIVE_VERSION).toEqual(ADMITTED_ACTIVE_TARGET.replace(/^v/u, ''));
  // No other TS implementation file may declare the binding; the test fixture
  // imports the owner constant instead of re-spelling it.
  for (const path of [
    'tools/repo/check-release-state-machine.ts',
    'tools/repo/check-release-state-machine.test.ts',
    'tools/repo/version-bump.ts',
    'tools/repo/version-bump-rewrites.ts',
    'tools/repo/version-bump-targets.ts',
  ]) {
    const text = await read(path);
    expect(
      /(?:const|let|var)\s+ADMITTED_ACTIVE_TARGET\s*=/u.test(text),
      `${path} must not declare a second ADMITTED_ACTIVE_TARGET`,
    ).toBeFalsy();
  }
  // The stamp target IS the owner module.
  expect(ADMITTED_TARGET_SOURCE).toEqual(OWNER);
});

test('S4-08: the release-state checker refuses a train that is not the admitted one', () => {
  expect(admittedTargetFailure(ADMITTED_ACTIVE_TARGET)).toEqual(null);
  expect(admittedTargetFailure('v1.0.0-alpha.18')).toEqual(
    `activeTarget must be the admitted train ${ADMITTED_ACTIVE_TARGET}`,
  );

  // Consumer form through the real checker: the live release-state record (a
  // JSON projection of the admitted train) passes the admission check, and a
  // one-token drift is refused.
  const state = projectConstants as unknown as ReleaseStateV4;
  const siteSource = '';
  const accepted = validateReleaseState(state, new Map(), siteSource);
  expect(accepted.some((line) => line.includes('admitted train'))).toBeFalsy();
  const drifted = { ...state, activeTarget: 'v1.0.0-alpha.18' };
  const refused = validateReleaseState(drifted, new Map(), siteSource);
  expect(
    refused.some((line) =>
      line.includes(`activeTarget must be the admitted train ${ADMITTED_ACTIVE_TARGET}`),
    ),
  ).toBeTruthy();
});
