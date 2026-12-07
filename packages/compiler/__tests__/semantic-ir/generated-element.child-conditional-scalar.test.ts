/**
 * Alpha19 close-out, §2.1 row `boolreq` — a conditional expression in JSX CHILD
 * position whose result is a SCALAR.
 *
 * Authoritative requirement (task list §2.1, `boolreq`):
 *
 *   "Directly writing `{props.label ? "yes" : "no"}` reports OEC9042, while
 *    assigning it to a local `text` builds. `semantic-core/function-frontend-nodes.ts:275`
 *    sends the ternary into the JSX branch first. Let scalar results reuse the
 *    dynamic-text path, and let structural branches reuse the existing node
 *    model. Cover `0`, empty string, `null`, boolean, mixed content,
 *    short-circuit evaluation count and updates, and keep plain local snapshot
 *    semantics."
 *
 * The same section requires that every rejection point accurately to the user's
 * source.
 *
 * Every assertion below is OBSERVABLE: admission (an empty diagnostic list) or
 * refusal (which OEC code, and where it points), plus the rendered SSR output,
 * the mounted/claimed DOM, the update sequence and the exact evaluation trace.
 * Nothing here reads the function model or the emitted text.
 *
 * The runtime half is a LOCAL generated-artifact proof in real Chromium (no
 * runtime shim — the generated module imports the production runtime entry),
 * matching `generated-element.control-flow.browser.test.ts`.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { build } from 'vite';
import ts from 'typescript';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import {
  GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  GENERATED_ELEMENT_SHELL_SPECIFIER,
} from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { LEAF_RUNTIME_ENTRY } from './testlib/generated-claim-bundle.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

const TAG = 'oe-child-conditional-scalar';
const FILE = '/proj/src/child-conditional-scalar.tsx';

/** One root child of the shadow tree: its tag, its text and its descendant tags. */
interface View {
  tag: string;
  text: string;
  elements: string[];
}

interface Scenario {
  name: string;
  /** The component body; `props.label` (and `props.probe`) are the only inputs. */
  body: string;
  /** Authored props type for `probe`; omitted means the island has no probe. */
  probe?: string;
  labels: string[];
  /** Fresh SSR runs setup again for every label. */
  views: View[];
  /** An existing instance retains its setup snapshot; defaults to `views`. */
  liveViews?: View[];
  /** Exact evaluation trace per render; defaults to no reads at all. */
  traces?: string[][];
}

const PROBE_TYPE = '{ other: string; on: boolean; off: boolean }';

function islandSource(body: string, probe?: string): string {
  return `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  tag: '${TAG}', root: 'shadow', hydrate: 'load',
  properties: { label: { default: '' }${probe === undefined ? '' : ', probe: { attribute: false, default: {} }'} },
});
export default function Cond(props: { label: string; ${probe === undefined ? '' : `probe: ${probe};`} }) { ${body} }
`;
}

/** The function frontend's own admission verdict, as readable strings. */
function frontendDiagnostics(source: string): string[] {
  const result = compileFunctionModule(source, FILE, {
    importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  });
  return result.diagnostics.map(
    (diagnostic) =>
      `${diagnostic.code} ${diagnostic.line}:${diagnostic.character} ${diagnostic.message}`,
  );
}

/**
 * Compile one scenario's authored source through BOTH gates, so the admission
 * assertion and the runtime proof can never drift apart: the function frontend
 * must report nothing, and the generated-element lane must emit a host producer.
 * The emitted module is then bundled with the production runtime entries.
 */
async function bundleScenario(scenario: Scenario): Promise<string> {
  const source = islandSource(scenario.body, scenario.probe);
  expect(frontendDiagnostics(source), 'function frontend admission').toEqual([]);
  const compiled = compileGeneratedElementIfAdmitted(source, FILE, {
    site: { tag: TAG, root: 'shadow' },
  });
  expect(compiled?.ssrHostExport).toEqual(expect.any(String));
  const dir = mkdtempSync(join(tmpdir(), 'oe-child-conditional-'));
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
        lib: { entry, formats: ['iife'], name: '__oeCondScalar', fileName: () => 'mod.js' },
      },
    });
    const built = Array.isArray(result) ? result[0]! : result;
    if (!('output' in built))
      throw new Error('child-conditional build unexpectedly started a watcher');
    const chunk = built.output.find((item) => item.type === 'chunk');
    if (chunk?.type !== 'chunk') throw new Error('child-conditional bundle produced no JavaScript');
    return chunk.code;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

interface CondScalarWindow extends Window {
  __oeCondScalar: {
    Element: CustomElementConstructor;
    ssrHost(props: object): string;
  };
}

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(() => browser?.close());

/**
 * Drive one scenario through SSR, mount and claim, in real Chromium.
 *
 * `trace` records every getter read on the probe object, so an untaken side
 * that is evaluated even once is visible in the returned traces.
 */
async function runScenario(
  code: string,
  scenario: Scenario,
  phase: 'mount' | 'claim',
): Promise<void> {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.addScriptTag({ content: code });
    const result = await page.evaluate(
      async ({ phase, labels, withProbe, tag }) => {
        const api = (window as unknown as CondScalarWindow).__oeCondScalar;
        const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
        const trace: string[] = [];
        // Real getters record EVERY read, so a double read or an untaken-arm read
        // is observable in the returned traces.
        const probe = {
          get other() {
            trace.push('other');
            return 'no';
          },
          get on() {
            trace.push('on');
            return true;
          },
          get off() {
            trace.push('off');
            return false;
          },
        };
        // Keep seed serialization from reading the probe's own getters.
        const props = (label: string) =>
          withProbe
            ? Object.defineProperty({ label }, 'probe', { enumerable: true, get: () => probe })
            : { label };
        const view = (root: ShadowRoot) =>
          [...root.children].map((node) => ({
            tag: node.localName,
            text: node.textContent ?? '',
            elements: [...node.querySelectorAll('*')].map((element) => element.localName),
          }));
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
      {
        phase,
        labels: scenario.labels,
        withProbe: scenario.probe !== undefined,
        tag: TAG,
      },
    );
    expect(errors, phase).toEqual([]);
    expect(result.ssr, `${phase}: fresh SSR`).toEqual(scenario.views.map((view) => [view]));
    expect(result.live, `${phase}: initial output and updates`).toEqual(
      (scenario.liveViews ?? scenario.views).map((view) => [view]),
    );
    if (phase === 'claim') {
      expect(result.sameNodes, 'claim retains every server element, text and marker').toBe(true);
      expect(result.mutations, 'claim must not write matching server DOM').toEqual([]);
    }
    const traces = scenario.traces ?? scenario.labels.map(() => []);
    expect(result.ssrTraces, 'SSR evaluation order').toEqual(traces);
    expect(result.liveTraces, `${phase}/update evaluation order`).toEqual(traces);
  } finally {
    await page.close();
  }
}

async function prove(scenario: Scenario): Promise<void> {
  // Compile inside each test, not a shared hook: every missing authored form
  // must fail independently rather than becoming a skipped browser test.
  const code = await bundleScenario(scenario);
  for (const phase of ['mount', 'claim'] as const) await runScenario(code, scenario, phase);
}

const button = (text: string, elements: string[] = []): View => ({
  tag: 'button',
  text,
  elements,
});

describe('Alpha19 boolreq — a scalar-valued conditional in JSX child position', () => {
  test('a child conditional with two string arms is admitted and renders the selected text', async () => {
    await prove({
      name: 'two string arms',
      body: 'return <button>[{props.label ? "yes" : "no"}]</button>',
      labels: ['on', '', 'on'],
      views: [button('[yes]'), button('[no]'), button('[yes]')],
    });
  }, 120_000);

  test('a child conditional with a null arm is admitted and renders nothing on the null arm', async () => {
    await prove({
      name: 'null arm',
      body: 'return <button>[{props.label ? "yes" : null}]</button>',
      labels: ['on', '', 'on'],
      views: [button('[yes]'), button('[]'), button('[yes]')],
    });
  }, 120_000);

  test('a child conditional with boolean arms is admitted and renders the boolean text', async () => {
    // Ruling 2: a boolean scalar renders as the string `'true'` / `'false'`,
    // consistent with the leaf runtime (`undefined → ''`, `0 → '0'`,
    // `false → 'false'`), NOT as nothing.
    await prove({
      name: 'boolean arms',
      body: 'return <button>[{props.label ? true : false}]</button>',
      labels: ['on', ''],
      views: [button('[true]'), button('[false]')],
    });
  }, 120_000);

  test('a child conditional renders 0 as "0" and an empty-string arm as nothing', async () => {
    await prove({
      name: 'zero and empty-string arms',
      body: 'return <button>[{props.label ? 0 : ""}]</button>',
      labels: ['on', ''],
      views: [button('[0]'), button('[]')],
    });
  }, 120_000);

  test('mixed content: a scalar arm and a JSX arm each render through their own path', async () => {
    await prove({
      name: 'scalar arm against a structural arm',
      body: 'return <button>[{props.label ? "yes" : <b>no</b>}]</button>',
      labels: ['on', '', 'on'],
      views: [button('[yes]'), button('[no]', ['b']), button('[yes]')],
    });
  }, 120_000);

  test('the untaken side of a child conditional is never evaluated', async () => {
    await prove({
      name: 'short-circuit evaluation count',
      // `props.label` is a plain property (no trace); the untaken arm is a real
      // getter, so the exact count of its reads is the assertion.
      body: 'return <button>[{props.label ? "yes" : props.probe.other}]</button>',
      probe: PROBE_TYPE,
      labels: ['on', '', 'on', ''],
      views: [button('[yes]'), button('[no]'), button('[yes]'), button('[no]')],
      // Zero reads of the untaken arm, exactly one read of the taken arm.
      traces: [[], ['other'], [], ['other']],
    });
  }, 120_000);

  test('a child conditional updates its rendered text when props change', async () => {
    await prove({
      name: 'update behaviour',
      body: 'return <button>[{props.label ? props.label : ""}]</button>',
      labels: ['alpha', '', 'beta'],
      views: [button('[alpha]'), button('[]'), button('[beta]')],
    });
  }, 120_000);

  test('a local assigned the same conditional keeps its setup snapshot on update', async () => {
    await prove({
      name: 'plain local snapshot semantics',
      body: 'const text = props.label ? "yes" : "no"; return <button>[{text}]:{props.label}</button>',
      labels: ['on', '', 'on'],
      // Fresh SSR re-runs setup, so the local follows each label.
      views: [button('[yes]:on'), button('[no]:'), button('[yes]:on')],
      // A live instance keeps the setup snapshot while props.label updates.
      liveViews: [button('[yes]:on'), button('[yes]:'), button('[yes]:on')],
    });
  }, 120_000);

  test('a boolean scalar result in a child slot renders the boolean text', async () => {
    // Admitted TODAY through the dynamic-text path, so this isolates the runtime
    // half of the boolean requirement from the frontend admission half. Ruling 2
    // pins the rendered text to `'true'` / `'false'`, matching the leaf runtime.
    await prove({
      name: 'boolean scalar result',
      body: 'return <button>[{props.label ? props.probe.on : props.probe.off}]</button>',
      probe: PROBE_TYPE,
      labels: ['on', ''],
      views: [button('[true]'), button('[false]')],
      traces: [['on'], ['off']],
    });
  }, 120_000);

  test('a refusal points at the authored arm in the user source', () => {
    // A `this` read is refused by module analysis regardless of which slot
    // grammar the arm would otherwise take, so the arm stays refused before and
    // after any scalar-admission change: the diagnostic must name the authored
    // `this` keyword, not the module, the component or a generated position.
    const source = islandSource('return <button>[{props.label ? this.value : null}]</button>');
    const parsed = ts.createSourceFile(
      FILE,
      source,
      ts.ScriptTarget.ES2022,
      true,
      ts.ScriptKind.TSX,
    );
    let target: ts.Node | undefined;
    const visit = (node: ts.Node): void => {
      if (target === undefined && node.kind === ts.SyntaxKind.ThisKeyword) target = node;
      ts.forEachChild(node, visit);
    };
    visit(parsed);
    expect(target, 'the fixture must contain a `this` keyword').toBeDefined();
    const position = parsed.getLineAndCharacterOfPosition(target!.getStart(parsed));

    const result = compileFunctionModule(source, FILE, {
      importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
    });
    expect(result.diagnostics).toHaveLength(1);
    const [diagnostic] = result.diagnostics;
    expect(diagnostic!.code).toBe('OEC9043');
    expect(diagnostic!.file).toBe(FILE);
    expect(diagnostic!.start).toBe(target!.getStart(parsed));
    expect(diagnostic!.end).toBe(target!.getEnd());
    expect(diagnostic!.line).toBe(position.line + 1);
    expect(diagnostic!.character).toBe(position.character + 1);
  });
});
