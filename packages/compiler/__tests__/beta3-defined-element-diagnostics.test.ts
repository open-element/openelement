import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright';
import { build } from 'vite';
import { expect, test } from 'vitest';
import { element } from '../src/vite.ts';
import {
  DEFINED_ELEMENT_DIAGNOSTIC,
  definedElementSite,
  normalizeDefinedElement,
} from '../src/internal/compiler/defined-element.ts';
import { CompiledElementError } from '../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import { compileGeneratedElementIfAdmitted } from '../src/internal/compiler/semantic-ir/generated-element/compile.ts';

type Outcome =
  | { kind: 'compiled'; tag: string }
  | { kind: 'diagnostic'; code: string; message: string }
  | { kind: 'null' };

function attempt(source: string, id = 'app/components/widget.tsx'): Outcome {
  try {
    const definition = normalizeDefinedElement(source, id);
    return definition === null ? { kind: 'null' } : { kind: 'compiled', tag: definition.tag };
  } catch (error) {
    const diagnostic = error instanceof CompiledElementError ? error.diagnostics[0] : undefined;
    if (diagnostic !== undefined) {
      return { kind: 'diagnostic', code: diagnostic.code, message: diagnostic.message };
    }
    return { kind: 'diagnostic', code: 'NON_COMPILER_ERROR', message: String(error) };
  }
}

const base = (options: string, extra = '') => `
import { defineElement } from '@openelement/element';
${extra}
function Widget() { return <p>hi</p>; }
export default defineElement(Widget, ${options});
`;

test('styles-adjacent option shapes use STYLES_UNSUPPORTED and literal options stay valid', () => {
  const results: Record<string, Outcome> = {
    'computed string-literal styles': attempt(base("{ ['styles']: [] }")),
    'computed string-literal tag': attempt(base("{ ['tag']: 'computed-tag' }")),
    'single-quoted styles': attempt(base("{ 'styles': [] }")),
    'computed binary key': attempt(base("{ ['sty' + 'les']: [] }")),
    'computed identifier key': attempt(base('{ [KEY]: [] }', "const KEY = 'styles';")),
    'spread object': attempt(base('{ ...{ styles: [] } }')),
    'spread variable': attempt(base('{ ...base }', 'const base = { styles: [] };')),
    'shorthand styles': attempt(base('{ styles }', 'const styles = [];')),
    'getter styles': attempt(base('{ get styles() { return []; } }')),
    'styles undefined': attempt(base('{ styles: undefined }')),
    'styles via __proto__': attempt(base("{ tag: 'x-w', __proto__: { styles: [] } }")),
    'styles via quoted __proto__': attempt(base("{ 'tag': 'x-w', '__proto__': { styles: [] } }")),
    'tag and styles': attempt(base("{ tag: 'x-w', styles: [] }")),
    'options alias variable': attempt(base('opts', 'const opts = { styles: [] };')),
    'getter tag': attempt(base("{ get tag() { return 'x-w'; } }")),
    'shorthand tag': attempt(base('{ tag }', "const tag = 'x-w';")),
    'Object.freeze options': attempt(base('Object.freeze({ styles: [] })')),
    'Object.assign options': attempt(base('Object.assign({}, { styles: [] })')),
    'dynamic tag value': attempt(base('{ tag: WIDGET_TAG }', "const WIDGET_TAG = 'x-w';")),
    'valid literal options': attempt(
      base(
        "{ tag: 'valid-widget', shadow: { mode: 'closed', delegatesFocus: true }, formAssociated: true, props: { label: { reflect: true } } }",
      ),
    ),
  };
  expect(results['computed string-literal styles']).toMatchObject({
    kind: 'diagnostic',
    code: DEFINED_ELEMENT_DIAGNOSTIC.STYLES_UNSUPPORTED,
  });
  expect(results['computed string-literal tag']).toEqual({
    kind: 'compiled',
    tag: 'computed-tag',
  });
  for (const name of [
    'single-quoted styles',
    'computed binary key',
    'computed identifier key',
    'spread object',
    'spread variable',
    'shorthand styles',
    'getter styles',
    'styles undefined',
    'styles via __proto__',
    'styles via quoted __proto__',
    'tag and styles',
  ]) {
    expect(results[name], name).toMatchObject({
      kind: 'diagnostic',
      code: DEFINED_ELEMENT_DIAGNOSTIC.STYLES_UNSUPPORTED,
    });
  }
  // Non-styles literal failures and explicit options wrappers still fail closed
  // with the generic options diagnostic.
  for (const name of [
    'options alias variable',
    'getter tag',
    'shorthand tag',
    'Object.freeze options',
    'Object.assign options',
    'dynamic tag value',
  ]) {
    expect(results[name], name).toMatchObject({
      kind: 'diagnostic',
      code: DEFINED_ELEMENT_DIAGNOSTIC.OPTIONS_INVALID,
    });
  }
  expect(results['valid literal options']).toEqual({
    kind: 'compiled',
    tag: 'valid-widget',
  });
});

test('namespace import of defineElement compiles through the same generated-element lane', () => {
  const source = `
import * as oe from '@openelement/element';
import { signal } from '@openelement/element';
function Widget() {
  const count = signal(0);
  return <button type="button" onClick={() => { count.value += 1; }}>{count.value}</button>;
}
export default oe.defineElement(Widget, { tag: 'namespace-widget' });
`;
  const definition = normalizeDefinedElement(source, 'app/components/namespace.tsx');
  if (definition === null) throw new Error('namespace defineElement was not normalized');
  expect(definition.tag).toBe('namespace-widget');
  const generated = compileGeneratedElementIfAdmitted(
    definition.source,
    'app/components/namespace.tsx',
    { site: definedElementSite(definition) },
  );
  expect(generated).not.toBeNull();
  expect(generated!.code).toContain('createGeneratedElementClass');
  expect(generated!.code).not.toContain('requires the OpenElement Vite plugin');

  const withStyles = attempt(`
import * as oe from '@openelement/element';
function Widget() { return <p>hi</p>; }
export default oe.defineElement(Widget, { tag: 'namespace-styles', styles: [] });
`);
  expect(withStyles).toMatchObject({
    kind: 'diagnostic',
    code: DEFINED_ELEMENT_DIAGNOSTIC.STYLES_UNSUPPORTED,
  });
});

test('re-export bridge and default-import call shapes fail with a clear build diagnostic', () => {
  const sources: Record<string, string> = {
    'named re-export bridge': `
import { defineElement } from './bridge.ts';
function Widget() { return <p>hi</p>; }
export default defineElement(Widget, { tag: 'bridge-widget' });
`,
    'aliased re-export bridge': `
import { defineElement as de } from './bridge.ts';
function Widget() { return <p>hi</p>; }
export default de(Widget, { tag: 'bridge-widget' });
`,
    'namespace bridge': `
import * as bridge from './bridge.ts';
function Widget() { return <p>hi</p>; }
export default bridge.defineElement(Widget, { tag: 'bridge-widget' });
`,
    'default element import': `
import el from '@openelement/element';
function Widget() { return <p>hi</p>; }
export default el.defineElement(Widget, { tag: 'bridge-widget' });
`,
    'default import direct call': `
import defineElement from '@openelement/element';
function Widget() { return <p>hi</p>; }
export default defineElement(Widget, { tag: 'bridge-widget' });
`,
  };
  for (const [name, source] of Object.entries(sources)) {
    const outcome = attempt(source);
    expect(outcome, name).toMatchObject({
      kind: 'diagnostic',
      code: DEFINED_ELEMENT_DIAGNOSTIC.IMPORT_INVALID,
    });
    const diagnostic = outcome as Extract<Outcome, { kind: 'diagnostic' }>;
    expect(diagnostic.message, name).toContain('@openelement/element');
    expect(diagnostic.message, name).toContain('directly');
    expect(diagnostic.message, name).not.toContain('JSX_OUTSIDE_COMPILER');
  }
});

test('unrelated bare-package namespace defineElement calls are not misdiagnosed as bridges', () => {
  const source = `
import * as ui from 'some-ui-library';
export function helper() { return ui.defineElement('x'); }
export default function Page() { return <p>hi</p>; }
`;
  expect(attempt(source)).toEqual({ kind: 'null' });
});

test('unrelated third-party named defineElement imports and node_modules are not misdiagnosed', () => {
  const thirdParty = `
import { defineElement } from 'unrelated-wc-lib';
export function helper() { return defineElement('x', {}); }
export default function Page() { return <p>hi</p>; }
`;
  expect(attempt(thirdParty)).toEqual({ kind: 'null' });
  const nodeModulesSource = `
import { defineElement } from './bridge';
export default function Widget() { return <p>hi</p>; }
export const WidgetElement = defineElement(Widget, { tag: 'nm-widget' });
`;
  expect(
    normalizeDefinedElement(nodeModulesSource, '/proj/node_modules/pkg/widget.tsx'),
  ).toBeNull();
  expect(
    normalizeDefinedElement(nodeModulesSource, '/proj/node_modules/pkg/widget.tsx?import'),
  ).toBeNull();
});

test('foreign named imports respect lexical shadowing in functions and blocks', () => {
  const sources = [
    `
import { defineElement } from './bridge';
export function helper(defineElement) { return defineElement('x'); }
export default function Page() { return <p>hi</p>; }
`,
    `
import * as bridge from './bridge';
export function helper(bridge) { return bridge.defineElement('x'); }
export default function Page() { return <p>hi</p>; }
`,
    `
import * as bridge from './bridge';
export function helper() {
  {
    const bridge = { defineElement() { return 'x'; } };
    return bridge.defineElement('x');
  }
}
export default function Page() { return <p>hi</p>; }
`,
    `
import { defineElement } from '@openelement/element';
export function helper(defineElement) { return defineElement('x'); }
export default function Page() { return <p>hi</p>; }
`,
    `
import * as oe from '@openelement/element';
export function helper() {
  const oe = { defineElement() { return 'x'; } };
  const { defineElement } = oe;
  return defineElement('x');
}
export default function Page() { return <p>hi</p>; }
`,
  ];
  for (const source of sources) {
    expect(attempt(source)).toEqual({ kind: 'null' });
  }
});

test('same-block namespace destructuring shadowing does not turn a helper call into a defineElement declaration', () => {
  const source = `
import * as oe from '@openelement/element';
function Widget() { return <p>hi</p>; }
export const WidgetElement = oe.defineElement(Widget, { tag: 'shadowed-destructure-widget' });
export function helper() {
  const oe = { defineElement() { return 'x'; } };
  const { defineElement } = oe;
  return defineElement();
}
  `;
  expect(attempt(source)).toEqual({ kind: 'compiled', tag: 'shadowed-destructure-widget' });
});

test('default plus named or namespace import clauses keep both bindings', () => {
  const mixedElement = `
import Def, { defineElement } from '@openelement/element';
function Widget() { return <p>hi</p>; }
export default defineElement(Widget, { tag: 'mixed-clause-widget' });
`;
  expect(attempt(mixedElement)).toEqual({ kind: 'compiled', tag: 'mixed-clause-widget' });

  for (const source of [
    `
import Foo, { defineElement } from './bridge';
function Widget() { return <p>hi</p>; }
export default defineElement(Widget, { tag: 'mixed-clause-bridge' });
`,
    `
import Foo, * as ns from './bridge';
function Widget() { return <p>hi</p>; }
export default ns.defineElement(Widget, { tag: 'mixed-clause-bridge' });
`,
    `
import Foo, { defineElement } from '@openelement/element';
function Widget() { return <p>hi</p>; }
export default Foo.defineElement(Widget, { tag: 'mixed-clause-default' });
`,
  ]) {
    expect(attempt(source)).toMatchObject({
      kind: 'diagnostic',
      code: DEFINED_ELEMENT_DIAGNOSTIC.IMPORT_INVALID,
    });
  }
});

test('static string property access and namespace destructuring are recognized', () => {
  const direct = [
    `
import * as oe from '@openelement/element';
function Widget() { return <p>hi</p>; }
export default oe['defineElement'](Widget, { tag: 'static-access-widget' });
`,
    `
import * as oe from '@openelement/element';
const { defineElement } = oe;
function Widget() { return <p>hi</p>; }
export default defineElement(Widget, { tag: 'destructured-widget' });
`,
    `
import * as oe from '@openelement/element';
const { defineElement: de } = oe;
function Widget() { return <p>hi</p>; }
export default de(Widget, { tag: 'destructured-alias-widget' });
`,
  ];
  expect(attempt(direct[0]!)).toEqual({ kind: 'compiled', tag: 'static-access-widget' });
  expect(attempt(direct[1]!)).toEqual({ kind: 'compiled', tag: 'destructured-widget' });
  expect(attempt(direct[2]!)).toEqual({ kind: 'compiled', tag: 'destructured-alias-widget' });

  const bridged = [
    `
import * as bridge from './bridge';
function Widget() { return <p>hi</p>; }
export default bridge['defineElement'](Widget, { tag: 'static-bridge-widget' });
`,
    `
import * as bridge from './bridge';
const { defineElement } = bridge;
function Widget() { return <p>hi</p>; }
export default defineElement(Widget, { tag: 'destructured-bridge-widget' });
`,
    `
import { defineElement } from '@/bridge';
function Widget() { return <p>hi</p>; }
export default defineElement(Widget, { tag: 'alias-bridge-widget' });
`,
    `
import { defineElement } from '@openelement/element/internal/compiled/leaf-runtime';
function Widget() { return <p>hi</p>; }
export default defineElement(Widget, { tag: 'subpath-bridge-widget' });
`,
  ];
  for (const source of bridged) {
    expect(attempt(source)).toMatchObject({
      kind: 'diagnostic',
      code: DEFINED_ELEMENT_DIAGNOSTIC.IMPORT_INVALID,
    });
  }
});

test('defineElement options enforce a strict whitelist and field value types', () => {
  const invalid = [
    ['{ bogus: true }', 'unknown key'],
    ["{ tag: 'x-w', bogus: true }", 'unknown key with tag'],
    ['{ tag: 1 }', 'non-string tag'],
    ["{ tag: 'x-w', shadow: 'yes' }", 'string shadow'],
    ["{ tag: 'x-w', shadow: null }", 'null shadow'],
    ["{ tag: 'x-w', shadow: [] }", 'array shadow'],
    ["{ tag: 'x-w', shadow: { mode: 'shadow' } }", 'invalid shadow mode'],
    ["{ tag: 'x-w', shadow: { mode: 'closed', extra: true } }", 'unknown shadow key'],
    ["{ tag: 'x-w', shadow: { delegatesFocus: 'yes' } }", 'non-boolean delegatesFocus'],
    ["{ tag: 'x-w', formAssociated: 1 }", 'non-boolean formAssociated'],
    ["{ tag: 'x-w', island: 'yes' }", 'non-boolean island'],
    ["{ tag: 'x-w', props: [] }", 'array props'],
    ["{ tag: 'x-w', props: { label: true } }", 'scalar prop config'],
    ["{ tag: 'x-w', props: { label: { reflect: 1 } } }", 'non-boolean reflect'],
    ["{ tag: 'x-w', props: { label: { attribute: 1 } } }", 'non-string attribute'],
    ["{ tag: 'x-w', props: { label: { extra: true } } }", 'unknown prop key'],
    ["{ tag: 'x-w', props: { 'bad-name': {} } }", 'invalid prop name'],
  ] as const;
  for (const [options, label] of invalid) {
    expect(attempt(base(options)), label).toMatchObject({
      kind: 'diagnostic',
      code: DEFINED_ELEMENT_DIAGNOSTIC.OPTIONS_INVALID,
    });
  }
});

test('defineElement options accept valid field values and TS as-const wrappers', () => {
  const valid = [
    ["{ tag: 'as-const-widget' as const, shadow: true as const }"],
    [
      "{ tag: 'as-const-closed' as const, shadow: { mode: 'closed' as const, delegatesFocus: true as const } as const, formAssociated: true as const, island: true as const, props: { label: { reflect: true as const } } }",
    ],
    ["{ tag: 'valid-island', island: false }"],
    ["{ tag: 'valid-shadow-false', shadow: false }"],
    ["{ tag: 'valid-shadow-empty', shadow: {} }"],
    ["{ tag: 'valid-props', props: { label: { attribute: 'data-label', reflect: true } } }"],
  ];
  for (const [options] of valid) {
    expect(attempt(base(options)), options).toMatchObject({ kind: 'compiled' });
  }
});

test('the compiler plugin rejects __proto__ and bridge calls at build time and runs the namespace shape in Chromium', async () => {
  const parent = join(process.cwd(), 'www', '.openElement');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'beta3-defined-diagnostics-'));
  const browser = await chromium.launch();
  const buildCase = async (name: string, files: Record<string, string>) => {
    const dir = join(root, name);
    await mkdir(dir, { recursive: true });
    for (const [file, content] of Object.entries(files)) {
      const target = join(dir, file);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content);
    }
    try {
      const output = await build({
        configFile: false,
        root: dir,
        logLevel: 'silent',
        plugins: [element()],
        build: {
          write: false,
          minify: false,
          rollupOptions: { input: join(dir, 'entry.ts'), output: { format: 'iife' } },
        },
      });
      const built = Array.isArray(output) ? output[0] : output;
      const entries = built && 'output' in built ? built.output : [];
      return {
        ok: true,
        code: entries
          .filter((entry) => entry.type === 'chunk')
          .map((entry) => entry.code)
          .join('\n'),
      };
    } catch (error) {
      return { ok: false, error: String((error as Error).message) };
    }
  };
  try {
    const namespace = await buildCase('namespace', {
      'widget.tsx': `
import * as oe from '@openelement/element';
import { signal } from '@openelement/element';
function Widget() {
  const count = signal(0);
  return <button type="button" onClick={() => { count.value += 1; }}>Namespace {count.value}</button>;
}
export default oe.defineElement(Widget, { tag: 'diag-namespace-widget' });
`,
      'entry.ts': "import Widget from './widget.tsx'; window.__nsWidget = Widget;\n",
    });
    expect(namespace.ok).toBe(true);
    expect(namespace.code).not.toContain('requires the OpenElement Vite plugin');
    const page = await browser.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    try {
      await page.setContent(
        '<!doctype html><html><body><diag-namespace-widget></diag-namespace-widget></body></html>',
      );
      await page.addScriptTag({ content: namespace.code! });
      const result = await page.evaluate(async () => {
        const button = document.querySelector('diag-namespace-widget button');
        if (button === null) return null;
        const before = button.textContent;
        (button as HTMLButtonElement).click();
        await new Promise((resolve) => setTimeout(resolve, 0));
        return {
          defined: customElements.get('diag-namespace-widget') !== undefined,
          before,
          after: button.textContent,
        };
      });
      expect(pageErrors).toEqual([]);
      expect(result).toEqual({
        defined: true,
        before: 'Namespace 0',
        after: 'Namespace 1',
      });
    } finally {
      await page.close();
    }

    const proto = await buildCase('proto', {
      'widget.tsx': base("{ tag: 'diag-proto-widget', __proto__: { styles: [] } }"),
      'entry.ts': "import Widget from './widget.tsx'; window.__protoWidget = Widget;\n",
    });
    expect(proto.ok).toBe(false);
    expect(proto.error).toContain(DEFINED_ELEMENT_DIAGNOSTIC.STYLES_UNSUPPORTED);

    const thirdParty = await buildCase('third-party-dependency', {
      'node_modules/unrelated-wc-lib/package.json': JSON.stringify({
        name: 'unrelated-wc-lib',
        version: '1.0.0',
        type: 'module',
        main: 'index.js',
      }),
      'node_modules/unrelated-wc-lib/index.js':
        'export function defineElement(name) { return name; }\n',
      'widget.tsx': `
import { defineElement } from 'unrelated-wc-lib';
export function helper() { return defineElement('x'); }
export default function Page() { return <p>hi</p>; }
`,
      'entry.ts':
        "import Page, { helper } from './widget.tsx'; window.__thirdParty = { Page, helper };\n",
    });
    expect(thirdParty.ok).toBe(true);

    const installed = await buildCase('installed-dependency', {
      'node_modules/installed-widget/package.json': JSON.stringify({
        name: 'installed-widget',
        version: '1.0.0',
        type: 'module',
        main: 'index.js',
      }),
      'node_modules/installed-widget/index.js': `
import { defineElement } from './bridge.js';
export function helper(Widget) { return defineElement(Widget, { tag: 'nm-widget' }); }
`,
      'node_modules/installed-widget/bridge.js': 'export function defineElement() {}\n',
      'entry.ts': "import { helper } from 'installed-widget'; window.__installed = helper;\n",
    });
    expect(installed.ok).toBe(true);

    for (const [name, source] of [
      [
        'bridge',
        `
import { defineElement } from './bridge.ts';
function Widget() { return <p>hi</p>; }
export default defineElement(Widget, { tag: 'diag-bridge-widget' });
`,
      ],
      [
        'bridge-alias',
        `
import { defineElement as de } from './bridge.ts';
function Widget() { return <p>hi</p>; }
export default de(Widget, { tag: 'diag-bridge-alias-widget' });
`,
      ],
    ] as const) {
      const bridge = await buildCase(name, {
        'bridge.ts': "export { defineElement } from '@openelement/element';\n",
        'widget.tsx': source,
        'entry.ts': "import Widget from './widget.tsx'; window.__bridgeWidget = Widget;\n",
      });
      expect(bridge.ok, name).toBe(false);
      expect(bridge.error, name).toContain(DEFINED_ELEMENT_DIAGNOSTIC.IMPORT_INVALID);
      expect(bridge.error, name).not.toContain('JSX_OUTSIDE_COMPILER');
    }
  } finally {
    await browser.close();
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);
