/**
 * Generated Board SSR and Chromium claim through matching, changed and corrupt
 * seeds. Each browser test opens a fresh page within the same suite.
 */
import type { Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { generateLeafModule } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { signal as nodeSignal } from '../../../element/src/internal/signal/framework.ts';
import { runtimeProbe } from '../../../element/src/internal/compiled/runtime/observability.ts';
import { LifetimeScope } from '../../../element/src/internal/compiled/lifetime-scope.ts';
import type { PageModule, RuntimePage } from './generated-leaf.claim-list-testlib.ts';
import { ELEMENT_CLASSIFIER as CLASSIFIER } from './testlib/element-classifier.ts';
import {
  compileFixture,
  createClaimSuite,
  ssr,
  SETUPSUITE_TIMEOUT,
  type CompiledFixture as Fixture,
} from './testlib/m08-browser-harness.ts';
import { S2_BOARD } from './testlib/s2-board.ts';

const FILE = '/proj/src/m08-s2-acceptance.tsx';

const S2_INITIAL = [
  { id: 'a', label: 'A' },
  { id: 'c', label: 'C' },
];

const S2_WIRE =
  '<section><!--oe:when--><p class="on">open</p><!--oe:/when--><ul><!--oe:each--><!--oe:k:s:61--><li><!--oe:t:0-->A<!--oe:/t:0-->: <!--oe:t:1-->0<!--oe:/t:1--></li><!--oe:k:s:63--><li><!--oe:t:0-->C<!--oe:/t:0-->: <!--oe:t:1-->0<!--oe:/t:1--></li><!--oe:/each--></ul>';

const FOCUS_CARRIER = '<p id="draft" contenteditable="true">note</p>';

const INPUT_CARRIER = '<input id="board-field" type="text" value="server">';

const S2_SSR = `${S2_WIRE}${FOCUS_CARRIER}${INPUT_CARRIER}</section>`;

const ENTRY_LOCAL_SIGNAL = `import { signal } from '@openelement/element';
function Rows(props) {
  const items = signal([{ id: 'a' }]);
  return <ul>{items.value.map((item) => { const draft = signal(item.id); return <li key={item.id}>{draft.value}</li>; })}</ul>;
}
`;

const VOID_INPUT = `function InputFocus(props) {
  return <section><p id="draft" contenteditable="true">note</p><input id="field" /><span>x</span></section>;
}
`;

const ROW_PRIVATE_DRAFT = `import { signal } from '@openelement/element';
function Row(props) { const draft = signal(props.item.id); return <li>{draft.value}</li>; }
function Rows(props) { const items = signal([{ id: 'a' }]); return <ul>{items.value.map((item) => <Row key={item.id} item={item} />)}</ul>; }
`;

const UNSUPPORTED_KEY = `import { signal } from '@openelement/element';
function Unsupported(props) {
  const items = signal([{ id: 'a', label: 'A' }]);
  return <ul>{items.value.map((item) => <li key={item.id}>{item.label}</li>)}</ul>;
}
function UnsupportedObject(props) {
  const items = signal([{ id: {}, label: 'A' }]);
  return <ul>{items.value.map((item) => <li key={item}>{item.label}</li>)}</ul>;
}
`;

function compile(authoredSource: string): Fixture {
  return compileFixture(authoredSource, FILE);
}

function extractExportedFunction(module: string, name: string): string {
  const marker = `function ${name}(`;
  const start = module.indexOf(marker);
  if (start < 0) throw new Error(`missing exported function ${name}`);
  let depth = 0;
  let opened = false;
  for (let index = start; index < module.length; index++) {
    const char = module[index]!;
    if (char === '{') {
      depth += 1;
      opened = true;
    } else if (char === '}') {
      depth -= 1;
      if (opened && depth === 0) return module.slice(start, index + 1);
    }
  }
  throw new Error(`unterminated exported function ${name}`);
}

interface Probe {
  readonly projections: number;
  readonly regions: number;
  readonly owners: number;
  readonly nodes: number;
  readonly rangeCleanups: number;
  readonly subscriptions: number;
  readonly unsubscribed: number;
  readonly lineageAccepted: number;
  readonly lineageRejected: number;
  readonly disposed: number;
}

function probe(): Probe {
  return runtimeProbe.snapshot() as Probe;
}

interface RequestSignal<T> {
  readonly value: T;
}

function requestSignal<T>(initial: T): {
  signal: RequestSignal<T>;
  subscribes: () => number;
} {
  const inner = nodeSignal(initial);
  let subscribeCount = 0;
  const signal: RequestSignal<T> = {
    get value(): T {
      return inner.value;
    },
    set value(next: T) {
      inner.value = next;
    },
    subscribe(): () => void {
      subscribeCount += 1;
      throw new Error('SSR must not subscribe to a request binding');
    },
  } as RequestSignal<T> & { subscribe(): () => void };
  return { signal, subscribes: () => subscribeCount };
}

interface RequestHost {
  readonly host: {
    readonly bindings: Record<string, unknown>;
    connect(): void;
    onConnect(): void;
    disconnect(): void;
  };
  readonly reads: Record<string, number>;
  readonly connectCalls: readonly string[];
}

function requestHost(values: Record<string, unknown>): RequestHost {
  const reads: Record<string, number> = {};
  const bindings: Record<string, unknown> = {};
  const connectCalls: string[] = [];
  for (const [name, value] of Object.entries(values)) {
    Object.defineProperty(bindings, name, {
      enumerable: true,
      configurable: false,
      get() {
        const count = (reads[name] ?? 0) + 1;
        reads[name] = count;
        if (count > 1) throw new Error(`one-shot request binding "${name}" read twice`);
        return value;
      },
    });
  }
  const host = {
    bindings,
    connect: () => {
      connectCalls.push('connect');
    },
    onConnect: () => {
      connectCalls.push('onConnect');
    },
    disconnect: () => {
      connectCalls.push('disconnect');
    },
  };
  return { host, reads, connectCalls };
}

const BOARD_FIXTURE = compile(S2_BOARD);

const BOARD_LOADED = BOARD_FIXTURE.loaded;

function renderS2(items: readonly unknown[] = S2_INITIAL, open = true, count = 0): string {
  const request = requestHost({
    open: requestSignal(open).signal,
    items: requestSignal(items).signal,
    count: requestSignal(count).signal,
  });
  return ssr(BOARD_LOADED, 'Board')({}, request.host);
}

const { setupSuite, teardownSuite, newPage } = createClaimSuite('M08-S2');

beforeAll(setupSuite, SETUPSUITE_TIMEOUT);
afterAll(teardownSuite);

describe('M08 S2 acceptance — S: request-time SSR boundary', () => {
  const generated = BOARD_FIXTURE;
  const loaded = BOARD_LOADED;

  test('one-shot host bindings produce the exact S2 wire without owner/subscription/connect', () => {
    const open = requestSignal(true);
    const items = requestSignal(S2_INITIAL);
    const count = requestSignal(0);
    const request = requestHost({
      open: open.signal,
      items: items.signal,
      count: count.signal,
    });

    runtimeProbe.reset();
    const html = ssr(loaded, 'Board')({}, request.host);
    const after = probe();

    expect(html).toBe(S2_SSR);
    expect(request.reads).toEqual({ count: 1, items: 1, open: 1 });
    expect(open.subscribes()).toBe(0);
    expect(items.subscribes()).toBe(0);
    expect(count.subscribes()).toBe(0);
    expect(request.connectCalls).toEqual([]);
    expect(after).toMatchObject({
      projections: 0,
      regions: 0,
      owners: 0,
      nodes: 0,
      rangeCleanups: 0,
      subscriptions: 0,
      unsubscribed: 0,
      lineageAccepted: 0,
      lineageRejected: 0,
      disposed: 0,
    });

    const body = extractExportedFunction(generated.module, 'Board__ssr');
    for (const forbidden of [
      'createRecipe(',
      'insertRecipe(',
      'claimRecipe(',
      'LifetimeScope',
      'bindSignalWrites(',
      'connect(',
      'subscribe(',
    ]) {
      expect(body, `SSR body must not contain ${forbidden}`).not.toContain(forbidden);
    }

    // The same request host is single-use. A second SSR needs a fresh host.
    expect(() => ssr(loaded, 'Board')({}, request.host)).toThrow(/one-shot/);
  });

  test('SSR evaluates the request state once per call and never retains it', () => {
    const first = requestHost({
      open: requestSignal(true).signal,
      items: requestSignal(S2_INITIAL).signal,
      count: requestSignal(0).signal,
    });
    const second = requestHost({
      open: requestSignal(false).signal,
      items: requestSignal([{ id: 'a', label: 'A' }]).signal,
      count: requestSignal(2).signal,
    });

    expect(ssr(loaded, 'Board')({}, first.host)).toBe(S2_SSR);
    expect(ssr(loaded, 'Board')({}, second.host)).toBe(
      `<section><!--oe:when--><em class="off">closed</em><!--oe:/when--><ul><!--oe:each--><!--oe:k:s:61--><li><!--oe:t:0-->A<!--oe:/t:0-->: <!--oe:t:1-->2<!--oe:/t:1--></li><!--oe:/each--></ul>${FOCUS_CARRIER}${INPUT_CARRIER}</section>`,
    );
    expect(first.reads).toEqual({ count: 1, items: 1, open: 1 });
    expect(second.reads).toEqual({ count: 1, items: 1, open: 1 });
  });

  test('gap: an entry-local signal is refused by the frontend (not an admitted private-draft path)', () => {
    const front = compileFunctionModule(ENTRY_LOCAL_SIGNAL, FILE, {
      importClassifier: CLASSIFIER,
    });
    expect(front.diagnostics.map((item) => item.code)).toContain('OEC9042');
    expect(front.module).toBeNull();
  });

  test('gap: an unsupported object key is rejected by SSR before any string is returned', () => {
    const unsupported = compile(UNSUPPORTED_KEY);
    const items = requestSignal([{ id: {}, label: 'A' }]);
    const request = requestHost({ items: items.signal });
    let caught: { readonly code?: string; readonly message?: string } | null = null;
    try {
      ssr(unsupported.loaded, 'UnsupportedObject')({}, request.host);
    } catch (error) {
      caught = error as { readonly code?: string; readonly message?: string };
    }
    expect(caught?.code).toBe('OEIR_LEAF_UNSUPPORTED_KEY');
    expect(caught?.message).toContain('list key must be');
    expect(items.subscribes()).toBe(0);
    expect(request.reads).toEqual({ items: 1 });
    expect(request.connectCalls).toEqual([]);
  });

  test('gap: a Row component with a private draft inside a list entry is refused', () => {
    const front = compileFunctionModule(ROW_PRIVATE_DRAFT, FILE, {
      importClassifier: CLASSIFIER,
    });
    expect(front.diagnostics).toEqual([]);
    const generated = generateLeafModule(front.module!);
    expect(generated.module).toBeNull();
    expect(generated.diagnostics.map((item) => item.code)).toContain(
      'OEIR_LEAF_UNSUPPORTED_COMPONENT',
    );
  });

  test('a standalone void input recipe remains claimable', () => {
    const input = compile(VOID_INPUT);
    const factory = input.loaded.createInputFocusRecipe;
    expect(typeof factory).toBe('function');
    const scope = new LifetimeScope();
    const recipe = (factory as (owner: unknown, host: unknown) => Record<string, unknown>)(scope, {
      bindings: {},
      propsChanged: nodeSignal(0),
    });
    expect('claim' in recipe).toBe(true);
    scope.dispose(false);
  });
});

interface BoardSeed {
  html: string;
  items: readonly { id: string; label: string }[];
  count?: number;
  followup?: 'unsupported update' | 'reclaim';
}

async function inspectClaim(seed: BoardSeed, existingPage?: Page) {
  const page = existingPage ?? (await newPage(BOARD_FIXTURE));
  try {
    return await page.evaluate(
      async ({ html, items: initialItems, count: initialCount, followup }) => {
        const { __oeRuntime: runtime, __oeModule: factories } = window as unknown as {
          __oeRuntime: RuntimePage;
          __oeModule: PageModule;
        };
        const host = document.createElement('div');
        host.innerHTML = html;
        document.body.append(host);
        const list = host.querySelector('ul')!;
        const rows = () => Array.from(list.querySelectorAll('li'));
        const texts = () => rows().map((row) => row.textContent);
        const markers = () =>
          Array.from(list.childNodes).flatMap((node) =>
            node instanceof Comment ? [node.data] : [],
          );
        const scope = new runtime.LifetimeScope();
        const open = runtime.signal(true);
        const items = runtime.signal<readonly { id: unknown; label: string }[]>(initialItems);
        const count = runtime.signal(initialCount ?? 0);
        const recipeFor = (owner: unknown) =>
          factories.createBoardRecipe!(owner, {
            props: {},
            bindings: { open, items, count },
            propsChanged: runtime.signal(0),
          });
        const observed: string[] = [];
        const observer = new MutationObserver((records) => {
          for (const record of records) observed.push(record.type);
        });
        observer.observe(host, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
        });
        const mutations = () => [
          ...observed.splice(0),
          ...observer.takeRecords().map((record) => record.type),
        ];
        const flush = async () => {
          await Promise.resolve();
          await Promise.resolve();
          await Promise.resolve();
        };
        const beforeHtml = host.innerHTML;
        const beforeRows = rows();
        const beforeSection = host.firstChild;
        const beforeChildren = Array.from(beforeSection!.childNodes);
        const sameNodes = (before: readonly Node[], after: readonly Node[]) =>
          before.length === after.length && before.every((node, index) => node === after[index]);
        const failureDetails = (error: unknown) => {
          const failure = error as { code?: string; message?: string };
          return { code: failure.code, message: failure.message ?? String(error) };
        };

        runtime.runtimeProbe.reset();
        let projection: ReturnType<RuntimePage['claimRecipe']> | undefined;
        let failure: ReturnType<typeof failureDetails> | undefined;
        try {
          projection = runtime.claimRecipe(scope, recipeFor(scope), host);
        } catch (error) {
          failure = failureDetails(error);
        }
        await flush();
        const claim = {
          failure,
          retained: rows().map((row) => beforeRows.indexOf(row)),
          texts: texts(),
          markers: markers(),
          mutations: mutations(),
          probe: runtime.runtimeProbe.snapshot(),
          domSame:
            host.firstChild === beforeSection &&
            host.innerHTML === beforeHtml &&
            sameNodes(beforeChildren, Array.from(beforeSection!.childNodes)),
        };

        let update;
        let reclaim;
        if (projection && followup === 'unsupported update') {
          const retainedRows = rows();
          const claimedHtml = host.innerHTML;
          let failure: ReturnType<typeof failureDetails> | undefined;
          try {
            items.value = [{ id: {}, label: 'X' }];
          } catch (error) {
            failure = failureDetails(error);
          }
          await flush();
          const rejected = {
            failure,
            mutations: mutations(),
            domSame: host.innerHTML === claimedHtml && sameNodes(retainedRows, rows()),
            probe: runtime.runtimeProbe.snapshot(),
          };
          items.value = initialItems;
          await flush();
          update = {
            rejected,
            keptRows: sameNodes(retainedRows, rows()),
            texts: texts(),
            probe: runtime.runtimeProbe.snapshot(),
          };
        }
        if (projection && followup === 'reclaim') {
          const retainedRows = rows();
          projection.dispose(false);
          const released = runtime.runtimeProbe.snapshot().unsubscribed;
          scope.dispose(false);
          mutations();
          runtime.runtimeProbe.reset();
          const nextOwner = new runtime.LifetimeScope();
          const next = runtime.claimRecipe(nextOwner, recipeFor(nextOwner), host);
          await flush();
          const reclaimed = {
            released,
            keptRows: sameNodes(retainedRows, rows()),
            texts: texts(),
            markers: markers(),
            mutations: mutations(),
            probe: runtime.runtimeProbe.snapshot(),
          };
          next.dispose(true);
          nextOwner.dispose(false);
          reclaim = { ...reclaimed, childrenAfterDetach: host.childNodes.length };
        } else {
          projection?.dispose(true);
          scope.dispose(false);
        }
        observer.disconnect();
        host.remove();
        return { claim, update, reclaim };
      },
      seed,
    );
  } finally {
    if (existingPage === undefined) await page.close();
  }
}

const ONLY_A = S2_INITIAL.slice(0, 1);
const SECOND_A = { id: 'a', label: 'A2' };
const EXTRA_B = { id: 'b', label: 'B' };
const KEY_A = 'oe:k:s:61';
const KEY_C = 'oe:k:s:63';

function expectCleanClaim(claim: Awaited<ReturnType<typeof inspectClaim>>['claim']) {
  expect(claim.failure).toBeUndefined();
  expect(claim.mutations).toEqual([]);
  expect(claim.probe).toMatchObject({ owners: 1, projections: 1, unsubscribed: 0 });
  expect(claim.probe.subscriptions).toBe(claim.texts.length + 2);
}

test('mismatched Board seeds preserve borrowed DOM and can be followed by a clean claim', async () => {
  const page = await newPage(BOARD_FIXTURE);
  try {
    const valid = renderS2();
    for (const [label, html, items] of [
      ['server-only entry', valid, ONLY_A],
      ['duplicate wire over client', renderS2([...ONLY_A, SECOND_A]), ONLY_A],
      ['missing key marker', valid.replace(`<!--${KEY_A}-->`, ''), S2_INITIAL],
      ['missing list end', valid.replace('<!--oe:/each-->', ''), S2_INITIAL],
      ['extra tail node', valid.replace('</ul>', '</ul><i>extra</i>'), S2_INITIAL],
      ['condition branch mismatch', renderS2(S2_INITIAL, false), S2_INITIAL],
    ] as const) {
      const { claim } = await inspectClaim({ html, items }, page);
      expect(claim.failure?.code, label).toBe('OEIR_LEAF_CLAIM_MISMATCH');
      expect(claim.probe, label).toMatchObject({ subscriptions: 0, unsubscribed: 0 });
      expect(claim.mutations, label).toEqual([]);
      expect(claim.domSame, label).toBe(true);
    }

    const { claim } = await inspectClaim({ html: valid, items: S2_INITIAL }, page);
    expectCleanClaim(claim);
    expect(claim.domSame).toBe(true);
    expect(claim.texts).toEqual(['A: 0', 'C: 0']);
  } finally {
    await page.close();
  }
});

test('Board claim activates value changes without replacing keyed nodes', async () => {
  const { claim } = await inspectClaim({ html: renderS2(), items: S2_INITIAL, count: 7 });
  expect(claim.failure).toBeUndefined();
  expect(claim.retained).toEqual([0, 1]);
  expect(claim.mutations).toEqual(['characterData', 'characterData']);
  expect(claim.texts).toEqual(['A: 7', 'C: 7']);
  expect(claim.probe.subscriptions).toBe(claim.texts.length + 2);
});

test.each([
  {
    label: 'inserts a client-only key',
    server: S2_INITIAL,
    items: [...ONLY_A, EXTRA_B, S2_INITIAL[1]!],
    retained: [0, -1, 1],
    texts: ['A: 0', 'B: 0', 'C: 0'],
    markers: ['oe:each', KEY_A, 'oe:k:s:62', KEY_C, 'oe:/each'],
  },
  {
    label: 'reorders duplicate-key occurrences',
    server: [...ONLY_A, SECOND_A, S2_INITIAL[1]!],
    items: [S2_INITIAL[1]!, ...ONLY_A, SECOND_A],
    retained: [2, 0, 1],
    texts: ['C: 0', 'A: 0', 'A2: 0'],
    markers: ['oe:each', KEY_C, KEY_A, KEY_A, 'oe:/each'],
  },
])('Board claim $label', async ({ server, items, retained, texts, markers }) => {
  const { claim } = await inspectClaim({ html: renderS2(server), items });
  expect(claim.failure).toBeUndefined();
  expect(claim.retained).toEqual(retained);
  expect(claim.texts).toEqual(texts);
  expect(claim.markers).toEqual(markers);
  expect(claim.mutations).toContain('childList');
  expect(claim.mutations).not.toContain('characterData');
  expect(claim.probe).toMatchObject({ subscriptions: texts.length + 2, unsubscribed: 0 });
});

test('Board claim-inserted duplicate reclaims with the same subscription count', async () => {
  const { claim, reclaim } = await inspectClaim({
    html: renderS2(ONLY_A),
    items: [...ONLY_A, SECOND_A],
    followup: 'reclaim',
  });
  expect(claim.failure).toBeUndefined();
  expect(claim.retained).toEqual([0, -1]);
  expect(claim.markers).toEqual(['oe:each', KEY_A, KEY_A, 'oe:/each']);
  expect(claim.probe.subscriptions).toBe(4);
  expect(reclaim).toEqual({
    released: 4,
    keptRows: true,
    texts: ['A: 0', 'A2: 0'],
    markers: ['oe:each', KEY_A, KEY_A, 'oe:/each'],
    mutations: [],
    probe: expect.objectContaining({
      owners: 1,
      projections: 1,
      subscriptions: 4,
      unsubscribed: 0,
    }),
    childrenAfterDetach: 0,
  });
});

test('an unsupported Board update rolls back without writes and the next update recovers', async () => {
  const { claim, update } = await inspectClaim({
    html: renderS2(),
    items: S2_INITIAL,
    followup: 'unsupported update',
  });
  expectCleanClaim(claim);
  expect(update).toEqual({
    rejected: {
      failure: {
        code: 'OEIR_LEAF_UNSUPPORTED_KEY',
        message: expect.stringContaining('list key must be'),
      },
      mutations: [],
      domSame: true,
      probe: expect.objectContaining({ subscriptions: 4, unsubscribed: 0 }),
    },
    keptRows: true,
    texts: ['A: 0', 'C: 0'],
    probe: expect.objectContaining({ subscriptions: 4, unsubscribed: 0 }),
  });
});

test('a clean Board claim preserves the draft and balances keyed updates and disposal', async () => {
  const label = '<tag>&';
  const initial = [{ id: 'a', label }, S2_INITIAL[1]!];
  const html = renderS2(initial);
  const page = await newPage(BOARD_FIXTURE);
  try {
    const result = await page.evaluate(
      async ({ html, initial }) => {
        const { __oeRuntime: runtime, __oeModule: factories } = window as unknown as {
          __oeRuntime: Omit<RuntimePage, 'runtimeProbe'> & {
            runtimeProbe: typeof runtimeProbe;
          };
          __oeModule: PageModule;
        };
        const host = document.createElement('div');
        document.body.append(host);
        host.innerHTML = html;
        const section = host.firstElementChild!;
        const list = section.querySelector('ul')!;
        const branch = section.querySelector('p.on');
        const draft = section.querySelector<HTMLElement>('#draft')!;
        const draftText = draft.firstChild!;
        const selection = document.getSelection()!;
        draft.focus();
        selection.setBaseAndExtent(draftText, 1, draftText, 4);
        const keepsDraftSelection = () =>
          document.activeElement === draft &&
          selection.anchorNode === draftText &&
          selection.anchorOffset === 1 &&
          selection.focusNode === draftText &&
          selection.focusOffset === 4;
        const beforeSelection = keepsDraftSelection();

        const rows = () => [...list.querySelectorAll('li')];
        const borrowedRows = rows();
        const serverTexts = borrowedRows.map((row) => row.textContent);
        const originalNodes = [...host.querySelectorAll('*')].flatMap((node) => [
          node,
          ...node.childNodes,
        ]);
        const sameNodes = (before: readonly Node[], after: readonly Node[]) =>
          before.length === after.length &&
          before.every((node, position) => node === after[position]);

        const open = runtime.signal(true);
        const items = runtime.signal(initial);
        const count = runtime.signal(0);
        const recipe = (owner: unknown) =>
          factories.createBoardRecipe!(owner, {
            props: {},
            bindings: { open, items, count },
            propsChanged: runtime.signal(0),
          });

        const mountHost = document.createElement('div');
        const mountScope = new runtime.LifetimeScope();
        const mounted = runtime.insertRecipe(mountScope, recipe(mountScope), mountHost);
        const mountedHtml = mountHost.innerHTML;
        mounted.dispose(true);
        mountScope.dispose(false);

        const claimWithoutCreatingNodes = (scope: InstanceType<typeof runtime.LifetimeScope>) => {
          const methods = ['createElement', 'createTextNode', 'createComment'] as const;
          for (const method of methods) {
            Object.defineProperty(document, method, {
              configurable: true,
              value: () => {
                throw new Error(`clean claim called document.${method}`);
              },
            });
          }
          try {
            return runtime.claimRecipe(scope, recipe(scope), host);
          } finally {
            for (const method of methods) Reflect.deleteProperty(document, method);
          }
        };

        const observed: string[] = [];
        const observer = new MutationObserver((records) => {
          observed.push(...records.map(({ type }) => type));
        });
        observer.observe(host, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
        });
        const mutations = () => [
          ...observed.splice(0),
          ...observer.takeRecords().map(({ type }) => type),
        ];
        const probe = () => runtime.runtimeProbe.snapshot();
        const scope = new runtime.LifetimeScope();
        runtime.runtimeProbe.reset();
        const projection = claimWithoutCreatingNodes(scope);
        const claim = {
          mutations: mutations(),
          probe: probe(),
          keepsDraftSelection: beforeSelection && keepsDraftSelection(),
          branchSame: section.querySelector('p.on') === branch,
          draftSame: section.querySelector('#draft') === draft && draft.firstChild === draftText,
          sameNodes: sameNodes(
            originalNodes,
            [...host.querySelectorAll('*')].flatMap((node) => [node, ...node.childNodes]),
          ),
          texts: rows().map((row) => row.textContent),
        };

        const mutationsFor = async (update: () => void) => {
          update();
          await Promise.resolve();
          await Promise.resolve();
          await Promise.resolve();
          return {
            mutations: mutations(),
            probe: probe(),
            retained: rows().map((row) => borrowedRows.indexOf(row)),
            texts: rows().map((row) => row.textContent),
          };
        };
        const first = initial[0]!;
        const second = initial[1]!;
        const edited = { id: first.id, label: 'A2' };
        const textUpdate = await mutationsFor(() => {
          count.value = 9;
        });
        const reorder = await mutationsFor(() => {
          items.value = [second, first];
        });
        const markers = [...list.childNodes].flatMap((node) =>
          node instanceof Comment ? [node.data] : [],
        );
        const replacement = await mutationsFor(() => {
          items.value = [edited, second];
        });
        const insert = await mutationsFor(() => {
          items.value = [edited, { id: 'b', label: 'B' }, second];
        });
        const remove = await mutationsFor(() => {
          items.value = [edited, second];
        });
        const toggle = {
          ...(await mutationsFor(() => {
            open.value = false;
          })),
          replacedBranch:
            section.querySelector('p.on') === null && section.querySelector('em.off') !== null,
          siblingsSame:
            host.firstElementChild === section &&
            section.querySelector('ul') === list &&
            section.querySelector('#draft') === draft,
        };

        projection.dispose(false);
        const dispose = probe();
        const detachedStillThere = host.contains(section);
        projection.dispose(true);
        const repeatedDisposeKeepsDom = host.contains(section);

        open.value = true;
        items.value = initial;
        count.value = 0;
        host.innerHTML = html;
        mutations();
        const reclaimNodes = [...host.querySelectorAll('*')].flatMap((node) => [
          node,
          ...node.childNodes,
        ]);
        runtime.runtimeProbe.reset();
        const nextScope = new runtime.LifetimeScope();
        const reclaimed = claimWithoutCreatingNodes(nextScope);
        const reclaim = {
          probe: probe(),
          mutations: mutations(),
          sameNodes: sameNodes(
            reclaimNodes,
            [...host.querySelectorAll('*')].flatMap((node) => [node, ...node.childNodes]),
          ),
        };
        observer.disconnect();
        reclaimed.dispose(true);
        return {
          mountedHtml,
          serverTexts,
          claim,
          textUpdate,
          reorder,
          markers,
          replacement,
          insert,
          remove,
          toggle,
          dispose,
          detachedStillThere,
          repeatedDisposeKeepsDom,
          reclaim,
          detach: probe(),
          childrenAfterDetach: host.childNodes.length,
        };
      },
      { html, initial },
    );

    expect(html).toContain('&lt;tag&gt;&amp;');
    expect(result.mountedHtml).toBe(html);
    expect(result.serverTexts).toEqual([`${label}: 0`, 'C: 0']);
    expect(result.claim).toMatchObject({
      mutations: [],
      keepsDraftSelection: true,
      branchSame: true,
      draftSame: true,
      sameNodes: true,
      texts: result.serverTexts,
      probe: {
        owners: 1,
        projections: 1,
        regions: 1,
        rangeCleanups: 1,
        unsubscribed: 0,
        disposed: 0,
      },
    });
    const active = result.claim.probe;
    expect(active.subscriptions).toBe(4);
    expect(result.textUpdate).toEqual({
      retained: [0, 1],
      texts: [`${label}: 9`, 'C: 9'],
      mutations: ['characterData', 'characterData'],
      probe: active,
    });
    expect(result.reorder.mutations).toContain('childList');
    expect(result.reorder.mutations).not.toContain('characterData');
    expect(result.markers).toEqual(['oe:each', KEY_C, KEY_A, 'oe:/each']);
    expect(result.reorder).toMatchObject({ retained: [1, 0], texts: ['C: 9', `${label}: 9`] });
    expect(result.replacement).toMatchObject({ retained: [0, 1], texts: ['A2: 9', 'C: 9'] });
    expect(result.insert).toMatchObject({ retained: [0, -1, 1], texts: ['A2: 9', 'B: 9', 'C: 9'] });
    expect(result.remove).toMatchObject({ retained: [0, 1], texts: ['A2: 9', 'C: 9'] });
    expect(result.toggle).toMatchObject({ replacedBranch: true, siblingsSame: true });
    for (const [phase, subscriptions, unsubscribed] of [
      [result.reorder, 4, 0],
      [result.replacement, 4, 0],
      [result.insert, 5, 0],
      [result.remove, 5, 1],
      [result.toggle, 5, 1],
    ] as const) {
      expect(phase.probe).toMatchObject({
        owners: 1,
        projections: 1,
        disposed: 0,
        subscriptions,
        unsubscribed,
      });
    }
    expect(result.dispose).toMatchObject({ subscriptions: 5, unsubscribed: 5, disposed: 1 });
    expect(result.detachedStillThere).toBe(true);
    expect(result.repeatedDisposeKeepsDom).toBe(true);
    expect(result.reclaim).toMatchObject({
      mutations: [],
      sameNodes: true,
      probe: { owners: 1, projections: 1, subscriptions: 4, unsubscribed: 0, disposed: 0 },
    });
    expect(result.detach).toMatchObject({ subscriptions: 4, unsubscribed: 4, disposed: 1 });
    expect(result.childrenAfterDetach).toBe(0);
  } finally {
    await page.close();
  }
}, 120_000);
