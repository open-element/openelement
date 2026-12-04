import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import { expect, test } from 'vitest';
import { element } from '../../src/vite.ts';
import {
  compileGeneratedElementForVite,
  compileGeneratedElementIfAdmitted,
} from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import type { CompiledElementSourceMap } from '../../src/internal/compiler/semantic-core/source-map.ts';

const site = { tag: 'proof-counter' };
const file = 'counter.tsx';
const marker =
  "export const openElement = { tag: 'proof-counter', hydrate: 'only', root: 'shadow' };";

function transform(code: string): Promise<{ code: string; map: CompiledElementSourceMap }> {
  const plugin = element({ workspaceRoot: '/app', generatedElementSite: () => site });
  const hook = plugin.transform as unknown as (
    this: { error(error: unknown): never },
    code: string,
    id: string,
  ) => Promise<{ code: string; map: CompiledElementSourceMap }>;
  return hook.call(
    {
      error(error) {
        throw error;
      },
    },
    code,
    `/app/${file}`,
  );
}

test('preserves a native module preamble around a retained function binding', async () => {
  const before = `import './before.ts';
import { order } from './state.ts';
import './after.ts';
const prefix: string = 'ready';
order.push(label('module'));`;
  const root =
    'export default function Counter() { return <button>{label("component")}</button>; }';
  const helper = `function label(value: string) {
  return prefix + value + order.join(',');
}
order.push('end');`;
  const source = [marker, before, root, helper].join('\n');
  const result = await transform(source);
  const lines = result.code.split('\n');
  expect(lines.slice(1, 6).join('\n')).toBe(before);
  expect(lines.slice(7, 11).join('\n')).toBe(helper);
  expect(lines[0]?.trim()).toBe(';');
  expect(lines[6]?.trim()).toBe(';');
  const generatedCall = /label\s*\(\s*"component"\s*\)/;
  expect(result.code).toMatch(generatedCall);
  expect(result.code).not.toContain('__oe_requireBinding("label")');
  expect(result.code.match(/from '.\/state.ts'/g)).toHaveLength(1);
  const helperLine =
    result.code.split('\n').findIndex((line) => line.includes('return prefix')) + 1;
  const useLine = result.code.split('\n').findIndex((line) => generatedCall.test(line)) + 1;
  const map = new TraceMap(result.map);
  expect(originalPositionFor(map, { line: helperLine, column: 2 })).toMatchObject({
    source: file,
    line: 9,
    column: 2,
  });
  expect(
    originalPositionFor(map, {
      line: useLine,
      column: result.code.split('\n')[useLine - 1]!.indexOf('label'),
    }),
  ).toMatchObject({
    source: file,
    line: 7,
    column: root.indexOf('label'),
  });
});

test('keeps admitted sites byte-identical when no module helper is needed', async () => {
  const source = `${marker}\nfunction label() { return 'module'; }\nexport default function Counter() { const label = 'local'; return <button>{label}</button>; }`;
  const direct = compileGeneratedElementIfAdmitted(source, file, { site });
  expect((await transform(source)).code).toBe(direct!.code);
});

test.each([
  `const label = () => 'dynamic';`,
  `function label() { return Counter.name; }`,
  `function label() { return String(openElement.root); }`,
  `function label() { return 'ready'; }\nconst runtimeJsx = <span />;`,
  `function label() { return 'ready'; }\nconst displayValue = 'collision';`,
])('leaves unsupported preambles refused: %s', async (helper) => {
  const source = `${marker}\n${helper}\nexport default function Counter() { return <button>{label()}</button>; }`;
  await expect(transform(source)).rejects.toThrow('OEIR_GENERATED_ELEMENT_UNBOUND_BINDING');
});

test('keeps native literal text and maps the generated call after raw line separators', async () => {
  const helper = 'function label() { return `a\u2028b`; }';
  const root = 'export default function Counter() { return <button>{label()}</button>; }';
  const source = [marker, helper, root, ''].join('\r');
  const result = await transform(source);
  expect(result.code).toContain(helper);
  const lines = result.code.split(/\r\n|[\r\n\u2028\u2029]/);
  const callIndex = lines.findIndex(
    (line) => /label\s*\(\s*\)/.test(line) && line.includes('displayValue'),
  );
  expect(
    originalPositionFor(new TraceMap(result.map), {
      line: callIndex + 1,
      column: lines[callIndex]!.indexOf('label'),
    }),
  ).toMatchObject({ source: file, line: 4, column: root.indexOf('label') });
});

test.each([
  [`const document = undefined; function label() { return 'ready'; }`, 'label()', 'document', 7],
  [`const String = undefined; function label() { return 'ready'; }`, 'label()', 'String', 7],
  [`function String() { return 'ready'; }`, 'String()', 'String', 10],
])(
  'refuses a module binding that captures a generated runtime read: %s',
  async (preamble, call, name, column) => {
    const source = `${marker}\n${preamble}\nexport default function Counter() { return <button>{${call}}</button>; }`;
    await expect(transform(source)).rejects.toThrow(
      `counter.tsx:2:${column} - error OEIR_GENERATED_ELEMENT_UNBOUND_BINDING: module binding '${name}'`,
    );
  },
);

test('allows an authored helper to shadow an unreferenced global', async () => {
  const source = `${marker}\nfunction Object() { return 'ready'; }\nexport default function Counter() { return <button>{Object()}</button>; }`;
  expect((await transform(source)).code).toMatch(/Object\s*\(\s*\)/);
});

test('allows a helper-local binding with the spelling of a generated global', async () => {
  const source = `${marker}\nfunction label() { const document = 'ready'; return document; }\nexport default function Counter() { return <button>{label()}</button>; }`;
  expect((await transform(source)).code).toContain("const document = 'ready'");
});

test('checks globals in the server producer as well as mount and claim', async () => {
  const source = `${marker}\nfunction label() { return true; }\nexport default function Counter() { return <select value="a" multiple={label()}><option value="a">A</option></select>; }`;
  expect((await transform(source)).code).toMatch(/Boolean\(\(/);
  await expect(
    transform(source.replace('function label', 'const Boolean = undefined; function label')),
  ).rejects.toThrow(
    "counter.tsx:2:7 - error OEIR_GENERATED_ELEMENT_UNBOUND_BINDING: module binding 'Boolean'",
  );
});

const canonicalEventSource = `import { defineIslandConfig } from '@openelement/router';
import { onError, signal as makeSignal } from '@openelement/element';
export const openElement = defineIslandConfig({root: 'shadow', ssr: true});
let clicks = 0;
export default function Counter() {
  const count = makeSignal(1);
  onError(() => {});
  return <button onClick={clicked}>{count.value}</button>;
}
async function clicked() {
  await Promise.resolve();
  clicks += 1;
  return clicked;
}`;

test('canonical project analysis and native Vite transform share one module event proof', async () => {
  const analysis = compileGeneratedElementForVite(
    canonicalEventSource,
    file,
    { site, componentModules: () => null },
    () => undefined,
    false,
  );
  const emitted = await transform(canonicalEventSource);
  expect(analysis?.code).toBe(emitted.code);
  expect(analysis?.ssrHostExport).toBe('Counter__ssrHost');
  expect(emitted.code.match(/async function clicked/g)).toHaveLength(1);
  expect(emitted.code).toContain('let clicks = 0;');
  expect(emitted.code).not.toMatch(/requireBinding\("clicked"\)/);
  expect(emitted.code).toMatch(/\.catch\(/);
  expect(() => compileGeneratedElementIfAdmitted(canonicalEventSource, file, { site })).toThrow(
    /OEIR_GENERATED_ELEMENT_UNBOUND_BINDING/,
  );
});

test.each([
  ['const escape = clicked;', /OEIR_GENERATED_ELEMENT_UNBOUND_BINDING/],
  ['let document = 0;', /module binding 'document' would shadow a global/],
])('keeps a canonical module event with %s refused', async (preamble, diagnostic) => {
  await expect(
    transform(canonicalEventSource.replace('let clicks = 0;', `let clicks = 0; ${preamble}`)),
  ).rejects.toThrow(diagnostic);
});

test('a canonical event keeps the existing generated binding collision refusal', async () => {
  const source = canonicalEventSource
    .replace('signal as makeSignal', 'signal')
    .replace('makeSignal(1)', 'signal(1)');
  await expect(transform(source)).rejects.toThrow(/OEIR_GENERATED_ELEMENT_UNBOUND_BINDING/);
});

const compositionMarker = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({root: 'shadow', ssr: true});`;
const composedListener = 'async function handle() { await globalThis.Promise.resolve(); }';

function compileComposition(afterMarker: string, content: string, setup = '') {
  return compileGeneratedElementForVite(
    `${compositionMarker}
${afterMarker}
${composedListener}
export default function Root() { ${setup} return <main><button onClick={handle}>ok</button>${content}</main>; }`,
    file,
    { site, componentModules: () => ({ moduleId: 'child.tsx', components: ['Child'] }) },
    () => undefined,
    false,
  );
}

test.each([
  ['direct', '', ''],
  ['same module', 'function Child() { return <b>local</b>; }', '<Child />'],
  ['recipe module', "import { Child } from './child.tsx';", '<Child />'],
])('retains the same native event for a %s generated leaf', (_, declarations, content) => {
  const artifact = compileComposition(declarations, content);
  expect(artifact?.ssrHostExport).toBe('Root__ssrHost');
  expect(artifact?.code.match(/async function handle/g)).toHaveLength(1);
  expect(artifact?.code).not.toContain('function Child()');
  expect(artifact?.code).not.toContain('requireBinding("handle")');
});

test('rewrites a recipe import once at its native position and rebases later same-line tokens', () => {
  const source = [
    "import './before.ts';",
    "import { Child } from './child.tsx'; const counted = 0;",
    "import './after.ts';",
  ].join('\n');
  const artifact = compileComposition(source, '<Child />')!;
  expect(artifact.code.match(/from '\.\/child\.tsx'/g)).toHaveLength(1);
  const lines = artifact.code.split('\n');
  expect(lines[2]).toBe("import './before.ts';");
  expect(lines[3]).toContain(
    "import { __oe_component_Child as __oe_extComponent0 } from './child.tsx';",
  );
  expect(lines[4]).toBe("import './after.ts';");
  expect(
    originalPositionFor(new TraceMap(artifact.map!), {
      line: 4,
      column: lines[3]!.indexOf('const counted'),
    }),
  ).toMatchObject({ source: file, line: 4, column: 37 });
});

test.each([
  ['function Child() { return <b/>; } const escape = Child;', /removed binding 'Child'/],
  ['export function Child() { return <b/>; }', /also exported as a JavaScript value/],
  ['function Child() { return <b/>; } export { Child };', /cannot export a component/],
  ["import { Child, clock } from './child.tsx';", /must preserve its native import edge/],
])('refuses an unproved native composition: %s', (declarations, diagnostic) => {
  expect(() => compileComposition(declarations, '<Child />')).toThrow(diagnostic);
});

const registryImport = "import { Child } from './child.tsx';";
const registryTable = 'const registry = { child: Child };';
const registrySelection = "const View = registry['child'];";

test.each(['root', 'module'])(
  'retains an async module function with a %s-scope registry',
  (scope) => {
    const artifact = compileComposition(
      scope === 'root' ? registryImport : `${registryImport} ${registryTable}`,
      '<View />',
      scope === 'root' ? `${registryTable} ${registrySelection}` : registrySelection,
    )!;
    expect(artifact.ssrHostExport).toBe('Root__ssrHost');
    expect(artifact.code.match(/async function handle/g)).toHaveLength(1);
    expect(artifact.code.match(/from '\.\/child\.tsx'/g)).toHaveLength(1);
    expect(artifact.code).not.toContain(registryTable);
  },
);

test('still locates an escaped registry at its authored use', () => {
  const declarations = `${registryImport} ${registryTable}
const escaped = registry;`;
  expect(() => compileComposition(declarations, '<View />', registrySelection)).toThrow(
    /counter\.tsx:4:17 .*a component registry may only be read by its JSX selection/,
  );
});

test('locates a registry that shares its declaration with another module initializer', () => {
  const declarations = `${registryImport}
const registry = { child: Child }, native = globalThis.String('keep');`;
  expect(() => compileComposition(declarations, '<View />', registrySelection)).toThrow(
    /counter\.tsx:4:7 .*needs a standalone const statement for its erased component registry/,
  );
});
