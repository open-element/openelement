/** Claim nested and bare lists across prop updates and reconnect.
 * The cases cover mapper closure capture, parameter shadowing and nested entry ranges.
 */
import { beforeAll, describe, expect, test } from 'vitest';
import type { Page } from 'playwright';
import { bundleTestIsland } from './testlib/generated-element-browser.ts';
import {
  compileShadowSsrIsland,
  expectListLifecycle,
  shadowIslandOutcome,
  useListLifecycle,
  type LifecycleStep,
} from './testlib/generated-element-lifecycle.ts';

interface Row {
  readonly id: string;
  readonly label: string;
  readonly children?: readonly { readonly labels: readonly Row[] }[];
}

const A: Row = { id: 'a', label: 'A' };
const B: Row = { id: 'b', label: 'B' };
const C: Row = { id: 'c', label: 'C' };

const INITIAL: Row[] = [A, B, C];
/** Same keys, new labels — every entry local must re-evaluate. */
const RELABELLED: Row[] = [
  { id: 'a', label: 'X' },
  { id: 'b', label: 'Y' },
  { id: 'c', label: 'Z' },
];
/** One entry — the inner list must shrink with the outer one. */
const TRIMMED: Row[] = [A];

/** The island sidecar: one property-only array row, no attribute channel. */
function sidecar(tag: string): string {
  return (
    "import { defineIslandConfig } from '@openelement/router';\n" +
    'export const openElement = defineIslandConfig({\n' +
    `  tag: '${tag}',\n` +
    "  hydrate: 'load',\n" +
    "  root: 'shadow',\n" +
    '  properties: { items: { attribute: false, default: [] } },\n' +
    '});\n'
  );
}

/** One authored island: the sidecar plus a component whose body is `body`. */
function island(tag: string, body: string): string {
  return (
    sidecar(tag) +
    'function Rows(props: { items: Array<{ id: string; label: string; children: { labels: { id: string; label: string }[] }[] }> }) {\n' +
    body +
    '\n}\nexport default Rows;\n'
  );
}

/** An inner arrow that CLOSES OVER the outer entry's index and item. */
const CLOSURE_BODY = `  return (
    <ul>
      {props.items.map((item, i) => (
        <li key={item.id}>
          <b>{item.label}</b>
          <i>{i}</i>
          <span>{props.items.map((other) => <em key={other.id}>{other.label + '@' + i}</em>)}</span>
        </li>
      ))}
    </ul>
  );`;

/** An inner callback whose parameter SHADOWS the outer index parameter. */
const SHADOW_BODY = `  return (
    <ul>
      {props.items.map((item, i) => (
        <li key={item.id}>
          <b>{item.label}</b>
          <i>{i}</i>
          <span>{props.items.map((i) => <em key={i.id}>{i.label}</em>)}</span>
        </li>
      ))}
    </ul>
  );`;

interface Shape {
  /** Which inner-callback binding rule the authored body exercises. */
  readonly key: 'closure' | 'shadow' | 'bare';
  readonly tag: string;
  readonly body: string;
  /**
   * The text a reader sees for `INITIAL`, pinned by the sibling
   * `generated-element.map-index-block.test.ts` — it anchors the in-page
   * reference builder so a degenerate (empty) builder cannot pass.
   */
  readonly initialText: string;
  /** The element tags in document order for `INITIAL`. */
  readonly initialStructure: string;
}

const CLOSURE_SHAPE: Shape = {
  key: 'closure',
  tag: 'oe-nested-list-closure',
  body: CLOSURE_BODY,
  initialText: 'A0A@0B@0C@0B1A@1B@1C@1C2A@2B@2C@2',
  initialStructure: 'ul li b i span em em em li b i span em em em li b i span em em em',
};

const SHADOW_SHAPE: Shape = {
  key: 'shadow',
  tag: 'oe-nested-list-shadow',
  body: SHADOW_BODY,
  initialText: 'A0ABCB1ABCC2ABC',
  initialStructure: 'ul li b i span em em em li b i span em em em li b i span em em em',
};

const drive = useListLifecycle();

function nativeViews(page: Page, shape: Shape, inputs: readonly (readonly Row[])[]) {
  return page.evaluate(
    ({ inputs, shapeKey }) => {
      const describeDom = (root: ShadowRoot) => ({
        structure: Array.from(
          root.querySelectorAll('*'),
          (child) =>
            child.tagName.toLowerCase() + (child.className === '' ? '' : `.${child.className}`),
        ).join(' '),
        text: root.textContent ?? '',
      });
      return inputs.map((items: readonly Row[]) => {
        const root = document.createElement('div').attachShadow({ mode: 'open' });
        const ul = document.createElement('ul');
        root.append(ul);
        if (shapeKey === 'bare') {
          for (const item of items) {
            for (const child of item.children ?? []) {
              for (const nested of child.labels) {
                const li = document.createElement('li');
                li.textContent = nested.label;
                ul.append(li);
              }
            }
          }
          return describeDom(root);
        }
        items.forEach((item, i) => {
          const li = document.createElement('li');
          const label = document.createElement('b');
          label.textContent = item.label;
          const index = document.createElement('i');
          index.textContent = String(i);
          const span = document.createElement('span');
          for (const other of items) {
            const em = document.createElement('em');
            em.textContent = shapeKey === 'closure' ? other.label + '@' + i : other.label;
            span.append(em);
          }
          li.append(label, index, span);
          ul.append(li);
        });
        return describeDom(root);
      });
    },
    { inputs, shapeKey: shape.key },
  );
}

const STEPS: readonly LifecycleStep[] = [
  { kind: 'update', props: { items: RELABELLED } },
  { kind: 'disconnect' },
  { kind: 'reconnect' },
  { kind: 'update', props: { items: TRIMMED } },
];

describe.each([CLOSURE_SHAPE, SHADOW_SHAPE])(
  'a nested list inside a list entry is claimable ($key)',
  (shape) => {
    let code: string;
    beforeAll(async () => {
      code = await bundleTestIsland(
        compileShadowSsrIsland(shape.tag, island(shape.tag, shape.body)),
      );
    }, 180_000);

    test.each(['claim', 'mount'] as const)(
      '%s matches native DOM through the lifecycle',
      async (phase) => {
        const result = await drive(code, shape.tag, phase, INITIAL, STEPS, (page, inputs) =>
          nativeViews(page, shape, inputs),
        );
        expectListLifecycle(phase, result, {
          structure: shape.initialStructure,
          text: shape.initialText,
        });
      },
      180_000,
    );
  },
);

test.each([
  [
    'arrow',
    'props.items.map((row) => row.children.map((child) => child.labels.map((label) => <li key={label.id}>{label.label}</li>)))',
  ],
  [
    'block',
    'props.items.map((row) => { const children = row.children; return children.map((child) => child.labels.map((label) => <li key={label.id}>{label.label}</li>)); })',
  ],
])(
  'a bare nested mapper (%s) claims and updates all entry ranges',
  async (spelling, mapper) => {
    const shape: Shape = {
      key: 'bare',
      tag: `oe-bare-map-${spelling}`,
      body: `return <ul>{${mapper}}</ul>;`,
      initialStructure: 'ul li li',
      initialText: 'AB',
    };
    const first: Row = { id: 'first', label: '', children: [{ labels: [A, B] }, { labels: [] }] };
    const empty: Row = { id: 'empty', label: '', children: [] };
    const reordered: Row = {
      ...first,
      children: [{ labels: [B, { ...A, label: 'X' }] }, { labels: [C] }],
    };
    const code = await bundleTestIsland(
      compileShadowSsrIsland(shape.tag, island(shape.tag, shape.body)),
    );
    for (const phase of ['mount', 'claim'] as const) {
      const steps: LifecycleStep[] = [
        { kind: 'update', props: { items: [reordered, empty] } },
        { kind: 'update', props: { items: [empty, reordered] } },
        { kind: 'disconnect' },
        { kind: 'reconnect' },
        { kind: 'update', props: { items: [] } },
        { kind: 'update', props: { items: [empty, first] } },
      ];
      const result = await drive(code, shape.tag, phase, [first, empty], steps, (page, inputs) =>
        nativeViews(page, shape, inputs),
      );
      expect(result.pageErrors).toEqual([]);
      expect(result.errors).toEqual([]);
      expect(result.initial).toEqual({
        structure: shape.initialStructure,
        text: shape.initialText,
      });
      if (phase === 'claim') {
        expect(result.server).toEqual(result.initial);
        expect(result.sameNodes).toBe(true);
        expect(result.claimMutations).toBe(0);
      }
      expect(result.stages.map(({ dom }) => dom)).toEqual(result.expectedStages);
      expect(result.stages.map(({ dom }) => dom.text)).toEqual([
        'BXC',
        'BXC',
        'BXC',
        'BXC',
        '',
        'AB',
      ]);
    }
  },
  180_000,
);

test('an arbitrary call returned by a mapper keeps the existing diagnostic', () => {
  const tag = 'oe-bare-map-control';
  const outcome = shadowIslandOutcome(
    tag,
    island(tag, 'return <ul>{props.items.map((row) => String(row.label))}</ul>;'),
  );
  expect(outcome).toMatchObject({
    diagnostics: [{ code: 'OEC9042', message: 'a conditional branch must be JSX or null' }],
  });
});

test('a nested map still requires an inline callback', () => {
  const tag = 'oe-bare-map-invalid-callback';
  const outcome = shadowIslandOutcome(
    tag,
    island(tag, 'return <ul>{props.items.map((row) => row.children.map(renderChild))}</ul>;'),
  );
  expect(outcome).toMatchObject({
    diagnostics: [{ code: 'OEC9042', message: 'a list mapper must be a single inline function' }],
  });
});
