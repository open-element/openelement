import { expect, test } from 'vitest';
import {
  compileGeneratedElementCrossModuleIfAdmitted,
  compileGeneratedElementIfAdmitted,
} from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { analyzeGeneratedComponentModule } from '../../src/internal/compiler/semantic-ir/generated-element/component-modules.ts';

const file = 'registry.tsx';
const tag = 'oe-registry';
const moduleStart = `
import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({root: 'shadow', ssr: true, properties: {kind: {}, label: {}}});
`;
const localComponents = `
function Basic(props: {label: string}) { return <p>{props.label}</p>; }
function Pro(props: {label: string}) { return <b>{props.label}</b>; }
function Enterprise(props: {label: string}) { return <em>{props.label}</em>; }
`;
const table = 'const registry = {basic: Basic, pro: Pro, enterprise: Enterprise, alias: Pro};';

function source(atModule: string, atSetup = '', beforeReturn = ''): string {
  return `${moduleStart}${atModule}
    export default function Root(props: {kind: string; label: string}) {
      ${atSetup}
      const kind = props.kind as keyof typeof registry;
      const View = registry[kind];
      ${beforeReturn}
      return <View {...props} />;
    }
  `;
}

test('the same finite case facts discover three imported recipes and coalesce a repeated target', () => {
  const imports = ['Basic', 'Pro', 'Enterprise'].map(
    (name) => `import {${name}} from './${name}.tsx';`,
  );
  const result = analyzeGeneratedComponentModule(source(imports.join('\n') + table), file);
  expect(result?.imports.map(({ specifier }) => specifier)).toEqual([
    './Basic.tsx',
    './Pro.tsx',
    './Enterprise.tsx',
  ]);
});

test('two aliases of one imported export share one registry arm', () => {
  const result = analyzeGeneratedComponentModule(
    source(`
    import { Child as Basic, Child as Pro } from './same.tsx';
    import { Enterprise } from './Enterprise.tsx';
    ${table}
  `),
    file,
  );
  expect(result?.imports.map(({ local, specifier }) => [local, specifier])).toEqual([
    ['Basic', './same.tsx'],
    ['Enterprise', './Enterprise.tsx'],
  ]);
});

test('a non-hoisted target cannot lose its authored initialization boundary', () => {
  const input = source(`
    const registry = {basic: Basic};
    const Basic = () => <p>deferred</p>;
  `);
  expect(() =>
    compileGeneratedElementIfAdmitted(input, file, { site: { tag, root: 'shadow' } }),
  ).toThrow(/OEIR_LEAF_UNKNOWN_COMPONENT/);
});

test.each([false, true])('one captured setup lookup at module=%s', (atModule) => {
  const input = atModule ? source(localComponents + table) : source(localComponents, table);
  const artifact = compileGeneratedElementIfAdmitted(input, file, {
    site: { tag, root: 'shadow' },
  });
  expect(artifact?.ssrHostExport).toBe('Root__ssrHost');
  expect(artifact?.code.match(/\["alias"\]: 1/g)?.length).toBe(2);
  expect(artifact?.code).toContain('((View) ?? -1) + 3');
});

test.each([
  ['getter', 'const registry = {basic: Basic, get pro() { return Pro; }};', ''],
  ['computed', "const registry = {basic: Basic, ['pro']: Pro};", ''],
  ['spread', 'const registry = {basic: Basic, ...{pro: Pro}};', ''],
  ['write', table, 'registry.pro = Basic;'],
  ['escape', table, 'String(registry);'],
])('a registry with %s stays outside the finite recipe path', (_, declaration, escape) => {
  const input = source(localComponents + declaration + escape);
  expect(() =>
    compileGeneratedElementIfAdmitted(input, file, { site: { tag, root: 'shadow' } }),
  ).toThrow(
    escape === ''
      ? /OEIR_LEAF_UNKNOWN_COMPONENT/
      : /registry.tsx:\d+:\d+ - error OEC9042: a component registry may only be read by its JSX selection/,
  );
});

test('the captured selector cannot be read as a JavaScript component value', () => {
  const input = source(localComponents + table, '', 'String(View);');
  expect(() =>
    compileGeneratedElementIfAdmitted(input, file, { site: { tag, root: 'shadow' } }),
  ).toThrow(/a component choice may only be used as a JSX tag/);
});

test('a direct JSX-slot IIFE uses the existing tracked branch owner', () => {
  const input = `${moduleStart}
    import { signal } from '@openelement/element';
    ${localComponents}
    ${table}
    export default function Root(props: {kind: string; label: string}) {
      const kind = signal(props.kind);
      return <main>{(() => {
        const View = registry[kind.value as keyof typeof registry];
        return <View {...props} />;
      })()}</main>;
    }
  `;
  const artifact = compileGeneratedElementIfAdmitted(input, file, {
    site: { tag, root: 'shadow' },
  });
  expect(artifact?.ssrHostExport).toBe('Root__ssrHost');
  expect(artifact?.code).toMatch(/const __oe_whenThen\d+ = \{ __proto__: null, 3: /u);
  expect(artifact?.code).toContain('bindSignalWrites');
  expect(artifact?.code).toContain('["alias"]: 4');
});

test.each([
  {
    name: 'alternate specifiers',
    imports: "import { Child } from './child.tsx'; import { Child as Alias } from './child';",
    importCount: 1,
    canonicalization: /registryResult\d+Aliases = \{ __proto__: null, 4: 3 \}/u,
  },
  {
    name: 'distinct export names',
    imports: "import { Child, ChildAlias as Alias } from './child.tsx';",
    importCount: 2,
    canonicalization:
      /registryEntries\d+ = \{ __proto__: null, 3: __oe_extComponent0, 4: __oe_extComponent1 \}/u,
  },
])(
  'a tracked owner uses canonical entry identity for $name',
  ({ imports, importCount, canonicalization }) => {
    const input = `${moduleStart}
    import { signal } from '@openelement/element';
    ${imports}
    const registry = {child: Child, alias: Alias};
    export default function Root(props: {kind: string; label: string}) {
      const kind = signal(props.kind);
      return <main>{(() => {
        const View = registry[kind.value as keyof typeof registry];
        return <View {...props} />;
      })()}</main>;
    }
  `;
    const artifact = compileGeneratedElementCrossModuleIfAdmitted(input, file, {
      site: { tag, root: 'shadow' },
      componentModules: () => ({ moduleId: 'child.tsx', components: ['Child', 'ChildAlias'] }),
    });
    expect(
      artifact?.code.match(/import \{ __oe_component_(?:Child|ChildAlias) as /gu),
    ).toHaveLength(importCount);
    expect(artifact?.code).toMatch(canonicalization);
  },
);

test('a tracked IIFE that observes the selected value cannot erase its lexical binding', () => {
  const input = `${moduleStart}
    ${localComponents}
    ${table}
    export default function Root(props: {kind: string; label: string}) {
      return <main>{(() => {
        const View = registry[props.kind as keyof typeof registry];
        return <View {...props} label={String(View)} />;
      })()}</main>;
    }
  `;
  expect(() =>
    compileGeneratedElementIfAdmitted(input, file, { site: { tag, root: 'shadow' } }),
  ).toThrow(/a component choice may only be used as a JSX tag/);
});

test.each(['snapshot', 'tracked'])(
  'a %s registry emits at most one builder per arm and phase',
  (mode) => {
    const count = 6;
    const functions = Array.from(
      { length: count },
      (_, index) =>
        `function Child${index}(props: {label: string}) { return <p>{props.label}</p>; }`,
    ).join('\n');
    const entries = Array.from({ length: count }, (_, index) => `key${index}: Child${index}`);
    const declarations = `${functions}\nconst registry = {${entries.join(', ')}};`;
    const input =
      mode === 'snapshot'
        ? source(declarations)
        : `${moduleStart}
       import { signal } from '@openelement/element';
       ${declarations}
       export default function Root(props: {kind: string; label: string}) {
         const kind = signal(props.kind);
         return <main>{(() => {
           const View = registry[kind.value as keyof typeof registry];
           return <View {...props} />;
         })()}</main>;
       }`;
    const artifact = compileGeneratedElementIfAdmitted(input, file, {
      site: { tag, root: 'shadow' },
    });
    expect(artifact?.ssrHostExport).toBe('Root__ssrHost');
    expect(artifact?.code.match(/function __oe_when(?:Then|Else)\d+\(/gu)).toHaveLength(count * 2);
    expect(artifact?.code.match(/function __oe_when(?:Then|Else)Claim\d+\(/gu)).toHaveLength(count);
  },
);
