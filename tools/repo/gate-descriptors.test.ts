import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import { parseGateStep } from './gate.ts';
import {
  GATE_DESCRIPTORS,
  descriptorPhase,
  descriptorSteps,
  resolveGateArgv,
} from './gate-descriptors.ts';

/**
 * Migration pin: the digest of each historical package.json gate argv (the
 * ordered `@pkg#task` list the coordinator received before descriptors).
 *
 * The migration's acceptance criterion is "no command changed and no step was
 * reordered". A digest keeps that proof without duplicating the lists (no
 * second source of truth), while an intentional gate-list change still fails
 * loudly and must re-pin after review — the diff itself shows the change.
 */
const HISTORICAL_DIGESTS: Readonly<Record<string, string>> = {
  // Re-pinned in Alpha18 A18-05 (#1837): the `retired-and-abi` phase gained
  // `@openelement/tools-repo#component-abi:matrix:check`, the exact-version
  // compatibility matrix (four real package×runtime cells). No step moved or
  // was removed; 57 steps, up from 56.
  release: '52aaed4474c876ea76efd2a189ba0a104d3630317012c6d7071f133c7270dcc7',
  // Re-pinned in the Alpha18 fixtures-reducibility S3: the source
  // `fixtures-browser` phase lost `@openelement/fixture-router-base-path#gate`
  // when that package merged into `@openelement/fixture-router-static-only`.
  // The merged static-only gate runs both builds (root zero-island + `/sub/`
  // base-path) and the three-engine base-path browser proof; it stays in the
  // release `fixtures` phase, so its coverage has one owner. Re-pinned at
  // 19 steps after retiring the dependency publish-date check.
  source: '784c6704deb9aa0e92e6abd0ac57a3cab58988a04ebf249ae9e46d480c55631c',
  packed: '2e89afc470edcec9d94d9917b0a623a0ed7aadc1cb327e42e69b4bd07d362d58',
};

function digest(steps: readonly string[]): string {
  return createHash('sha256').update(steps.join('\n')).digest('hex');
}

test('every descriptor still expands to the historical gate argv', () => {
  for (const [name, expected] of Object.entries(HISTORICAL_DIGESTS)) {
    const descriptor = GATE_DESCRIPTORS[name];
    expect(descriptor, `descriptor ${name}`).toBeDefined();
    expect(digest(descriptorSteps(descriptor)), `descriptor ${name} changed its steps`).toBe(
      expected,
    );
  }
});

test('every descriptor step is a dispatchable gate step', () => {
  for (const descriptor of Object.values(GATE_DESCRIPTORS)) {
    for (const phase of descriptor.phases) {
      for (const step of phase.steps) {
        expect(
          () => parseGateStep(step),
          `${descriptor.name}/${phase.name}: ${step}`,
        ).not.toThrow();
      }
    }
  }
});

test('phases are contiguous named slices that cover the list exactly once', () => {
  for (const descriptor of Object.values(GATE_DESCRIPTORS)) {
    const names = descriptor.phases.map((phase) => phase.name);
    expect(new Set(names).size, `${descriptor.name} phase names`).toBe(names.length);
    const flattened = descriptor.phases.flatMap((phase) => [...phase.steps]);
    expect(flattened, `${descriptor.name} flattened phases`).toEqual(descriptorSteps(descriptor));
    expect(descriptor.phases.every((phase) => phase.steps.length > 0)).toBeTruthy();
    // A phase lookup resolves every declared name and nothing else.
    for (const phase of descriptor.phases) {
      expect(descriptorPhase(descriptor, phase.name)).toBe(phase);
    }
    expect(descriptorPhase(descriptor, 'no-such-phase')).toBeUndefined();
  }
});

test('the gate list has no duplicate step (a duplicate would run twice)', () => {
  for (const descriptor of Object.values(GATE_DESCRIPTORS)) {
    const steps = descriptorSteps(descriptor);
    expect(new Set(steps).size, descriptor.name).toBe(steps.length);
  }
});

test('a gate argv resolves to the steps the coordinator executes, descriptor form included', () => {
  // Descriptor form: the path every workspace gate uses since the migration.
  expect(resolveGateArgv(['--descriptor', 'source'])).toEqual(
    descriptorSteps(GATE_DESCRIPTORS.source!),
  );
  // Phase form: one contiguous slice, exactly as `gate.ts --phase` runs it.
  expect(resolveGateArgv(['--descriptor', 'source', '--phase', 'snapshot'])).toEqual([
    '@openelement/tools-repo#interface:snapshot',
  ]);
  // Explicit step lists pass through unchanged (the historical gate argv).
  expect(resolveGateArgv(['fmt:check', 'lint', 'typecheck'])).toEqual([
    'fmt:check',
    'lint',
    'typecheck',
  ]);
  // `--print` runs nothing at all: the coordinator prints the steps and exits.
  expect(resolveGateArgv(['--descriptor', 'release', '--print'])).toEqual([]);
  // Unresolvable references are undefined, never a literal-argv guess: gate.ts
  // exits 2 on them, so a reader must not report the flag tokens as steps.
  expect(resolveGateArgv(['--descriptor', 'no-such-descriptor'])).toBeUndefined();
  expect(resolveGateArgv(['--descriptor', 'source', '--phase', 'no-such-phase'])).toBeUndefined();
  expect(resolveGateArgv(['--descriptor'])).toBeUndefined();
});
