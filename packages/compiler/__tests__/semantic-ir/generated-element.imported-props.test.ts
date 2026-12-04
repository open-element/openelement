import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { build, createServer, type DevEnvironment } from 'vite';
import ts from 'typescript';
import { element } from '../../src/vite.ts';
import {
  isAbsoluteModulePath,
  moduleFileDirectory,
  toPosixModulePath,
} from '../../src/internal/compiler/vite-module-path.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

function writeFixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'oe-imported-props-')));
  const entry = join(root, 'counter.tsx');
  writeFileSync(
    entry,
    `import type { Input as CounterProps } from './input';
export const openElement = { tag: 'proof-counter', hydrate: 'only', root: 'shadow', properties: { label: {} } };
export default function Counter(props: CounterProps) {
  return <button>{props.label}</button>;
}
`,
  );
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
          id === 'counter.tsx' ? { tag: 'proof-counter', root: 'shadow' } : null,
      }),
    ],
  };
  return { root, entry, config };
}

async function transformedPropertyType(environment: DevEnvironment) {
  return (await environment.transformRequest('/counter.tsx'))?.code.match(
    /name: "label",\s*attribute: "label",\s*type: "(\w+)"/u,
  )?.[1];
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
      const result = await build({
        ...config,
        build: { ssr, write: false, minify: false, rolldownOptions: { input: entry } },
      });
      const outputs = Array.isArray(result) ? result : [result];
      expect(
        outputs
          .flatMap((output) => ('output' in output ? output.output : []))
          .flatMap((item) => (item.type === 'chunk' ? item.moduleIds : [])),
      ).not.toContain(typeModule);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('editing a declaration-only props dependency invalidates the cached Vite transform', async () => {
  const { root, config } = writeFixture();
  const typeModule = join(root, 'input.d.ts');
  writeFileSync(typeModule, 'export interface Input { label: string }');
  const server = await createServer({
    ...config,
    server: { ws: false, preTransformRequests: false, watch: { usePolling: true, interval: 25 } },
  });
  try {
    const before = await server.transformRequest('/counter.tsx');
    expect(before?.code).toContain('name: "label"');
    expect(server.environments.client.moduleGraph.getModulesByFile(typeModule)?.size).toBe(1);

    writeFileSync(typeModule, 'export interface Input { label: string; added: number }');
    await vi.waitFor(
      async () => {
        await expect(server.transformRequest('/counter.tsx')).rejects.toThrow(
          'typed member(s) without a sidecar entry: "added"',
        );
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

test.each([true, false])(
  'adding and removing a preferred props declaration invalidates the Vite cache (HMR %s)',
  async (hmr) => {
    const { root, config } = writeFixture();
    const typeModule = join(root, 'input.ts');
    const preferred = join(root, 'input.alt.ts');
    writeFileSync(
      join(root, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { moduleSuffixes: ['.alt', ''] }, files: ['counter.tsx'] }),
    );
    writeFileSync(typeModule, 'export type Input = { label: string };');
    const server = await createServer({
      ...config,
      server: {
        hmr,
        ws: false,
        preTransformRequests: false,
        watch: { usePolling: true, interval: 25 },
      },
    });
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
  const server = await createServer({
    ...config,
    server: {
      hmr: false,
      ws: false,
      preTransformRequests: false,
      watch: { usePolling: true, interval: 25 },
    },
  });
  try {
    const environment = server.environments.client;
    expect(await transformedPropertyType(environment)).toBe('string');
    await vi.waitFor(() => expect(server.watcher.getWatched()[directory]).toContain('index.ts'));
    const expectType = (type: string) =>
      vi.waitFor(
        async () => {
          expect(await transformedPropertyType(environment)).toBe(type);
        },
        { timeout: 2_000 },
      );

    writeFileSync(manifest, JSON.stringify({ types: './selected.ts' }));
    await expectType('number');
    writeFileSync(manifest, JSON.stringify({ types: './alternative.ts' }));
    await expectType('boolean');
    rmSync(manifest);
    await expectType('string');
  } finally {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test.each([
  ['direct export', 'export type Input', ''],
  ['type export list', 'type Local', 'export type { Local as Input };'],
  ['type export specifier', 'type Input', 'export { type Input };'],
])(
  'Vite follows the configured TypeScript source and location with a %s',
  async (_, declaration, namedExport) => {
    const { root, entry, config } = writeFixture();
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
        files: ['counter.tsx', 'jsx.d.ts'],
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
    writeFileSync(
      join(root, 'input.ts'),
      'export type Input = { label: string; irrelevant: number };',
    );
    const chosen = join(root, 'input.custom.ts');
    writeFileSync(chosen, `${declaration} = { label: string };\n${namedExport}`);
    const buildConfig = {
      ...config,
      build: { write: false, rolldownOptions: { input: entry } },
    };
    try {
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
      await expect(build(buildConfig)).resolves.toBeDefined();

      writeFileSync(chosen, `\n${declaration} = {\n  label?: string;\n};\n${namedExport}`);
      await expect(build(buildConfig)).rejects.toThrow(
        /input\.custom\.ts:3:3 - error OEIR_GENERATED_ELEMENT_PROPS_TYPE_UNSUPPORTED[\s\S]*> 3 \| {3}label\?: string;/,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test('creating a missing declaration recovers a refused transform without editing the owner', async () => {
  const { root, config } = writeFixture();
  const server = await createServer({
    ...config,
    server: { ws: false, preTransformRequests: false, watch: { usePolling: true, interval: 25 } },
  });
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
  const jsx = join(root, 'jsx.d.ts');
  const defaultInterface = 'export default interface Input { label: string }';
  writeFileSync(
    jsx,
    'declare namespace JSX { interface IntrinsicElements { button: { children?: string } } }',
  );
  writeFileSync(typeModule, defaultInterface);
  const checkTypeScript = () =>
    ts.getPreEmitDiagnostics(
      ts.createProgram([entry, jsx], {
        strict: true,
        noEmit: true,
        types: [],
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        jsx: ts.JsxEmit.Preserve,
      }),
    );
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

test('a solution-style project cannot silently use its fallback declaration', async () => {
  const { root, config, entry } = writeFixture();
  writeFileSync(
    join(root, 'tsconfig.json'),
    JSON.stringify({ files: [], references: [{ path: './tsconfig.app.json' }] }),
  );
  writeFileSync(
    join(root, 'tsconfig.app.json'),
    JSON.stringify({
      compilerOptions: { moduleSuffixes: ['.app', ''], jsx: 'preserve' },
      files: ['counter.tsx'],
    }),
  );
  writeFileSync(join(root, 'input.ts'), 'export type Input = { label: string };');
  writeFileSync(join(root, 'input.app.ts'), 'export type Input = { label: number };');
  try {
    await expect(
      build({
        ...config,
        build: { write: false, rolldownOptions: { input: entry } },
      }),
    ).rejects.toThrow('cannot resolve the props type "CounterProps" from "./input"');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
