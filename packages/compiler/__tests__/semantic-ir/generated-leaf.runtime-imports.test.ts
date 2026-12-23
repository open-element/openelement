import { expect, test } from 'vitest';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import {
  generateLeafModule,
  GENERATED_LEAF_RUNTIME_SPECIFIER,
} from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { FILE, generate } from './generated-leaf-testlib.ts';

const helperSpellings =
  '.propDepsFor reconcileEachEntries( beginInstancePass( endInstancePass( joinInstancePass( ' +
  'retainChildInstance( releaseChildInstance( releaseUnderStructuralScope( runUntracked( guardUpdate( ' +
  '= signal(( = computed( leafClaimMismatch( leafRuntimeError( createRenderContextScope( ' +
  'nestedHost( isExpandedLightRootHost( assertNestedHostStaticAttributeSeed( ' +
  'assertStaticAttributeSeed( assertElementInHtmlNamespace( assertElementInNamespace( ' +
  'classValueOf( selectOptionSelected( selectOptionValue( escapeText( escapeAttrValue( ' +
  'MARKERS.each emitComment( markerText( rangeMarker( slotAnchorMarker( textSlotMarker( ' +
  'assertTextSlotMarker( assertWhenAnchor( assertWhenEndMarker( isWhenEndMarker( ' +
  'assertEachAnchor( assertEachEndMarker( parseEntryKeyMarker( readEntryKeyMarker( ' +
  'entrySeedMismatch( entryKeyMarker( encodeListKey( tryEncodeListKey( ' +
  'claimRecipe( claimStaticSiblingRange( openStaticSiblingDirectory( ' +
  '__oe_matchListEntries( __oe_indexListEntries(';

function runtimeImport(module: string): string | undefined {
  return module
    .split('\n')
    .find((line) => line.startsWith('import ') && line.includes(GENERATED_LEAF_RUNTIME_SPECIFIER));
}

test.each([
  ['JSX text', (value: string) => `<p>${value}</p>`],
  ['JSX attribute', (value: string) => `<p title="${value}" />`],
  ['string expression', (value: string) => `<p>{${JSON.stringify(value)}}</p>`],
  ['template expression', (value: string) => `<p>{\`\n${value}\n__oe_bindPropWrites(\`}</p>`],
])('authored %s cannot request generated capabilities', (_syntax, render) => {
  const baseline = generate(`function C() { return ${render('plain')}; }`);
  const result = generate(`function C() { return ${render(helperSpellings)}; }`);
  expect(baseline.diagnostics).toEqual([]);
  expect(result.diagnostics).toEqual([]);
  expect(runtimeImport(result.module!)).toBe(runtimeImport(baseline.module!));
  expect(result.hostFeatures?.ledger).toBe(false);
  expect(result.module).toContain(
    'bindings: __oe_host.bindings, propDeps: [], retained: __oe_host.retained };',
  );
  expect(result.module).not.toMatch(
    /^function __oe_(?:bindPropWrites|matchListEntries|indexListEntries)\(/m,
  );
});

test('authored property and method names cannot request generated capabilities', () => {
  const result = generate(`function C() {
    const authored = { reconcileEachEntries() { return 'label'; }, propDepsFor: 'title' };
    return <p title={authored.propDepsFor}>{authored.reconcileEachEntries()}</p>;
  }`);
  expect(result.diagnostics).toEqual([]);
  expect(runtimeImport(result.module!)).not.toContain('reconcileEachEntries');
  expect(result.module).toContain(
    'bindings: __oe_host.bindings, propDeps: [], retained: __oe_host.retained };',
  );
});

test('compiler-generated keyed placement and component refs request their capabilities', () => {
  const result = generate(`import { signal } from '@openelement/element';
    function Row(props) { return <p>{props.text}</p>; }
    function C() {
      const label = signal('label');
      const items = signal([]);
      return <section><Row text={label.value} />
        <ul>{items.value.map((item) => <li key={item.id}>{item.label}</li>)}</ul>
      </section>;
    }`);
  expect(result.diagnostics).toEqual([]);
  expect(runtimeImport(result.module!)).toContain('reconcileEachEntries');
  expect(result.module).toContain('function __oe_matchListEntries(');
  expect(result.module).toContain(
    'propDeps: [], propDepsFor: __oe_host.propDepsFor, retained: __oe_host.retained };',
  );
  expect(result.module).toContain('.propDepsFor?.child([["text", [label], []]])');
});

function generateWithImport(source: string) {
  const front = compileFunctionModule(source, FILE, {
    importClassifier: {
      classifySymbol: () => 'value',
      classifyValue: () => 'plain',
      classifyCall: () => undefined,
    },
  });
  expect(front.diagnostics).toEqual([]);
  return generateLeafModule(front.module!);
}

test.each(['Map', 'Set', 'TypeError', 'undefined', 'displayValue', 'document', 'escapeText'])(
  'rejects an emitted %s import that would capture a generated name at the authored read',
  (name) => {
    const source = `import { format as ${name} } from './format.ts';
      function Row(props) {
        return <ul>{props.items.map(item => <li key={item.id}>{${name}(item)}</li>)}</ul>;
      }`;
    const result = generateWithImport(source);
    expect(result.diagnostics).toMatchObject([
      { code: 'OEIR_LEAF_INVALID_BINDING', span: { start: source.indexOf(name + '(item)') } },
    ]);
    expect(result.module).toBeNull();
  },
);

test('unused bindings and globals outside the emitted feature set do not collide', () => {
  const result =
    generateWithImport(`import { a as Map, b as Set, c as displayValue } from './format.ts';
    const escapeText = 'unused';
    function Row(props) { return <p>{Map(Set(props.value))}</p>; }`);
  expect(result.diagnostics).toEqual([]);
  expect(result.module).toContain('import { a as Map }');
  expect(result.module).toContain('import { b as Set }');
  expect(result.module).not.toContain('c as displayValue');
  expect(result.module).not.toContain('__oe_runtime_');
});
