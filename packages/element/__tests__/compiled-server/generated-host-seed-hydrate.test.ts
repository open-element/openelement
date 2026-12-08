import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';

test('the seed attribute literal has exactly ONE owner (P6/P8 drift guard; S3-11)', async () => {
  // The single source of the wire name is `@openelement/protocol/part-program`.
  // The Element shell and the Router morph client are the two runtimes that
  // cross this wire; both import the constant, and a quoted literal anywhere
  // else in their sources means a second hand-written copy is back — the C-1
  // defect class. The scan covers BOTH runtimes (it used to stop at
  // `packages/element/src`, so the morph client's copy was unguarded).
  const repoRoot = new URL('../../../../', import.meta.url);
  const scanned = await Promise.all(
    ['packages/element/src/', 'packages/router/src/', 'packages/protocol/src/'].map((dir) =>
      walkTypeScript(new URL(dir, repoRoot), dir),
    ),
  );
  const files = scanned.flat();
  const quoted = /['"]data-oe-prop-seed['"]/;
  const offenders = files.filter((file) => quoted.test(file.source)).map((file) => file.path);
  expect(offenders).toEqual(['packages/protocol/src/part-program.ts']);

  const byPath = new Map(files.map((file) => [file.path, file.source]));
  const claimSource = byPath.get(
    'packages/element/src/internal/compiled/runtime/claim-invariants.ts',
  )!;
  expect(claimSource).toContain("from '../generated-element/runtime-only-host-attributes.ts'");
  // The shell side of the wire lives in two modules since the Alpha18
  // bigpass-l2 split: the writer (`shell-prop-seed.ts`) and the claim reader
  // (`shell-properties.ts`, `applyGeneratedPropSeed`). Both must import the ONE
  // leaf; a quoted literal in either is the same C-1 defect class.
  for (const shellModule of [
    'packages/element/src/internal/compiled/generated-element/shell-prop-seed.ts',
    'packages/element/src/internal/compiled/generated-element/shell-properties.ts',
  ]) {
    const shellSource = byPath.get(shellModule)!;
    expect(shellSource).toContain("from './runtime-only-host-attributes.ts'");
    expect(quoted.test(shellSource)).toBe(false);
  }
  // The ONE owner: the Element leaf re-exports the protocol constant instead
  // of restating the literal, and the Router morph client imports the same
  // protocol constant (S3-11 — the second runtime is no longer unguarded).
  const elementLeaf = byPath.get(
    'packages/element/src/internal/compiled/generated-element/runtime-only-host-attributes.ts',
  )!;
  expect(elementLeaf).toContain(
    "import { DATA_OE_LIGHT, GENERATED_PROP_SEED } from '@openelement/protocol/part-program';",
  );
  expect(elementLeaf).toContain('export { GENERATED_PROP_SEED };');
  const morphSource = byPath.get('packages/router/src/vite/internal/ssg/morph-align.ts')!;
  expect(morphSource).toContain(
    "import { GENERATED_PROP_SEED } from '@openelement/protocol/part-program';",
  );
  expect(quoted.test(morphSource)).toBe(false);
});

interface SourceFile {
  path: string;
  source: string;
}

/** Recursively read every `.ts` file under `dir` (paths repo-relative, POSIX). */
async function walkTypeScript(dir: URL, prefix = ''): Promise<SourceFile[]> {
  const { readdir } = await import('node:fs/promises');
  const entries = await readdir(dir, { withFileTypes: true });
  const files: SourceFile[] = [];
  for (const entry of entries) {
    const at = new URL(`${entry.name}${entry.isDirectory() ? '/' : ''}`, dir);
    if (entry.isDirectory()) {
      files.push(...(await walkTypeScript(at, `${prefix}${entry.name}/`)));
    } else if (entry.name.endsWith('.ts')) {
      files.push({ path: `${prefix}${entry.name}`, source: await readFile(at, 'utf8') });
    }
  }
  return files;
}
