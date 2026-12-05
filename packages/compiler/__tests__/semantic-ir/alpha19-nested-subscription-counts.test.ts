/**
 * Alpha19 P1 — nested subscriptions (嵌套订阅): how many subscriptions exist
 * after N outer updates, counted from the consumer surface.
 *
 * The lead: an inner slot site subscribes on `state.scopeVar.child()`, an outer
 * rebuild disposes the owner, and `LifetimeScope.dispose` cascades. A test that
 * only checks "nothing crashed" or "the DOM looks right" does not answer this
 * item, so this file counts.
 *
 * THE OBSERVABLE. The generated recipe's host contract is
 * `host.bindings[name] -> SignalLike<T>`, and `SignalLike<T>` is the public
 * protocol shape `{ value, subscribe(fn) -> Unsubscribe }`. This file therefore
 * supplies its OWN conforming signals through `host.bindings` and counts the
 * LIVE SUBSCRIBER SET of each one. Nothing reaches into `runtimeProbe`, the
 * `LifetimeScope` internals, or any emitted text: the count is the number of
 * subscriptions the generated module currently holds open against a signal the
 * consumer owns.
 *
 * Each scenario is driven through 12 outer rebuilds (`open` flips every time,
 * which is the only way the outer condition actually re-runs), sampling the
 * whole subscriber vector after every update. A subscription that accumulated
 * per rebuild would show up as a growing vector; the assertions pin both the
 * absolute numbers and the period-2 stability, plus the return to zero when the
 * root scope is disposed.
 *
 * Coverage boundary: a recipe/insertion site INSIDE a branch arm cannot be
 * driven through `create<Name>Recipe().mount(...)` from this harness — the
 * generated projection asserts the inserting owner is inside the definition
 * owner's subtree. Those shapes are therefore NOT claimed here.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, test } from 'vitest';
import { build } from 'vite';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { GENERATED_ELEMENT_SHELL_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { LifetimeScope } from '../../../element/src/internal/compiled/lifetime-scope.ts';
import { comment, element, text } from './testlib/claim-dom.ts';
import { LEAF_RUNTIME_ENTRY } from './testlib/generated-claim-bundle.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

/** The minimal document surface the emitted mount body touches. */
const minimalDocument = {
  createElement: (tag: string) => element(tag),
  createElementNS: (_namespace: string, tag: string) => element(tag),
  createTextNode: (value: string) => text(value),
  createComment: (value: string) => comment(value),
  createDocumentFragment: () => element('#document-fragment'),
};
(globalThis as { document?: unknown }).document = minimalDocument;

/**
 * A consumer-owned `SignalLike`: the public protocol shape, with the live
 * subscriber set exposed so the test can count what the module holds open.
 * It is deliberately LAZY (no subscription-time echo), which the runtime's
 * `bindSignalWrites` explicitly supports.
 */
class ConsumerSignal {
  #value: unknown;
  readonly #subscribers = new Set<(value: unknown) => void>();

  constructor(value: unknown) {
    this.#value = value;
  }

  get value(): unknown {
    return this.#value;
  }

  set value(next: unknown) {
    this.#value = next;
    for (const subscriber of [...this.#subscribers]) subscriber(next);
  }

  subscribe(subscriber: (value: unknown) => void): () => void {
    this.#subscribers.add(subscriber);
    return () => {
      this.#subscribers.delete(subscriber);
    };
  }

  get liveSubscriptions(): number {
    return this.#subscribers.size;
  }
}

type BindingName = 'open' | 'inner' | 'label' | 'items';
type Counts = Readonly<Record<BindingName, number>>;

interface Scenario {
  readonly key: string;
  readonly body: string;
  /** The subscriber vector after mounting with `open === false`. */
  readonly closed: Counts;
  /** The subscriber vector with the outer condition's `true` arm live. */
  readonly open: Counts;
}

const SETUP = `  const open = signal(false);
  const inner = signal('i');
  const label = signal('l');
  const items = signal([{ id: 'a', v: 'A' }]);
`;

const SCENARIOS: readonly Scenario[] = [
  {
    key: 'control-no-nesting',
    body: `      <p>{label.value}</p>`,
    closed: { open: 0, inner: 0, label: 1, items: 0 },
    open: { open: 0, inner: 0, label: 1, items: 0 },
  },
  {
    key: 'condition-text',
    body: `      {open.value ? <section><p>{label.value}</p></section> : <em>closed</em>}`,
    closed: { open: 1, inner: 0, label: 0, items: 0 },
    open: { open: 1, inner: 0, label: 1, items: 0 },
  },
  {
    key: 'condition-condition',
    body: `      {open.value ? <section>{inner.value ? <p>in:{label.value}</p> : <b>mid</b>}</section> : <em>closed</em>}`,
    closed: { open: 1, inner: 0, label: 0, items: 0 },
    open: { open: 1, inner: 1, label: 1, items: 0 },
  },
  {
    key: 'condition-condition-text',
    body: `      {open.value ? <section>{inner.value ? <p>in:{label.value}</p> : <b>mid:{inner.value}</b>}</section> : <em>closed</em>}`,
    closed: { open: 1, inner: 0, label: 0, items: 0 },
    open: { open: 1, inner: 1, label: 1, items: 0 },
  },
  {
    key: 'condition-list',
    body: `      {open.value ? <section><ul>{items.value.map((it) => <li key={it.id}>{it.v}:{label.value}</li>)}</ul></section> : <em>closed</em>}`,
    closed: { open: 1, inner: 0, label: 0, items: 0 },
    open: { open: 1, inner: 0, label: 1, items: 1 },
  },
  {
    key: 'condition-list-condition',
    body: `      {open.value ? <section><ul>{items.value.map((it) => <li key={it.id}>{it.v ? <b>{label.value}</b> : <i>{inner.value}</i>}</li>)}</ul></section> : <em>closed</em>}`,
    closed: { open: 1, inner: 0, label: 0, items: 0 },
    open: { open: 1, inner: 0, label: 1, items: 1 },
  },
  {
    key: 'list-condition',
    body: `      <ul>{items.value.map((it) => <li key={it.id}>{open.value ? <b>{it.v}</b> : <i>{label.value}</i>}</li>)}</ul>`,
    closed: { open: 1, inner: 0, label: 1, items: 1 },
    open: { open: 1, inner: 0, label: 0, items: 1 },
  },
  {
    key: 'condition-guard',
    body: `      {open.value ? <section>{label.value === 'l' ? <p>g:{inner.value}</p> : <b>no</b>}</section> : <em>closed</em>}`,
    closed: { open: 1, inner: 0, label: 0, items: 0 },
    open: { open: 1, inner: 1, label: 1, items: 0 },
  },
];

function sidecar(tag: string): string {
  return (
    "import { signal } from '@openelement/element';\n" +
    "import { defineIslandConfig } from '@openelement/router';\n" +
    'export const openElement = defineIslandConfig({\n' +
    `  tag: '${tag}',\n` +
    "  hydrate: 'load',\n" +
    "  root: 'shadow',\n" +
    '  properties: {},\n' +
    '});\n'
  );
}

function islandSource(scenario: Scenario, tag: string): string {
  return (
    sidecar(tag) +
    `export default function Panel() {
${SETUP}  return (
    <div>
${scenario.body}
    </div>
  );
}
`
  );
}

/** The visible text of a mounted node tree (no tags, no comment markers). */
function textOf(node: {
  nodeType: number;
  nodeValue?: string;
  childNodes?: readonly unknown[];
}): string {
  if (node.nodeType === 3) return node.nodeValue ?? '';
  if (node.nodeType === 8) return '';
  return (node.childNodes ?? []).map((child) => textOf(child as never)).join('');
}

interface Mounted {
  readonly bindings: Record<BindingName, ConsumerSignal>;
  readonly scope: { dispose(detachOwnedNodes?: boolean): void };
  readonly counts: () => Counts;
  readonly text: () => string;
}

/**
 * Compile, bundle, import, then mount the recipe against consumer-owned
 * signals. Bundling is the load step: a module whose emitted text is not valid
 * JavaScript cannot be produced at all.
 */
async function mount(scenario: Scenario): Promise<Mounted> {
  const tag = `a19-sub-${scenario.key.replace(/[^a-z]/g, '-')}`;
  const source = islandSource(scenario, tag);
  const compiled = compileGeneratedElementIfAdmitted(source, `/proj/${tag}.tsx`, {
    site: { tag, root: 'shadow' },
  });
  expect(compiled, `${tag}: the authored component must compile`).not.toBeNull();
  const dir = mkdtempSync(join(tmpdir(), 'oe-a19-sub-'));
  try {
    writeFileSync(join(dir, 'island.js'), compiled!.code);
    const entry = join(dir, 'entry.js');
    writeFileSync(entry, `export * from './island.js';`);
    const result = await build({
      root: dir,
      configFile: false,
      logLevel: 'silent',
      resolve: {
        alias: {
          [GENERATED_LEAF_RUNTIME_SPECIFIER]: LEAF_RUNTIME_ENTRY,
          [GENERATED_ELEMENT_SHELL_SPECIFIER]: join(
            REPO_ROOT,
            'packages/element/src/internal/compiled/generated-element/shell.ts',
          ),
        },
      },
      build: {
        write: false,
        minify: false,
        lib: { entry, formats: ['es'], fileName: () => 'mod.js' },
      },
    });
    const built = Array.isArray(result) ? result[0]! : result;
    if (!('output' in built)) throw new Error('a19-sub build unexpectedly started a watcher');
    const chunk = built.output.find((item) => item.type === 'chunk');
    if (chunk?.type !== 'chunk') throw new Error('a19-sub bundle produced no JavaScript');
    const out = join(dir, 'mod.js');
    writeFileSync(out, chunk.code);
    const loaded = (await import(pathToFileURL(out).href)) as {
      createPanelRecipe(owner: unknown, host: unknown): { mount(scope: unknown): unknown[] };
    };
    const bindings: Record<BindingName, ConsumerSignal> = {
      open: new ConsumerSignal(false),
      inner: new ConsumerSignal('i'),
      label: new ConsumerSignal('l'),
      items: new ConsumerSignal([{ id: 'a', v: 'A' }]),
    };
    const owner = new LifetimeScope();
    const recipe = loaded.createPanelRecipe(owner, { bindings, props: {} });
    const scope = owner.child();
    const nodes = recipe.mount(scope);
    const host = element('div');
    for (const node of nodes) host.appendChild!(node as never);
    return {
      bindings,
      scope,
      counts: () => ({
        open: bindings.open.liveSubscriptions,
        inner: bindings.inner.liveSubscriptions,
        label: bindings.label.liveSubscriptions,
        items: bindings.items.liveSubscriptions,
      }),
      text: () => textOf(host as never),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('Alpha19 nested subscriptions — live subscriber counts across outer rebuilds', () => {
  for (const scenario of SCENARIOS) {
    test(`${scenario.key}: the subscriber vector never grows across 12 outer rebuilds`, async () => {
      const mounted = await mount(scenario);
      const samples: Counts[] = [mounted.counts()];
      expect(samples[0], `${scenario.key}: the mount-time subscriber vector`).toEqual(
        scenario.closed,
      );

      for (let update = 0; update < 12; update += 1) {
        mounted.bindings.open.value = update % 2 === 0;
        samples.push(mounted.counts());
      }

      expect(samples[1], `${scenario.key}: the open-arm subscriber vector`).toEqual(scenario.open);
      // Period-2 stability is the leak assertion: every rebuild of the outer
      // condition must dispose the previous branch owner and re-open exactly the
      // same set of inner subscriptions.
      for (let index = 2; index < samples.length; index += 1) {
        expect(samples[index], `${scenario.key}: rebuild ${index}`).toEqual(samples[index % 2]!);
      }

      mounted.scope.dispose(true);
      expect(
        mounted.counts(),
        `${scenario.key}: disposing the root scope must close every subscription`,
      ).toEqual({
        open: 0,
        inner: 0,
        label: 0,
        items: 0,
      });
    });
  }

  test('an inner subscription is still live after the outer rebuild', async () => {
    const mounted = await mount(SCENARIOS.find((entry) => entry.key === 'condition-text')!);
    mounted.bindings.open.value = true;
    expect(mounted.text()).toContain('l');
    mounted.bindings.label.value = 'written';
    expect(mounted.text()).toContain('written');
    mounted.bindings.open.value = false;
    expect(mounted.text()).toContain('closed');
  });

  test('a keyed list that grows and shrinks returns to its original subscriber vector', async () => {
    const scenario = SCENARIOS.find((entry) => entry.key === 'list-condition')!;
    const mounted = await mount(scenario);
    const baseline = mounted.counts();
    expect(baseline).toEqual(scenario.closed);

    mounted.bindings.items.value = [
      { id: 'a', v: 'A' },
      { id: 'b', v: 'B' },
      { id: 'c', v: 'C' },
    ];
    const grown = mounted.counts();
    expect(grown.open, 'each entry condition opens its own subscription').toBe(3);
    expect(grown.items, 'the list itself keeps one subscription').toBe(1);

    mounted.bindings.items.value = [{ id: 'a', v: 'A' }];
    expect(mounted.counts(), 'shrinking back must release the removed entries').toEqual(baseline);

    mounted.scope.dispose(true);
    expect(mounted.counts()).toEqual({ open: 0, inner: 0, label: 0, items: 0 });
  });
});
