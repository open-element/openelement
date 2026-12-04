import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { build, createServer } from 'vite';
import { element } from '../../src/vite.ts';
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
