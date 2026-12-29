import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

// These cases boot real Vite dev servers and wait on file-watcher/transform
// round-trips; the 5 s default times out under the coverage gate's load.
vi.setConfig({ testTimeout: 30_000 });
import { build, createServer, type DevEnvironment, type InlineConfig, type Plugin } from 'vite';
import ts from 'typescript';
import { compiledElementPlugin } from '../../src/compiler.ts';
import { element } from '../../src/vite.ts';
import { createCompilerTypeProjects } from '../../src/internal/compiler/project-props-types.ts';
import { resolvePropsTypeMembers } from '../../src/internal/compiler/semantic-core/props-type.ts';
import {
  isAbsoluteModulePath,
  moduleFileDirectory,
  toPosixModulePath,
} from '../../src/internal/compiler/vite-module-path.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

const counterBody = `export const openElement = { tag: 'proof-counter', hydrate: 'only', root: 'shadow', properties: { label: {} } };
export default function Counter(props: CounterProps) {
  return <button>{props.label}</button>;
}
`;

const counterSource = "import type { Input as CounterProps } from './input';\n" + counterBody;

function writeFixture(filename = 'counter.tsx') {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'oe-imported-props-')));
  const entry = join(root, filename);
  writeFileSync(entry, counterSource);
  const config = {
    root,
    configFile: false as const,
    logLevel: 'silent' as const,
    resolve: {
      alias: {
        '@openelement/element/internal/compiled/leaf-runtime': join(
          REPO_ROOT,
          'packages/element/src/internal/compiled/leaf-runtime.ts',
        ),
        '@openelement/element/internal/compiled/generated-element/shell': join(
          REPO_ROOT,
          'packages/element/src/internal/compiled/generated-element/shell.ts',
        ),
      },
    },
    plugins: [
      element({
        generatedElementSite: (id) =>
          id === filename ? { tag: 'proof-counter', root: 'shadow' } : null,
      }),
    ],
  };
  return { root, entry, config };
}

async function buildChunks(config: InlineConfig) {
  const result = await build(config);
  return (Array.isArray(result) ? result : [result])
    .flatMap((output) => ('output' in output ? output.output : []))
    .filter((output) => output.type === 'chunk');
}

const waitForWatch = <T>(check: () => T) => vi.waitFor(check, 5_000);

function watchProps(config: InlineConfig, hmr?: boolean) {
  return createServer({
    ...config,
    server: {
      hmr,
      ws: false,
      preTransformRequests: false,
      watch: { usePolling: true, interval: 25 },
    },
  });
}

async function transformedPropertyType(environment: DevEnvironment) {
  return (await environment.transformRequest('/counter.tsx'))?.code.match(
    /name: "label",\s*attribute: "label",\s*type: "(\w+)"/u,
  )?.[1];
}

async function transformedPropertyTypeOf(environment: DevEnvironment, name: string) {
  return (await environment.transformRequest('/counter.tsx'))?.code.match(
    new RegExp(`name: "${name}",\\s*attribute: "${name}",\\s*type: "(\\w+)"`, 'u'),
  )?.[1];
}

function expectTransformedType(environment: DevEnvironment, type: string, timeout = 2_000) {
  return vi.waitFor(async () => expect(await transformedPropertyType(environment)).toBe(type), {
    timeout,
  });
}

test.each([
  ['/counter.tsx', '/tsconfig.json'],
  ['C:\\counter.tsx', 'C:/tsconfig.json'],
  ['D:/app/counter.tsx', 'D:/app/tsconfig.json'],
  ['\\\\server\\share\\counter.tsx', '//server/share/tsconfig.json'],
])('TypeScript config lookup starts at the Vite file directory for %s', (id, expected) => {
  const path = toPosixModulePath(id);
  expect(isAbsoluteModulePath(path)).toBe(true);
  const probes: string[] = [];
  const selected = ts.findConfigFile(moduleFileDirectory(path), (filename) => {
    probes.push(filename);
    return filename === expected;
  });
  expect(selected).toBe(expected);
  expect(probes).toEqual([expected]);
});

test.each(['C:counter.tsx', 'counter.tsx', '\0virtual:counter', 'virtual:counter'])(
  'a Vite ID without a disk root stays outside props type resolution (%s)',
  (id) => {
    expect(isAbsoluteModulePath(toPosixModulePath(id))).toBe(false);
  },
);

test('standalone Vite resolves an imported props alias without loading its runtime module', async () => {
  const { root, entry, config } = writeFixture();
  const typeModule = join(root, 'input.ts');
  writeFileSync(
    typeModule,
    'throw new Error("not a runtime dependency");\nexport type Input = { label: string };',
  );
  try {
    for (const ssr of [false, entry]) {
      const chunks = await buildChunks({
        ...config,
        build: { ssr, write: false, minify: false, rolldownOptions: { input: entry } },
      });
      expect(chunks.flatMap((chunk) => chunk.moduleIds)).not.toContain(typeModule);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

describe.each([true, false])(
  'Vite uses project types for JSX props (configured JS: %s)',
  (configured) => {
    const forms = [
      [
        'inline.jsx',
        '{ label: string }',
        'export default function Counter(props) { return <button>{props.label}</button>; }',
      ],
      [
        'typedef.jsx',
        "import('./input.js').Input",
        'const Counter = (props) => <button>{props.label}</button>; export default Counter;',
      ],
    ] as const;
    let root: string;
    let declaration: string;
    let config: ReturnType<typeof writeFixture>['config'];
    let builtEntries: Map<string, string[]>;

    beforeAll(async () => {
      ({ root, config } = writeFixture('inline.jsx'));
      writeFileSync(join(root, 'config.ts'), 'export {};');
      declaration = join(root, 'input.js');
      writeFileSync(
        declaration,
        '/** @typedef {{ label: string }} Input */\nexport {};\nthrow new Error("type import executed");',
      );
      writeFileSync(
        join(root, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            ...(configured && { allowJs: true, checkJs: true }),
            strict: true,
            module: 'ESNext',
            moduleResolution: 'Bundler',
            jsx: 'preserve',
          },
          include: ['**/*'],
        }),
      );
      config.plugins = [
        element({
          generatedElementSite: (id) =>
            forms.some(([file]) => file === id)
              ? { tag: 'proof-' + id.slice(0, -4), root: 'shadow' }
              : null,
        }),
      ];
      for (const [file, type, component] of forms) {
        writeFileSync(
          join(root, file),
          `
export const openElement = { tag: 'proof-${file.slice(0, -4)}', root: 'shadow', properties: { label: {} } };
/** @param {${type}} props */
${component}
`,
        );
      }
      builtEntries = new Map(forms.map(([file]) => [join(root, file), []]));
      for (const ssr of [false, true]) {
        const chunks = await buildChunks({
          ...config,
          build: {
            ssr,
            write: false,
            minify: false,
            rolldownOptions: { input: [...builtEntries.keys()] },
          },
        });
        expect(chunks.flatMap((chunk) => chunk.moduleIds)).not.toContain(declaration);
        for (const chunk of chunks) {
          if (chunk.facadeModuleId) builtEntries.get(chunk.facadeModuleId)?.push(chunk.code);
        }
      }
    });

    afterAll(() => {
      if (root) rmSync(root, { recursive: true, force: true });
    });

    test.each([
      ['inline JSDoc', 'inline.jsx'],
      ['a JavaScript typedef', 'typedef.jsx'],
    ])('builds the client and SSR outputs from %s', (_, file) => {
      const outputs = builtEntries.get(join(root, file)) ?? [];
      expect(outputs).toHaveLength(2);
      for (const code of outputs) {
        expect(code).toMatch(/name: "label",[\s\S]*?type: "string"/u);
      }
    });

    test('rebuilds when an imported JavaScript typedef changes', async () => {
      const server = await watchProps(config);
      const read = async () =>
        (await server.environments.client.transformRequest('/typedef.jsx'))?.code;
      try {
        expect(await read()).toMatch(/name: "label",[\s\S]*?type: "string"/u);
        writeFileSync(declaration, '/** @typedef {{ label: number }} Input */\nexport {};');
        await waitForWatch(async () => {
          expect(await read()).toMatch(/name: "label",[\s\S]*?type: "number"/u);
        });
      } finally {
        await server.close();
        writeFileSync(declaration, '/** @typedef {{ label: string }} Input */\nexport {};');
      }
    });

    test('reports a refused JSX prop carrier at the JavaScript declaration', async () => {
      // A19-01 admits optional strings via the runtime's missing-preserving carrier.
      writeFileSync(declaration, '/** @typedef {{ label: string | number }} Input */\nexport {};');
      await expect(
        build({
          ...config,
          build: {
            write: false,
            minify: false,
            rolldownOptions: { input: join(root, 'typedef.jsx') },
          },
        }),
      ).rejects.toThrow(/input\.js:1:24 - error OEIR_GENERATED_ELEMENT_PROPS_TYPE_UNSUPPORTED/u);
    });
  },
);

test('self-contained primitive props do not require a project revision', () => {
  const projectMembers = vi.fn(() => ({ fields: [] }));
  const resolver = Object.assign(() => undefined, { projectMembers });
  const read = (type: string, facts: 'effective-types' | 'field-shape' = 'field-shape') => {
    const source = ts.createSourceFile(
      'counter.tsx',
      `function Counter(props: ${type}) {}`,
      ts.ScriptTarget.ES2022,
      true,
    );
    const component = source.statements.find(ts.isFunctionDeclaration)!;
    return resolvePropsTypeMembers(source, component.parameters[0]!.type!, resolver, facts);
  };
  const result = read('{ label: string; count: number; active: boolean }');
  expect('fields' in result && result.fields.map(({ name }) => name)).toEqual([
    'label',
    'count',
    'active',
  ]);
  expect(projectMembers).not.toHaveBeenCalled();

  for (const type of [
    'Input',
    '{ label: Label }',
    '{ label?: string }',
    '{ label: string; label: string }',
  ]) {
    read(type);
  }
  expect(projectMembers).toHaveBeenCalledTimes(4);
  read('{ label: string }', 'effective-types');
  expect(projectMembers).toHaveBeenCalledTimes(5);
});

test('the project capability compiles imported props before Vite and shares invalidation across phases', () => {
  const { root, entry } = writeFixture();
  const imported = join(root, 'input.ts');
  const source = readFileSync(entry, 'utf8');
  const discovery = compiledElementPlugin().api.openElementProject;
  const emission = compiledElementPlugin().api.openElementProject;
  const options = {
    site: { tag: 'proof-counter', root: 'shadow' },
    componentModules: null,
  } as const;
  const args = [source, 'counter.tsx', entry, options, { root }] as const;
  try {
    writeFileSync(imported, 'export type Input = { label: string };');
    expect(discovery.compileGeneratedElement(...args).code).toMatch(
      /name: "label", attribute: "label", type: "string"/u,
    );
    expect(emission.adoptProjectFrom({})).toBe(false);
    expect(emission.adoptProjectFrom(discovery)).toBe(true);

    writeFileSync(imported, 'export type Input = { label: number };');
    expect(emission.compileGeneratedElement(...args).code).toContain('type: "string"');
    emission.invalidate(imported);
    expect(discovery.compileGeneratedElement(...args).code).toMatch(
      /name: "label", attribute: "label", type: "number"/u,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('two component files share the project checker until the project changes', () => {
  const { root, entry } = writeFixture();
  const imported = join(root, 'input.ts');
  const other = join(root, 'other.tsx');
  const source = readFileSync(entry, 'utf8');
  writeFileSync(other, source);
  writeFileSync(imported, 'export type Input = { label: string };');
  const project = createCompilerTypeProjects();
  const read = (id: string, file: string, text = source) => {
    const authored = ts.createSourceFile(id, text, ts.ScriptTarget.ES2022, true);
    const component = authored.statements.find(ts.isFunctionDeclaration)!;
    const resolver = project.forModule({
      source: text,
      id,
      file,
      root,
      toModuleId: (file) => file,
    }).resolve;
    const annotation = component.parameters[0]!.type!;
    const projection = resolver.withProjectNode(annotation, (node, checker) => ({
      node,
      checker,
    }))!;
    expect(projection.node).not.toBe(annotation);
    expect(projection.node.getSourceFile().fileName).toBe(file);
    const resolution = resolver.projectMembers(authored, annotation);
    if ('reason' in resolution) throw new Error(resolution.reason);
    const field = resolution.fields[0]!;
    return { declaration: field.node, type: field.effectiveType, checker: projection.checker };
  };
  try {
    const first = read('counter.tsx', entry);
    const second = read('other.tsx', other);
    expect(second.declaration).toBe(first.declaration);
    expect(second.type).toBe(first.type);
    expect(second.checker).toBe(first.checker);
    expect(first.type?.flags).toBe(ts.TypeFlags.String);

    writeFileSync(imported, 'export type Input = { label: number };');
    project.invalidate(imported);
    expect(read('counter.tsx', entry).type?.flags).toBe(ts.TypeFlags.Number);

    const overlay = source.replace('props: CounterProps', 'props: { label: string }');
    expect(read('counter.tsx', entry, overlay).type?.flags).toBe(ts.TypeFlags.String);
    expect(read('counter.tsx', entry).type?.flags).toBe(ts.TypeFlags.Number);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function checkJsx(root: string, tag: string, entries: string[], options: ts.CompilerOptions = {}) {
  const jsx = join(root, 'jsx.d.ts');
  writeFileSync(
    jsx,
    `declare namespace JSX { interface IntrinsicElements { ${tag}: { children?: string } } }`,
  );
  return ts.getPreEmitDiagnostics(
    ts.createProgram([...entries, jsx], {
      strict: true,
      noEmit: true,
      types: [],
      jsx: ts.JsxEmit.Preserve,
      ...options,
    }),
  );
}

test('concrete TypeScript field proofs drive the same generated descriptors and JSX spread', async () => {
  const { root, config } = writeFixture();
  const forms = [
    ['inline', '', '{ label: string }'],
    ['local-alias', 'type Props = { label: string };', 'Props'],
    [
      'generic',
      "type User = { label: string }; type Props<T extends User> = { label: T['label'] };",
      'Props<User>',
    ],
    ['pick', 'type Base = { label: string; extra: number };', "Pick<Base, 'label'>"],
    ['omit', 'type Base = { label: string; extra: number };', "Omit<Base, 'extra'>"],
    ['extends', 'interface Base { label: string } interface Props extends Base {}', 'Props'],
    ['intersection', 'type Base = { label: string };', 'Base & {}'],
    ['mapped', '', "Record<'label', string>"],
    ['remapped', 'type Base = { old: string };', "{ [K in keyof Base as 'label']: Base[K] }"],
    ['required', 'type Base = { label?: string };', 'Required<Base>'],
  ];
  const entries = forms.map(([name, declaration, annotation]) => {
    const path = join(root, name + '.tsx');
    writeFileSync(
      path,
      declaration +
        '\n' +
        [
          'function Child(props: { label: string }) { return <span>{props.label}</span>; }',
          "export const openElement = { tag: 'proof-counter', hydrate: 'load', root: 'shadow', properties: { label: {} } };",
          'export default function Counter(props: ' +
            annotation +
            ') { return <Child {...props} />; }',
        ].join('\n'),
    );
    return path;
  });
  const plugin = compiledElementPlugin({
    generatedElementSite: () => ({ tag: 'proof-counter', root: 'shadow' }),
  });
  try {
    expect(checkJsx(root, 'span', entries)).toEqual([]);
    const chunks = await buildChunks({
      ...config,
      plugins: [plugin],
      build: { write: false, minify: false, rolldownOptions: { input: entries } },
    });
    const generated = chunks.filter((chunk) => chunk.isEntry);
    expect(generated).toHaveLength(forms.length);
    for (const chunk of generated) {
      expect(chunk.code).toMatch(/name: "label",\s*attribute: "label",\s*type: "string"/u);
      expect(chunk.code).toMatch(/\{\s*\.\.\.props\s*\}/u);
      expect(chunk.code).toContain('Child__claim');
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('compiler project props carriers', () => {
  const shapes = [
    [
      'index-signature',
      '{ [key: string]: string }',
      'the project could not prove a finite object props shape',
    ],
    [
      'union',
      'Record<"label", string | number>',
      'the project could not prove a primitive or supported property-only carrier',
    ],
    ['partial-string', 'Partial<{ label: string }>', null],
    ['optional-string', '{ label?: string }', null],
    ['partial-number', 'Partial<{ label: number }>', 'is optional and has no default'],
    ['partial-boolean', 'Partial<{ label: boolean }>', 'is optional and has no default'],
  ] as const;
  let root: string;
  const project = compiledElementPlugin().api.openElementProject;

  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'oe-imported-props-')));
    // Author all independent component modules before the inferred project is first read.
    for (const [name, annotation] of shapes) {
      writeFileSync(
        join(root, name + '.tsx'),
        counterBody.replace('props: CounterProps', 'props: ' + annotation),
      );
    }
  });

  afterAll(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  test.each(shapes)('compiles or refuses the %s shape (%s)', (name, _, refusal) => {
    const id = name + '.tsx';
    const file = join(root, id);
    const compile = () =>
      project.compileGeneratedElement(
        readFileSync(file, 'utf8'),
        id,
        file,
        { site: { tag: 'proof-counter', root: 'shadow' }, componentModules: null },
        { root },
      );
    if (refusal !== null) {
      expect(compile).toThrow(refusal);
      return;
    }
    // The missing-value carrier preserves undefined for optional strings.
    const { code } = compile();
    expect(code).toMatch(/name: "label",[\s\S]*?type: "string"/u);
    expect(code).toMatch(/type: "string",[\s\S]*?default: \(\) => (?:undefined|void 0)/u);
  });
});

test('editing a declaration-only props dependency invalidates the cached Vite transform', async () => {
  const { root, config } = writeFixture();
  const typeModule = join(root, 'input.d.ts');
  writeFileSync(typeModule, 'export interface Input { label: string }');
  const server = await watchProps(config);
  try {
    const before = await server.transformRequest('/counter.tsx');
    expect(before?.code).toContain('name: "label"');
    expect(server.environments.client.moduleGraph.getModulesByFile(typeModule)?.size).toBe(1);

    writeFileSync(typeModule, 'export interface Input { label: string; added: number }');
    await vi.waitFor(
      async () => {
        const code = (await server.transformRequest('/counter.tsx'))?.code ?? '';
        expect(code).toMatch(/name: "added",\s*attribute: "added",\s*type: "number"/u);
      },
      { timeout: 5_000, interval: 30 },
    );

    writeFileSync(typeModule, 'export interface Input { label: string }');
    await vi.waitFor(
      async () => {
        expect((await server.transformRequest('/counter.tsx'))?.code).toContain('name: "label"');
      },
      { timeout: 5_000, interval: 30 },
    );
  } finally {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test.each([
  [true, 'module suffix', false],
  [false, 'module suffix', false],
  [false, 'paths alias', false],
  [false, 'hosted observation', true],
])(
  'adding and removing a preferred props declaration invalidates Vite (HMR %s, %s)',
  async (hmr, resolution, hosted) => {
    const { root, entry, config } = writeFixture();
    const typeModule = join(root, 'input.ts');
    const pathsAlias = resolution === 'paths alias';
    const preferred = join(root, pathsAlias ? 'preferred.ts' : 'input.alt.ts');
    const compilerOptions = pathsAlias
      ? {
          moduleResolution: 'Bundler',
          module: 'ESNext',
          paths: { '@choice': ['./preferred', './input'] },
        }
      : { moduleSuffixes: ['.alt', ''] };
    if (pathsAlias) {
      writeFileSync(entry, readFileSync(entry, 'utf8').replace("'./input'", "'@choice'"));
    }
    writeFileSync(
      join(root, 'tsconfig.json'),
      JSON.stringify({ compilerOptions, files: ['counter.tsx'] }),
    );
    writeFileSync(typeModule, 'export type Input = { label: string };');
    const compiler = compiledElementPlugin();
    const observer = { ...compiler, transform: undefined };
    const hostTransform: Plugin = {
      name: 'test:compiler-project-host',
      enforce: 'pre',
      transform(code, file) {
        const project = compiler.api.openElementProject;
        if (file !== entry) {
          project.clearWatch(this.environment, file);
          return null;
        }
        const result = project.compileGeneratedElement(
          code,
          'counter.tsx',
          file,
          {
            site: { tag: 'proof-counter', root: 'shadow' },
            componentModules: null,
          },
          {
            root,
            environment: this.environment,
            addWatchFile: (path: string) => this.addWatchFile(path),
          },
        );
        return { code: result.code, map: result.map };
      },
    };
    const server = await watchProps(
      hosted ? { ...config, plugins: [observer, hostTransform] } : config,
      hmr,
    );
    try {
      const environments = [server.environments.client, server.environments.ssr];
      const propertyType = () => Promise.all(environments.map(transformedPropertyType));
      expect(await propertyType()).toEqual(['string', 'string']);
      await vi.waitFor(() => expect(server.watcher.getWatched()[root]).toContain('input.ts'));
      writeFileSync(preferred, 'export type Input = { label: number };');
      await vi.waitFor(async () => expect(await propertyType()).toEqual(['number', 'number']), {
        timeout: 2_000,
      });

      rmSync(preferred);
      await vi.waitFor(async () => expect(await propertyType()).toEqual(['string', 'string']), {
        timeout: 2_000,
      });
    } finally {
      await server.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test('relative type-package metadata can add, reselect, and restore an entry in dev', async () => {
  const { root, config } = writeFixture();
  const directory = join(root, 'input');
  const manifest = join(directory, 'package.json');
  mkdirSync(directory);
  writeFileSync(join(directory, 'index.ts'), 'export type Input = { label: string };');
  writeFileSync(join(directory, 'selected.ts'), 'export type Input = { label: number };');
  writeFileSync(join(directory, 'alternative.ts'), 'export type Input = { label: boolean };');
  const server = await watchProps(config, false);
  try {
    const environment = server.environments.client;
    expect(await transformedPropertyType(environment)).toBe('string');
    await vi.waitFor(() => expect(server.watcher.getWatched()[directory]).toContain('index.ts'));

    writeFileSync(manifest, JSON.stringify({ types: './selected.ts' }));
    await expectTransformedType(environment, 'number');
    writeFileSync(manifest, JSON.stringify({ types: './alternative.ts' }));
    await expectTransformedType(environment, 'boolean');
    rmSync(manifest);
    await expectTransformedType(environment, 'string');
  } finally {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('Vite follows declaration and manifest changes for a bare linked workspace package', async () => {
  const { root, entry, config } = writeFixture();
  const packageRoot = realpathSync(mkdtempSync(join(tmpdir(), 'oe-linked-props-package-')));
  const scope = join(root, 'node_modules', '@proof');
  const manifest = join(packageRoot, 'package.json');
  const fallback = join(packageRoot, 'index.ts');
  mkdirSync(scope, { recursive: true });
  symlinkSync(packageRoot, join(scope, 'types'), 'junction');
  writeFileSync(entry, readFileSync(entry, 'utf8').replace("'./input'", "'@proof/types'"));
  writeFileSync(fallback, 'export type Input = { label: string };');
  writeFileSync(join(packageRoot, 'number.ts'), 'export type Input = { label: number };');
  writeFileSync(join(packageRoot, 'string.ts'), 'export type Input = { label: string };');
  const server = await watchProps(config, false);
  try {
    const environment = server.environments.client;
    expect(await transformedPropertyType(environment)).toBe('string');
    await vi.waitFor(() => expect(server.watcher.getWatched()[packageRoot]).toContain('index.ts'));
    writeFileSync(fallback, 'export type Input = { label: boolean };');
    await expectTransformedType(environment, 'boolean');
    writeFileSync(manifest, JSON.stringify({ types: './number.ts' }));
    await expectTransformedType(environment, 'number');
    writeFileSync(manifest, JSON.stringify({ types: './string.ts' }));
    await expectTransformedType(environment, 'string');
    rmSync(manifest);
    await expectTransformedType(environment, 'boolean');
    writeFileSync(fallback, 'export type Input = { label: string };');
    await expectTransformedType(environment, 'string');
  } finally {
    await server.close();
    rmSync(root, { recursive: true, force: true });
    rmSync(packageRoot, { recursive: true, force: true });
  }
});

describe('Vite follows the configured TypeScript source and location', () => {
  const exportForms = [
    ['direct', 'export type Input', ''],
    ['export-list', 'type Local', 'export type { Local as Input };'],
    ['export-specifier', 'type Input', 'export { type Input };'],
  ] as const;
  const authors = exportForms.map(([name]) => name + '.tsx');
  let root: string;
  let config: ReturnType<typeof writeFixture>['config'];
  let builtEntries: Set<string | null>;

  beforeAll(async () => {
    const fixture = writeFixture(authors[0]);
    ({ root, config } = fixture);
    const source = readFileSync(fixture.entry, 'utf8');
    const configPath = join(root, 'tsconfig.json');
    writeFileSync(
      configPath,
      JSON.stringify({
        extends: './tsconfig.base.json',
        compilerOptions: {
          strict: true,
          noEmit: true,
          types: [],
          target: 'ES2022',
          module: 'ESNext',
          moduleResolution: 'Bundler',
          jsx: 'preserve',
        },
        files: [...authors, 'jsx.d.ts'],
      }),
    );
    writeFileSync(
      join(root, 'tsconfig.base.json'),
      JSON.stringify({ compilerOptions: { moduleSuffixes: ['.custom', ''] } }),
    );
    writeFileSync(
      join(root, 'jsx.d.ts'),
      'declare namespace JSX { interface IntrinsicElements { button: { children?: string } } }',
    );
    for (const [name, declaration, namedExport] of exportForms) {
      writeFileSync(join(root, name + '.tsx'), source.replace("'./input'", `'./${name}-input'`));
      writeFileSync(
        join(root, name + '-input.ts'),
        'export type Input = { label: string; irrelevant: number };',
      );
      writeFileSync(
        join(root, name + '-input.custom.ts'),
        `${declaration} = { label: string };\n${namedExport}`,
      );
    }
    config.plugins = [
      element({
        generatedElementSite: (id) =>
          authors.includes(id) ? { tag: 'proof-counter', root: 'shadow' } : null,
      }),
    ];
    const parsed = ts.getParsedCommandLineOfConfigFile(
      configPath,
      {},
      {
        ...ts.sys,
        onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
          throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
        },
      },
    )!;
    expect(ts.getPreEmitDiagnostics(ts.createProgram(parsed.fileNames, parsed.options))).toEqual(
      [],
    );

    const chunks = await buildChunks({
      ...config,
      build: { write: false, rolldownOptions: { input: authors.map((id) => join(root, id)) } },
    });
    builtEntries = new Set(
      chunks.filter((chunk) => chunk.isEntry).map((chunk) => chunk.facadeModuleId),
    );
  });

  afterAll(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  test.each(exportForms)(
    'uses the resolved declaration from %s',
    async (name, declaration, namedExport) => {
      const entry = join(root, name + '.tsx');
      expect(builtEntries.has(entry)).toBe(true);
      const chosen = join(root, name + '-input.custom.ts');
      const original = readFileSync(chosen, 'utf8');
      try {
        writeFileSync(
          chosen,
          `\n${declaration} = {\n  label: string | number;\n};\n${namedExport}`,
        );
        await expect(
          build({ ...config, build: { write: false, rolldownOptions: { input: entry } } }),
        ).rejects.toThrow(
          new RegExp(
            name +
              String.raw`-input\.custom\.ts:3:10 - error OEIR_GENERATED_ELEMENT_PROPS_TYPE_UNSUPPORTED[\s\S]*> 3 \| {3}label: string \| number;`,
            'u',
          ),
        );
      } finally {
        writeFileSync(chosen, original);
      }
    },
  );
});

test('creating a missing declaration recovers a refused transform without editing the owner', async () => {
  const { root, config } = writeFixture();
  const server = await watchProps(config);
  try {
    await expect(server.transformRequest('/counter.tsx')).rejects.toThrow(
      'cannot resolve the props type "CounterProps" from "./input"',
    );
    writeFileSync(join(root, 'input.d.ts'), 'export interface Input { label: string }');
    expect((await server.transformRequest('/counter.tsx'))?.code).toContain('name: "label"');
  } finally {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('a default interface needs a separate named export to satisfy a named type import', async () => {
  const { root, entry, config } = writeFixture();
  const typeModule = join(root, 'input.ts');
  const defaultInterface = 'export default interface Input { label: string }';
  writeFileSync(typeModule, defaultInterface);
  const checkTypeScript = () =>
    checkJsx(root, 'button', [entry], {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
    });
  const buildConfig = { ...config, build: { write: false, rolldownOptions: { input: entry } } };
  try {
    expect(checkTypeScript().map((diagnostic) => diagnostic.code)).toContain(2614);
    await expect(build(buildConfig).then(() => 'built')).rejects.toThrow(
      'the imported props type "Input" is not exported',
    );
    writeFileSync(typeModule, `${defaultInterface}\nexport type { Input };`);
    expect(checkTypeScript()).toEqual([]);
    await expect(build(buildConfig)).resolves.toBeDefined();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a solution project uses a uniquely owning configuration and reloads its options', async () => {
  const { root, config } = writeFixture();
  const child = join(root, 'tsconfig.app.json');
  writeFileSync(
    join(root, 'tsconfig.json'),
    JSON.stringify({ files: [], references: [{ path: './tsconfig.app.json' }] }),
  );
  const writeChild = (suffixes: string[]) =>
    writeFileSync(
      child,
      JSON.stringify({
        compilerOptions: { moduleSuffixes: suffixes, jsx: 'preserve' },
        files: ['counter.tsx'],
      }),
    );
  writeChild(['.app', '']);
  writeFileSync(join(root, 'input.ts'), 'export type Input = { label: string };');
  writeFileSync(join(root, 'input.app.ts'), 'export type Input = { label: number };');
  const server = await watchProps(config);
  try {
    expect(await transformedPropertyType(server.environments.client)).toBe('number');
    await waitForWatch(() => {
      expect(server.watcher.getWatched()[root]).toEqual(
        expect.arrayContaining(['tsconfig.json', 'tsconfig.app.json']),
      );
    });
    writeChild(['']);
    await expectTransformedType(server.environments.client, 'string', 5_000);
    writeChild(['.app', '']);
    await expectTransformedType(server.environments.client, 'number', 5_000);
    writeFileSync(join(root, 'tsconfig.duplicate.json'), readFileSync(child, 'utf8'));
    writeFileSync(
      join(root, 'tsconfig.json'),
      JSON.stringify({
        files: [],
        references: [{ path: './tsconfig.app.json' }, { path: './tsconfig.duplicate.json' }],
      }),
    );
    await waitForWatch(async () => {
      await expect(server.transformRequest('/counter.tsx')).rejects.toThrow(
        'cannot resolve the props type "CounterProps" from "./input"',
      );
    });
  } finally {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test.each([
  { hmr: false, extension: 'd.ts', augmentation: false, checkLifecycle: true },
  { hmr: true, extension: 'd.ts', augmentation: false, checkLifecycle: false },
  { hmr: false, extension: 'ts', augmentation: false, checkLifecycle: true },
  { hmr: true, extension: 'ts', augmentation: true, checkLifecycle: true },
])(
  'ambient $extension invalidates both Vite owners (HMR $hmr, augmentation $augmentation)',
  async ({ hmr, extension, augmentation, checkLifecycle }) => {
    const { root, entry, config } = writeFixture();
    const global = join(root, `global.${extension}`);
    const added = join(root, `added.${extension}`);
    const unrelated = join(root, 'unrelated.ts');
    const declare = (members: string) => {
      const declaration = `interface CounterProps { ${members} }`;
      return augmentation ? `export {}; declare global { ${declaration} }` : declaration;
    };
    writeFileSync(entry, readFileSync(entry, 'utf8').split('\n').slice(1).join('\n'));
    writeFileSync(global, declare('label: string'));
    writeFileSync(unrelated, augmentation ? 'const unrelated = 0;' : 'export const unrelated = 0;');
    writeFileSync(
      join(root, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          module: 'ESNext',
          moduleResolution: 'Bundler',
          jsx: 'preserve',
          ...(augmentation ? { moduleDetection: 'force' } : {}),
        },
        include: ['*.ts', '*.tsx'],
      }),
    );
    let transforms = 0;
    const counter: Plugin = {
      name: 'test:count-ambient-dependent-transforms',
      enforce: 'post',
      transform(_code, file) {
        if (file === entry) transforms += 1;
        return null;
      },
    };
    const server = await watchProps({ ...config, plugins: [...config.plugins, counter] }, hmr);
    const environments = [server.environments.client, server.environments.ssr];
    // Both watcher delivery and the instrumented TypeScript transforms need time under coverage.
    const types = () => Promise.all(environments.map(transformedPropertyType));
    const typesFor = (name: string) =>
      Promise.all(environments.map((environment) => transformedPropertyTypeOf(environment, name)));
    const refuse = (message: string) =>
      Promise.all(
        environments.map((environment) =>
          expect(environment.transformRequest('/counter.tsx')).rejects.toThrow(message),
        ),
      );
    try {
      expect(await types()).toEqual(['string', 'string']);
      if (!checkLifecycle) {
        // The HMR-off declaration case checks the full lifecycle. Here the edit
        // exercises the HMR-enabled hooks with the same two transform caches.
        writeFileSync(global, declare('label: number'));
        await waitForWatch(async () => expect(await types()).toEqual(['number', 'number']));
        return;
      }
      await waitForWatch(() => expect(server.watcher.getWatched()[root]).toContain('unrelated.ts'));
      let sawUnrelated = false;
      server.watcher.on('change', (file) => {
        if (file === unrelated) sawUnrelated = true;
      });
      writeFileSync(
        unrelated,
        augmentation ? 'const unrelated = 1;' : 'export const unrelated = 1;',
      );
      await waitForWatch(() => expect(sawUnrelated).toBe(true));
      expect(await types()).toEqual(['string', 'string']);
      expect(transforms).toBe(2);

      writeFileSync(global, declare('label: number'));
      await waitForWatch(async () => expect(await types()).toEqual(['number', 'number']));

      writeFileSync(added, declare('added: string'));
      await waitForWatch(async () => expect(await typesFor('added')).toEqual(['string', 'string']));
      rmSync(added);
      await waitForWatch(async () => {
        expect(await types()).toEqual(['number', 'number']);
        expect(await typesFor('added')).toEqual([undefined, undefined]);
      });

      rmSync(global);
      await waitForWatch(() => refuse('the props type "CounterProps" is not declared'));
      writeFileSync(global, declare('label: string'));
      await waitForWatch(async () => expect(await types()).toEqual(['string', 'string']));

      if (augmentation) {
        writeFileSync(unrelated, declare('added: string'));
        await waitForWatch(async () =>
          expect(await typesFor('added')).toEqual(['string', 'string']),
        );
        writeFileSync(unrelated, 'const unrelated = 2;');
        await waitForWatch(async () => {
          expect(await types()).toEqual(['string', 'string']);
          expect(await typesFor('added')).toEqual([undefined, undefined]);
        });
      }
    } finally {
      await server.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);
