/**
 * A18-06 / #1820 (BL-3) — JSX spreads with a statically determinable key set,
 * Node half.
 *
 * The A18-06 CRM app had to hand-forward every native field attribute because
 * `<input {...props} />` was refused (`OEC9042`). A spread now lowers to explicit
 * per-channel writes at the authored position, so SSR/claim/update run through
 * the SAME per-attribute emitters as explicit attributes:
 *
 * - `{...props}` reads the component's typed props record (the statically
 *   provable member list; an inline object type literal or a same-module
 *   non-generic alias);
 * - `{...attrs}` reads a component-setup `const attrs = { … }` object literal
 *   with static property names (the snapshot value every key reads);
 * - left-to-right override: a later explicit attribute or spread key replaces an
 *   earlier entry for the same DOM name (TSX-11);
 * - attribute channels keep their removal rule (an `undefined`/`null` value
 *   removes the attribute), booleans keep presence semantics and never render
 *   `"false"`, `class` keeps the canonical value-shape compare-write, event
 *   keys install like explicit handlers and render no SSR bytes;
 * - unsupported spread sources/shapes stay SOURCE-LOCATED refusals: a spread on
 *   a component reference, an untyped/unprovable props record, a destructured
 *   parameter local, a non-literal object source, a computed/method/spread
 *   member, and the reserved `key`/`ref` channels.
 *
 * The browser phase proof is `generated-element.spread-attributes.browser.test.ts`.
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

/** The issue shape: forward the native field attributes through one spread. */
const PROPS_SPREAD_SOURCE =
  sidecar('page-spread', SPREAD_PROPERTIES) +
  'function SpreadPage(props: { name: string; required: boolean; label: string; tone: string }) {\n' +
  '  return (\n' +
  '    <input id="field" {...props} />\n' +
  '  );\n' +
  '}\n' +
  'export default SpreadPage;\n';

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

describe('JSX spread <input {...props} /> — per-channel lowering', () => {
  test('the props record spread expands to explicit per-channel writes', () => {
    const compiled = compileElement(PROPS_SPREAD_SOURCE, 'page-spread');
    const code = compiled.code;
    // Each member is read off the live record through its own accessor in every
    // dynamic phase (mount, claim, SSR).
    expect(code).toMatch(/attributeValueOf\(\(props\.name\)\)/);
    expect(code).toMatch(/Boolean\(\(props\.required\)\)/);
    expect(code).toMatch(/attributeValueOf\(\(props\.label\)\)/);
    // Boolean presence semantics: toggle, never a stringified "false".
    expect(code).toContain('.toggleAttribute("required"');
    expect(code).not.toContain('required="false"');
    // SSR renders the attributes in authored (member) order, one fragment each.
    expect(code).toContain('__oe_out0.push(" name=\\"", escapeAttrValue(__oe_value1), "\\"")');
    expect(code).toContain('required=\\"\\"');
    // The claim static-seed skip list names every spread channel.
    expect(code).toMatch(/"name", "required", "label", "tone"/);
    // The spread is still the one producer surface.
    expect(compiled.ssrHostExport).toBe('SpreadPage__ssrHost');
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

  test('a spread after an explicit attribute overrides it', () => {
    const source =
      sidecar('page-spread-override2', SPREAD_PROPERTIES) +
      'function OverridePage2(props: { name: string; required: boolean; label: string; tone: string }) {\n' +
      '  return (\n' +
      '    <input id="explicit-before" name="fixed" {...props} />\n' +
      '  );\n' +
      '}\n' +
      'export default OverridePage2;\n';
    const compiled = compileElement(source, 'page-spread-override2');
    // The spread wins: one live `props.name` write, no static `name="fixed"`.
    expect(compiled.code).toMatch(/attributeValueOf\(\(props\.name\)\)/);
    expect(compiled.code).not.toContain('setAttribute("name", "fixed")');
  });

  test('a property-channel member spreads as an IDL property write', () => {
    const source =
      sidecar('page-spread-property', "name: { default: '' }, value: { default: '' }") +
      'function PropertySpread(props: { name: string; value: string }) {\n' +
      '  return <input id="property-spread" {...props} />;\n' +
      '}\n' +
      'export default PropertySpread;\n';
    const compiled = compileElement(source, 'page-spread-property');
    // `value` on <input> is the IDL property channel; the spread member access
    // is the assigned value and SSR renders it as the attribute form (F16).
    expect(compiled.code).toMatch(/__oe_el\d+\[\"value\"\] = \(props\.value\)/);
    expect(compiled.code).toMatch(/attributeValueOf\(\(props\.value\)\)/);
  });

  test('class through a spread uses the canonical class channel', () => {
    const source =
      sidecar('page-spread-class', SPREAD_PROPERTIES) +
      'function ClassSpread(props: { name: string; required: boolean; label: string; tone: string }) {\n' +
      '  return <input id="class-spread" {...props} class={props.tone} />;\n' +
      '}\n' +
      'export default ClassSpread;\n';
    const compiled = compileElement(source, 'page-spread-class');
    // The explicit class after the spread wins (left-to-right), and the write is
    // the value-shape compare-write, not a plain string attribute.
    expect(compiled.code).toContain('classValueOf((');
    expect(compiled.code).toContain('.removeAttribute("class")');
    expect(compiled.code).not.toMatch(/attributeValueOf\(\(props\.class\)\)/);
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

describe('JSX spread `{...attrs}` from a setup object literal', () => {
  test('a static object-literal binding spreads through static member accessors', () => {
    const source =
      sidecar('page-spread-object', SPREAD_PROPERTIES) +
      'function ObjectSpread(props: { name: string; required: boolean; label: string; tone: string }) {\n' +
      '  const attrs = { name: props.name, "aria-label": props.label, required: props.required };\n' +
      '  return <input id="object-spread" {...attrs} />;\n' +
      '}\n' +
      'export default ObjectSpread;\n';
    const compiled = compileElement(source, 'page-spread-object');
    const code = compiled.code;
    expect(code).toMatch(/attributeValueOf\(\(attrs\.name\)\)/);
    expect(code).toMatch(/attributeValueOf\(\(attrs\["aria-label"\]\)\)/);
    expect(code).toMatch(/Boolean\(\(attrs\.required\)\)/);
    // The object is the documented setup SNAPSHOT: one local, no props-channel
    // subscription of its own.
    expect(code).toContain('const attrs = (');
    // Removal rule inherited from the attribute channel.
    expect(code).toContain('removeAttribute("aria-label")');
  });

  test('a function-valued object-literal member installs as an event handler', () => {
    const source =
      sidecar('page-spread-event', SPREAD_PROPERTIES) +
      'function EventSpread(props: { name: string; required: boolean; label: string; tone: string }) {\n' +
      '  const handlers = { onInput: () => props.tone };\n' +
      '  return <input id="event-spread" {...handlers} />;\n' +
      '}\n' +
      'export default EventSpread;\n';
    const compiled = compileElement(source, 'page-spread-event');
    expect(compiled.code).toMatch(/addEventListener\("input"/);
    // The handler value is the spread member, and it renders no SSR bytes.
    expect(compiled.code).toMatch(/const __oe_eventHandler\d+ = \(handlers\.onInput\)/);
    expect(compiled.code).not.toContain('onInput=');
  });
});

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

  test('a component spread through the whole typed props record reaches all three phase bodies', () => {
    const source =
      sidecar('page-spread-component', SPREAD_PROPERTIES) +
      'function Child(props: { name: string }) {\n  return <b>{props.name}</b>;\n}\n' +
      'function C(props: { name: string; required: boolean; label: string; tone: string }) {\n' +
      '  return <Child {...props} />;\n}\nexport default C;\n';
    const compiled = compileElement(source, 'page-spread-component');
    expect(compiled.code).toMatch(/\.\.\.\(props\)/);
    expect(compiled.ssrHostExport).toBe('C__ssrHost');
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
