/** Claim a conditional returned as the entire list entry in both inline callback forms.
 * A component arm with caller-owned JSX children still requires a per-entry recipe owner.
 */
import { beforeAll, describe, expect, test } from 'vitest';
import type { Page } from 'playwright';
import { bundleTestIsland } from './testlib/generated-element-browser.ts';
import {
  compileShadowSsrIsland,
  describeDiagnostics,
  expectListLifecycle,
  shadowIslandOutcome,
  useListLifecycle,
  type LifecycleStep,
} from './testlib/generated-element-lifecycle.ts';

interface Row {
  readonly id: string;
  readonly label: string;
  readonly on: boolean;
}

const FIRST: Row[] = [
  { id: 'a', label: 'A', on: true },
  { id: 'b', label: 'B', on: false },
];
/** Same positions, both branches flipped and both labels changed. */
const SWAPPED: Row[] = [
  { id: 'a', label: 'A2', on: false },
  { id: 'b', label: 'B2', on: true },
];
/** One entry — the list must shrink. */
const TRIMMED: Row[] = [{ id: 'a', label: 'A3', on: true }];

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

const ITEMS_PROPERTIES = '{ items: { attribute: false, default: [] } }';

/** One authored island: the sidecar, optional module declarations, one root. */
function island(tag: string, body: string, declarations = ''): string {
  return (
    sidecar(tag, ITEMS_PROPERTIES) +
    declarations +
    'function Root(props: { items: Array<{ id: string; label: string; on: boolean }> }) {\n' +
    body +
    '\n}\nexport default Root;\n'
  );
}

// ── the two Spelling 乙 bodies ───────────────────────────────────────────────

/** The conditional IS the arrow's returned expression. */
const ARROW_BODY = `  return (
    <ul>
      {props.items.map((item) => (
        item.on ? <b class="on">{item.label}</b> : <i class="off">{item.label}</i>
      ))}
    </ul>
  );`;

/** The `return`-block equivalent of the same returned expression. */
const BLOCK_BODY = `  return (
    <ul>
      {props.items.map((item) => {
        return item.on ? <b class="on">{item.label}</b> : <i class="off">{item.label}</i>;
      })}
    </ul>
  );`;

interface Shape {
  /** Which authored spelling of the returned expression this is. */
  readonly key: 'arrow' | 'block';
  readonly tag: string;
  readonly body: string;
  /**
   * The element tags in document order for `FIRST`, produced by the IN-PAGE
   * reference builder below. It anchors that builder so a degenerate (empty)
   * reference can never let the SSR-vs-native comparison pass vacuously.
   */
  readonly initialStructure: string;
  /** The visible text for `FIRST`, from the same reference builder. */
  readonly initialText: string;
}

const ARROW_SHAPE: Shape = {
  key: 'arrow',
  tag: 'oe-list-entry-conditional-arrow',
  body: ARROW_BODY,
  initialStructure: 'ul b.on i.off',
  initialText: 'AB',
};

const BLOCK_SHAPE: Shape = {
  key: 'block',
  tag: 'oe-list-entry-conditional-block',
  body: BLOCK_BODY,
  initialStructure: 'ul b.on i.off',
  initialText: 'AB',
};

// ── the boundary guard ──────────────────────────────────────────────────────

const GUARD_TAG = 'oe-list-entry-component-guard';

/**
 * A conditional containing caller-owned JSX children inside a list entry.
 * Each entry would need its own children recipe definition owner.
 */
const GUARD_DECLARATIONS =
  'function Child(props: { children: unknown }) {\n' +
  '  return <span class="child">{props.children}</span>;\n' +
  '}\n';

const GUARD_BODY = `  return (
    <ul>
      {props.items.map((item) => (
        <li key={item.id}>{item.on ? <Child>{item.label}</Child> : null}</li>
      ))}
    </ul>
  );`;

const drive = useListLifecycle();

function nativeViews(page: Page, inputs: readonly (readonly Row[])[]) {
  return page.evaluate(
    ({ inputs }) => {
      const describeDom = (root: ShadowRoot) => ({
        structure: Array.from(
          root.querySelectorAll('*'),
          (child) =>
            child.tagName.toLowerCase() + (child.className === '' ? '' : `.${child.className}`),
        ).join(' '),
        text: root.textContent ?? '',
      });
      return inputs.map((items) => {
        const root = document.createElement('div').attachShadow({ mode: 'open' });
        const ul = document.createElement('ul');
        root.append(ul);
        for (const item of items) {
          const entry = document.createElement(item.on ? 'b' : 'i');
          entry.className = item.on ? 'on' : 'off';
          entry.textContent = item.label;
          ul.append(entry);
        }
        return describeDom(root);
      });
    },
    { inputs },
  );
}

const STEPS: readonly LifecycleStep[] = [
  { kind: 'update', props: { items: SWAPPED } },
  { kind: 'disconnect' },
  { kind: 'reconnect' },
  { kind: 'update', props: { items: TRIMMED } },
];

describe.each([ARROW_SHAPE, BLOCK_SHAPE])(
  'a conditional returned by a list callback is claimable ($key)',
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
        const result = await drive(code, shape.tag, phase, FIRST, STEPS, nativeViews);
        expectListLifecycle(phase, result, {
          structure: shape.initialStructure,
          text: shape.initialText,
        });
      },
      180_000,
    );
  },
);

// ── boundary guard ──────────────────────────────────────────────────────────

describe('a component reference with JSX children in a list entry condition stays refused', () => {
  test('the lane names the missing per-entry recipe owner', () => {
    const outcome = shadowIslandOutcome(
      GUARD_TAG,
      island(GUARD_TAG, GUARD_BODY, GUARD_DECLARATIONS),
    );
    if (outcome.diagnostics === undefined) {
      throw new Error('the lane admitted a component reference inside a list entry');
    }
    const refused = outcome.diagnostics.filter(
      (item) => item.code === 'OEIR_LEAF_UNSUPPORTED_COMPONENT',
    );
    expect(
      refused.length,
      `expected OEIR_LEAF_UNSUPPORTED_COMPONENT; got ${describeDiagnostics(outcome.diagnostics)}`,
    ).toBeGreaterThan(0);
    for (const diagnostic of refused) {
      expect(diagnostic.message, 'the refusal names the missing recipe owner').toContain(
        'need a separate recipe owner for each entry',
      );
      expect(diagnostic.file, 'the diagnostic names the authored module').toBe(
        `/proj/${GUARD_TAG}.tsx`,
      );
    }
  }, 60_000);
});
