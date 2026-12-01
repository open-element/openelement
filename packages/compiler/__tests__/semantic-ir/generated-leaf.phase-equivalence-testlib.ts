/**
 * Shared helpers for the M08-3 per-phase equivalence browser suite.
 *
 * Split out of `generated-leaf.phase-equivalence.browser.test.ts` (Alpha18
 * wave 3b) so the suite stays under the test ceiling: the trace-map decoders,
 * server-phase recorder and browser-phase types live here, the two describe
 * areas own the tests. Extracted verbatim; no assertion lives in this module.
 */

import { expect } from 'vitest';
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import { chromium, type Browser, type Page } from 'playwright';
import { runtimeProbe } from '../../../element/src/internal/compiled/runtime/observability.ts';
import {
  buildRuntimeBundle,
  compileFixture,
  openGeneratedPage,
  ssr,
  type CompiledFixture,
  type RuntimeBundle,
} from './testlib/m08-browser-harness.ts';

export const FILE = '/proj/src/m08-3-phase-equivalence.tsx';

export const PROPS_TITLE = 'Board';

export const S2_INITIAL: readonly { readonly id: string; readonly label: string }[] = [
  { id: 'a', label: 'A' },
  { id: 'c', label: 'C' },
];

export const S2_BOARD = `import { signal } from '@openelement/element';
function Board(props) {
  const items = signal([{ id: 'a', label: 'A' }, { id: 'c', label: 'C' }]);
  const open = signal(true);
  const count = signal(0);
  return <section>
    <h1>{props.title}</h1>
    {open.value ? <p class="on">open</p> : <em class="off">closed</em>}
    <ul>{items.value.map((item) => <li key={item.id}>{item.label}: {count.value}</li>)}</ul>
    <p id="draft" contenteditable="true">note</p>
  </section>;
}
`;

export const EXPECTED_SSR =
  '<section><h1><!--oe:t:0-->Board<!--oe:/t:0--></h1><!--oe:when--><p class="on">open</p><!--oe:/when--><ul><!--oe:each--><!--oe:k:s:61--><li><!--oe:t:0-->A<!--oe:/t:0-->: <!--oe:t:1-->0<!--oe:/t:1--></li><!--oe:k:s:63--><li><!--oe:t:0-->C<!--oe:/t:0-->: <!--oe:t:1-->0<!--oe:/t:1--></li><!--oe:/each--></ul><p id="draft" contenteditable="true">note</p></section>';

export const FIXTURE: CompiledFixture = compileFixture(S2_BOARD, FILE, S2_BOARD);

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

export interface Position {
  readonly line: number;
  readonly column: number;
}

export interface DecodedPlacement {
  readonly phase: 'S' | 'K' | 'U';
  readonly role: string;
  readonly generatedLine: number;
  readonly generatedColumn: number;
  readonly authoredLine: number;
  readonly authoredColumn: number;
}

export interface PositionTarget {
  readonly role: string;
  readonly pattern: string;
  readonly authored: string;
}

export const TARGETS: readonly PositionTarget[] = [
  { role: 'props.title', pattern: 'props\\s*\\.\\s*title', authored: 'props.title' },
  { role: 'condition test', pattern: 'open\\s*\\.\\s*value', authored: 'open.value' },
  { role: 'list items', pattern: 'items\\s*\\.\\s*value', authored: 'items.value.map' },
  { role: 'list key', pattern: 'item\\s*\\.\\s*id', authored: 'item.id' },
  { role: 'entry slot 0', pattern: 'item\\s*\\.\\s*label', authored: 'item.label' },
  { role: 'entry slot 1', pattern: 'count\\s*\\.\\s*value', authored: 'count.value' },
];

export function positionAt(text: string, offset: number): Position {
  const before = text.slice(0, offset);
  return {
    line: before.split('\n').length,
    column: offset - (before.lastIndexOf('\n') + 1),
  };
}

export const AUTHORED_POSITIONS: Readonly<Record<string, Position>> = Object.fromEntries(
  TARGETS.map((target) => {
    const offset = S2_BOARD.indexOf(target.authored);
    if (offset < 0) throw new Error(`authored target missing: ${target.authored}`);
    return [target.authored, positionAt(S2_BOARD, offset)];
  }),
);

export interface FunctionRange {
  readonly name: string;
  /** 0-based inclusive line indexes into the generated module. */
  readonly startLine: number;
  readonly endLine: number;
}

export const FUNCTION_HEADER = /^\s*(?:export\s+)?function\s+([\w$]+)\s*\(/;

export function stripQuoted(line: string): string {
  return line
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''")
    .replace(/`(?:[^`\\]|\\.)*`/g, '``');
}

export function functionRanges(module: string): readonly FunctionRange[] {
  const lines = module.split('\n');
  const ranges: FunctionRange[] = [];
  for (let index = 0; index < lines.length; index++) {
    const match = FUNCTION_HEADER.exec(lines[index]!);
    if (match === null) continue;
    let depth = 0;
    let opened = false;
    for (let cursor = index; cursor < lines.length; cursor++) {
      for (const char of stripQuoted(lines[cursor]!)) {
        if (char === '{') {
          depth += 1;
          opened = true;
        } else if (char === '}') {
          depth -= 1;
        }
      }
      if (opened && depth === 0) {
        ranges.push({ name: match[1]!, startLine: index, endLine: cursor });
        break;
      }
    }
  }
  return ranges;
}

export const MODULE_LINES = FIXTURE.module.split('\n');

export const RANGES = functionRanges(FIXTURE.module);

export const RANGE_BY_NAME = new Map(RANGES.map((range) => [range.name, range]));

export function traceMap(): TraceMap {
  if (FIXTURE.sourceMap === null) throw new Error('generated source map is missing');
  return new TraceMap(FIXTURE.sourceMap as ConstructorParameters<typeof TraceMap>[0]);
}

export function decodeMatches(
  map: TraceMap,
  phase: DecodedPlacement['phase'],
  ranges: readonly FunctionRange[],
): readonly DecodedPlacement[] {
  const decoded: DecodedPlacement[] = [];
  const found = new Set<string>();
  for (const target of TARGETS) {
    for (const range of ranges) {
      for (let index = range.startLine; index <= range.endLine; index++) {
        const line = MODULE_LINES[index]!;
        const pattern = new RegExp(target.pattern, 'g');
        let match = pattern.exec(line);
        while (match !== null) {
          const original = originalPositionFor(map, { line: index + 1, column: match.index });
          const authored = AUTHORED_POSITIONS[target.authored]!;
          expect(original.source, `${phase} ${target.role} source`).toBe(FILE);
          expect(
            { line: original.line, column: original.column },
            `${phase} ${target.role} generated ${index + 1}:${match.index}`,
          ).toEqual(authored);
          decoded.push({
            phase,
            role: target.role,
            generatedLine: index + 1,
            generatedColumn: match.index,
            authoredLine: original.line!,
            authoredColumn: original.column!,
          });
          found.add(target.role);
          match = pattern.exec(line);
        }
      }
    }
  }
  expect([...found].sort(), `${phase} decoded targets`).toEqual(
    TARGETS.map((target) => target.role).sort(),
  );
  return decoded;
}

export function decodeSsrPositions(map: TraceMap): readonly DecodedPlacement[] {
  const range = RANGE_BY_NAME.get('Board__ssr');
  if (range === undefined) throw new Error('missing Board__ssr');
  return decodeMatches(map, 'S', [range]);
}

export function decodeClaimPositions(map: TraceMap): readonly DecodedPlacement[] {
  const range = RANGE_BY_NAME.get('Board__claim');
  if (range === undefined) throw new Error('missing Board__claim');
  return decodeMatches(map, 'K', [range]);
}

export function decodeUpdatePositions(map: TraceMap): readonly DecodedPlacement[] {
  const createBuilders = RANGES.filter((range) => /EntryCreate|Create/.test(range.name));
  const updateRanges = RANGES.filter(
    (range) =>
      /Refresh|refresh|eachKey/.test(range.name) &&
      !createBuilders.some(
        (builder) => range.startLine > builder.startLine && range.endLine <= builder.endLine,
      ),
  );
  expect(updateRanges.length, 'update refresh/key functions').toBeGreaterThanOrEqual(5);
  return decodeMatches(map, 'U', updateRanges);
}

export interface ServerPhase {
  readonly html: string;
  readonly expectedHtml: string;
  readonly propsReads: number;
  readonly bindingLookups: Readonly<Record<string, number>>;
  readonly valueReads: Readonly<Record<string, number>>;
  readonly connectCalls: readonly string[];
  readonly probe: Probe;
  readonly positions: readonly DecodedPlacement[];
}

export function recordServerPhase(): ServerPhase {
  let propsReads = 0;
  const props = {
    get title(): string {
      propsReads += 1;
      return PROPS_TITLE;
    },
  };
  const bindingLookups: Record<string, number> = { open: 0, items: 0, count: 0 };
  const valueReads: Record<string, number> = { open: 0, items: 0, count: 0 };
  const oneShot = (name: string, value: unknown) => ({
    get value(): unknown {
      valueReads[name] = (valueReads[name] ?? 0) + 1;
      return value;
    },
    subscribe(): () => void {
      throw new Error(`SSR must not subscribe to the "${name}" request binding`);
    },
  });
  const signals = {
    open: oneShot('open', true),
    items: oneShot('items', S2_INITIAL),
    count: oneShot('count', 0),
  };
  const connectCalls: string[] = [];
  const host = {
    bindings: {
      get open() {
        bindingLookups.open = (bindingLookups.open ?? 0) + 1;
        return signals.open;
      },
      get items() {
        bindingLookups.items = (bindingLookups.items ?? 0) + 1;
        return signals.items;
      },
      get count() {
        bindingLookups.count = (bindingLookups.count ?? 0) + 1;
        return signals.count;
      },
    },
    connect: () => connectCalls.push('connect'),
    onConnect: () => connectCalls.push('onConnect'),
    disconnect: () => connectCalls.push('disconnect'),
  };

  runtimeProbe.reset();
  const html = ssr(FIXTURE.loaded, 'Board')(props, host);
  const probe = runtimeProbe.snapshot() as Probe;
  return {
    html,
    expectedHtml: EXPECTED_SSR,
    propsReads,
    bindingLookups,
    valueReads,
    connectCalls,
    probe,
    positions: decodeSsrPositions(traceMap()),
  };
}

export interface TrackedStats {
  readonly name: string;
  readonly reads: number;
  readonly opened: number;
  readonly closed: number;
}

export interface BrowserSignal<T> {
  value: T;
  subscribe(fn: (value: T) => void): () => void;
}

export interface BrowserTrackedSignal<T> {
  readonly signal: BrowserSignal<T>;
  readonly stats: TrackedStats;
}

export interface BrowserScope {
  add(cleanup: () => void): void;
  dispose(detachOwnedNodes?: boolean): void;
}

export interface BrowserProjection {
  readonly owner: BrowserScope;
  readonly nodes: readonly Node[];
  dispose(detachOwnedNodes?: boolean): void;
}

export interface BrowserRuntime {
  claimRecipe(owner: unknown, recipe: unknown, parent: Node): BrowserProjection;
  insertRecipe(owner: unknown, recipe: unknown, parent: Node): BrowserProjection;
  readonly LifetimeScope: new () => BrowserScope;
  readonly signal: <T>(value: T) => BrowserSignal<T>;
  readonly runtimeProbe: { reset(): void; snapshot(): Probe };
}

export interface BrowserGlobals {
  readonly __oeRuntime: BrowserRuntime;
  readonly __oeModule: Record<string, ((owner: unknown, host: unknown) => unknown) | undefined>;
  readonly __oeSignal: <T>(
    runtime: BrowserRuntime,
    name: string,
    initial: T,
    log: string[],
    throwOnRead?: number,
  ) => BrowserTrackedSignal<T>;
  readonly __oeSameNodes: (before: readonly Node[], after: readonly Node[]) => boolean;
}

export interface ErrorDialect {
  readonly name: string | null;
  readonly code: string | null;
  readonly phase: string | null;
  readonly severity: string | null;
  readonly recoverable: boolean | null;
  readonly message: string | null;
}

export interface ClaimPhase {
  readonly mutations: readonly string[];
  readonly probe: Probe;
  readonly perDependency: readonly (readonly [string, number])[];
  readonly subscriptionLog: readonly string[];
  readonly propsReads: number;
  readonly bindingReads: Readonly<Record<string, number>>;
  readonly rangeCleanups: number;
  readonly focusPreserved: boolean;
  readonly selectionPreserved: boolean;
  readonly nodeIdentity: boolean;
  readonly classification: {
    readonly structure: string;
    readonly values: string;
    readonly clean: boolean;
  };
  readonly texts: readonly string[];
  readonly markers: readonly string[];
  readonly positions: readonly DecodedPlacement[];
}

export interface UpdatePhase {
  readonly reorder: {
    readonly mutations: readonly string[];
    readonly subscriptionDelta: number;
    readonly unsubscriptionDelta: number;
    readonly ownerDelta: number;
    readonly projectionDelta: number;
    readonly sameObjects: boolean;
    readonly texts: readonly string[];
    readonly markers: readonly string[];
    readonly ulSame: boolean;
    readonly sectionSame: boolean;
    readonly h1Same: boolean;
    readonly h1TextSame: boolean;
  };
  readonly props: {
    readonly mutations: readonly string[];
    readonly subscriptionDelta: number;
    readonly unsubscriptionDelta: number;
    readonly ownerDelta: number;
    readonly projectionDelta: number;
    readonly propsReads: number;
    readonly textBefore: string;
    readonly textAfter: string;
    readonly textNodeSame: boolean;
    readonly texts: readonly string[];
  };
  readonly identity: {
    readonly sectionSame: boolean;
    readonly ulSame: boolean;
    readonly h1Same: boolean;
    readonly h1TextSame: boolean;
    readonly listIdentityAfterReorder: boolean;
    readonly listIdentityAfterProps: boolean;
  };
  readonly positions: readonly DecodedPlacement[];
}

export interface DisposePhase {
  readonly detachment: {
    readonly liveSubscriptionsBefore: number;
    readonly subscriptionsDelta: number;
    readonly unsubscribedDelta: number;
    readonly disposedDelta: number;
    readonly stillInHost: boolean;
    readonly domIdentity: boolean;
    readonly sectionChildCount: number;
    readonly stillInHostAfterNoopDetach: boolean;
    readonly closed: Readonly<Record<string, { readonly opened: number; readonly closed: number }>>;
  };
  readonly detach: {
    readonly claimMutations: readonly string[];
    readonly claimProbe: Probe;
    readonly claimSubscriptions: number;
    readonly subscriptionsDelta: number;
    readonly unsubscribedDelta: number;
    readonly disposedDelta: number;
    readonly regionChildrenAfter: number;
    readonly stageChildCount: number;
    readonly ownedTopLevelNodes: number;
    readonly foreignIdentity: boolean;
    readonly foreignConnected: boolean;
    readonly foreignText: string;
    readonly sectionRemoved: boolean;
  };
  readonly throwingCleanup: {
    readonly order: readonly string[];
    readonly sameIdentity: boolean;
    readonly dialect: ErrorDialect;
    readonly subscriptionsDelta: number;
    readonly unsubscribedDelta: number;
    readonly liveSubscriptionsBefore: number;
    readonly claimSubscriptions: number;
    readonly regionChildrenAfter: number;
    readonly closed: Readonly<Record<string, { readonly opened: number; readonly closed: number }>>;
  };
}

export interface MountBaseline {
  readonly signatureEqual: boolean;
  readonly rawHtmlEqual: boolean;
  readonly propsReads: number;
  readonly probe: Probe;
  readonly perDependency: readonly (readonly [string, number])[];
  readonly subscriptionLog: readonly string[];
  readonly nodeCounts: {
    readonly elements: number;
    readonly texts: number;
    readonly comments: number;
  };
  readonly texts: readonly string[];
  readonly markers: readonly string[];
}

export interface ClaimUpdateResult {
  readonly claim: ClaimPhase;
  readonly update: UpdatePhase;
  readonly dispose: DisposePhase['detachment'];
}

export interface DetachResult {
  readonly mount: Omit<
    MountBaseline,
    'propsReads' | 'probe' | 'perDependency' | 'subscriptionLog'
  > & {
    readonly propsReads: number;
    readonly probe: Probe;
    readonly perDependency: readonly (readonly [string, number])[];
    readonly subscriptionLog: readonly string[];
  };
  readonly detach: DisposePhase['detach'];
  readonly throwingCleanup: DisposePhase['throwingCleanup'];
}

export interface MismatchResult {
  readonly dialect: ErrorDialect;
  readonly mutations: readonly string[];
  readonly probe: Probe;
  readonly domSame: boolean;
}

export let runtimeBundle: RuntimeBundle;

export let browser: Browser;

export async function setupSuite(): Promise<void> {
  runtimeBundle = await buildRuntimeBundle();
  browser = await chromium.launch();
  console.log(`[M08-3] engine=chromium version=${browser.version()} LOCAL`);
}
export const SETUPSUITE_TIMEOUT = 120_000;

export async function teardownSuite(): Promise<void> {
  await browser?.close();
  runtimeBundle?.dispose();
}

export function newPage(): Promise<Page> {
  return openGeneratedPage(browser, runtimeBundle, FIXTURE);
}
