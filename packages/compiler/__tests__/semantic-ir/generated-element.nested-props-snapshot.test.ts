/**
 * Check props snapshots across nested setup, SSR, hydration and reconnect.
 * The setup snapshot and a later live property read can hold different values.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { expect, test } from 'vitest';
import {
  compileFunctionModule,
  type FunctionModelModule,
} from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { generateLeafModule } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { ELEMENT_CLASSIFIER, REPO_ROOT } from './testlib/element-classifier.ts';
import { buildGeneratedChunk } from './testlib/generated-claim-bundle.ts';

const FILE = '/proj/src/leaf.tsx';

/** The function frontend, admitted, for one authored leaf source. */
function frontend(source: string): FunctionModelModule {
  const result = compileFunctionModule(source, FILE, { importClassifier: ELEMENT_CLASSIFIER });
  expect(
    result.diagnostics,
    result.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.message}`).join('\n'),
  ).toEqual([]);
  expect(result.module).not.toBeNull();
  return result.module!;
}

/** One snapshot parameter shape and every identifier the pattern binds. */
interface ModelCase {
  readonly label: string;
  readonly source: string;
  /** Every LEAF identifier the pattern binds, in authored (written) order. */
  readonly leaves: readonly string[];
}

/**
 * The four §27.14 item-1 shapes.
 *
 * The last entry is the two-level-nesting coverage the ledger asks for. A bare
 * `{ a: { b: { c } } }` carries no default and no rest element, so
 * `classifyPropsParameter` never puts it in the `snapshot` branch at all — it
 * stays the A19-01 live `props.a.b.c` lowering and has no `propsPattern`. The
 * two-level coverage is therefore spelled `{ a: { b: { c } }, d = 1 }`, which
 * keeps the depth-2 leaf `c` inside a genuinely snapshot parameter. This is a
 * deliberate, reported deviation from the literal ledger spelling.
 */
const MODEL_CASES: readonly ModelCase[] = [
  {
    label: '{ a: { b }, c = 1 }',
    source:
      'type T = { a: { b: number }; c?: number };\n' +
      'function C({ a: { b }, c = 1 }: T) { return <p>{b}:{c}</p>; }\n',
    leaves: ['b', 'c'],
  },
  {
    label: '{ a: { b = 1 } }',
    source:
      'type T = { a: { b?: number } };\nfunction C({ a: { b = 1 } }: T) { return <p>{b}</p>; }\n',
    leaves: ['b'],
  },
  {
    label: '{ a: { b, ...rest } }',
    source:
      'type T = { a: { b: number } };\n' +
      'function C({ a: { b, ...rest } }: T) { return <p>{b}:{rest.b}</p>; }\n',
    leaves: ['b', 'rest'],
  },
  {
    label: '{ a: { b: { c } }, d = 1 }',
    source:
      'type T = { a: { b: { c: number } }; d?: number };\n' +
      'function C({ a: { b: { c } }, d = 1 }: T) { return <p>{c}:{d}</p>; }\n',
    leaves: ['c', 'd'],
  },
];

test('RED-3.1 a snapshot parameter binds every pattern leaf, in written order, with its own span', () => {
  for (const entry of MODEL_CASES) {
    const component = frontend(entry.source).components[0]!;
    const pattern = component.propsPattern;
    expect(pattern, `${entry.label}: the parameter is classified snapshot`).toBeDefined();
    const bindings = pattern!.bindings;
    expect(
      bindings.map(({ name }) => name),
      `${entry.label}: propsPattern.bindings must carry EVERY leaf identifier`,
    ).toEqual(entry.leaves);
    // Written order: the spans ascend with the authored positions.
    const starts = bindings.map(({ span }) => span.start);
    expect(
      [...starts].sort((left, right) => left - right),
      `${entry.label}: written order`,
    ).toEqual(starts);
    for (const binding of bindings) {
      // Each leaf carries ITS OWN identifier span, never the property name of
      // the element that carries it and never the whole pattern.
      expect(
        entry.source.slice(binding.span.start, binding.span.end),
        `${entry.label}: the span of "${binding.name}" is its own identifier`,
      ).toBe(binding.name);
      expect(binding.span.file, `${entry.label}: ${binding.name}`).toBe(FILE);
      expect(binding.span.line, `${entry.label}: ${binding.name}`).toBe(2);
    }
  }

  // The pre-existing exact-span assertion for `c`
  // (`function-frontend.test.ts` "a snapshot binding after a nested props
  // pattern keeps its own identifier span") pinned `['c']` — an INCOMPLETE
  // model, because it deliberately did not read `b`. Widening the model to
  // every leaf must not move `c`; its span is re-asserted here exactly.
  const source = MODEL_CASES[0]!.source;
  const bindings = frontend(source).components[0]!.propsPattern!.bindings;
  const c = bindings.find((binding) => binding.name === 'c');
  expect(c, 'the top-level snapshot binding c keeps its own identifier span').toBeDefined();
  const start = source.indexOf('c = 1');
  expect(c!.span).toEqual({
    file: FILE,
    start,
    end: start + 1,
    line: 2,
    column: start - source.lastIndexOf('\n', start),
  });
});

/** The island sidecar the generated-element lane needs. */
function sidecar(tag: string, properties: string): string {
  return (
    "import { defineIslandConfig } from '@openelement/router';\n" +
    'export const openElement = defineIslandConfig({\n' +
    `  tag: '${tag}',\n` +
    "  hydrate: 'load',\n" +
    "  root: 'shadow',\n" +
    `  properties: { ${properties} },\n` +
    '});\n'
  );
}

const LEAF_SOURCE =
  'type T = { a: { b: string }; c?: number };\n' +
  'function C({ a: { b }, c = 1 }: T) { return <p>{b}:{c}</p>; }\n';

const EMISSION_TAG = 'oe-nested-leaf-emission';
const EMISSION_FILE = '/proj/app/islands/oe-nested-leaf-emission.tsx';
const EMISSION_SOURCE =
  sidecar(EMISSION_TAG, "a: { attribute: false, default: { b: '' } }, c: { default: 0 }") +
  'function NestedLeaf({ a: { b }, c = 1 }: { a: { b: string }; c?: number }) {\n' +
  '  return <p id="probe">{b}:{c}</p>;\n' +
  '}\n' +
  'export default NestedLeaf;\n';

test('RED-3.2 a component reading a nested leaf emits with zero diagnostics and no host binding', () => {
  const leaf = generateLeafModule(frontend(LEAF_SOURCE));
  expect(leaf.diagnostics, 'the leaf lane emits no diagnostic for a nested-leaf read').toEqual([]);
  expect(leaf.module).not.toBeNull();
  // The native destructure is preserved verbatim.
  expect(leaf.module!).toContain('const { a: { b }, c = 1 } = __oe_props;');
  // The read is a setup closure capture: it must NOT become a host-binding
  // demand (`state.hostBindings` / `state.requiredBindings`).
  expect(
    leaf.requiredBindings,
    'a nested props-pattern leaf is a setup capture, never a required host binding',
  ).not.toContain('b');
  expect(leaf.module!).not.toContain('__oe_requireBinding("b")');
  expect(leaf.module!).not.toContain('__oe_requireRootSetup("b")');

  // The full generated-element pipeline: no diagnostic, and specifically no
  // `OEIR_GENERATED_ELEMENT_UNBOUND_BINDING` module gate.
  let thrown: unknown = null;
  let compiled: ReturnType<typeof compileGeneratedElementIfAdmitted> = null;
  try {
    compiled = compileGeneratedElementIfAdmitted(EMISSION_SOURCE, EMISSION_FILE, {
      site: { tag: EMISSION_TAG, root: 'shadow' },
    });
  } catch (error) {
    thrown = error;
  }
  expect(
    thrown,
    'the generated-element lane must not refuse the module (UNBOUND_BINDING)',
  ).toBeNull();
  expect(compiled).not.toBeNull();
  expect(compiled!.code).toContain('const { a: { b }, c = 1 } = __oe_props;');
  expect(compiled!.code).not.toContain('__oe_requireBinding("b")');
  // `__oe_requireRootSetup` is NOT a host-binding demand: it is the RETAINED
  // SETUP RECORD's own-property presence helper
  // (`generated-leaf/instance-setup-contract.ts` `ROOT_SETUP_REQUIRE`), i.e.
  // exactly the setup capture this test demands — `resource-locals.ts` states
  // "parameter snapshots take the same retained capture slots as setup locals".
  // The top-level leaf `c` of THIS SAME pattern already takes that slot
  // (`const c = __oe_requireRootSetup("c")` is emitted at HEAD, unrefused), so a
  // nested leaf must take it too; forbidding it would be a second, ownerless
  // classification of the same native destructure. Assert the capture slot.
  expect(compiled!.code).toContain('const b = __oe_requireRootSetup("b");');
});

// ─── RED-3.3: the real engine (LOCAL Chromium) ──────────────────────────────

const BROWSER_TAG = 'oe-nested-props-snapshot';
const BROWSER_FILE = '/proj/app/islands/oe-nested-props-snapshot.tsx';
const BROWSER_SOURCE =
  "import { format } from './label.js';\n" +
  "import { defineIslandConfig } from '@openelement/router';\n" +
  'export const openElement = defineIslandConfig({\n' +
  `  tag: '${BROWSER_TAG}',\n` +
  "  hydrate: 'load',\n" +
  "  root: 'shadow',\n" +
  "  properties: { a: { attribute: false, default: { b: 'seed-b' } }, c: {} },\n" +
  '});\n' +
  "function NestedSnapshot({ a: { b: title, label = format(title as string), ...rest }, c = 'fallback' }: { a: { b: string; label?: string; suffix?: string }; c?: string }) {\n" +
  // Body declarations do not shadow imports referenced by default parameters.
  "  const format = 'probe';\n" +
  '  return <p id={format}>{title}:{label}:{rest.suffix}:{c}</p>;\n' +
  '}\n' +
  'export default NestedSnapshot;\n';

interface NestedHost extends HTMLElement {
  a: { b: string; label?: string; suffix?: string };
  c?: string;
}

interface NestedApi {
  Element: CustomElementConstructor;
  calls: number;
  NestedSnapshot__ssrHost: (input: { a: NestedHost['a']; c?: string }) => string;
}

async function buildBundle(dir: string, code: string, ssrHostExport: string): Promise<string> {
  const element = join(REPO_ROOT, 'packages/element/src/internal');
  writeFileSync(join(dir, 'island.js'), code);
  writeFileSync(
    join(dir, 'label.js'),
    `
    export let calls = 0;
    export function format(title) { calls++; return title.toUpperCase(); }
  `,
  );
  writeFileSync(
    join(dir, 'entry.ts'),
    [
      "export { calls } from './label.js';",
      `export { default as Element, ${ssrHostExport} } from './island.js';`,
      `export { createGeneratedElementClass } from ${JSON.stringify(join(element, 'compiled/generated-element/shell.ts'))};`,
      `export { runtimeProbe } from ${JSON.stringify(join(element, 'compiled/runtime/observability.ts'))};`,
      '',
    ].join('\n'),
  );
  const chunk = await buildGeneratedChunk(dir, join(dir, 'entry.ts'), '__oeNested');
  return chunk.code;
}

async function openPage(browser: Browser, bundle: string): Promise<Page> {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ content: bundle });
  await page.addScriptTag({
    content: 'window.__oeTick = () => new Promise((resolve) => setTimeout(resolve, 0));',
  });
  return page;
}

test('RED-3.3 the real engine keeps b a snapshot, defaults c only when undefined and claims without a write', async () => {
  const compiled = compileGeneratedElementIfAdmitted(BROWSER_SOURCE, BROWSER_FILE, {
    site: { tag: BROWSER_TAG, root: 'shadow' },
  });
  expect(compiled).not.toBeNull();
  expect(compiled!.ssrHostExport).toBe('NestedSnapshot__ssrHost');

  const dir = mkdtempSync(join(tmpdir(), 'oe-nested-props-snapshot-'));
  const bundle = await buildBundle(dir, compiled!.code, compiled!.ssrHostExport);
  const browser = await chromium.launch();
  const page = await openPage(browser, bundle);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  try {
    const result = await page.evaluate(async (tagName) => {
      const win = window as unknown as {
        __oeNested: NestedApi;
        __oeTick: () => Promise<void>;
      };
      const api = win.__oeNested;
      const text = (root: ShadowRoot): string =>
        (root.querySelector('#probe')?.textContent ?? '').replace(/\s+/g, '');
      const nodes = (root: ShadowRoot): Node[] => {
        const found: Node[] = [];
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
          found.push(node);
        }
        return found;
      };
      customElements.define(tagName, api.Element);

      // ── CLAIM round: the server DOM is adopted in place.
      const frame = document.createElement('div');
      frame.setHTMLUnsafe(api.NestedSnapshot__ssrHost({ a: { b: 'first' } }));
      const claimed = frame.firstElementChild as NestedHost;
      const serverRoot = claimed.shadowRoot!;
      const serverText = text(serverRoot);
      const serverNodes = nodes(serverRoot);
      const claimedA = { b: 'first' };
      claimed.a = claimedA;
      const mutations: string[] = [];
      const observer = new MutationObserver((records) => {
        mutations.push(...records.map((record) => record.type));
      });
      observer.observe(serverRoot, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      document.body.append(frame);
      await win.__oeTick();
      mutations.push(...observer.takeRecords().map((record) => record.type));
      observer.disconnect();
      const claimedRoot = claimed.shadowRoot!;
      const claimedNode = claimedRoot.querySelector('#probe');
      const claimedText = text(claimedRoot);
      const claimedNodes = nodes(claimedRoot);
      const sameNodes =
        claimedRoot === serverRoot &&
        serverNodes.length === claimedNodes.length &&
        serverNodes.every((node, index) => node === claimedNodes[index]);

      // ── MOUNT round.
      const mounted = document.createElement(tagName) as NestedHost;
      const mountedA = { b: 'first' };
      mounted.a = mountedA;
      document.body.append(mounted);
      await win.__oeTick();
      const mountedText = text(mounted.shadowRoot!);

      // ── `b` is a snapshot: updating props.a.b must not change the view.
      claimedA.b = 'second';
      mountedA.b = 'second';
      claimed.a = { b: 'second' };
      mounted.a = { b: 'second' };
      await win.__oeTick();
      const afterClaimedText = text(claimedRoot);
      const afterMountedText = text(mounted.shadowRoot!);

      // ── `c` takes its default ONLY when it is undefined.
      const provided = document.createElement(tagName) as NestedHost;
      provided.a = { b: 'first', label: '', suffix: 'ok' };
      provided.c = '';
      document.body.append(provided);
      await win.__oeTick();
      const providedText = text(provided.shadowRoot!);
      const ssrProvided = document.createElement('div');
      ssrProvided.setHTMLUnsafe(
        api.NestedSnapshot__ssrHost({ a: { b: 'first', label: '', suffix: 'ok' }, c: '' }),
      );
      const ssrProvidedText = text((ssrProvided.firstElementChild as NestedHost).shadowRoot!);

      return {
        calls: api.calls,
        serverText,
        claimedText,
        mountedText,
        afterClaimedText,
        afterMountedText,
        providedText,
        ssrProvidedText,
        sameNodes,
        keptNode: claimedRoot.querySelector('#probe') === claimedNode,
        mutations,
      };
    }, BROWSER_TAG);

    // SSR and the first frame agree.
    expect(result.calls).toBe(3); // SSR, claim and mount, once each.
    expect(result.serverText).toBe('first:FIRST::fallback');
    expect(result.claimedText).toBe('first:FIRST::fallback');
    expect(result.mountedText).toBe('first:FIRST::fallback');
    // `b` is a native-destructure snapshot: the view keeps its initial value.
    expect(result.afterClaimedText).toBe('first:FIRST::fallback');
    expect(result.afterMountedText).toBe('first:FIRST::fallback');
    // `c` defaults only when undefined.
    expect(result.providedText).toBe('first::ok:');
    expect(result.ssrProvidedText).toBe('first::ok:');
    // Claim adopts every descendant node and writes nothing.
    expect(result.sameNodes, 'claim retains every server element, text and marker').toBe(true);
    expect(result.keptNode).toBe(true);
    expect(result.mutations, 'claim must not write matching server DOM').toEqual([]);
    expect(pageErrors).toEqual([]);
  } finally {
    await page.close();
    await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 240_000);

// ─── RED-3.4 / RED-3.5: the two remaining consumption paths ─────────────────

const RETENTION_TAG = 'oe-nested-leaf-retention';
const RETENTION_FILE = '/proj/app/islands/oe-nested-leaf-retention.tsx';
const RETENTION_SOURCE =
  "import { onConnect } from '@openelement/element';\n" +
  sidecar(RETENTION_TAG, "a: { attribute: false, default: { b: '' } }, c: { default: 0 }") +
  'function Child({ a: { b }, c = 1 }: { a: { b: string }; c?: number }) {\n' +
  '  onConnect(() => {\n' +
  '    globalThis.__oeNestedLeafAtConnect = b;\n' +
  '  });\n' +
  '  return <em id="child">{b}:{c}</em>;\n' +
  '}\n' +
  'export default function RetNested(props: { a: { b: string }; c?: number }) {\n' +
  '  return <div><Child a={props.a} c={props.c} /></div>;\n' +
  '}\n';

test('RED-3.4 a lifecycle callback reading a nested leaf is admitted into the retained setup scope', () => {
  let thrown: unknown = null;
  let compiled: ReturnType<typeof compileGeneratedElementIfAdmitted> = null;
  try {
    compiled = compileGeneratedElementIfAdmitted(RETENTION_SOURCE, RETENTION_FILE, {
      site: { tag: RETENTION_TAG, root: 'shadow' },
    });
  } catch (error) {
    thrown = error;
  }
  expect(
    thrown,
    'the retention gateway must admit a nested leaf into setupLocals, so the module is not refused',
  ).toBeNull();
  expect(compiled).not.toBeNull();
  const code = compiled!.code;
  // The child keeps its retained setup factory, which declares the native
  // destructure and RECORDS the connect callback (an unadmitted hook is
  // silently dropped: no factory, no `__oe_connect`, dead authored code).
  expect(code).toMatch(/function Child__setup\(/);
  expect(code).toContain('const { a: { b }, c = 1 } = __oe_props;');
  expect(code).toContain('const __oe_connect = [];');
  expect(code).toContain('__oeNestedLeafAtConnect');
  // And the parent retains that instance rather than inlining a legacy body.
  expect(code).toMatch(/retainChildInstance[^\n]+=> Child__setup/);
});

test('RED-3.5 a nested leaf colliding with a generated body global still refuses', () => {
  const source =
    'type T = { a: { document: string }; c?: number };\n' +
    'function C({ a: { document }, c = 1 }: T) { return <p>{document}:{c}</p>; }\n';
  const leaf = generateLeafModule(frontend(source));
  expect(
    leaf.diagnostics.map(({ code }) => code),
    'a nested leaf named after a generated body global must be refused',
  ).toContain('OEIR_LEAF_INVALID_BINDING');
  expect(leaf.module).toBeNull();
});
