import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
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

test('the compiler plugin rejects __proto__ and bridge calls at build time and runs the namespace shape in Chromium', async () => {
  const parent = join(process.cwd(), 'www', '.openElement');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'beta3-defined-diagnostics-'));
  const browser = await chromium.launch();
  const buildCase = async (name: string, files: Record<string, string>) => {
    const dir = join(root, name);
    await mkdir(dir, { recursive: true });
    for (const [file, content] of Object.entries(files)) {
      await writeFile(join(dir, file), content);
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
