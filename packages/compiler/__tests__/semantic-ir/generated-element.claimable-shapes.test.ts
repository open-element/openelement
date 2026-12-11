/** Claim component props inside a conditional branch and a conditional inside a list entry.
 * Both shapes preserve the parsed server nodes and remain live after reconnect.
 */
import { describe, expect, test } from 'vitest';
import { useShadowClaimLifecycle } from './testlib/generated-element-lifecycle.ts';

interface Row {
  readonly id: string;
  readonly label: string;
  readonly on: boolean;
}

/** The island sidecar: property-only channels, no attribute channel. */
function sidecar(tag: string, properties: string): string {
  return (
    "import { defineIslandConfig } from '@openelement/router';\n" +
    'export const openElement = defineIslandConfig({\n' +
    `  tag: '${tag}',\n` +
    "  hydrate: 'load',\n" +
    "  root: 'shadow',\n" +
    `  properties: ${properties},\n` +
    '});\n'
  );
}

// ── shape 1: a component reference WITH props inside a condition branch ─────

const CONDITION_CHILD_TAG = 'oe-claimable-condition-child';

const CONDITION_CHILD_SIDECAR = sidecar(
  CONDITION_CHILD_TAG,
  "{ on: { attribute: false, default: true }, value: { attribute: false, default: 'a' } }",
);

/** `{cond ? <Child value={x} /> : null}` — the branch carries real props. */
const CONDITION_CHILD_BODY = `  return (
    <div class="wrap">
      {props.on ? <Child value={props.value} /> : null}
    </div>
  );`;

const CONDITION_CHILD_SOURCE =
  CONDITION_CHILD_SIDECAR +
  'function Child(props: { value: string }) {\n' +
  '  return <span class="child">{props.value}</span>;\n' +
  '}\n' +
  'function Root(props: { on: boolean; value: string }) {\n' +
  CONDITION_CHILD_BODY +
  '\n}\nexport default Root;\n';

// ── shape 2: a condition inside a list entry ────────────────────────────────

const LIST_CONDITION_TAG = 'oe-claimable-list-condition';

const LIST_CONDITION_SIDECAR = sidecar(
  LIST_CONDITION_TAG,
  '{ items: { attribute: false, default: [] } }',
);

/** `{items.map(item => <li>{item.on ? <b/> : <i/>}</li>)}` — a branch per entry. */
const LIST_CONDITION_BODY = `  return (
    <ul>
      {props.items.map((item) => {
        const show = item.on;
        return (
          <li key={item.id}>
            {show ? <b class="on">{item.label}</b> : <i class="off">{item.label}</i>}
          </li>
        );
      })}
    </ul>
  );`;

const LIST_CONDITION_SOURCE =
  LIST_CONDITION_SIDECAR +
  'function Root(props: { items: Array<{ id: string; label: string; on: boolean }> }) {\n' +
  LIST_CONDITION_BODY +
  '\n}\nexport default Root;\n';

const drive = useShadowClaimLifecycle();

// ── shape 1 ─────────────────────────────────────────────────────────────────

describe('a component reference with props inside a condition branch is claimable', () => {
  test('SSR bytes are claimed in place and survive disconnect, reconnect and prop updates', async () => {
    const result = await drive(
      CONDITION_CHILD_TAG,
      CONDITION_CHILD_SOURCE,
      { on: true, value: 'alpha' },
      [
        { kind: 'update', props: { value: 'beta' } },
        { kind: 'disconnect' },
        { kind: 'reconnect' },
        { kind: 'update', props: { value: 'gamma' } },
      ],
    );

    expect(result.pageErrors, 'the page must report no uncaught error').toEqual([]);
    expect(result.errors, 'the window must report no uncaught error').toEqual([]);
    expect(result.server, 'the SSR bytes must render the condition branch').toEqual({
      structure: 'div.wrap span.child',
      text: 'alpha',
    });
    expect(result.initial, 'the claim must keep the server DOM').toEqual({
      structure: 'div.wrap span.child',
      text: 'alpha',
    });
    expect(result.sameNodes, 'the claim must adopt every server node').toBe(true);
    expect(result.claimMutations, 'the claim must not write matching server DOM').toBe(0);
    expect(result.stages, 'the claimed branch stays live through the whole lifecycle').toEqual([
      { kind: 'update', attached: true, dom: { structure: 'div.wrap span.child', text: 'beta' } },
      {
        kind: 'disconnect',
        attached: false,
        dom: { structure: 'div.wrap span.child', text: 'beta' },
      },
      {
        kind: 'reconnect',
        attached: true,
        dom: { structure: 'div.wrap span.child', text: 'beta' },
      },
      { kind: 'update', attached: true, dom: { structure: 'div.wrap span.child', text: 'gamma' } },
    ]);
  }, 180_000);
});

// ── shape 2 ─────────────────────────────────────────────────────────────────

describe('a condition inside a list entry is claimable', () => {
  test('SSR bytes are claimed in place and survive disconnect, reconnect and prop updates', async () => {
    const first: Row[] = [
      { id: 'a', label: 'A', on: true },
      { id: 'a', label: 'B', on: false },
    ];
    const swapped: Row[] = [
      { id: 'a', label: 'A2', on: false },
      { id: 'a', label: 'B2', on: true },
    ];
    const trimmed: Row[] = [{ id: 'a', label: 'A3', on: true }];
    const result = await drive(LIST_CONDITION_TAG, LIST_CONDITION_SOURCE, { items: first }, [
      {
        kind: 'update',
        props: { items: first.map((row) => ({ ...row, label: `${row.label}1` })) },
      },
      { kind: 'update', props: { items: swapped } },
      { kind: 'disconnect' },
      { kind: 'reconnect' },
      { kind: 'update', props: { items: trimmed } },
    ]);

    expect(result.pageErrors, 'the page must report no uncaught error').toEqual([]);
    expect(result.errors, 'the window must report no uncaught error').toEqual([]);
    expect(result.server, 'the SSR bytes must render one branch per entry').toEqual({
      structure: 'ul li b.on li i.off',
      text: 'AB',
    });
    expect(result.initial, 'the claim must keep the server DOM').toEqual({
      structure: 'ul li b.on li i.off',
      text: 'AB',
    });
    expect(result.sameNodes, 'the claim must adopt every server node').toBe(true);
    expect(result.claimMutations, 'the claim must not write matching server DOM').toBe(0);
    expect(result.stages, 'the claimed entries stay live through the whole lifecycle').toEqual([
      { kind: 'update', attached: true, dom: { structure: 'ul li b.on li i.off', text: 'A1B1' } },
      { kind: 'update', attached: true, dom: { structure: 'ul li i.off li b.on', text: 'A2B2' } },
      {
        kind: 'disconnect',
        attached: false,
        dom: { structure: 'ul li i.off li b.on', text: 'A2B2' },
      },
      {
        kind: 'reconnect',
        attached: true,
        dom: { structure: 'ul li i.off li b.on', text: 'A2B2' },
      },
      { kind: 'update', attached: true, dom: { structure: 'ul li b.on', text: 'A3' } },
    ]);
  }, 180_000);
});
