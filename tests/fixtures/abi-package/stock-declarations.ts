/**
 * I4 stage of the A18-04 stock consumer harness: the packaged TypeScript
 * DECLARATIONS on the stock path (ADR-0186 D-5; plan r6-a18-04 §I4).
 *
 * The stock app's authored TSX composes the packed component package by its
 * PUBLISHED subpath (`@acme/leaf-kit/leaf`), so a consumer compile is the real
 * declaration boundary: TypeScript must resolve the subpath through the
 * generated `package.json` `exports` conditions to the producer-emitted
 * `dist/<module>.d.ts` (never the authored `.tsx`, which the tarball does not
 * ship) and typecheck the consumer's JSX against it.
 *
 * Rows:
 *  - POSITIVE: `tsc --noEmit` over the stock app exits 0 AND the program lists
 *    the installed `dist/leaf.d.ts` + `dist/badge.d.ts` as inputs — the
 *    declaration entry the producer published is the one the consumer read;
 *  - WRONG PROPS: a consumer island passing a `number` to the packaged
 *    `LeafProps.label` fails the SAME compile with the TypeScript error
 *    (`TS2322`), then the pristine source compiles again;
 *  - MISSING DECLARATION: deleting the published `dist/leaf.d.ts` from the
 *    installed copy fails the compile with `TS7016` instead of silently
 *    degrading to `any` — the declaration is load-bearing, and the positive
 *    row cannot pass vacuously.
 *
 * The install/build plumbing lives in `stock-consumer-support.ts`; the
 * declaration row set owns no browser and no package mutation beyond the
 * installed-copy deletion above.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  REPO_ROOT,
  must,
  readJson,
  record,
  recordRow,
  type StockApp,
} from './stock-consumer-support.ts';

/** The repo-pinned TypeScript binary (the consumer app has no own toolchain). */
const TSC = join(REPO_ROOT, 'node_modules/typescript/bin/tsc');

interface TypecheckResult {
  readonly status: number | null;
  readonly output: string;
  /** Absolute module paths the program read (`--listFiles`). */
  readonly files: readonly string[];
}

/** Run the consumer app's own typecheck project (no emit, list program inputs). */
function runTypecheck(app: StockApp): TypecheckResult {
  const result = spawnSync(
    process.execPath,
    [TSC, '--noEmit', '--listFiles', '--project', join(app.root, 'tsconfig.json')],
    { cwd: app.root, encoding: 'utf8', timeout: 2 * 60_000 },
  );
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  return {
    status: result.status,
    output,
    files: output
      .split('\n')
      .map((line) => line.trim())
      // `--listFiles` writes absolute paths and nothing else; diagnostics (a
      // separate stream) carry the `file:line:col` prefix and are excluded.
      .filter((line) => /^(?:\/|[A-Za-z]:[\\/])/.test(line)),
  };
}

/** The first TypeScript error code in a compiler output (`TS2322`, …). */
function firstTsCode(output: string): string {
  return /\bTS\d{4}\b/.exec(output)?.[0] ?? '';
}

/** Assert the positive row: the consumer compile succeeds on the packaged declarations. */
function assertPositive(app: StockApp): void {
  const result = runTypecheck(app);
  must(
    result.status === 0,
    `the stock consumer typecheck failed against the packed component package:\n` +
      result.output.replace(/\s+/g, ' ').slice(0, 2000),
  );
  for (const declaration of ['dist/leaf.d.ts', 'dist/badge.d.ts']) {
    must(
      result.files.some((file) => file.endsWith(declaration)),
      `the stock consumer typecheck did not read the packaged declaration ${declaration}; ` +
        `program inputs: ${result.files.filter((file) => file.includes('leaf-kit')).join(', ')}`,
    );
  }
  record(
    'I4 types: stock consumer tsc reads the packaged declarations',
    `exit 0; program lists dist/leaf.d.ts + dist/badge.d.ts from the installed tarball`,
  );
  recordRow(
    'I4-types-positive',
    'tsc --noEmit exit 0, packaged .d.ts consumed through the published entry',
    `exit 0, ${result.files.filter((file) => file.includes('leaf-kit')).length} leaf-kit declaration input(s)`,
    'PASS',
  );
}

/**
 * Assert the declaration ENTRY the producer published is the one the consumer
 * resolves: the installed package's own `exports` map carries the `types`
 * condition for every component subpath (+ `./manifest`), every target exists,
 * and the tarball's file list (producer output) carried the same files.
 */
function assertPublishedEntry(app: StockApp, tarballFiles: readonly string[]): void {
  const packageJson = readJson<{
    exports?: Record<string, string | { types?: string; default?: string }>;
  }>(join(app.leafKitRoot, 'package.json'));
  const exportsMap = packageJson.exports ?? {};
  for (const [subpath, declaration] of [
    ['./leaf', './dist/leaf.d.ts'],
    ['./badge', './dist/badge.d.ts'],
    ['./manifest', './dist/manifest.d.ts'],
  ] as const) {
    const entry = exportsMap[subpath];
    must(
      typeof entry === 'object' && entry !== null && entry.types === declaration,
      `the installed package entry ${subpath} does not publish the declaration ${declaration}: ` +
        JSON.stringify(entry),
    );
    const installed = join(app.leafKitRoot, declaration.slice(2));
    must(existsSync(installed), `the published declaration target ${declaration} does not exist`);
    must(
      tarballFiles.includes(declaration.slice(2)),
      `the producer tarball does not carry the published declaration ${declaration}`,
    );
  }
  record(
    'I4 types: producer published the declaration entry',
    'generated package.json exports ./leaf|./badge|./manifest with their types condition; ' +
      'every target ships in the tarball the consumer installed',
  );
}

/** Wrong props must fail the CONSUMER compile with the TypeScript error. */
function assertWrongProps(app: StockApp, pristine: string): void {
  const label = `the consumer island passes a number to the packaged LeafProps.label`;
  try {
    writeFileSync(
      app.islandFile,
      pristine.replace('<Leaf label="hello" />', '<Leaf label={42} />'),
      'utf8',
    );
    must(
      readFileSync(app.islandFile, 'utf8').includes('<Leaf label={42} />'),
      'the wrong-props mutation did not install the number label',
    );
    const result = runTypecheck(app);
    const code = firstTsCode(result.output);
    must(result.status !== 0, `${label}, but the consumer compile passed`);
    must(code === 'TS2322', `${label}; expected TS2322, got ${code || 'no TypeScript code'}`);
    recordRow(
      'I4-types-wrong-prop',
      'TS2322: number is not assignable to string',
      code,
      'PASS',
      'the packaged LeafProps.label drives the consumer JSX compile error',
    );
  } finally {
    writeFileSync(app.islandFile, pristine, 'utf8');
  }
  const restored = runTypecheck(app);
  must(
    restored.status === 0,
    `the consumer compile did not recover after restoring the island source:\n` +
      restored.output.replace(/\s+/g, ' ').slice(0, 1200),
  );
}

/** The published declaration is load-bearing: deleting it fails the compile. */
function assertMissingDeclaration(app: StockApp): void {
  const declaration = join(app.leafKitRoot, 'dist/leaf.d.ts');
  const bytes = readFileSync(declaration);
  try {
    // An empty declaration file still resolves, so the row deletes the file.
    rmSync(declaration);
    const result = runTypecheck(app);
    const code = firstTsCode(result.output);
    must(result.status !== 0, `the consumer compile passed without the packaged declaration`);
    must(
      code === 'TS7016',
      `expected TS7016 for the missing packaged declaration, got ${code || 'no TypeScript code'}`,
    );
    recordRow(
      'I4-types-missing-declaration',
      'TS7016 (implicit any) — never a silent any',
      code,
      'PASS',
      'removing dist/leaf.d.ts from the installed copy fails the same consumer compile',
    );
  } finally {
    writeFileSync(declaration, bytes);
  }
  const restored = runTypecheck(app);
  must(
    restored.status === 0,
    `the consumer compile did not recover after restoring the declaration:\n` +
      restored.output.replace(/\s+/g, ' ').slice(0, 1200),
  );
}

/**
 * Run the I4 declaration row set over the installed stock consumer app.
 *
 * `tarballFiles` is the producer tarball's own file list (the driver already
 * holds it as fixture evidence); the rows assert the consumer saw the same
 * declaration files through the installed `exports` map.
 */
export function assertDeclarationRows(app: StockApp, tarballFiles: readonly string[]): void {
  assertPublishedEntry(app, tarballFiles);
  assertPositive(app);
  assertWrongProps(app, readFileSync(app.islandFile, 'utf8'));
  assertMissingDeclaration(app);
}
