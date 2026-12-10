/** Shared helpers for the M08 S2 acceptance browser suites. */
import {
  compileFixture,
  createClaimSuite,
  ssr,
  type CompiledFixture as Fixture,
} from './testlib/m08-browser-harness.ts';
export { ssr };
export { SETUPSUITE_TIMEOUT } from './testlib/m08-browser-harness.ts';
import { runtimeProbe } from '../../../element/src/internal/compiled/runtime/observability.ts';
import { signal as nodeSignal } from '../../../element/src/internal/signal/framework.ts';
import { S2_BOARD } from './testlib/s2-board.ts';

export const FILE = '/proj/src/m08-s2-acceptance.tsx';

export const S2_INITIAL = [
  { id: 'a', label: 'A' },
  { id: 'c', label: 'C' },
];

export const S2_WIRE =
  '<section><!--oe:when--><p class="on">open</p><!--oe:/when--><ul><!--oe:each--><!--oe:k:s:61--><li><!--oe:t:0-->A<!--oe:/t:0-->: <!--oe:t:1-->0<!--oe:/t:1--></li><!--oe:k:s:63--><li><!--oe:t:0-->C<!--oe:/t:0-->: <!--oe:t:1-->0<!--oe:/t:1--></li><!--oe:/each--></ul>';

export const FOCUS_CARRIER = '<p id="draft" contenteditable="true">note</p>';

export const INPUT_CARRIER = '<input id="board-field" type="text" value="server">';

export const S2_SSR = `${S2_WIRE}${FOCUS_CARRIER}${INPUT_CARRIER}</section>`;

export const ENTRY_LOCAL_SIGNAL = `import { signal } from '@openelement/element';
function Rows(props) {
  const items = signal([{ id: 'a' }]);
  return <ul>{items.value.map((item) => { const draft = signal(item.id); return <li key={item.id}>{draft.value}</li>; })}</ul>;
}
`;

export const VOID_INPUT = `function InputFocus(props) {
  return <section><p id="draft" contenteditable="true">note</p><input id="field" /><span>x</span></section>;
}
`;

export const ROW_PRIVATE_DRAFT = `import { signal } from '@openelement/element';
function Row(props) { const draft = signal(props.item.id); return <li>{draft.value}</li>; }
function Rows(props) { const items = signal([{ id: 'a' }]); return <ul>{items.value.map((item) => <Row key={item.id} item={item} />)}</ul>; }
`;

export const UNSUPPORTED_KEY = `import { signal } from '@openelement/element';
function Unsupported(props) {
  const items = signal([{ id: 'a', label: 'A' }]);
  return <ul>{items.value.map((item) => <li key={item.id}>{item.label}</li>)}</ul>;
}
function UnsupportedObject(props) {
  const items = signal([{ id: {}, label: 'A' }]);
  return <ul>{items.value.map((item) => <li key={item}>{item.label}</li>)}</ul>;
}
`;

export function compile(authoredSource: string): Fixture {
  return compileFixture(authoredSource, FILE);
}

export function extractExportedFunction(module: string, name: string): string {
  const marker = `export function ${name}(`;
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

export interface Probe {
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

export function probe(): Probe {
  return runtimeProbe.snapshot() as Probe;
}

export interface RequestSignal<T> {
  readonly value: T;
}

export function requestSignal<T>(initial: T): {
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

export interface RequestHost {
  readonly host: {
    readonly bindings: Record<string, unknown>;
    connect(): void;
    onConnect(): void;
    disconnect(): void;
  };
  readonly reads: Record<string, number>;
  readonly connectCalls: readonly string[];
}

export function requestHost(values: Record<string, unknown>): RequestHost {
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

export const BOARD_FIXTURE = compile(S2_BOARD);

export const BOARD_LOADED = BOARD_FIXTURE.loaded;

export function renderS2(items: readonly unknown[] = S2_INITIAL, open = true, count = 0): string {
  const request = requestHost({
    open: requestSignal(open).signal,
    items: requestSignal(items).signal,
    count: requestSignal(count).signal,
  });
  return ssr(BOARD_LOADED, 'Board')({}, request.host);
}

export const { setupSuite, teardownSuite, newPage } = createClaimSuite('M08-S2');

export interface BrowserProbe {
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

export interface BrowserBoardResult {
  readonly claim: {
    readonly mutations: readonly string[];
    readonly probe: BrowserProbe;
    readonly focusPreserved: boolean;
    readonly selectionPreserved: boolean;
    readonly nodeIdentity: boolean;
    readonly branchIdentity: boolean;
    readonly draftIdentity: boolean;
    readonly classification: {
      readonly structure: string;
      readonly values: string;
      readonly clean: boolean;
    };
  };
  readonly draft: {
    readonly mutations: readonly string[];
    readonly probe: BrowserProbe;
    readonly liSame: boolean;
    readonly texts: readonly string[];
  };
  readonly reorder: {
    readonly mutations: readonly string[];
    readonly probe: BrowserProbe;
    readonly sameObjects: boolean;
    readonly texts: readonly string[];
    readonly markers: readonly string[];
  };
  readonly replacement: {
    readonly mutations: readonly string[];
    readonly probe: BrowserProbe;
    readonly sameObjects: boolean;
    readonly texts: readonly string[];
  };
  readonly insert: {
    readonly mutations: readonly string[];
    readonly probe: BrowserProbe;
    readonly kept: boolean;
    readonly count: number;
    readonly texts: readonly string[];
  };
  readonly remove: {
    readonly mutations: readonly string[];
    readonly probe: BrowserProbe;
    readonly kept: boolean;
    readonly count: number;
    readonly texts: readonly string[];
  };
  readonly toggle: {
    readonly mutations: readonly string[];
    readonly probe: BrowserProbe;
    readonly branchReplaced: boolean;
    readonly sectionSame: boolean;
    readonly listSame: boolean;
    readonly draftSame: boolean;
  };
  readonly dispose: {
    readonly liveBefore: number;
    readonly defaultDelta: BrowserProbe;
    readonly detachedStillThere: boolean;
    readonly reclaimProbe: BrowserProbe;
    readonly reclaimMutations: readonly string[];
    readonly reclaimIdentity: boolean;
    readonly detachDelta: BrowserProbe;
    readonly childrenAfterDetach: number;
  };
}
