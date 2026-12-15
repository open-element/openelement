/**
 * Validate statically known JSX spread keys and preserve authored attribute
 * precedence and evaluation at the generated read sites.
 */

import { describe, expect, test } from 'vitest';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { GENERATED_ELEMENT_IMPORT_CLASSIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { compileGeneratedRecipeModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/recipe-module.ts';
import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';

const FILE = '/proj/app/islands/page-spread.tsx';
const RECIPE_FILE = '/proj/app/components/text-field.tsx';

function sidecar(tag: string, properties: string): string {
  return (
    "import { defineIslandConfig } from '@openelement/router';\n" +
    'export const openElement = defineIslandConfig({\n' +
    `  tag: '${tag}',\n` +
    "  hydrate: 'load',\n" +
    "  root: 'shadow',\n" +
    `  properties: { ${properties} },\n` +
    '});\n'
  );
}

const SPREAD_PROPERTIES =
  "name: { default: '' }, required: { default: false }, label: { default: '' }, tone: { default: '' }";

function compileElement(source: string, tag: string) {
  const compiled = compileGeneratedElementIfAdmitted(source, FILE, { site: { tag } });
  expect(compiled).not.toBeNull();
  return compiled!;
}

function compileError(source: string, tag = 'page-spread'): CompiledElementError {
  try {
    compileGeneratedElementIfAdmitted(source, FILE, { site: { tag } });
  } catch (error) {
    expect(error).toBeInstanceOf(CompiledElementError);
    return error as CompiledElementError;
  }
  throw new Error('expected the generated element lane to refuse the source');
}

function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

// The browser vertical drives successful spreads through mount and claim.
describe('JSX spread — generated write count', () => {
  test('retains Alpha19 direct object spreads on a let binding', () => {
    compileElement(
      sidecar('page-spread', "name: { default: '' }") +
        'export default function Page(props: { name: string }) { let attrs = { title: props.name }; return <p {...attrs}/>; }',
      'page-spread',
    );
  });

  test('retains safe conditional aliases, sibling spreads and member reads', () => {
    compileElement(
      sidecar('page-spread', 'on: { default: false }') +
        `export default function Page(props: {on: boolean}) {
          const base = {title: 'one'};
          const sibling = base;
          const attrs = props.on ? base : {title: 'two'};
          return <p {...attrs} data-name={base.title}><span {...sibling}/></p>;
        }`,
      'page-spread',
    );
  });

  test('left-to-right override keeps exactly one writer per DOM name', () => {
    const source =
      sidecar('page-spread-override', SPREAD_PROPERTIES) +
      'function OverridePage(props: { name: string; required: boolean; label: string; tone: string }) {\n' +
      '  return (\n' +
      '    <input id="explicit-after" {...props} name="fixed" />\n' +
      '  );\n' +
      '}\n' +
      'export default OverridePage;\n';
    const compiled = compileElement(source, 'page-spread-override');
    // The later explicit attribute wins: the spread never reads props.name and
    // never writes a second `name`.
    expect(compiled.code).not.toContain('props.name');
    expect(identifiedAttributeWrites(compiled.code, 'name')).toEqual(['static:fixed']);
  });
});

/** One identified write per DOM name: `static:<value>` or `dynamic:<member>`. */
function identifiedAttributeWrites(code: string, name: string): string[] {
  const writes: string[] = [];
  const staticPattern = new RegExp(`setAttribute\\("${name}", "([^"]*)"\\)`, 'g');
  for (const match of code.matchAll(staticPattern)) writes.push(`static:${match[1]!}`);
  const dynamicPattern = new RegExp(`attributeValueOf\\(\\(props\\.${name}\\)\\)`, 'g');
  for (const match of code.matchAll(dynamicPattern)) writes.push(`dynamic:${match[0]!}`);
  return writes;
}

describe('JSX spread in the shared B2 recipe child lane', () => {
  test('the recipe child admits a props spread on its intrinsic element', () => {
    const child =
      'export function TextField(props: { name?: string; required?: boolean }) {\n' +
      '  return <input id="field" {...props} />;\n' +
      '}\n';
    const compiled = compileGeneratedRecipeModuleIfAdmitted(child, RECIPE_FILE, {
      recipeModule: { components: ['TextField'] },
    });
    expect(compiled).not.toBeNull();
    // Optional members are spreadable: an undefined value removes the attribute
    // (the attribute channel's canonical rule), a boolean falls back to false.
    expect(compiled!.code).toMatch(/attributeValueOf\(\(props\.name\)\)/);
    expect(compiled!.code).toMatch(/Boolean\(\(props\.required\)\)/);
    expect(compiled!.code).toContain('removeAttribute("name")');
    expect(compiled!.code).toContain('toggleAttribute("required"');
  });
});

describe('JSX spread — source-located refusals', () => {
  const cases: ReadonlyArray<{ label: string; source: string; message: string }> = [
    {
      label: 'call expression source',
      source:
        sidecar('page-spread-call', SPREAD_PROPERTIES) +
        'function C(props: { name: string; required: boolean; label: string; tone: string }) {\n' +
        '  return <input {...makeAttrs()} />;\n}\nexport default C;\n',
      message: 'statically determinable key set',
    },
    {
      label: 'computed object key',
      source:
        sidecar('page-spread-computed', SPREAD_PROPERTIES) +
        'function C(props: { name: string; required: boolean; label: string; tone: string }) {\n' +
        '  const key = "name";\n' +
        '  const attrs = { [key]: props.name };\n' +
        '  return <input {...attrs} />;\n}\nexport default C;\n',
      message: 'static property names',
    },
    {
      label: 'spread inside a spread literal',
      source:
        sidecar('page-spread-nested', SPREAD_PROPERTIES) +
        'function C(props: { name: string; required: boolean; label: string; tone: string }) {\n' +
        '  const attrs = { ...props };\n' +
        '  return <input {...attrs} />;\n}\nexport default C;\n',
      message: 'nested spreads',
    },
  ];
  for (const entry of cases) {
    test(`a ${entry.label} refuses at the authored node`, () => {
      const error = compileError(entry.source, `page-spread-${entry.label.replace(/ /g, '-')}`);
      const diagnostic = error.diagnostics[0]!;
      expect(diagnostic.code).toBe('OEC9042');
      expect(diagnostic.message).toContain(entry.message);
      expect(diagnostic.line).toBeGreaterThan(1);
    });
  }

  test.each([
    'Object.assign(base, {title: "changed"})',
    'Object.assign(attrs, {id: "added"})',
    'Object.assign(sibling, {id: "added"})',
    'Object.assign((base as object), {id: "added"})',
    '(base.title = "changed")',
    'delete sibling["title"]',
  ])('refuses an unstable spread after %s', (mutation) => {
    const source =
      sidecar('page-spread', 'on: { default: false }') +
      `export default function Page(props: {on: boolean}) {
        const base = {title: 'one'};
        const attrs = props.on ? base : {title: 'two'};
        const link = base;
        const sibling = link;
        const result = ${mutation};
        return <p {...attrs}/>;
      }`;
    expect(compileError(source).diagnostics[0]).toMatchObject({
      code: 'OEC9042',
      message: expect.stringContaining('statically determinable key set'),
    });
  });

  test('a copied props object that escapes cannot forward trusted children', () => {
    const source =
      sidecar('page-spread-escaped', '') +
      `
import type { JSX } from '@openelement/element/jsx-runtime';
function Project(props: { children?: JSX.Element }) {
  return <article>{props.children}</article>;
}
function Relay(props: { children?: JSX.Element }) {
  const forwarded = {...props};
  const altered = Object.assign(forwarded, { children: 'unowned' });
  return <Project {...forwarded}/>;
}
export default function Review() {
  return <Relay><p>owned</p></Relay>;
}
`;
    const { diagnostics } = compileError(source, 'page-spread-escaped');
    expect(diagnostics[0]).toMatchObject({
      code: 'OEIR_LEAF_MISSING_CHILDREN',
      file: FILE,
      line: 16,
      character: 10,
    });
  });

  test('a destructured parameter local is not a spreadable record', () => {
    const source =
      sidecar('page-spread-destructured', SPREAD_PROPERTIES) +
      'function C({ name }: { name: string; required: boolean; label: string; tone: string }) {\n' +
      '  return <input {...name} />;\n}\nexport default C;\n';
    const error = compileError(source, 'page-spread-destructured');
    expect(error.diagnostics[0]!.code).toBe('OEC9042');
    expect(error.diagnostics[0]!.message).toContain('destructured props member');
  });

  test('a reserved key/ref member in the typed props record refuses', () => {
    const source =
      sidecar(
        'page-spread-reserved',
        "name: { default: '' }, key: { default: '' }, ref: { default: '' }",
      ) +
      'function C(props: { name: string; key: string; ref: string }) {\n' +
      '  return <input {...props} />;\n}\nexport default C;\n';
    const error = compileError(source, 'page-spread-reserved');
    expect(error.diagnostics[0]!.code).toBe('OEC9042');
    expect(error.diagnostics[0]!.message).toContain('reserved `key` identity channel');
  });
});

describe('JSX spread — keys that are not statically provable (recipe lane)', () => {
  const cases: ReadonlyArray<{ label: string; source: string; message: string }> = [
    {
      label: 'untyped props record',
      source: 'export function C(props) {\n  return <input {...props} />;\n}\n',
      message: 'no type annotation',
    },
    {
      label: 'conditional with absent key',
      source:
        'export function C(props: {on: boolean}) { const a = props.on ? { title: "on" } : {}; return <input title="base" {...a} />; }',
      message: 'same keys',
    },
    {
      label: 'imported object source',
      source:
        "import { sharedAttrs } from './attrs.ts';\n" +
        'export function C() {\n  return <input {...sharedAttrs} />;\n}\n',
      message: 'not a component-local object',
    },
  ];
  for (const entry of cases) {
    test(`a ${entry.label} refuses at the authored node`, () => {
      let thrown: CompiledElementError | null = null;
      try {
        compileGeneratedRecipeModuleIfAdmitted(entry.source, RECIPE_FILE, {
          recipeModule: { components: ['C'] },
        });
      } catch (error) {
        thrown = error as CompiledElementError;
      }
      expect(thrown, entry.label).toBeInstanceOf(CompiledElementError);
      const diagnostic = thrown!.diagnostics[0]!;
      expect(diagnostic.code, entry.label).toBe('OEC9042');
      expect(diagnostic.message, entry.label).toContain(entry.message);
      expect(diagnostic.line, entry.label).toBeGreaterThanOrEqual(1);
    });
  }
});

/** The frontend still refuses the diagnostic-free shape it always refused. */
describe('JSX spread — frontend boundary unchanged for untyped sources', () => {
  test('a spread without a statically provable key set keeps its OEC9042 refusal', () => {
    const result = compileFunctionModule(
      'function C(props) { return <div {...props} />; }\n',
      FILE,
      { importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER },
    );
    expect(result.module).toBeNull();
    expect(result.diagnostics[0]!.code).toBe('OEC9042');
    expect(occurrences(result.diagnostics[0]!.message, 'type annotation')).toBe(1);
  });
});
