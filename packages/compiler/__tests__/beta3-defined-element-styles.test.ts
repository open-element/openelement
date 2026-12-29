import { expect, test } from 'vitest';
import {
  definedElementSite,
  finalizeDefinedElementModule,
  mergeDefinedElementModule,
  normalizeDefinedElement,
} from '../src/internal/compiler/defined-element.ts';
import { CompiledElementError } from '../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import {
  compileGeneratedElementCrossModuleIfAdmitted,
  compileGeneratedElementIfAdmitted,
} from '../src/internal/compiler/semantic-ir/generated-element/compile.ts';

function compileFixture(source: string, id = 'app/components/widget.tsx') {
  const definition = normalizeDefinedElement(source, id);
  if (definition === null) throw new Error('fixture was not normalized as a defineElement module');
  const generated = compileGeneratedElementIfAdmitted(definition.source, id, {
    site: definedElementSite(definition),
  });
  if (generated === null) throw new Error('fixture was not compiled as a generated element');
  return { definition, generated };
}

const widget = (options: string) => `
import './reset.css';
import './theme.css?mode=dark#frag';
import './setup.js';
import { defineElement, signal } from '@openelement/element';
function Widget() {
  const count = signal(0);
  return <button type="button" onClick={() => { count.value += 1; }}>Count {count.value}</button>;
}
export default defineElement(Widget, ${options});
`;

test('normalizeDefinedElement captures CSS and non-CSS side-effect imports separately', () => {
  const { definition } = compileFixture(
    `
import './reset.css';
import './theme.css?mode=dark#frag';
import './tokens.css?raw';
import './setup.js';
import './polyfill.mjs';
import { defineElement } from '@openelement/element';
function Widget() { return <p>hi</p>; }
export default defineElement(Widget, { tag: 'side-effect-widget' });
`,
  );
  expect(definition.sideEffectImports).toEqual({
    styles: ['./reset.css', './theme.css?mode=dark#frag'],
    scripts: [
      { specifier: './tokens.css?raw', statement: "import './tokens.css?raw';" },
      { specifier: './setup.js', statement: "import './setup.js';" },
      { specifier: './polyfill.mjs', statement: "import './polyfill.mjs';" },
    ],
  });
  expect(definition.source).toContain("import './reset.css';");
  expect(definition.source).toContain("import './setup.js';");
});

test('standalone modules emit inline StyleSheet adoption and preserve non-CSS side effects for every root', () => {
  for (const [options, root] of [
    ['{}', 'light'],
    ['{ shadow: true }', 'shadow'],
    ["{ shadow: { mode: 'closed' } }", 'closed'],
  ] as const) {
    const { definition, generated } = compileFixture(widget(options));
    expect(definition.root, root).toBe(root);
    const site = definedElementSite(definition);
    expect(site.tag, root).toMatch(/^oe-widget-[0-9a-f]{8}$/);
    expect(site).toMatchObject({
      root,
      standalone: true,
      standaloneStyles: ['./reset.css', './theme.css?mode=dark#frag'],
      standaloneScripts: ["import './setup.js';"],
    });
    const code = generated.code;
    expect(code, root).toContain("import './setup.js';");
    expect(code.match(/import '\.\/setup\.js';/g), root).toHaveLength(1);
    expect(code, root).toContain('import __oeInlineStyle0 from "./reset.css?inline";');
    expect(code, root).toContain(
      'import __oeInlineStyle1 from "./theme.css?mode=dark&inline#frag";',
    );
    expect(code, root).toContain(
      'import { StyleSheet as __oeStyleSheetCtor } from "@openelement/element";',
    );
    expect(code, root).toContain('const __oeInlineSheet0 = new __oeStyleSheetCtor();');
    expect(code, root).toContain('__oeInlineSheet0.replaceSync(__oeInlineStyle0);');
    expect(code, root).toContain('const __oeInlineSheet1 = new __oeStyleSheetCtor();');
    expect(code, root).toContain('__oeInlineSheet1.replaceSync(__oeInlineStyle1);');
    expect(code, root).toContain('styles: [__oeInlineSheet0, __oeInlineSheet1],');
    // The authored side-effect import must be evaluated before the generated
    // runtime import, not appended after the component body.
    expect(code.indexOf("import './setup.js';"), root).toBeLessThan(
      code.indexOf('@openelement/element/internal/compiled/leaf-runtime'),
    );

    const finalized = finalizeDefinedElementModule({
      definition,
      generatedCode: generated.code,
    });
    expect(finalized.merged, root).toBe(false);
    expect(finalized.code.match(/import '\.\/setup\.js';/g), root).toHaveLength(1);
    expect(finalized.code.match(/[?&]inline\b/g), root).toHaveLength(2);
    expect(finalized.code, root).toContain(`customElements.define(${JSON.stringify(site.tag)}`);
  }
});

test('mixed modules keep non-CSS side effects through the base and inline CSS once', () => {
  const source = `
import './reset.css';
import './setup.js';
import { defineElement, signal } from '@openelement/element';
export const PAGE_TITLE = 'hello';
function Widget() {
  const count = signal(0);
  return <button type="button" onClick={() => { count.value += 1; }}>{count.value}</button>;
}
export const WidgetElement = defineElement(Widget, { tag: 'mixed-style-widget' });
export default function Page() { return <main>Hello</main>; }
`;
  const definition = normalizeDefinedElement(source, 'app/routes/mixed.tsx');
  if (definition === null) throw new Error('mixed fixture was not normalized');
  expect(definition.merge?.mode).toBe('server');
  const site = definedElementSite(definition);
  // Mixed modules keep non-CSS side effects in their base; only CSS rides the
  // generated module's inline adoption edge.
  expect(site).toMatchObject({
    standalone: true,
    standaloneStyles: ['./reset.css'],
  });
  expect(site.standaloneScripts).toBeUndefined();
  const generated = compileGeneratedElementIfAdmitted(definition.source, 'app/routes/mixed.tsx', {
    site,
  });
  if (generated === null) throw new Error('mixed fixture was not compiled');
  expect(generated.code).not.toContain("import './setup.js';");
  expect(generated.code).toContain('import __oeInlineStyle0 from "./reset.css?inline";');
  const baseSource = definition.merge!.baseSource;
  expect(baseSource).toContain("import './setup.js';");
  expect(baseSource).toContain("import './reset.css';");

  const merged = mergeDefinedElementModule({
    definition,
    generatedCode: generated.code,
    baseCode: baseSource,
  });
  expect(merged.code.match(/import '\.\/setup\.js';/g)).toHaveLength(1);
  expect(merged.code.match(/\?inline/g)).toHaveLength(1);
  expect(merged.code).not.toContain("import './reset.css';");
  expect(merged.code).toContain('export default function Page');
  expect(merged.code).toContain('export const PAGE_TITLE');

  const finalized = finalizeDefinedElementModule({
    definition,
    generatedCode: generated.code,
    mergedBaseCode: baseSource,
  });
  expect(finalized.merged).toBe(true);
  expect(finalized.code.match(/import '\.\/setup\.js';/g)).toHaveLength(1);
  expect(finalized.code.match(/\?inline/g)).toHaveLength(1);
});

test('a compiled mixed base that dropped non-CSS side effects gets them re-attached once', () => {
  const source = `
import './reset.css';
import './setup.js';
import { defineElement } from '@openelement/element';
function Widget() { return <p>hi</p>; }
export const WidgetElement = defineElement(Widget, { tag: 'compiled-base-widget' });
export const HELPER = 'h';
`;
  const definition = normalizeDefinedElement(source, 'app/components/mixed.tsx');
  if (definition === null) throw new Error('fixture was not normalized');
  const generated = compileGeneratedElementIfAdmitted(
    definition.source,
    'app/components/mixed.tsx',
    {
      site: definedElementSite(definition),
    },
  );
  if (generated === null) throw new Error('fixture was not compiled');
  // A compiled server base re-emits only used value imports, so the authored
  // side-effect import is gone from the base the merge receives.
  const compiledBase = definition.merge!.baseSource.replace("import './setup.js';\n", '');
  expect(compiledBase).not.toContain("import './setup.js';");
  const merged = mergeDefinedElementModule({
    definition,
    generatedCode: generated.code,
    baseCode: compiledBase,
  });
  expect(merged.code.match(/import '\.\/setup\.js';/g)).toHaveLength(1);
  expect(merged.code.match(/\?inline/g)).toHaveLength(1);
  expect(merged.code).not.toContain("import './reset.css';");
});

test('a stylesheet query that is not an inline import stays an authored side effect', () => {
  const { definition, generated } = compileFixture(`
import './tokens.css?raw';
import { defineElement } from '@openelement/element';
function Widget() { return <p>hi</p>; }
export default defineElement(Widget, { tag: 'raw-side-effect-widget' });
`);
  expect(definition.sideEffectImports).toEqual({
    styles: [],
    scripts: [{ specifier: './tokens.css?raw', statement: "import './tokens.css?raw';" }],
  });
  expect(generated.code).toContain("import './tokens.css?raw';");
  expect(generated.code).not.toContain('?inline');
});

test('compiler-owned standalone style identifiers collide fail closed', () => {
  const cases = [
    ['__oeInlineStyle0', 'the style import binding'],
    ['__oeInlineSheet0', 'the constructed sheet binding'],
    ['__oeStyleSheetCtor', 'the StyleSheet constructor binding'],
  ] as const;
  for (const [identifier, label] of cases) {
    const source = `
import './counter.css';
import { defineElement } from '@openelement/element';
function Widget() {
  const ${identifier} = 'leaf';
  return <p>{${identifier}}</p>;
}
export default defineElement(Widget, { tag: 'collision-widget' });
`;
    const definition = normalizeDefinedElement(source, 'app/components/collision.tsx');
    if (definition === null) throw new Error('collision fixture was not normalized');
    let thrown: unknown;
    try {
      compileGeneratedElementIfAdmitted(definition.source, 'app/components/collision.tsx', {
        site: definedElementSite(definition),
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown, label).toBeInstanceOf(CompiledElementError);
    expect((thrown as CompiledElementError).diagnostics[0]).toMatchObject({
      code: 'OEIR_GENERATED_ELEMENT_NAME_COLLISION',
    });
  }
});

test('production browser bundle keeps standalone style adoption on the direct shadow lane', () => {
  const { definition } = compileFixture(widget('{ shadow: true }'));
  const generated = compileGeneratedElementCrossModuleIfAdmitted(
    definition.source,
    'app/components/widget.tsx',
    {
      site: definedElementSite(definition),
      componentModules: null,
      clientBundle: true,
    },
  );
  expect(generated).not.toBeNull();
  expect(generated!.code).toContain('createDirectShadowElementClassWithProjection');
  expect(generated!.code).not.toContain('createDirectShadowClient');
  expect(generated!.code).toContain('styles: [__oeInlineSheet0, __oeInlineSheet1],');
  expect(generated!.code).not.toContain('__ssrHost');
});
