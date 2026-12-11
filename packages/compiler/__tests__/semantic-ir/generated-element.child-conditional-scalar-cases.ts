/** JSX child ternaries cover scalar coercion, mixed branches, lazy reads and live updates.
 * Plain locals keep their setup snapshot, and refusals point to the authored arm.
 */

import { describe, expect, test } from 'vitest';
import ts from 'typescript';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { GENERATED_ELEMENT_IMPORT_CLASSIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import {
  bundleTestIsland,
  type useGeneratedElementBrowser,
} from './testlib/generated-element-browser.ts';
import {
  proveLabelScenario,
  type LabelScenario,
  type Probe,
  type View,
} from './testlib/generated-element-label-scenario.ts';

const TAG = 'oe-child-conditional-scalar';
const FILE = '/proj/src/child-conditional-scalar.tsx';

interface ScalarScenario extends LabelScenario {
  body: string;
  probe?: string;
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
function bundleScenario(scenario: ScalarScenario): Promise<string> {
  const source = islandSource(scenario.body, scenario.probe);
  expect(frontendDiagnostics(source), 'function frontend admission').toEqual([]);
  const compiled = compileGeneratedElementIfAdmitted(source, FILE, {
    site: { tag: TAG, root: 'shadow' },
  });
  if (compiled === null) throw new Error(`the lane did not own ${FILE}`);
  expect(compiled.ssrHostExport, 'the island must emit an SSR host producer').toEqual(
    expect.any(String),
  );
  return bundleTestIsland(compiled);
}

const PROBES: readonly Probe[] = [
  ['other', 'no', 'other'],
  ['on', true, 'on'],
  ['off', false, 'off'],
];
const button = (text: string, elements: string[] = []): View => ['button', text, elements];

export function describeChildConditionalScalars(
  withIslandPage: ReturnType<typeof useGeneratedElementBrowser>,
): void {
  async function prove(scenario: ScalarScenario): Promise<void> {
    // A refusal fails its own authored scenario.
    const code = await bundleScenario(scenario);
    await proveLabelScenario(
      withIslandPage,
      code,
      TAG,
      scenario,
      scenario.probe === undefined ? undefined : PROBES,
      true,
    );
  }

  describe('Alpha19 boolreq — a scalar-valued conditional in JSX child position', () => {
    test('a child conditional with two string arms is admitted and renders the selected text', async () => {
      await prove({
        body: 'return <button>[{props.label ? "yes" : "no"}]</button>',
        labels: ['on', '', 'on'],
        views: [button('[yes]'), button('[no]'), button('[yes]')],
      });
    }, 120_000);

    test('a child conditional with a null arm is admitted and renders nothing on the null arm', async () => {
      await prove({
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
        body: 'return <button>[{props.label ? true : false}]</button>',
        labels: ['on', ''],
        views: [button('[true]'), button('[false]')],
      });
    }, 120_000);

    test('a child conditional renders 0 as "0" and an empty-string arm as nothing', async () => {
      await prove({
        body: 'return <button>[{props.label ? 0 : ""}]</button>',
        labels: ['on', ''],
        views: [button('[0]'), button('[]')],
      });
    }, 120_000);

    test('mixed content: a scalar arm and a JSX arm each render through their own path', async () => {
      await prove({
        body: 'return <button>[{props.label ? "yes" : <b>no</b>}]</button>',
        labels: ['on', '', 'on'],
        views: [button('[yes]'), button('[no]', ['b']), button('[yes]')],
      });
    }, 120_000);

    test('the untaken side of a child conditional is never evaluated', async () => {
      await prove({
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
        body: 'return <button>[{props.label ? props.label : ""}]</button>',
        labels: ['alpha', '', 'beta'],
        views: [button('[alpha]'), button('[]'), button('[beta]')],
      });
    }, 120_000);

    test('a local assigned the same conditional keeps its setup snapshot on update', async () => {
      await prove({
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
}
