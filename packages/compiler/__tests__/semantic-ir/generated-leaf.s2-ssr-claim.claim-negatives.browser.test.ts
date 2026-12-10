/** Parsed Board seeds must either verify without writes or activate the permitted changes. */
import type { Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { PageModule, RuntimePage } from './generated-leaf.claim-list-testlib.ts';
import {
  BOARD_FIXTURE,
  S2_INITIAL,
  SETUPSUITE_TIMEOUT,
  newPage,
  renderS2,
  setupSuite,
  teardownSuite,
} from './generated-leaf.s2-ssr-claim-testlib.ts';

beforeAll(setupSuite, SETUPSUITE_TIMEOUT);
afterAll(teardownSuite);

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
