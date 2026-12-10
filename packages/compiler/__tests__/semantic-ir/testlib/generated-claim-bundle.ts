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

/** Bundle a generated island and its SSR producer through the real leaf and shell entries. */
export function bundleSsrIsland(
  compiled: CompiledGeneratedElement,
  name: string,
  format: 'es' | 'iife' = 'iife',
): Promise<string> {
  if (typeof compiled.ssrHostExport !== 'string') {
    return Promise.reject(new Error('the island must emit an SSR host producer'));
  }
  return bundleGeneratedIsland(compiled, name, format);
}

/** Bundle through the real element runtime, with a producer when the island has one. */
export async function bundleGeneratedIsland(
  compiled: CompiledGeneratedElement,
  name: string,
  format: 'es' | 'iife' = 'iife',
): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'oe-generated-island-'));
  try {
    writeFileSync(join(dir, 'island.js'), compiled.code);
    const entry = join(dir, 'entry.js');
    writeFileSync(
      entry,
      `export { default as Element${compiled.ssrHostExport === null ? '' : `, ${compiled.ssrHostExport} as ssrHost`} } from './island.js';`,
    );
    const result = await build({
      root: dir,
      configFile: false,
      logLevel: 'silent',
      resolve: {
        alias: {
          [GENERATED_LEAF_RUNTIME_SPECIFIER]: LEAF_RUNTIME_ENTRY,
          [GENERATED_ELEMENT_SHELL_SPECIFIER]: join(
            REPO_ROOT,
            'packages/element/src/internal/compiled/generated-element/shell.ts',
          ),
        },
      },
      build: {
        write: false,
        minify: false,
        lib: { entry, formats: [format], name, fileName: () => 'mod.js' },
      },
    });
    const built = Array.isArray(result) ? result[0]! : result;
    if (!('output' in built)) throw new Error('SSR island build started a watcher');
    const chunk = built.output.find((item) => item.type === 'chunk');
    if (chunk?.type !== 'chunk') throw new Error('SSR island bundle produced no JavaScript');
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
  const result = await build({
    configFile: false,
    root: dir,
    logLevel: 'silent',
    resolve: { alias: { [GENERATED_LEAF_RUNTIME_SPECIFIER]: LEAF_RUNTIME_ENTRY } },
    build: {
      write: false,
      minify: false,
      lib: { entry, formats: ['es'], fileName: () => 'mod.js' },
    },
  });
  const output = Array.isArray(result)
    ? result[0]!.output
    : (result as { output: unknown[] }).output;
  const chunk = (output as Array<{ type: string; code?: string }>).find(
    (item) => item.type === 'chunk',
  );
  if (chunk?.code === undefined) throw new Error('generated claim bundle produced no chunk');

  const out = join(dir, 'mod.js');
  writeFileSync(out, chunk.code);
  return (await import(pathToFileURL(out).href)) as Loaded;
}
