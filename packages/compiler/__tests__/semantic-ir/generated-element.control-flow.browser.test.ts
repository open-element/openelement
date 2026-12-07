import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { build } from 'vite';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { GENERATED_ELEMENT_SHELL_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { LEAF_RUNTIME_ENTRY } from './testlib/generated-claim-bundle.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

type View = [tag: string, text: string];
interface Scenario {
  name: string;
  body: string;
  labels: string[];
  views: View[];
  /** Fresh SSR runs setup again; an existing instance retains its setup snapshot. */
  liveViews?: View[];
  traces?: string[][];
}

const SCENARIOS: Scenario[] = [
  {
    name: 'switchreturn selects its case or the continuation fallback',
    body: 'switch(props.label){case "x":return <span>x</span>}return <button>{props.label}</button>',
    labels: ['x', 'other', 'next', 'x'],
    views: [
      ['span', 'x'],
      ['button', 'other'],
      ['button', 'next'],
      ['span', 'x'],
    ],
  },
  {
    name: 'helper formats returned JSX',
    body: 'function format(value:string){return value.toUpperCase()} return <button>{format(props.label)}</button>',
    labels: ['alpha', 'beta', ''],
    views: [
      ['button', 'ALPHA'],
      ['button', 'BETA'],
      ['button', ''],
    ],
  },
  {
    name: 'switch selects a terminal default without a trailing return',
    body: 'switch(props.label){case "x":return <span>x</span>;default:return <button>{props.label}</button>}',
    labels: ['other', 'x', '', 'other'],
    views: [
      ['button', 'other'],
      ['span', 'x'],
      ['button', ''],
      ['button', 'other'],
    ],
  },
  {
    name: 'a helper declaration after the return is hoisted',
    body: 'return <button>{format(props.label)}</button>; function format(value:string){return value.toUpperCase()}',
    labels: ['alpha', 'beta', ''],
    views: [
      ['button', 'ALPHA'],
      ['button', 'BETA'],
      ['button', ''],
    ],
  },
  {
    name: 'setup calls a later helper once and retains the resulting snapshot on updates',
    body: 'const snapshot = format(props.label); function format(value:string){return value.toUpperCase()} return <button>{snapshot}:{props.label}</button>',
    labels: ['alpha', 'beta', ''],
    views: [
      ['button', 'ALPHA:alpha'],
      ['button', 'BETA:beta'],
      ['button', ':'],
    ],
    liveViews: [
      ['button', 'ALPHA:alpha'],
      ['button', 'ALPHA:beta'],
      ['button', 'ALPHA:'],
    ],
  },
  {
    name: 'a helper closure retains its captured setup local while its argument updates',
    body: 'const prefix = props.label; function format(value:string){return prefix + ":" + value.toUpperCase()} return <button>{format(props.label)}</button>',
    labels: ['alpha', 'beta', ''],
    views: [
      ['button', 'alpha:ALPHA'],
      ['button', 'beta:BETA'],
      ['button', ':'],
    ],
    liveViews: [
      ['button', 'alpha:ALPHA'],
      ['button', 'alpha:BETA'],
      ['button', 'alpha:'],
    ],
  },
  {
    name: 'a recursive helper reaches its base case and remains callable after updates',
    body: 'function suffix(value:string):string{return value.length === 0 ? "!" : value.charAt(0) + suffix(value.slice(1))} return <button>{suffix(props.label)}</button>',
    labels: ['ab', '', 'z'],
    views: [
      ['button', 'ab!'],
      ['button', '!'],
      ['button', 'z!'],
    ],
  },
  {
    name: 'grouped empty cases fall through to the shared return',
    body: 'switch(props.label){case "x":case "alias":return <span>group</span>;default:return <button>{props.label}</button>}',
    labels: ['alias', 'x', 'other', 'alias'],
    views: [
      ['span', 'group'],
      ['span', 'group'],
      ['button', 'other'],
      ['span', 'group'],
    ],
  },
  {
    name: 'a default in the middle does not hide a later matching case',
    body: 'switch(props.label){case "x":return <span>x</span>;default:return <button>{props.label}</button>;case "y":return <strong>y</strong>}',
    labels: ['y', 'missing', 'x', 'y'],
    views: [
      ['strong', 'y'],
      ['button', 'missing'],
      ['span', 'x'],
      ['strong', 'y'],
    ],
  },
  {
    name: 'case matching is strict rather than coercing a numeric label',
    body: 'switch(props.label){case 1:return <span>number</span>;case "1":return <button>string</button>;default:return <p>{props.label}</p>}',
    labels: ['1', 'other', '', '1'],
    views: [
      ['button', 'string'],
      ['p', 'other'],
      ['p', ''],
      ['button', 'string'],
    ],
  },
  {
    name: 'break exits the switch to the continuation rather than the next case',
    body: 'switch(props.label){case "skip":break;case "x":return <span>x</span>;default:break;}return <button>{props.label}</button>',
    labels: ['skip', 'x', 'other', 'skip'],
    views: [
      ['button', 'skip'],
      ['span', 'x'],
      ['button', 'other'],
      ['button', 'skip'],
    ],
  },
  {
    name: 'each evaluation reads the discriminant once and case labels in lazy authored order',
    body: 'switch(props.label + props.probe.discriminant){case props.probe.first:return <span>x</span>;default:return <button>{props.label}</button>;case props.probe.second:return <strong>y</strong>}',
    labels: ['y', 'x', 'missing', 'y'],
    views: [
      ['strong', 'y'],
      ['span', 'x'],
      ['button', 'missing'],
      ['strong', 'y'],
    ],
    traces: [
      ['read', 'case:x', 'case:y'],
      ['read', 'case:x'],
      ['read', 'case:x', 'case:y'],
      ['read', 'case:x', 'case:y'],
    ],
  },
];

const TAG = 'oe-control-flow';
let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(() => browser?.close());

async function bundleScenario(scenario: Scenario): Promise<string> {
  const withProbe = scenario.traces !== undefined;
  const source = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  tag: '${TAG}', root: 'shadow', hydrate: 'load',
  properties: { label: { default: '' }${withProbe ? ', probe: { attribute: false, default: {} }' : ''} },
});
export default function ControlFlow(props: {
  label: string;
  ${withProbe ? 'probe: { discriminant: string; first: string; second: string };' : ''}
}) { ${scenario.body} }
`;
  // Compile inside each test, not a shared hook: every missing authored form
  // must fail independently, rather than becoming a skipped browser test.
  const compiled = compileGeneratedElementIfAdmitted(source, '/proj/control-flow.tsx', {
    site: { tag: TAG, root: 'shadow' },
  });
  expect(compiled?.ssrHostExport).toEqual(expect.any(String));
  const dir = mkdtempSync(join(tmpdir(), 'oe-control-flow-'));
  try {
    writeFileSync(join(dir, 'island.js'), compiled!.code);
    const entry = join(dir, 'entry.js');
    writeFileSync(
      entry,
      `export { default as Element, ${compiled!.ssrHostExport} as ssrHost } from './island.js';`,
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
        lib: { entry, formats: ['iife'], name: '__oeControlFlow', fileName: () => 'mod.js' },
      },
    });
    const built = Array.isArray(result) ? result[0]! : result;
    if (!('output' in built)) throw new Error('Control-flow build unexpectedly started a watcher');
    const chunk = built.output.find((item) => item.type === 'chunk');
    if (chunk?.type !== 'chunk') throw new Error('Control-flow bundle produced no JavaScript');
    return chunk.code;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

interface ControlFlowWindow extends Window {
  __oeControlFlow: {
    Element: CustomElementConstructor;
    ssrHost(props: object): string;
  };
}

// LOCAL generated-artifact proof in real Chromium, not packed acceptance.
// No runtime shim: the generated module imports the production runtime entry.
describe('Alpha19 authored control flow: SSR, mount, zero-write claim and updates', () => {
  test.each(SCENARIOS)(
    '$name',
    async (scenario) => {
      const bundle = await bundleScenario(scenario);
      for (const phase of ['mount', 'claim'] as const) {
        const page = await browser.newPage();
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        try {
          await page.addScriptTag({ content: bundle });
          const result = await page.evaluate(
            async ({ phase, labels, withProbe, tag }) => {
              const api = (window as unknown as ControlFlowWindow).__oeControlFlow;
              const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
              const trace: string[] = [];
              // Real getters record evaluation without unsupported setup statements
              // or changing the value when a read happens more than once.
              const probe = {
                get discriminant() {
                  trace.push('read');
                  return '';
                },
                get first() {
                  trace.push('case:x');
                  return 'x';
                },
                get second() {
                  trace.push('case:y');
                  return 'y';
                },
              };
              // Keep seed serialization from reading the switch-only probe getters.
              const props = (label: string) =>
                withProbe
                  ? Object.defineProperty({ label }, 'probe', {
                      enumerable: true,
                      get: () => probe,
                    })
                  : { label };
              const view = (root: ShadowRoot): View[] =>
                [...root.children].map((node) => [node.localName, node.textContent ?? '']);
              const nodes = (root: ShadowRoot): Node[] => {
                const found: Node[] = [];
                const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
                for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
                  found.push(node);
                }
                return found;
              };
              const ssr: View[][] = [];
              const ssrTraces: string[][] = [];
              const html = labels.map((label) => {
                const output = api.ssrHost(props(label));
                ssrTraces.push(trace.splice(0));
                const frame = document.createElement('div');
                frame.setHTMLUnsafe(output);
                const root = frame.firstElementChild?.shadowRoot;
                if (!root) throw new Error('SSR did not produce a declarative shadow root');
                ssr.push(view(root));
                return output;
              });
              const frame = document.createElement('div');
              if (phase === 'claim') frame.setHTMLUnsafe(html[0]!);
              else frame.append(document.createElement(tag));
              const host = frame.firstElementChild as HTMLElement & { label: string };
              Object.assign(host, props(labels[0]!));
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
              const root = host.shadowRoot!;
              const claimedNodes = nodes(root);
              const sameNodes =
                phase === 'claim' &&
                serverNodes.length > 0 &&
                root === serverRoot &&
                serverNodes.length === claimedNodes.length &&
                serverNodes.every((node, index) => node === claimedNodes[index]);
              const live = [view(root)];
              const liveTraces = [trace.splice(0)];
              for (const label of labels.slice(1)) {
                host.label = label;
                await tick();
                live.push(view(root));
                liveTraces.push(trace.splice(0));
              }
              frame.remove();
              return { ssr, ssrTraces, live, liveTraces, sameNodes, mutations };
            },
            { phase, labels: scenario.labels, withProbe: scenario.traces !== undefined, tag: TAG },
          );
          expect(errors, phase).toEqual([]);
          expect(result.ssr, `${phase}: fresh SSR`).toEqual(scenario.views.map((view) => [view]));
          expect(result.live, `${phase}: initial output and updates`).toEqual(
            (scenario.liveViews ?? scenario.views).map((view) => [view]),
          );
          if (phase === 'claim') {
            expect(result.sameNodes, 'claim retains every server element, text and marker').toBe(
              true,
            );
            expect(result.mutations, 'claim must not write matching server DOM').toEqual([]);
          }
          const traces = scenario.traces ?? scenario.labels.map(() => []);
          expect(result.ssrTraces, 'SSR evaluation order').toEqual(traces);
          expect(result.liveTraces, `${phase}/update evaluation order`).toEqual(traces);
        } finally {
          await page.close();
        }
      }
    },
    60_000,
  );
});
