// Alpha19 close-out item 12: unified return/slot conditional-arm grammar.
//
// Chromium RED side of the ping-pong for `alpha19-return-slot-parity.test.ts`
// (the model file): ten scenarios, one `test` each. Every scenario compiles its
// own source INSIDE its test through the lane's own entry
// (`compileGeneratedElementIfAdmitted`). A refusal prints the lane's diagnostic
// and FAILS the scenario; nothing is caught and skipped.
//
// Both doors: a scenario asserts the server-rendered HTML of every branch (a
// fresh `ssrHost` run per state) and the mounted DOM of the same states, in the
// harness of `generated-element.control-flow.browser.test.ts`. The shadow root
// is serialized without comment markers, so a text arm at the root reads `0` or
// `true` and a nothing arm reads ``.
//
// LOCAL generated-artifact proof in real Chromium, not packed acceptance.
// No runtime shim: the generated module imports the production runtime entry.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { build } from 'vite';
import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { GENERATED_ELEMENT_SHELL_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { LEAF_RUNTIME_ENTRY } from './testlib/generated-claim-bundle.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

const TAG = 'oe-return-slot-parity';
const FILE = '/proj/app/islands/return-slot-parity.tsx';
const PHASES = ['mount', 'claim'] as const;
type Phase = (typeof PHASES)[number];

/** A prop write between two renders; the first step of a scenario is its first state. */
interface Step {
  a?: boolean;
  b?: boolean;
  label?: string;
}

interface Scenario {
  /** Short label; prefixes the lane's diagnostic when the compile refuses. */
  name: string;
  /** Component body. Its first line is line 8 of the module, column 10. */
  body: string;
  /** The body's helper pushes its calls to the `log: string[]` prop. */
  log?: true;
  steps: readonly Step[];
  /** Serialized shadow root after each step; SSR and mounted DOM alike. */
  views: readonly string[];
  /** `probe` calls per render; undefined when the body has no probe. */
  traces?: readonly (readonly string[])[];
}

interface Island {
  code: string;
  ssrHost: string;
}

interface Verdict {
  island: Island | null;
  refusals: readonly string[];
}

interface Drive {
  steps: readonly Step[];
  log?: true;
}

interface Run {
  ssr: string[];
  serverHtml: string[];
  ssrTraces: string[][];
  live: string[];
  liveTraces: string[][];
  sameNodes: boolean;
  mutations: string[];
}

interface ParityWindow extends Window {
  __oeReturnSlotParity: {
    Element: CustomElementConstructor;
    ssrHost(props: object): string;
  };
}

/** The authored module: the model file's props and sidecar, the sibling's island config. */
function islandSource(body: string, log: true | undefined): string {
  return `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  tag: '${TAG}', root: 'shadow', hydrate: 'load',
  properties: { a: { default: false }, b: { default: false }, label: { default: '' }${log === undefined ? '' : ', log: { attribute: false, default: [] }'} },
});

export default function ReturnSlotParity(props: { a: boolean; b: boolean; label: string${log === undefined ? '' : '; log: string[]'} }) {
  ${body}
}
`;
}

/**
 * Compile one source through the lane's own entry. A refusal is returned as
 * text carrying the lane's diagnostic, never thrown past this function and
 * never swallowed: `compileEach` turns it into the scenario's failure.
 */
function compileIsland(scenario: Scenario): Verdict {
  const source = islandSource(scenario.body, scenario.log);
  try {
    const compiled = compileGeneratedElementIfAdmitted(source, FILE, {
      site: { tag: TAG, root: 'shadow' },
    });
    if (compiled === null) {
      return { island: null, refusals: ['the lane declined the module without a diagnostic'] };
    }
    if (compiled.ssrHostExport === null) {
      return { island: null, refusals: ['the emitter appended no host producer'] };
    }
    return { island: { code: compiled.code, ssrHost: compiled.ssrHostExport }, refusals: [] };
  } catch (error) {
    if (!(error instanceof CompiledElementError)) throw error;
    return {
      island: null,
      refusals: error.diagnostics.map(
        (diagnostic) =>
          `${diagnostic.code} ${diagnostic.line}:${diagnostic.character} ${diagnostic.message} [${source.slice(diagnostic.start, diagnostic.end)}]`,
      ),
    };
  }
}

/** Compile every source first, then fail naming each refusal; nothing is skipped. */
function compileEach(
  scenarios: readonly Scenario[],
): readonly { scenario: Scenario; island: Island }[] {
  const compiled: { scenario: Scenario; island: Island }[] = [];
  const refusals: string[] = [];
  for (const scenario of scenarios) {
    const verdict = compileIsland(scenario);
    if (verdict.island === null) {
      refusals.push(`${scenario.name}: \`${scenario.body}\` -> ${verdict.refusals.join(' | ')}`);
    } else {
      compiled.push({ scenario, island: verdict.island });
    }
  }
  if (refusals.length > 0) {
    expect.fail(
      `the compile refused ${refusals.length} of ${scenarios.length} source(s):\n${refusals.join('\n')}`,
    );
  }
  return compiled;
}

async function bundle(island: Island): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'oe-return-slot-'));
  try {
    writeFileSync(join(dir, 'island.js'), island.code);
    const entry = join(dir, 'entry.js');
    writeFileSync(
      entry,
      `export { default as Element, ${island.ssrHost} as ssrHost } from './island.js';`,
    );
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
        lib: { entry, formats: ['iife'], name: '__oeReturnSlotParity', fileName: () => 'mod.js' },
      },
    });
    const built = Array.isArray(result) ? result[0]! : result;
    if (!('output' in built)) throw new Error('Return-slot build unexpectedly started a watcher');
    const chunk = built.output.find((item) => item.type === 'chunk');
    if (chunk?.type !== 'chunk') throw new Error('Return-slot bundle produced no JavaScript');
    return chunk.code;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(() => browser?.close());

/** One page: fresh SSR for every step, then a mount or a claim, then the updates. */
async function drive(code: string, input: Drive, phase: Phase): Promise<Run> {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.addScriptTag({ content: code });
    const result = await page.evaluate(
      async ({ phase, steps, withLog, tag }) => {
        const api = (window as unknown as ParityWindow).__oeReturnSlotParity;
        const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
        const trace: string[] = [];
        const base = { a: false, b: false, label: '' };
        let current = { ...base };
        // The S9 helper pushes to the `log` prop: the page owns the trace and
        // hands the same array to every render.
        const props = (): Record<string, unknown> =>
          withLog ? { ...current, log: trace } : { ...current };
        // Serialized shadow root, comments skipped: a text arm at the root reads
        // `0`, a nothing arm reads ``.
        const serialize = (node: Node): string => {
          if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
          if (node.nodeType !== Node.ELEMENT_NODE) return '';
          const element = node as Element;
          const inner = [...element.childNodes].map(serialize).join('');
          return `<${element.localName}>${inner}</${element.localName}>`;
        };
        const view = (root: ShadowRoot): string => [...root.childNodes].map(serialize).join('');
        const nodes = (root: ShadowRoot): Node[] => {
          const found: Node[] = [];
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
          for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
            found.push(node);
          }
          return found;
        };
        const ssr: string[] = [];
        const serverHtml: string[] = [];
        const ssrTraces: string[][] = [];
        // The SSR door: the server-rendered HTML of every branch.
        for (const step of steps) {
          current = { ...current, ...step };
          const output = api.ssrHost(props());
          ssrTraces.push(trace.splice(0));
          const frame = document.createElement('div');
          frame.setHTMLUnsafe(output);
          const root = frame.firstElementChild?.shadowRoot;
          if (!root) throw new Error('SSR did not produce a declarative shadow root');
          ssr.push(view(root));
          serverHtml.push(output);
        }
        current = { ...base, ...(steps[0] ?? {}) };
        const frame = document.createElement('div');
        if (phase === 'claim') frame.setHTMLUnsafe(serverHtml[0] ?? '');
        else frame.append(document.createElement(tag));
        const host = frame.firstElementChild as HTMLElement;
        Object.assign(host, props());
        const serverRoot = host.shadowRoot;
        const serverNodes = serverRoot ? nodes(serverRoot) : [];
        const mutations: string[] = [];
        const observer = new MutationObserver((records) => {
          mutations.push(...records.map((record) => record.type));
        });
        if (serverRoot)
          observer.observe(serverRoot, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
          });
        customElements.define(tag, api.Element);
        document.body.append(frame);
        await tick();
        mutations.push(...observer.takeRecords().map((record) => record.type));
        observer.disconnect();
        const root = host.shadowRoot;
        if (!root) throw new Error('The upgraded element has no shadow root');
        const claimedNodes = nodes(root);
        const sameNodes =
          phase === 'claim' &&
          serverNodes.length > 0 &&
          root === serverRoot &&
          serverNodes.length === claimedNodes.length &&
          serverNodes.every((node, index) => node === claimedNodes[index]);
        // The mount door: the initial output, then one update per further step.
        const live = [view(root)];
        const liveTraces = [trace.splice(0)];
        for (const step of steps.slice(1)) {
          current = { ...current, ...step };
          Object.assign(host, props());
          await tick();
          live.push(view(root));
          liveTraces.push(trace.splice(0));
        }
        frame.remove();
        return { ssr, serverHtml, ssrTraces, live, liveTraces, sameNodes, mutations };
      },
      { phase, steps: input.steps, withLog: input.log === true, tag: TAG },
    );
    expect(errors, `${phase}: page errors`).toEqual([]);
    return result;
  } finally {
    await page.close();
  }
}

/** Both doors of one source: fresh SSR of every branch, then the mounted DOM of the same states. */
async function rendersEveryStep(scenario: Scenario, code: string, phase: Phase): Promise<Run> {
  const result = await drive(code, { steps: scenario.steps, log: scenario.log }, phase);
  expect(
    result.ssr,
    `${phase}: fresh SSR of every branch\n${result.serverHtml.join('\n')}`,
  ).toEqual(scenario.views);
  expect(result.live, `${phase}: initial output and updates`).toEqual(scenario.views);
  return result;
}

function expectTraces(scenario: Scenario, result: Run, phase: Phase): void {
  if (scenario.traces === undefined) return;
  expect(result.ssrTraces, `${phase}: SSR evaluation count and order`).toEqual(scenario.traces);
  expect(
    result.liveTraces,
    `${phase}: initial render and update evaluation count and order`,
  ).toEqual(scenario.traces);
}

/** The sibling's zero-write claim, at one state: server nodes kept, nothing written. */
async function claimsCleanly(scenario: Scenario, code: string, state: Step): Promise<void> {
  const at = `${scenario.name} at ${JSON.stringify(state)}`;
  const result = await drive(code, { steps: [state], log: scenario.log }, 'claim');
  expect(result.sameNodes, `${at}: claim retains every server element, text and marker`).toBe(true);
  expect(result.mutations, `${at}: the claim after SSR must write nothing`).toEqual([]);
  expect(result.live[0], `${at}: the claimed output`).toEqual(result.ssr[0]);
}

/** The distinct states of a scenario, in first-seen order: every branch gets its claim. */
function states(scenario: Scenario): readonly Step[] {
  const seen = new Set<string>();
  const distinct: Step[] = [];
  for (const step of scenario.steps) {
    const key = JSON.stringify(step);
    if (seen.has(key)) continue;
    seen.add(key);
    distinct.push(step);
  }
  return distinct;
}

/** Compile (inside the test), bundle, and prove the SSR and mount doors of each source. */
async function provesClient(scenarios: readonly Scenario[]): Promise<void> {
  for (const { scenario, island } of compileEach(scenarios)) {
    await rendersEveryStep(scenario, await bundle(island), 'mount');
  }
}

/** `a` true, then false, then true again: a flip and a flip back. */
const FLIP: readonly Step[] = [{ a: true }, { a: false }, { a: true }];
const FLIP_FROM_FALSE: readonly Step[] = [{ a: false }, { a: true }, { a: false }];
/** The four (a, b) states of the nested rows, ending where they began. */
const NESTED: readonly Step[] = [
  { a: true, b: false },
  { a: false, b: true },
  { a: false, b: false },
  { a: true, b: false },
];
const LABEL: readonly Step[] = [{ label: 'x' }, { label: 'y' }, { label: 'x' }];

/**
 * The brief's probe, declared in the component body rather than at module
 * level: the public entry compiles without the Vite transform preamble, and the
 * sibling harness exposes only `Element` and `ssrHost`, so the trace array
 * cannot be module state. It travels as the `log` prop instead.
 */
const PROBE = `function probe(value: string) {
    props.log.push(value);
    return value;
  }
  `;

const S1: Scenario = {
  name: 'S1 (row 1, root)',
  body: 'return props.a ? <b>x</b> : <i>y</i>;',
  steps: FLIP,
  views: ['<b>x</b>', '<i>y</i>', '<b>x</b>'],
};

const S2: Scenario = {
  name: 'S2 (row 2, root)',
  body: 'return props.a ? <b>x</b> : null;',
  steps: FLIP,
  views: ['<b>x</b>', '', '<b>x</b>'],
};

const S3_ZERO: Scenario = {
  name: 'S3 zero (row 4, root)',
  body: 'return props.a ? <b>x</b> : 0;',
  steps: FLIP,
  views: ['<b>x</b>', '0', '<b>x</b>'],
};

const S3_TRUE: Scenario = {
  name: 'S3 true (row 5, root)',
  body: 'return props.a ? <b>x</b> : true;',
  steps: FLIP_FROM_FALSE,
  views: ['true', '<b>x</b>', 'true'],
};

const S4: Scenario = {
  name: 'S4 (row 8, root)',
  body: 'return props.a ? <b>x</b> : (props.b ? <i>n</i> : 0);',
  steps: NESTED,
  views: ['<b>x</b>', '<i>n</i>', '0', '<b>x</b>'],
};

const S5: Scenario = {
  name: 'S5 (row 8, slot)',
  body: 'return <p>{props.a ? <b>x</b> : (props.b ? <i>n</i> : 0)}</p>;',
  steps: NESTED,
  views: ['<p><b>x</b></p>', '<p><i>n</i></p>', '<p>0</p>', '<p><b>x</b></p>'],
};

const S6: Scenario = {
  name: 'S6 (row 14, root)',
  body: 'return props.a ? <b>x</b> : (props.b && <i>y</i>);',
  steps: NESTED,
  views: ['<b>x</b>', '<i>y</i>', '', '<b>x</b>'],
};

const S7: Scenario = {
  name: 'S7 (row 14, slot)',
  body: 'return <p>{props.a ? <b>x</b> : (props.b && <i>y</i>)}</p>;',
  steps: NESTED,
  views: ['<p><b>x</b></p>', '<p><i>y</i></p>', '<p></p>', '<p><b>x</b></p>'],
};

const S8: Scenario = {
  name: 'S8 (row 12, root)',
  body: 'return props.label === "x" && <span>x</span>;',
  steps: LABEL,
  views: ['<span>x</span>', '', '<span>x</span>'],
};

const S9_TRACES: readonly (readonly string[])[] = [
  ['x', 't'],
  ['y', 'f'],
  ['x', 't'],
];

const S9_RETURNED: Scenario = {
  name: 'S9 returned conditional',
  body: `${PROBE}return probe(props.label) === "x" ? <b>{probe("t")}</b> : <i>{probe("f")}</i>;`,
  log: true,
  steps: LABEL,
  views: ['<b>t</b>', '<i>f</i>', '<b>t</b>'],
  traces: S9_TRACES,
};

const S9_GUARD: Scenario = {
  name: 'S9 guard form',
  body: `${PROBE}if (probe(props.label) === "x") return <b>{probe("t")}</b>;
  return <i>{probe("f")}</i>;`,
  log: true,
  steps: LABEL,
  views: ['<b>t</b>', '<i>f</i>', '<b>t</b>'],
  traces: S9_TRACES,
};

describe('Alpha19 unified return/slot conditional arms: SSR, mount, zero-write claim and updates', () => {
  test(
    'S1 (row 1, root): both branches SSR and mount to their own element; a flip swaps it and a flip back returns',
    () => provesClient([S1]),
    120_000,
  );

  test(
    'S2 (row 2, root): truthy renders the element and falsy renders nothing, on both sides of each flip',
    () => provesClient([S2]),
    120_000,
  );

  test(
    'S3 (rows 4 and 5, root): a zero or a true arm SSRs and mounts as its own text',
    () => provesClient([S3_ZERO, S3_TRUE]),
    120_000,
  );

  test(
    'S4 (row 8, root): the nested conditional returns the element, the inner element or the text 0',
    () => provesClient([S4]),
    120_000,
  );

  test(
    'S5 (row 8, slot): the nested conditional renders the element, the inner element or the text 0 inside <p>',
    () => provesClient([S5]),
    120_000,
  );

  test(
    'S6 (row 14, root): the && arm returns the inner element, or nothing when a and b are both false',
    () => provesClient([S6]),
    120_000,
  );

  test(
    'S7 (row 14, slot): the && arm renders the inner element, or nothing inside <p> when a and b are both false',
    () => provesClient([S7]),
    120_000,
  );

  test(
    'S8 (row 12, root): the returned && renders the element or nothing',
    () => provesClient([S8]),
    120_000,
  );

  test('S9 (evaluation count and order): the condition probe runs exactly once per render, only the taken arm runs, and the returned conditional traces like the guard form', async () => {
    const measured = new Map<string, Run>();
    for (const { scenario, island } of compileEach([S9_RETURNED, S9_GUARD])) {
      const code = await bundle(island);
      for (const phase of PHASES) {
        const result = await rendersEveryStep(scenario, code, phase);
        expectTraces(scenario, result, phase);
        measured.set(`${scenario.name} ${phase}`, result);
      }
    }
    for (const phase of PHASES) {
      const returned = measured.get(`${S9_RETURNED.name} ${phase}`);
      const guard = measured.get(`${S9_GUARD.name} ${phase}`);
      expect(
        returned?.ssrTraces,
        `${phase}: SSR of the returned conditional traces like the guard form`,
      ).toEqual(guard?.ssrTraces);
      expect(
        returned?.liveTraces,
        `${phase}: mount and updates of the returned conditional trace like the guard form`,
      ).toEqual(guard?.liveTraces);
    }
  }, 240_000);

  test('S10 (zero-mutation claim): rows 1, 2 and 12 at the root and rows 8 and 14 in both positions claim every state without a write', async () => {
    for (const { scenario, island } of compileEach([S1, S2, S8, S4, S5, S6, S7])) {
      const code = await bundle(island);
      for (const state of states(scenario)) {
        await claimsCleanly(scenario, code, state);
      }
    }
  }, 240_000);
});
