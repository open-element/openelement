import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { GENERATED_ELEMENT_SHELL_SPECIFIER } from '../../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { type CompiledGeneratedElement } from '../../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { REPO_ROOT } from './element-classifier.ts';

export const LEAF_RUNTIME_ENTRY = join(
  REPO_ROOT,
  'packages/element/src/internal/compiled/leaf-runtime.ts',
);

/** Build a fixture through the same runtime entry points as a generated module. */
export async function buildGeneratedChunk(dir: string, entry: string, name?: string) {
  const result = await build({
    root: dir,
    configFile: false,
    logLevel: 'silent',
    resolve: {
      alias: [
        { find: GENERATED_LEAF_RUNTIME_SPECIFIER, replacement: LEAF_RUNTIME_ENTRY },
        {
          find: GENERATED_ELEMENT_SHELL_SPECIFIER,
          replacement: join(
            REPO_ROOT,
            'packages/element/src/internal/compiled/generated-element/shell.ts',
          ),
        },
        {
          find: /^@openelement\/element$/,
          replacement: join(REPO_ROOT, 'packages/element/src/index.ts'),
        },
      ],
    },
    build: {
      write: false,
      minify: false,
      lib: { entry, formats: [name === undefined ? 'es' : 'iife'], name, fileName: () => 'mod.js' },
    },
  });
  const built = Array.isArray(result) ? result[0] : result;
  if (!built || !('output' in built)) throw new Error(`Fixture build started a watcher: ${entry}`);
  const chunk = built.output.find((item) => item.type === 'chunk');
  if (chunk?.type !== 'chunk') throw new Error(`Fixture build produced no JavaScript: ${entry}`);
  return chunk;
}

/** Bundle a generated island and its SSR producer through the real leaf and shell entries. */
export function bundleSsrIsland(
  compiled: CompiledGeneratedElement,
  name: string,
  format: 'es' | 'iife' = 'iife',
  extraExports: readonly string[] = [],
): Promise<string> {
  if (typeof compiled.ssrHostExport !== 'string') {
    return Promise.reject(new Error('the island must emit an SSR host producer'));
  }
  return bundleGeneratedIsland(compiled, name, format, extraExports);
}

/** Bundle through the real element runtime, with a producer when the island has one. */
export async function bundleGeneratedIsland(
  compiled: CompiledGeneratedElement,
  name: string,
  format: 'es' | 'iife' = 'iife',
  extraExports: readonly string[] = [],
): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'oe-generated-island-'));
  try {
    writeFileSync(join(dir, 'island.js'), compiled.code);
    const entry = join(dir, 'entry.js');
    writeFileSync(
      entry,
      [
        `export { default as Element${compiled.ssrHostExport === null ? '' : `, ${compiled.ssrHostExport} as ssrHost`} } from './island.js';`,
        ...extraExports,
      ].join('\n'),
    );
    const chunk = await buildGeneratedChunk(dir, entry, format === 'iife' ? name : undefined);
    return chunk.code;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Bundle generated leaf artifacts with the entry they import in production. */
export async function loadGeneratedClaimBundle<Loaded>(
  dir: string,
  modules: Record<string, string>,
  exports: readonly string[],
): Promise<Loaded> {
  for (const [name, source] of Object.entries(modules)) {
    writeFileSync(join(dir, name), source);
  }
  const entry = join(dir, 'entry.ts');
  writeFileSync(entry, exports.join('\n'));
  const chunk = await buildGeneratedChunk(dir, entry);

  const out = join(dir, 'mod.js');
  writeFileSync(out, chunk.code);
  return (await import(pathToFileURL(out).href)) as Loaded;
}
