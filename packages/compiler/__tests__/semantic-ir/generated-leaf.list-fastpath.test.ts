/** Pin list work that does not manifest as a DOM write in the browser budget. */

import { describe, expect, test } from 'vitest';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { generateLeafModule } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { ELEMENT_CLASSIFIER as CLASSIFIER } from './testlib/element-classifier.ts';

const FILE = '/proj/src/leaf-fastpath.tsx';

function generate(source: string): string {
  const front = compileFunctionModule(source, FILE, { importClassifier: CLASSIFIER });
  expect(front.diagnostics, front.diagnostics.map((item) => item.message).join('\n')).toEqual([]);
  const generated = generateLeafModule(front.module!);
  expect(
    generated.diagnostics,
    generated.diagnostics.map((item) => item.message).join('\n'),
  ).toEqual([]);
  return generated.module!;
}

/** The mount chunk before the claim chunk (claim emits its own entry builders). */
function mountPart(module: string): string {
  const claimAt = module.search(/function \w+__claim\(/);
  return claimAt === -1 ? module : module.slice(0, claimAt);
}

const KEYED_LIST = `import { signal } from '@openelement/element';
function List(props) {
  const items = signal([]);
  return <ul>{items.value.map((item) => <li key={item.id}>{item.label}</li>)}</ul>;
}
`;

// A list inside a reusable JSX recipe keeps the pure-mount placement path.
const MOUNT_ONLY_LIST = `import { signal } from '@openelement/element';
function List(props) {
  const items = signal([]);
  const rows = <ul>{items.value.map((item) => <li>{item.children.map((child) => <b>{child}</b>)}</li>)}</ul>;
  return <div>{rows}</div>;
}
`;

test('mount and claim visit unused entries only when a previous entry was unmatched', () => {
  const module = generate(KEYED_LIST);
  expect(module).not.toMatch(/const (?:__oe_)?used = new Set\(\);/);
  expect(module).toContain('if ((__oe_used?.size ?? __oe_next.length) < __oe_previous.length) {');
  expect(module).toContain('if (count < previous.length) {');
  expect(module).toContain('if (!used?.has(entry)) entry.owner.dispose(true);');
});

describe('A18-02 — order-unchanged tail fast path', () => {
  test('the placement tail is guarded by identity plus node attachment', () => {
    const mount = mountPart(generate(KEYED_LIST));
    expect(mount).toContain('const __oe_gap = __oe_previous.length - __oe_next.length;');
    expect(mount).toContain('let __oe_unchangedOrder = __oe_gap >= 0;');
    expect(mount).toContain(
      '__oe_unchangedOrder = __oe_entry === __oe_previous[__oe_index + __oe_skipped] && __oe_entry.nodes[0]?.parentNode === __oe_parent;',
    );
    const guardAt = mount.indexOf('if (!__oe_unchangedOrder) {');
    const reconcileAt = mount.indexOf('reconcileEachEntries(');
    expect(guardAt).toBeGreaterThan(-1);
    expect(reconcileAt).toBeGreaterThan(guardAt);
    expect(mount).not.toContain('previousNodes');
  });

  test('the non-wire placement path is inside the same guard', () => {
    const mount = mountPart(generate(MOUNT_ONLY_LIST));
    const guardAt = mount.indexOf('if (!__oe_unchangedOrder) {');
    const tailGuardAt = mount.indexOf('if (__oe_last !== __oe_previous.at(-1)');
    expect(guardAt).toBeGreaterThan(-1);
    expect(tailGuardAt).toBeGreaterThan(guardAt);
    expect(mount.indexOf('previousNodes')).toBeGreaterThan(tailGuardAt);
  });
});
