/**
 * A18-02 — keyed-list refresh fast paths (compiler-private).
 *
 * These tests pin generated placement and matching fast paths. The item-identity skip was
 * withdrawn: it necessarily stops same-reference refreshes from repairing
 * outside DOM edits, which `docs/architecture/m08-list-wire.md` §4 documents
 * and `benchmarks/micro/generated-table.test.ts` pins. Alpha18 keeps that
 * guarantee (the target revision is an Owner decision, not a silent semantic
 * change).
 *
 * The placement tail is guarded by an element-wise identity check plus a
 * node-attachment check, so the `previousNodes` set / tail scan / reconcile call
 * run only when the order or attachment could actually change.
 */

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

describe('A18-02 — the item-identity skip stays withdrawn (documented repair guarantee)', () => {
  test('the emitted entry carries no itemOnly fact and every match runs update(item)', () => {
    const module = generate(KEYED_LIST);
    expect(module).not.toContain('itemOnly');
    // Same-reference refreshes must still run the entry update so the
    // compare-write repair of an outside DOM edit keeps working.
    expect(module).toContain(
      '__oe_found.item = __oe_item; __oe_found.update(__oe_item); __oe_next.push(__oe_found);',
    );
    expect(module).toContain(
      'found.item = item; if (!strict) found.update(item); next.push(found);',
    );
  });
});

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
    expect(mount).toContain('let __oe_unchangedOrder = __oe_next.length === __oe_previous.length;');
    expect(mount).toContain(
      'if (__oe_entry !== __oe_previous[__oe_index] || __oe_entry.nodes[0]?.parentNode !== __oe_parent) { __oe_unchangedOrder = false; break; }',
    );
    const guardAt = mount.indexOf('if (!__oe_unchangedOrder) {');
    const reconcileAt = mount.indexOf('reconcileEachEntries(');
    expect(guardAt).toBeGreaterThan(-1);
    expect(reconcileAt).toBeGreaterThan(guardAt);
  });

  test('the non-wire placement path is inside the same guard', () => {
    const mount = mountPart(generate(MOUNT_ONLY_LIST));
    const guardAt = mount.indexOf('if (!__oe_unchangedOrder) {');
    const previousNodesAt = mount.indexOf('previousNodes');
    expect(guardAt).toBeGreaterThan(-1);
    expect(previousNodesAt).toBeGreaterThan(guardAt);
  });
});
