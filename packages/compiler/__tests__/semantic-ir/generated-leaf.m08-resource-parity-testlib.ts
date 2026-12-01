/**
 * Shared helpers for the M08-4 resource-parity browser suites.
 *
 * Split out of `generated-leaf.m08-resource-parity.browser.test.ts` (Alpha18
 * wave 3b): the runtime bundle, the render/probe drivers and the page types
 * live here once; the suites own the assertions. Extracted verbatim.
 */

import { afterAll, beforeAll } from 'vitest';
import { type Browser, chromium } from 'playwright';
import {
  buildRuntimeBundle,
  compileFixture,
  openGeneratedPage,
  ssr,
  type RuntimeBundle,
} from './testlib/m08-browser-harness.ts';

export const FILE = '/proj/src/m08-resource-parity.tsx';

export const S2_BOARD = `import { signal } from '@openelement/element';
function Board(props) {
  const items = signal([{ id: 'a', label: 'A' }, { id: 'c', label: 'C' }]);
  const open = signal(true);
  const count = signal(0);
  return <section>
    {open.value ? <p class="on">open</p> : <em class="off">closed</em>}
    <ul>{items.value.map((item) => <li key={item.id}>{item.label}: {count.value}</li>)}</ul>
    <p id="draft" contenteditable="true">note</p>
  </section>;
}
`;

export const S2_INITIAL = [
  { id: 'a', label: 'A' },
  { id: 'c', label: 'C' },
];

export const TWO_REGION = `import { signal } from '@openelement/element';
function Pair(props) {
  const leftItems = signal([{ id: 'a', label: 'A' }]);
  const leftCount = signal(0);
  const rightItems = signal([{ id: 'b', label: 'B' }]);
  const rightCount = signal(0);
  return <>
    <section class="left"><ul>{leftItems.value.map((item) => <li key={item.id}>{item.label}: {leftCount.value}</li>)}</ul></section>
    <section class="right"><ul>{rightItems.value.map((item) => <li key={item.id}>{item.label}: {rightCount.value}</li>)}</ul></section>
  </>;
}
`;

export const TWICE = `function Twice(props) {
  const item = <span>x</span>;
  return <div>{item}{item}</div>;
}
`;

export const S2_FIXTURE = compileFixture(S2_BOARD, FILE);

export const S2_MAPPED_FIXTURE = compileFixture(S2_BOARD, FILE, S2_BOARD);

export const TWO_REGION_FIXTURE = compileFixture(TWO_REGION, FILE);

export const TWICE_FIXTURE = compileFixture(TWICE, FILE);

export function renderBoard(
  items: readonly unknown[] = S2_INITIAL,
  open = true,
  count = 0,
): string {
  return ssr(S2_FIXTURE.loaded, 'Board')(
    {},
    {
      bindings: { open: { value: open }, items: { value: items }, count: { value: count } },
    },
  );
}

export function renderPair(): string {
  return ssr(TWO_REGION_FIXTURE.loaded, 'Pair')(
    {},
    {
      bindings: {
        leftItems: { value: [{ id: 'a', label: 'A' }] },
        leftCount: { value: 0 },
        rightItems: { value: [{ id: 'b', label: 'B' }] },
        rightCount: { value: 0 },
      },
    },
  );
}

export interface Probe {
  projections: number;
  regions: number;
  owners: number;
  nodes: number;
  rangeCleanups: number;
  subscriptions: number;
  unsubscribed: number;
  lineageAccepted: number;
  lineageRejected: number;
  disposed: number;
}

export interface ProjectionPage {
  readonly nodes: readonly Node[];
  readonly owner: LifetimeScopePage;
  dispose(detachOwnedNodes?: boolean): void;
}

export interface LifetimeScopePage {
  add(cleanup: () => void): void;
  dispose(detachOwnedNodes?: boolean): void;
}

export interface SignalPage<T> {
  value: T;
  subscribe(fn: (value: T) => void): () => void;
}

export interface RuntimePage {
  claimRecipe(owner: unknown, recipe: unknown, parent: Node): ProjectionPage;
  insertRecipe(owner: unknown, recipe: unknown, parent: Node): ProjectionPage;
  readonly LifetimeScope: new () => LifetimeScopePage;
  readonly signal: <T>(value: T) => SignalPage<T>;
  readonly runtimeProbe: { reset(): void; snapshot(): Probe };
}

export interface TrackedStats {
  readonly name: string;
  readonly reads: number;
  readonly opened: number;
  readonly closed: number;
}

export interface TrackedSignal<T> {
  readonly signal: SignalPage<T>;
  readonly stats: TrackedStats;
}

export interface PageSignalFactory {
  <T>(
    runtime: RuntimePage,
    name: string,
    initial: T,
    log: string[],
    throwOnRead?: number,
  ): TrackedSignal<T>;
}

export interface PageHelpers {
  readonly __oeSignal: PageSignalFactory;
  readonly __oeSameNodes: (before: readonly Node[], after: readonly Node[]) => boolean;
  readonly __oeInstrumentChildOwners: (runtime: RuntimePage) => { count: number };
}

export interface PageModule {
  [name: string]: ((owner: unknown, host: unknown) => unknown) | undefined;
}

export type PageGlobals = PageHelpers & {
  readonly __oeRuntime: RuntimePage;
  readonly __oeModule: PageModule;
};

export let bundle: RuntimeBundle;

export let browser: Browser;

beforeAll(async () => {
  bundle = await buildRuntimeBundle();
  browser = await chromium.launch();
  console.log(`[M08-resource] engine=chromium version=${browser.version()} LOCAL`);
}, 120_000);

afterAll(async () => {
  await browser?.close();
  bundle?.dispose();
});

export function newPage(fixture: CompiledFixture): Promise<Page> {
  return openGeneratedPage(browser, bundle, fixture);
}

export interface ActivationThrowResult {
  readonly error: string | null;
  readonly mutations: readonly string[];
  readonly texts: readonly (string | null)[];
  readonly identity: boolean;
  readonly stillInHost: boolean;
  readonly probe: Probe;
  readonly log: readonly string[];
  readonly openStats: TrackedStats;
  readonly itemsStats: TrackedStats;
  readonly countStats: TrackedStats;
  readonly retry: {
    readonly error: string | null;
    readonly mutations: readonly string[];
    readonly texts: readonly (string | null)[];
    readonly identity: boolean;
    readonly probe: Probe;
    readonly afterDispose: Probe;
    readonly log: readonly string[];
    readonly countStats: TrackedStats;
  };
}

export interface CleanupRun {
  readonly error: string | null;
  readonly secondError: string | null;
  readonly order: readonly string[];
  readonly subscriptionsDelta: number;
  readonly unsubscribedDelta: number;
  readonly secondUnsubscribedDelta: number;
  readonly stillInHost: boolean;
  readonly hostChildren: number;
  readonly claimSubscriptions: number;
  readonly identity: boolean;
  readonly opened: readonly TrackedStats[];
  readonly closed: readonly TrackedStats[];
}

export interface RebuildResult {
  readonly claimA: Probe;
  readonly disposeA: Probe;
  readonly oldStillBeforeReplace: boolean;
  readonly oldConnectedAfterReplace: boolean;
  readonly claimB: Probe;
  readonly mutationB: readonly string[];
  readonly textsB: readonly (string | null)[];
  readonly newSection: boolean;
  readonly disposeB: Probe;
  readonly hostChildrenAfterB: number;
}

export interface TwoRegionClaim {
  readonly mutations: readonly string[];
  readonly probe: Probe;
  readonly childOwners: number;
  readonly leftTexts: readonly (string | null)[];
  readonly rightTexts: readonly (string | null)[];
  readonly identity: boolean;
  readonly log: readonly string[];
  readonly perDependency: readonly (readonly [string, number])[];
}

export interface TwoRegionResult {
  readonly claim: TwoRegionClaim;
  readonly leftInsert: {
    readonly leftTexts: readonly (string | null)[];
    readonly rightTexts: readonly (string | null)[];
    readonly ownerDelta: number;
    readonly subscriptionDelta: number;
    readonly unsubscriptionDelta: number;
    readonly rightSame: boolean;
  };
  readonly leftCountWrite: {
    readonly leftTexts: readonly (string | null)[];
    readonly rightTexts: readonly (string | null)[];
    readonly subscriptionDelta: number;
  };
  readonly rightCountWrite: {
    readonly leftTexts: readonly (string | null)[];
    readonly rightTexts: readonly (string | null)[];
    readonly subscriptionDelta: number;
  };
  readonly disposeFalse: {
    readonly stillInHost: boolean;
    readonly leftTexts: readonly (string | null)[];
    readonly rightTexts: readonly (string | null)[];
    readonly unsubscribedDelta: number;
  };
}

export interface DependencyMultisetResult {
  readonly claim: {
    readonly probe: Probe;
    readonly log: readonly string[];
    readonly perDependency: readonly (readonly [string, number])[];
  };
  readonly draft: { readonly subscriptionDelta: number; readonly logDelta: readonly string[] };
  readonly reorder: { readonly subscriptionDelta: number; readonly logDelta: readonly string[] };
  readonly insert: {
    readonly subscriptionDelta: number;
    readonly ownerDelta: number;
    readonly logDelta: readonly string[];
  };
  readonly remove: { readonly unsubscribedDelta: number; readonly logDelta: readonly string[] };
  readonly dispose: { readonly unsubscribedDelta: number; readonly logDelta: readonly string[] };
  readonly reclaim: {
    readonly probe: Probe;
    readonly log: readonly string[];
    readonly perDependency: readonly (readonly [string, number])[];
  };
}

export interface MismatchDiagnosticResult {
  readonly code: string | null;
  readonly name: string | null;
  readonly phase: string | null;
  readonly severity: string | null;
  readonly recoverable: boolean | null;
  readonly message: string | null;
  readonly hasFile: boolean;
  readonly hasLine: boolean;
  readonly hasColumn: boolean;
  readonly hasSpan: boolean;
  readonly hasSource: boolean;
  readonly json: Record<string, unknown> | null;
}
