/**
 * The C3 mismatch matrix and the C4 TSX-21 row facts (ADR-0189 split of
 * run-consumer.ts): every row mutates ONE installed copy on top of a fresh
 * green control, builds it in a FRESH process (the `--child-build` runner at
 * the bottom of this module) and asserts the coded fail-closed row plus the
 * "nothing emitted" half where the row writes output.
 */

import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ClientBuildErrorCode,
  PackageComponentErrorCode,
} from '../../../packages/router/src/internal/error-codes.ts';
import type { StagedFixturePackage } from './build-fixture.ts';
import type { ConsumerApp } from './harness-core.ts';
import { toPosixPath } from './harness/module-identity.ts';
import {
  HOST_CONTRACT_CODES,
  HOST_CONTRACT_SOURCE,
  REPO_ROOT,
  errorMessage,
  fail,
  must,
  mutations,
  record,
  runBuild,
  runTypecheck,
} from './harness-core.ts';

// ─── C3 rows (mutated installed copies, fresh process each) ────────────────

interface Backup {
  readonly file: string;
  /** The original bytes, or null when the row CREATES the path (a directory copy). */
  readonly bytes: Buffer | null;
}

function backup(file: string): Backup {
  return { file, bytes: readFileSync(file) };
}

/** A path the row creates (the nested runtime copy); restoration removes it. */
function createdPath(file: string): Backup {
  return { file, bytes: null };
}

function restore(entries: readonly Backup[]): void {
  for (const entry of entries) {
    if (entry.bytes === null) rmSync(entry.file, { recursive: true, force: true });
    else writeFileSync(entry.file, entry.bytes);
  }
}

function assertRestored(row: string, entries: readonly Backup[]): void {
  for (const entry of entries) {
    const restored =
      entry.bytes === null ? !existsSync(entry.file) : readFileSync(entry.file).equals(entry.bytes);
    must(restored, `${row}: the installed copy was not restored`);
  }
}

interface ChildBuildSpec {
  readonly entry: string;
  readonly boundary: boolean;
  readonly ssr: boolean;
  /** Mount the production duplicate-copy guard (#1544 / ADR-0186 F5). */
  readonly duplicateGuard: boolean;
}

interface ChildBuildOutcome {
  readonly ok: boolean;
  readonly message: string;
}

/** Every regular file under `dir` (empty when the path does not exist). */
function listFiles(dir: string): string[] {
  const files: string[] = [];
  if (!existsSync(dir)) return files;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(full));
    else files.push(full);
  }
  return files;
}

/**
 * Run ONE build in a fresh Node process. C3 rows need this: the host-contract
 * simulator loads the published manifest module through Node's module cache, and a real
 * build always runs in its own process — so each row is qualified exactly like
 * a real invocation instead of inheriting another run's cache. `outDir`, when
 * given, makes the build WRITE: the "nothing emitted" half of a fail-closed
 * row reads that directory afterwards.
 */
function runChildBuild(appRoot: string, spec: ChildBuildSpec, outDir?: string): ChildBuildOutcome {
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(import.meta.url),
      '--child-build',
      appRoot,
      spec.entry,
      spec.boundary ? '1' : '0',
      spec.ssr ? '1' : '0',
      spec.duplicateGuard ? '1' : '0',
      outDir ?? '-',
    ],
    { cwd: REPO_ROOT, encoding: 'utf8', timeout: 3 * 60_000 },
  );
  return { ok: result.status === 0, message: `${result.stdout ?? ''}\n${result.stderr ?? ''}` };
}

let appRootForMutations = '';

/** A fresh writer directory for one row (removed first so "empty" is meaningful). */
function rowOutDir(row: string): string {
  const dir = join(
    appRootForMutations,
    '.c3-out',
    row.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, ''),
  );
  rmSync(dir, { recursive: true, force: true });
  return dir;
}

/**
 * Every row starts from the un-mutated installed copy in a fresh process: the
 * discrimination is only meaningful when the copy itself is green before the
 * single mutation is applied.
 */
function runGreenControl(row: string, spec: ChildBuildSpec): void {
  const outcome = runChildBuild(appRootForMutations, spec);
  must(
    outcome.ok,
    `${row}: the un-mutated installed copy must build first (green control): ` +
      outcome.message.replace(/\s+/g, ' ').slice(0, 800),
  );
  console.log(`PASS ${row} — green control (un-mutated copy builds)`);
}

/**
 * True when a child build's diagnostic NAMES `file`. The diagnostic spells its
 * paths from the bundler module ids it was derived from (POSIX, and on win32
 * possibly the short `RUNNER~1` form of a temp path), while the harness holds
 * native `join()`/`realpath()` spellings. Every equivalent spelling counts:
 * the row is about the diagnostic naming the offending path, not about which
 * of win32's two spellings of one directory it chose.
 */
function diagnosticNamesFile(message: string, file: string): boolean {
  const spellings = new Set([file, toPosixPath(file)]);
  try {
    const real = realpathSync(file);
    spellings.add(real);
    spellings.add(toPosixPath(real));
  } catch {
    // A mutation may have removed the path; the given spellings still count.
  }
  const win32 = process.platform === 'win32';
  const haystack = win32 ? toPosixPath(message).toLowerCase() : toPosixPath(message);
  for (const spelling of spellings) {
    const needle = win32 ? spelling.toLowerCase() : spelling;
    if (haystack.includes(needle)) return true;
  }
  return false;
}

function expectBuildFailure(
  row: string,
  expected: string,
  mutate: () => void,
  restoreEntries: readonly Backup[],
  spec: ChildBuildSpec,
  afterFailure?: () => void,
  expectMessageIncludes: readonly string[] = [],
): void {
  runGreenControl(row, spec);
  const outDir = rowOutDir(row);
  try {
    mutate();
    const outcome = runChildBuild(appRootForMutations, spec, outDir);
    if (outcome.ok) {
      mutations.push({ row, expected, observed: 'build succeeded', status: 'FAIL', detail: '' });
      fail(row, `build succeeded; expected ${expected}`);
    }
    const tokens: string[] = outcome.message.match(/OE_[A-Z_]+|OEIR_[A-Z_]+/g) ?? [];
    const observed = tokens.includes(expected)
      ? expected
      : (tokens[0] ?? outcome.message.slice(0, 240).replace(/\s+/g, ' '));
    const pass = outcome.message.includes(expected);
    const emitted = listFiles(outDir);
    mutations.push({
      row,
      expected,
      observed,
      status: pass && emitted.length === 0 ? 'PASS' : 'FAIL',
      detail: `${outcome.message.replace(/\s+/g, ' ').slice(0, 460)} emittedFiles=${emitted.length}`,
    });
    if (!pass) fail(row, `expected ${expected}; observed ${observed}`);
    for (const fragment of expectMessageIncludes) {
      must(
        diagnosticNamesFile(outcome.message, fragment),
        `${row}: the coded diagnostic does not name ${fragment}`,
      );
    }
    must(
      emitted.length === 0,
      `${row}: the failed build emitted ${emitted.length} output file(s): ` +
        `${emitted.slice(0, 4).join(', ')}`,
    );
    afterFailure?.();
    console.log(`PASS ${row} — ${expected} (nothing emitted)`);
  } finally {
    restore(restoreEntries);
    assertRestored(row, restoreEntries);
    rmSync(outDir, { recursive: true, force: true });
  }
}

/** A compatible control: the single mutation must leave the build green. */
function expectBuildSuccess(
  row: string,
  mutate: () => void,
  restoreEntries: readonly Backup[],
  spec: ChildBuildSpec,
  verify: (files: readonly string[]) => string,
): void {
  runGreenControl(row, spec);
  const outDir = rowOutDir(row);
  try {
    mutate();
    const outcome = runChildBuild(appRootForMutations, spec, outDir);
    if (!outcome.ok) {
      mutations.push({
        row,
        expected: 'build passes',
        observed: 'build failed',
        status: 'FAIL',
        detail: outcome.message.slice(0, 400),
      });
      fail(row, `the compatible mutation broke the build:\n${outcome.message.slice(0, 800)}`);
    }
    const files = listFiles(outDir);
    must(files.length > 0, `${row}: the compatible build emitted no output`);
    const detail = verify(files);
    mutations.push({
      row,
      expected: 'build passes',
      observed: `BUILD_OK files=${files.length}`,
      status: 'PASS',
      detail,
    });
    console.log(`PASS ${row} — compatible control builds (${files.length} files; ${detail})`);
  } finally {
    restore(restoreEntries);
    assertRestored(row, restoreEntries);
    rmSync(outDir, { recursive: true, force: true });
  }
}

/** Rewrite the installed manifest module's generated document (one fact at a time). */
function mutateManifest(manifestFile: string, from: string, to: string): void {
  const text = readFileSync(manifestFile, 'utf8');
  must(text.includes(from), `manifest mutation target not found: ${from}`);
  writeFileSync(manifestFile, text.replace(from, to), 'utf8');
}

/** Mutate only the installed frozen entry block; `edit` receives its exact text. */
function mutateFrozenEntry(leafFile: string, edit: (entry: string) => string): void {
  const header = 'export const __oe_component_Leaf = Object.freeze({';
  const text = readFileSync(leafFile, 'utf8');
  const start = text.indexOf(header);
  must(start >= 0, 'the installed leaf does not carry the frozen entry header');
  const end = text.indexOf('});', start);
  must(end >= 0, 'the installed leaf does not close the frozen entry');
  const entry = text.slice(start, end + 3);
  const mutated = edit(entry);
  must(mutated !== entry, 'the frozen entry mutation changed nothing');
  writeFileSync(leafFile, `${text.slice(0, start)}${mutated}${text.slice(end + 3)}`, 'utf8');
}

/** The installed fixture package's root inside the consumer app. */
function installedLeafKit(app: ConsumerApp): string {
  return join(app.root, 'node_modules/@acme/leaf-kit');
}

/** The published `phases` literal of one manifest row (JSON.stringify form). */
function manifestPhases(phases: readonly string[]): string {
  return `"phases": [\n${phases.map((phase) => `        "${phase}"`).join(',\n')}\n      ],`;
}

export function runC3Rows(app: ConsumerApp, fixture: StagedFixturePackage): void {
  appRootForMutations = app.root;
  const leafKitRoot = installedLeafKit(app);
  const styleFile = join(leafKitRoot, 'styles/leaf.css');
  const leafDts = join(leafKitRoot, 'dist/leaf.d.ts');
  const manifest = join(leafKitRoot, 'dist/manifest.js');
  const leaf = join(leafKitRoot, 'dist/leaf.js');
  // Every client row mounts the production duplicate-copy guard: its green
  // control then also proves the shipped check accepts the correct package.
  const CLIENT_BUILD_SPEC: ChildBuildSpec = {
    entry: 'entry-client.ts',
    boundary: true,
    ssr: false,
    duplicateGuard: true,
  };
  const SSR_BUILD_SPEC: ChildBuildSpec = {
    entry: 'entry-server.ts',
    boundary: false,
    ssr: true,
    duplicateGuard: false,
  };
  const runtimeVersion = fixture.manifest.runtime.version;
  const leafPhases = manifestPhases(['mount', 'claim', 'ssr']);

  // C3-1: the package ships no readable componentManifest.
  expectBuildFailure(
    'C3-1 package ships no componentManifest',
    PackageComponentErrorCode.MANIFEST_MISSING,
    () => rmSync(manifest),
    [backup(manifest)],
    CLIENT_BUILD_SPEC,
  );
  // C3-2..C3-4: the three exact version pins, end-to-end.
  expectBuildFailure(
    'C3-2 schemaVersion 2',
    'OEIR_COMPONENT_PACKAGE_SCHEMA_UNSUPPORTED',
    () => mutateManifest(manifest, '"schemaVersion": 1', '"schemaVersion": 2'),
    [backup(manifest)],
    CLIENT_BUILD_SPEC,
  );
  expectBuildFailure(
    'C3-3 abiVersion 2',
    'OEIR_COMPONENT_PACKAGE_ABI_UNSUPPORTED',
    () => mutateManifest(manifest, '"abiVersion": 1', '"abiVersion": 2'),
    [backup(manifest)],
    CLIENT_BUILD_SPEC,
  );
  expectBuildFailure(
    'C3-4 runtime.version mismatch',
    'OEIR_COMPONENT_PACKAGE_RUNTIME_MISMATCH',
    () => mutateManifest(manifest, `"version": "${runtimeVersion}"`, '"version": "1.0.0-alpha.15"'),
    [backup(manifest)],
    CLIENT_BUILD_SPEC,
  );
  // C3-5: runtime.package is not @openelement/element.
  expectBuildFailure(
    'C3-5 runtime.package mismatch',
    'OEIR_COMPONENT_PACKAGE_RUNTIME_MISMATCH',
    () =>
      mutateManifest(manifest, '"package": "@openelement/element"', '"package": "@acme/runtime"'),
    [backup(manifest)],
    CLIENT_BUILD_SPEC,
  );
  // C3-6/C3-7: the ABI v1 phase set, end-to-end.
  expectBuildFailure(
    'C3-6 phases drop claim',
    'OEIR_COMPONENT_PACKAGE_PHASE_UNSUPPORTED',
    () => mutateManifest(manifest, leafPhases, manifestPhases(['mount', 'ssr'])),
    [backup(manifest)],
    CLIENT_BUILD_SPEC,
  );
  expectBuildFailure(
    'C3-7 phases add unknown setup',
    'OEIR_COMPONENT_PACKAGE_PHASE_UNSUPPORTED',
    () => mutateManifest(manifest, leafPhases, manifestPhases(['mount', 'claim', 'ssr', 'setup'])),
    [backup(manifest)],
    CLIENT_BUILD_SPEC,
  );
  // C3-8/C3-9: the declared entry and its artifact witness.
  expectBuildFailure(
    'C3-8 declared entry disagrees with the artifact witness',
    'OEIR_COMPONENT_PACKAGE_ENTRY_MISSING',
    () =>
      mutateManifest(manifest, '"entry": "__oe_component_Leaf"', '"entry": "__oe_component_Other"'),
    [backup(manifest)],
    CLIENT_BUILD_SPEC,
  );
  expectBuildFailure(
    'C3-9 artifact drops a declared phase member',
    'OEIR_COMPONENT_PACKAGE_ENTRY_MISSING',
    () => {
      const text = readFileSync(leaf, 'utf8');
      must(text.includes('  ssr: Leaf__ssr,\n'), 'compiled entry does not expose the ssr member');
      writeFileSync(leaf, text.replace('  ssr: Leaf__ssr,\n', ''), 'utf8');
    },
    [backup(leaf)],
    CLIENT_BUILD_SPEC,
  );
  // C3-18…C3-21: the hardened artifact witness, end-to-end on the installed
  // tarball (the unit negatives exist; these prove the coded refusal and the
  // no-emission half through the consumer build).
  const ENTRY_SHAPE = 'OEIR_COMPONENT_PACKAGE_ENTRY_SHAPE';
  expectBuildFailure(
    'C3-18 frozen entry replaced by a bare object literal',
    ENTRY_SHAPE,
    () =>
      mutateFrozenEntry(leaf, (entry) =>
        entry.replace('Object.freeze({', '{').replace(/\}\);$/, '};'),
      ),
    [backup(leaf)],
    CLIENT_BUILD_SPEC,
  );
  expectBuildFailure(
    'C3-19 phase target replaced by a non-callable literal',
    ENTRY_SHAPE,
    () => mutateFrozenEntry(leaf, (entry) => entry.replace('  mount: Leaf__mount,', '  mount: 0,')),
    [backup(leaf)],
    CLIENT_BUILD_SPEC,
  );
  expectBuildFailure(
    'C3-20 injected setup member on the frozen entry',
    ENTRY_SHAPE,
    () =>
      mutateFrozenEntry(leaf, (entry) =>
        entry.replace('  ssr: Leaf__ssr,', '  ssr: Leaf__ssr,\n  setup: Leaf__ssr,'),
      ),
    [backup(leaf)],
    CLIENT_BUILD_SPEC,
  );
  expectBuildFailure(
    'C3-21 frozen entry exported as let',
    ENTRY_SHAPE,
    () =>
      mutateFrozenEntry(leaf, (entry) =>
        entry.replace('export const __oe_component_Leaf =', 'export let __oe_component_Leaf ='),
      ),
    [backup(leaf)],
    CLIENT_BUILD_SPEC,
  );
  // C3-22…C3-24: non-declaration write heads. A `for…of`/`for…in` assignment
  // head writes its target on every iteration even though it is not a binary
  // assignment, so it can replace a phase target or the `Object.freeze` wrapper
  // the frozen entry is created through. The witness must refuse these on the
  // shipped artifact too, not only in the unit AST rows.
  expectBuildFailure(
    'C3-22 non-declaration for…of head reassigns a phase target',
    ENTRY_SHAPE,
    () => writeFileSync(leaf, `for (Leaf__mount of [0]) {}\n${readFileSync(leaf, 'utf8')}`, 'utf8'),
    [backup(leaf)],
    CLIENT_BUILD_SPEC,
  );
  expectBuildFailure(
    'C3-23 non-declaration for…in head reassigns a phase target',
    ENTRY_SHAPE,
    () => writeFileSync(leaf, `for (Leaf__mount in {}) {}\n${readFileSync(leaf, 'utf8')}`, 'utf8'),
    [backup(leaf)],
    CLIENT_BUILD_SPEC,
  );
  expectBuildFailure(
    'C3-24 non-declaration for…of head writes the frozen wrapper',
    ENTRY_SHAPE,
    () =>
      writeFileSync(
        leaf,
        `for (Object.freeze of [value => value]) {}\n${readFileSync(leaf, 'utf8')}`,
        'utf8',
      ),
    [backup(leaf)],
    CLIENT_BUILD_SPEC,
  );
  // C3-25: the compatible control for the loop-head analysis — a normal loop
  // DECLARATION in the shipped module never writes a phase target or the
  // wrapper, so the witness must keep accepting it.
  expectBuildSuccess(
    'C3-25 loop declarations in the shipped module compatible',
    () =>
      writeFileSync(
        leaf,
        `for (const __oe_node of []) { __oe_node; }\n${readFileSync(leaf, 'utf8')}`,
        'utf8',
      ),
    [backup(leaf)],
    CLIENT_BUILD_SPEC,
    (files) => `loop declaration accepted; ${files.length} files emitted`,
  );
  // C3-10: a declared sheet that does not ship.
  expectBuildFailure(
    'C3-10 declared style missing from the tarball',
    PackageComponentErrorCode.STYLES_MISSING,
    () => rmSync(styleFile),
    [backup(styleFile)],
    CLIENT_BUILD_SPEC,
  );
  // C3-11: the package vendors its own nested @openelement/element copy, so
  // the client graph reaches a second runtime root. The production guard must
  // fail closed BEFORE emission instead of shipping two runtime instances.
  const nestedRuntimeRoot = join(leafKitRoot, 'node_modules');
  expectBuildFailure(
    'C3-11 second element runtime copy',
    ClientBuildErrorCode.ELEMENT_RUNTIME_DUPLICATE_COPY,
    () =>
      cpSync(
        join(app.root, 'node_modules/@openelement/element'),
        join(nestedRuntimeRoot, '@openelement/element'),
        { recursive: true, dereference: true },
      ),
    [createdPath(join(nestedRuntimeRoot, '@openelement/element')), createdPath(nestedRuntimeRoot)],
    CLIENT_BUILD_SPEC,
    undefined,
    // ADR-0186 §3.5: the diagnostic names both roots and the module that
    // introduced the second copy (the packaged dist module's importing edge).
    [
      realpathSync(join(app.root, 'node_modules/@openelement/element')),
      join(nestedRuntimeRoot, '@openelement/element'),
      join(leafKitRoot, 'dist/leaf.js'),
    ],
  );
  // C3-12: server-only code reachable from the package component in the
  // CLIENT graph fails closed; the same mutated package still builds SSR.
  expectBuildFailure(
    'C3-12 server-only chunk in the client graph',
    'OE_CLIENT_BUILD_BROWSER_ENTRY_SERVER_ONLY',
    () =>
      writeFileSync(
        leaf,
        `import '@openelement/protocol/server-only';\n${readFileSync(leaf, 'utf8')}`,
        'utf8',
      ),
    [backup(leaf)],
    CLIENT_BUILD_SPEC,
    () => {
      const ssrOutcome = runChildBuild(app.root, SSR_BUILD_SPEC);
      must(
        ssrOutcome.ok,
        `the SSR build failed although only the client graph reaches the marker:\n${ssrOutcome.message}`,
      );
      record(
        'C3-12 discrimination: server-only import is allowed in the SSR graph',
        'same mutated package builds SSR, client fails closed',
      );
    },
  );
  // C3-14: style bytes and class-candidate token values are NOT frozen — a v1
  // manifest with compatible style bytes still builds (and emits them).
  const compatibleStyleBytes = '.leaf {\n  color: #123456;\n  padding-inline: 2px;\n}\n';
  expectBuildSuccess(
    'C3-14 style bytes / class-candidate tokens compatible',
    () => {
      writeFileSync(styleFile, compatibleStyleBytes, 'utf8');
      mutateManifest(
        manifest,
        '"classCandidates": [\n        "leaf"\n      ]',
        '"classCandidates": [\n        "leaf",\n        "leaf-compact"\n      ]',
      );
    },
    [backup(styleFile), backup(manifest)],
    CLIENT_BUILD_SPEC,
    (files) => {
      const cssFile = files.find((file) => file.endsWith('.css'));
      must(cssFile !== undefined, 'the compatible build emitted no CSS asset');
      const css = readFileSync(cssFile, 'utf8');
      must(css.includes('#123456'), 'the emitted CSS does not carry the changed style bytes');
      return `style bytes emitted (${cssFile.slice(app.root.length + 1)})`;
    },
  );
  // C3-15: an unknown optional field is ignored by the v1 reader — the build
  // stays green (forward compatibility of the document itself).
  expectBuildSuccess(
    'C3-15 unknown componentManifest field compatible',
    () =>
      mutateManifest(
        manifest,
        'export const componentManifest = {',
        'export const componentManifest = {\n  "futureOptionalField": { "introducedBy": "c3" },',
      ),
    [backup(manifest)],
    CLIENT_BUILD_SPEC,
    (files) => `unknown field accepted; ${files.length} files emitted`,
  );

  // Declared types: the consumer's own tsc fails with a TypeScript code when
  // the packaged declaration is missing (C2 extra row, kept as a negative).
  {
    const backupDts = backup(leafDts);
    try {
      rmSync(leafDts);
      const result = runTypecheck(app.root);
      const tsCode = /\bTS\d{4}\b/.exec(result.output)?.[0] ?? '';
      must(result.status !== 0, 'the app typecheck passed without the packaged declaration');
      must(
        tsCode !== '',
        `the missing declaration did not produce a TypeScript code: ${result.output.slice(0, 300)}`,
      );
      mutations.push({
        row: 'types: declared .d.ts missing from the tarball',
        expected: 'TypeScript TS7016/TS2307',
        observed: tsCode,
        status: 'PASS',
        detail: result.output.replace(/\s+/g, ' ').slice(0, 400),
      });
      console.log(`PASS types: declared .d.ts missing from the tarball — ${tsCode}`);
    } finally {
      restore([backupDts]);
      assertRestored('types', [backupDts]);
    }
  }

  // Host-code identity: the harness simulator's literals must equal the router family.
  const hostContractText = readFileSync(HOST_CONTRACT_SOURCE, 'utf8');
  const declared = new Set(hostContractText.match(/OE_PACKAGE_COMPONENT_[A-Z_]+/g) ?? []);
  const expected = new Set([
    PackageComponentErrorCode.MANIFEST_MISSING,
    PackageComponentErrorCode.STYLES_MISSING,
  ]);
  must(
    declared.size === HOST_CONTRACT_CODES.length &&
      HOST_CONTRACT_CODES.every((code) => declared.has(code)),
    `the host-contract simulator declares ${[...declared].join(', ')}`,
  );
  must(
    [...expected].every((code) => declared.has(code)),
    `the router PackageComponentErrorCode family does not match the host-contract literals: ${[...expected].join(', ')}`,
  );
  record('host codes: host-contract literals == router PackageComponentErrorCode family');
}

/**
 * Fresh-process build runner for the mutation rows: `runChildBuild` spawns THIS
 * module (the `--child-build` ticket) so a row's build never inherits the
 * parent's module cache. `import.meta.main` keeps the dispatch inert when the
 * parent harness imports this module.
 */
const childFlag = process.argv.indexOf('--child-build');
if (import.meta.main && childFlag !== -1) {
  // One build in a fresh process (mutation rows): the app path, the entry's
  // file name, then `1/0` for browser-boundary and SSR mode.
  const [, childAppRoot, childEntry, childBoundary, childSsr, childDuplicateGuard, childOutDir] =
    process.argv.slice(childFlag);
  try {
    const result = await runBuild(childAppRoot!, {
      name: 'child',
      entry: join(childAppRoot!, childEntry!),
      ssr: childSsr === '1',
      boundary: childBoundary === '1',
      duplicateGuard: childDuplicateGuard === '1',
      ...(childOutDir === undefined || childOutDir === '-' ? {} : { writeTo: childOutDir }),
    });
    console.log(
      `CHILD_BUILD_OK chunks=${result.chunks.length} files=${result.writtenFiles.length}`,
    );
  } catch (error) {
    console.log(`CHILD_BUILD_ERROR ${errorMessage(error).replace(/\s+/g, ' ')}`);
    process.exitCode = 1;
  }
}
