import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import { parseGateStep } from './gate.ts';
import { GATE_DESCRIPTORS, descriptorPhase, descriptorSteps } from './gate-descriptors.ts';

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
  release: 'cc7f32989bffa469ffb4e8217225a3f91830e5a7e4936ff222e44013832134ee',
  source: '7358523b219f4d548ac4c683bb560c24d24de72f9904b5f129140d1c4171876b',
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
