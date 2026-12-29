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

test('standalone light-root modules keep native CSS imports while shadow/closed roots inline StyleSheets', () => {
  {
    const { definition, generated } = compileFixture(widget('{}'));
    expect(definition.root).toBe('light');
    const site = definedElementSite(definition);
    expect(site).toMatchObject({
      root: 'light',
      standalone: true,
      standaloneStyles: ['./reset.css', './theme.css?mode=dark#frag'],
      standaloneScripts: ["import './setup.js';"],
    });
    const code = generated.code;
    expect(code).toContain("import './reset.css';");
    expect(code).toContain("import './theme.css?mode=dark#frag';");
    expect(code).toContain("import './setup.js';");
    expect(code.match(/import '\.\/setup\.js';/g)).toHaveLength(1);
    expect(code).not.toContain('?inline');
    expect(code).not.toContain('StyleSheet');
    expect(code).not.toContain('__oeInlineStyle');
    expect(code).not.toContain('styles: [');
    const finalized = finalizeDefinedElementModule({
      definition,
      generatedCode: generated.code,
    });
    expect(finalized.merged).toBe(false);
    expect(finalized.code.match(/import '\.\/setup\.js';/g)).toHaveLength(1);
    expect(finalized.code).not.toMatch(/[?&]inline\b/);
    expect(finalized.code).toContain(`customElements.define(${JSON.stringify(site.tag)}`);
  }
  for (const [options, root] of [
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
      'import { StyleSheet as __oeStyleSheetCtor } from "@openelement/element/internal/style-sheet";',
    );
    expect(code, root).toContain('const __oeInlineSheet0 = new __oeStyleSheetCtor();');
    expect(code, root).toContain('__oeInlineSheet0.replaceSync(__oeInlineStyle0);');
    expect(code, root).toContain('const __oeInlineSheet1 = new __oeStyleSheetCtor();');
    expect(code, root).toContain('__oeInlineSheet1.replaceSync(__oeInlineStyle1);');
    expect(code, root).toContain('styles: [__oeInlineSheet0, __oeInlineSheet1],');
    expect(code, root).toContain('inlineStyles: [__oeInlineStyle0, __oeInlineStyle1],');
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

test('standalone shadow and closed SSR wrappers deliver marked inline DSD styles', () => {
  for (const [options, mode] of [
    ['{ shadow: true }', 'open'],
    ["{ shadow: { mode: 'closed' } }", 'closed'],
  ] as const) {
    const { generated } = compileFixture(widget(options));
    expect(generated.code, options).toContain('serializeGeneratedElementHtml({');
    expect(generated.code, options).toContain(
      'inlineStyles: [__oeInlineStyle0, __oeInlineStyle1],',
    );
    expect(generated.code, options).toContain(
      `root: ${JSON.stringify(mode === 'closed' ? 'closed' : 'open')},`,
    );
  }
});

test('mixed light-root modules keep the base CSS import and preserve page exports', () => {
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
  // Mixed modules keep authored CSS and non-CSS side effects in their base.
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
  expect(generated.code).toContain("import './reset.css';");
  expect(generated.code).not.toContain('?inline');
  const baseSource = definition.merge!.baseSource;
  expect(baseSource).toContain("import './setup.js';");
  expect(baseSource).toContain("import './reset.css';");

  const merged = mergeDefinedElementModule({
    definition,
    generatedCode: generated.code,
    baseCode: baseSource,
  });
  expect(merged.code.match(/import '\.\/setup\.js';/g)).toHaveLength(1);
  expect(merged.code.match(/import '\.\/reset\.css';/g)).toHaveLength(1);
  expect(merged.code).not.toContain('?inline');
  expect(merged.code).toContain('export default function Page');
  expect(merged.code).toContain('export const PAGE_TITLE');

  const finalized = finalizeDefinedElementModule({
    definition,
    generatedCode: generated.code,
    mergedBaseCode: baseSource,
  });
  expect(finalized.merged).toBe(true);
  expect(finalized.code.match(/import '\.\/setup\.js';/g)).toHaveLength(1);
  expect(finalized.code.match(/import '\.\/reset\.css';/g)).toHaveLength(1);
});

test('mixed shadow-root modules keep the base page CSS and inline the element CSS once', () => {
  const source = `
import './reset.css';
import './setup.js';
import { defineElement, signal } from '@openelement/element';
export const PAGE_TITLE = 'hello';
function Widget() {
  const count = signal(0);
  return <button type="button" onClick={() => { count.value += 1; }}>{count.value}</button>;
}
export const WidgetElement = defineElement(Widget, { tag: 'mixed-shadow-widget', shadow: true });
export default function Page() { return <main>Hello</main>; }
`;
  const definition = normalizeDefinedElement(source, 'app/routes/mixed-shadow.tsx');
  if (definition === null) throw new Error('mixed shadow fixture was not normalized');
  const generated = compileGeneratedElementIfAdmitted(
    definition.source,
    'app/routes/mixed-shadow.tsx',
    { site: definedElementSite(definition) },
  );
  if (generated === null) throw new Error('mixed shadow fixture was not compiled');
  const baseSource = definition.merge!.baseSource;
  expect(baseSource).toContain("import './reset.css';");
  const merged = mergeDefinedElementModule({
    definition,
    generatedCode: generated.code,
    baseCode: baseSource,
  });
  expect(merged.code.match(/import '\.\/reset\.css';/g)).toHaveLength(1);
  expect(merged.code.match(/\?inline/g)).toHaveLength(1);
  expect(merged.code.match(/import '\.\/setup\.js';/g)).toHaveLength(1);
  expect(merged.code).toContain('export default function Page');
});

test('a compiled mixed base that dropped non-CSS side effects gets them re-attached once', () => {
  const source = `
import './reset.css';
import './setup.js';
import { defineElement } from '@openelement/element';
function Widget() { return <p>hi</p>; }
export const WidgetElement = defineElement(Widget, { tag: 'compiled-base-widget', shadow: true });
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
  expect(merged.code).toContain("import './reset.css';");
});

test('a compiled mixed base that dropped CSS side effects gets the page CSS import re-attached once', () => {
  for (const [root, rootOption, inlineImports] of [
    ['shadow', 'shadow: true', 1],
    ['closed', "shadow: { mode: 'closed' }", 1],
    ['light', '', 0],
  ] as const) {
    const source = `
import './reset.css';
import './setup.js';
import { defineElement } from '@openelement/element';
function Widget() { return <p>hi</p>; }
export const WidgetElement = defineElement(Widget, { tag: 'compiled-css-${root}'${rootOption === '' ? '' : `, ${rootOption}`} });
export const HELPER = 'h';
`;
    const id = `app/components/compiled-css-${root}.tsx`;
    const definition = normalizeDefinedElement(source, id);
    if (definition === null) throw new Error(`${root} fixture was not normalized`);
    const generated = compileGeneratedElementIfAdmitted(definition.source, id, {
      site: definedElementSite(definition),
    });
    if (generated === null) throw new Error(`${root} fixture was not compiled`);
    // A compiled server base re-emits only used value imports, so both
    // authored side-effect edges are gone from the base the merge receives.
    const compiledBase = definition
      .merge!.baseSource.replace("import './reset.css';\n", '')
      .replace("import './setup.js';\n", '');
    expect(compiledBase, root).not.toContain("import './reset.css';");
    expect(compiledBase, root).not.toContain("import './setup.js';");
    const merged = mergeDefinedElementModule({
      definition,
      generatedCode: generated.code,
      baseCode: compiledBase,
    });
    expect(merged.code.match(/import '\.\/reset\.css';/g), root).toHaveLength(1);
    expect(merged.code.match(/import '\.\/setup\.js';/g), root).toHaveLength(1);
    expect(merged.code.match(/\?inline/g) ?? [], root).toHaveLength(inlineImports);
  }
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

test('non-style queries are case-insensitive and inline styles dedupe by resolved specifier', () => {
  const { definition, generated } = compileFixture(`
import './counter.css';
import './counter.css?inline';
import './tokens.css?RAW';
import { defineElement } from '@openelement/element';
function Widget() { return <p>hi</p>; }
export default defineElement(Widget, { tag: 'dedupe-widget', shadow: true });
`);
  expect(definition.sideEffectImports).toEqual({
    styles: ['./counter.css'],
    scripts: [{ specifier: './tokens.css?RAW', statement: "import './tokens.css?RAW';" }],
  });
  expect(generated.code).toContain('import __oeInlineStyle0 from "./counter.css?inline";');
  expect(generated.code).not.toContain('__oeInlineStyle1');
  expect(generated.code).not.toContain('__oeInlineSheet1');
  expect(generated.code).toContain("import './tokens.css?RAW';");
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
export default defineElement(Widget, { tag: 'collision-widget', shadow: true });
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
