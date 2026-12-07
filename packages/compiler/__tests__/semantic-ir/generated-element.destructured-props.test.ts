/**
 * A18-06 / #1820 (BL-4) — destructured props parameters, Node half.
 *
 * The A18-06 CRM app had to spell every shared field component as a named props
 * record because `function CustomerField({ name, required })` was refused: the
 * recipe lane required a named parameter and the island/page-root lane required
 * a named typed record (its sidecar cross-check ran on `props.<member>` reads).
 * The parameter now lowers onto the SAME named props record:
 *
 * - the model spells the props parameter as the compiler-owned record alias
 *   (`props`), so `props.member` remains the one access channel and the sidecar
 *   table cross-check is unchanged;
 * - every read of a destructured shorthand name is rewritten to the live
 *   `props.<member>` read (per-read getter semantics, matching the named record;
 *   a `const { a } = props` INSIDE the body keeps its documented snapshot
 *   semantics — TSX-03/TSX-28);
 * - islands/page roots keep their declared-properties gate, shared B2 recipe
 *   children keep their recipe admission, and the emitted phases are the same
 *   mount/claim/SSR surface as the named spelling (the two compile identically);
 * - unsupported pattern variants stay SOURCE-LOCATED refusals with codes: a
 *   a default value and a computed name; a
 *   destructured member that is not a typed/declared props member refuses at the
 *   props gate. A NESTED object pattern is admitted (A19-01): each bound
 *   identifier lowers to its full props-record access path.
 *
 * The browser phase proof is `generated-element.destructured-props.browser.test.ts`.
 */
import { describe, expect, test } from 'vitest';
import {
  compileFunctionModule,
  type FunctionModelComponent,
} from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { GENERATED_ELEMENT_IMPORT_CLASSIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { compileGeneratedRecipeModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/recipe-module.ts';
import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';

const FILE = '/proj/app/islands/page-destructured.tsx';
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

const PROPERTIES = "label: { default: '' }, count: { default: 0 }";

/** The issue shape: destructured prop members read directly in the body. */
const DESTRUCTURED_SOURCE =
  sidecar('page-destructured', PROPERTIES) +
  'function DestructuredPage({ label, count }: { label: string; count: number }) {\n' +
  '  return (\n' +
  '    <p id="destructured" data-count={count}>\n' +
  '      {label}:{count}\n' +
  '    </p>\n' +
  '  );\n' +
  '}\n' +
  'export default DestructuredPage;\n';

/** The same component spelled with the named record: must emit the same bytes. */
const NAMED_SOURCE =
  sidecar('page-destructured', PROPERTIES) +
  'function DestructuredPage(props: { label: string; count: number }) {\n' +
  '  return (\n' +
  '    <p id="destructured" data-count={props.count}>\n' +
  '      {props.label}:{props.count}\n' +
  '    </p>\n' +
  '  );\n' +
  '}\n' +
  'export default DestructuredPage;\n';

function frontend(source: string, file = FILE) {
  const result = compileFunctionModule(source, file, {
    importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  });
  expect(
    result.diagnostics,
    result.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.message}`).join('\n'),
  ).toEqual([]);
  expect(result.module).not.toBeNull();
  return result.module!;
}

function component(source: string, file = FILE): FunctionModelComponent {
  return frontend(source, file).components[0]!;
}

function compileElement(source: string, tag: string) {
  const compiled = compileGeneratedElementIfAdmitted(source, FILE, { site: { tag } });
  expect(compiled).not.toBeNull();
  return compiled!;
}

function compileError(source: string, tag = 'page-destructured'): CompiledElementError {
  try {
    compileGeneratedElementIfAdmitted(source, FILE, { site: { tag } });
  } catch (error) {
    expect(error).toBeInstanceOf(CompiledElementError);
    return error as CompiledElementError;
  }
  throw new Error('expected the generated element lane to refuse the source');
}

/** Whitespace-insensitive digested member-access spelling in the emitted text. */
function readsPropsMember(code: string, member: string): boolean {
  return new RegExp(`props\\s*\\.\\s*${member}\\b`).test(code);
}

describe('destructured props parameter — model + emitted phases', () => {
  test('the parameter lowers onto the named props record', () => {
    const model = component(DESTRUCTURED_SOURCE);
    expect(model.propsParam).toBe('props');
    // No destructured body-scope local is emitted: the members are props reads.
    expect(model.resources).toEqual([]);
  });

  test('every phase reads the live props member', () => {
    const compiled = compileElement(DESTRUCTURED_SOURCE, 'page-destructured');
    const code = compiled.code;
    expect(compiled.ssrHostExport).toBe('DestructuredPage__ssrHost');
    // Mount, claim and SSR each reference the props record member.
    expect(readsPropsMember(code, 'label')).toBe(true);
    expect(readsPropsMember(code, 'count')).toBe(true);
    // The record alias exists in every dynamic phase.
    expect(code).toContain('const props = __oe_props;');
    // A tracked slot on a destructured read subscribes through propDeps exactly
    // like the named spelling does for `props.count`.
    expect(code).toContain('propsChanged');
    expect(code).toContain('propDeps');
  });

  test("the destructured spelling keeps the named spelling's producer surface and channels", () => {
    const destructured = compileElement(DESTRUCTURED_SOURCE, 'page-destructured');
    const named = compileElement(NAMED_SOURCE, 'page-destructured');
    // Same claim/SSR surface (the phase contract is the model's, not the
    // parameter spelling's).
    expect(destructured.ssrHostExport).toBe(named.ssrHostExport);
    expect(destructured.code).toContain('DestructuredPage__claim(');
    // One `props` subscription channel per expression, exactly like the named
    // record: no destructured local name leaks into the emitted binding text.
    const subscriptionLabels = (code: string): string[] =>
      [...code.matchAll(/bindSignalWrites\([^)]*?"([^"]+)"/g)].map((match) => match[1]!);
    expect(subscriptionLabels(destructured.code)).toEqual(subscriptionLabels(named.code));
    expect(subscriptionLabels(destructured.code)).not.toContain('label');
    expect(subscriptionLabels(destructured.code)).not.toContain('count');
  });

  test('a renamed member lowers to its authored property name', () => {
    const renamed =
      sidecar('page-destructured-renamed', PROPERTIES) +
      'function RenamedPage({ label: title, count: total }: { label: string; count: number }) {\n' +
      '  return <p id="renamed">{title}:{total}</p>;\n' +
      '}\n' +
      'export default RenamedPage;\n';
    const compiled = compileGeneratedElementIfAdmitted(renamed, FILE, {
      site: { tag: 'page-destructured-renamed' },
    });
    expect(compiled).not.toBeNull();
    // The local spelling never reaches the emitted module; the record member does.
    expect(readsPropsMember(compiled!.code, 'label')).toBe(true);
    expect(readsPropsMember(compiled!.code, 'count')).toBe(true);
    // Neither the local spelling nor its subscription label reaches the module.
    expect(compiled!.code).not.toMatch(/\btitle\b/);
    expect(compiled!.code).not.toMatch(/\btotal\b/);
  });

  test("a body `const { a } = props` stays outside this lane's body grammar", () => {
    // The parameter-level destructuring above is the ADMITTED shape. A
    // destructuring DECLARATION inside the body remains outside the
    // component-body statement grammar (it is not part of #1820), so it stays a
    // source-located refusal instead of silently reading a snapshot.
    const snapshot =
      sidecar('page-destructured-snapshot', PROPERTIES) +
      'function SnapshotPage(props: { label: string; count: number }) {\n' +
      '  const { label } = props;\n' +
      '  return <p id="snapshot">{label}:{props.count}</p>;\n' +
      '}\n' +
      'export default SnapshotPage;\n';
    const error = compileError(snapshot, 'page-destructured-snapshot');
    expect(error.diagnostics[0]!.code).toBe('OEC9042');
    expect(error.diagnostics[0]!.message).toContain('only plain identifier declarations');
  });
});

describe('destructured props parameter — shared B2 recipe child', () => {
  const CHILD_SOURCE =
    'export function TextField({ name, required }: { name: string; required: boolean }) {\n' +
    '  return <input id="field" name={name} required={required} />;\n' +
    '}\n';

  test('the recipe child lane admits the destructured parameter', () => {
    const compiled = compileGeneratedRecipeModuleIfAdmitted(CHILD_SOURCE, RECIPE_FILE, {
      recipeModule: { components: ['TextField'] },
    });
    expect(compiled).not.toBeNull();
    expect(compiled!.components.map((entry) => entry.name)).toEqual(['TextField']);
    expect(compiled!.code).toContain('const props = __oe_props;');
    expect(readsPropsMember(compiled!.code, 'name')).toBe(true);
    expect(readsPropsMember(compiled!.code, 'required')).toBe(true);
  });

  test('the recipe child preserves an ordinary rest snapshot', () => {
    const compiled = compileGeneratedRecipeModuleIfAdmitted(
      'export function Child({ ...rest }: { name: string }) { return <input name={rest.name} />; }',
      RECIPE_FILE,
      { recipeModule: { components: ['Child'] } },
    );
    expect(compiled?.code).toContain('const { ...rest } = __oe_props;');
  });

  test('the child lane keeps refusing unsupported pattern variants at the frontend', () => {
    for (const pattern of ['{ name = String(1) }']) {
      const source =
        `export function Child(${pattern}: { name: string }) {\n` +
        '  return <input name={name} />;\n' +
        '}\n';
      let thrown: CompiledElementError | null = null;
      try {
        compileGeneratedRecipeModuleIfAdmitted(source, RECIPE_FILE, {
          recipeModule: { components: ['Child'] },
        });
      } catch (error) {
        thrown = error as CompiledElementError;
      }
      expect(thrown, pattern).toBeInstanceOf(CompiledElementError);
      expect(thrown!.diagnostics[0]!.code, pattern).toBe('OEC9042');
    }
  });
});

describe('destructured props parameter — source-located refusals', () => {
  const cases: ReadonlyArray<{ label: string; body: string; code: string; message: string }> = [
    {
      label: 'reserved rest binding',
      body: 'function C({ label, ...__oe_props }: { label: string; count: number }) { return <p>{label}</p>; }',
      code: 'OEIR_GENERATED_ELEMENT_PROPS_TYPE_UNSUPPORTED',
      message: 'reserved for generated code',
    },
    {
      label: 'default value',
      body: 'function C({ label = String(1) }: { label: string }) { return <p>{label}</p>; }',
      code: 'OEIR_GENERATED_ELEMENT_PROPS_TYPE_UNSUPPORTED',
      message: 'default value',
    },
  ];
  for (const entry of cases) {
    test(`a ${entry.label} refuses at the authored span`, () => {
      const source =
        sidecar(`page-destructured-${entry.label.replace(/ /g, '-')}`, PROPERTIES) +
        `${entry.body}\nexport default C;\n`;
      const error = compileError(source, `page-destructured-${entry.label.replace(/ /g, '-')}`);
      const diagnostic = error.diagnostics[0]!;
      expect(diagnostic.code).toBe(entry.code);
      expect(diagnostic.message).toContain(entry.message);
      // Located at the authored pattern element, not at 1:1.
      expect(diagnostic.line).toBeGreaterThan(1);
    });
  }

  test('a nested pattern lowers every binding to its full props-record path', () => {
    // A19-01 contract change: a NESTED object pattern element is the same
    // statement one level deeper. Each bound identifier reads the FULL access
    // path (`props.nested.label`) so the reactive dependency stays the OUTERMOST
    // member — one props member, one subscription.
    const nested =
      sidecar('page-destructured-nested', "nested: { attribute: false, default: { label: '' } }") +
      'function NestedPage({ nested: { label } }: { nested: { label: string } }) {\n' +
      '  return <p id="nested">{label}</p>;\n' +
      '}\n' +
      'export default NestedPage;\n';
    const compiled = compileGeneratedElementIfAdmitted(nested, FILE, {
      site: { tag: 'page-destructured-nested' },
    });
    expect(compiled).not.toBeNull();
    // The full path is read, not a one-level member.
    expect(compiled!.code).toMatch(/props\s*\.\s*nested\s*\.\s*label\b/);
    expect(compiled!.code).not.toMatch(/props\s*\.\s*label\b/);
    // The nested binding is one props read of the OUTERMOST member: no host
    // binding is demanded for the local spelling.
    const subscriptionLabels = (code: string): string[] =>
      [...code.matchAll(/bindSignalWrites\([^)]*?"([^"]+)"/g)].map((match) => match[1]!);
    expect(subscriptionLabels(compiled!.code)).not.toContain('label');
  });

  test('a destructured member absent from the typed members refuses at the props gate', () => {
    const source =
      sidecar('page-destructured-typo', PROPERTIES) +
      'function TypoPage({ label, ghost }: { label: string; count: number }) {\n' +
      '  return <p>{label}</p>;\n' +
      '}\n' +
      'export default TypoPage;\n';
    const error = compileError(source, 'page-destructured-typo');
    expect(error.diagnostics[0]!.code).toBe('OEIR_GENERATED_ELEMENT_PROPS_TYPE_UNSUPPORTED');
    expect(error.diagnostics[0]!.message).toContain('"ghost"');
  });

  test('an island root without a declared table still refuses as undeclared props', () => {
    const source =
      "import { defineIslandConfig } from '@openelement/router';\n" +
      "export const openElement = defineIslandConfig({ tag: 'page-destructured-bare', root: 'shadow' });\n" +
      'function BarePage({ label }: { label: string }) {\n' +
      '  return <p>{label}</p>;\n' +
      '}\n' +
      'export default BarePage;\n';
    const error = compileError(source, 'page-destructured-bare');
    expect(error.diagnostics[0]!.code).toBe('OEIR_GENERATED_ELEMENT_UNDECLARED_PROPS');
    // The message names the AUTHORED pattern, not the merged record alias.
    expect(error.diagnostics[0]!.message).toContain('{ label }');
  });

  test('the pattern is refused when the parameter shape is not a props record', () => {
    const source =
      sidecar('page-destructured-array', PROPERTIES) +
      'function ArrayPage([label]: [string]) {\n' +
      '  return <p>{label}</p>;\n' +
      '}\n' +
      'export default ArrayPage;\n';
    const error = compileError(source, 'page-destructured-array');
    // The island/page-root lane reports through its props gate; a hostless
    // module would report the same shape as `OEC9040` at the frontend.
    expect(error.diagnostics[0]!.code).toBe('OEIR_GENERATED_ELEMENT_PROPS_TYPE_UNSUPPORTED');
    expect(error.diagnostics[0]!.message).toContain('identifier or an object pattern');
  });
});

test('a retained child initializes its formal rest snapshot in the instance factory', () => {
  const tag = 'page-rest-retained-child';
  const source =
    sidecar(tag, PROPERTIES) +
    `
function Child({ label: name, ...rest }: { label: string; count: number }) {
  return <span>{name}:{rest.count}</span>;
}
export default function C(props: { label: string; count: number }) {
  return <div><Child label={props.label} count={props.count}/></div>;
}
`;
  const artifact = compileGeneratedElementIfAdmitted(source, 'page-rest-retained-child.tsx', {
    site: { tag, root: 'shadow' },
  });
  expect(artifact?.code).toMatch(/retainChildInstance[^\n]+=> Child__setup/);
  expect(artifact?.code).not.toMatch(/retainChildInstance[^\n]+=> \(\{\}\)/);
});
