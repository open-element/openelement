/**
 * A18-05 ABI matrix — one cell, end to end.
 *
 * A cell is a fresh app OUTSIDE this repository installed only from verified
 * `file:` tarballs: the candidate compiler/router toolchain, one element runtime
 * (Alpha17 registry tarball or the candidate A18 tarball) and one compiled
 * component package (Alpha17-staged or A18 producer-built). The matrix then runs
 * two independent proofs of the exact-pin contract:
 *
 *  1. the INDEPENDENT compiler validator/witness path, importing the candidate
 *     compiler's shipped `validateComponentPackage`/`witnessComponentEntry`
 *     directly (never through the Router), against the freshly installed
 *     package bytes and the runtime version that app actually resolves;
 *  2. the STOCK Router build path, exactly what a real application runs.
 *
 * Matching cells must build and render; cross-version cells must fail closed
 * with the coded diagnostic naming expected/actual versions and emit nothing.
 * schemaVersion, abiVersion and runtime.version are reported SEPARATELY: the A17
 * and A18 artifacts share the schema/ABI generations and differ only in the
 * runtime pin, which is precisely the axis the cross-version cells exercise.
 */

import { DEV_SERVER_DEPENDENCY_OVERRIDES } from '../../../packages/create/src/version.ts';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { APP_SOURCE_DIR } from '../abi-package/stock-consumer-support.ts';
import {
  deriveExpectation,
  type CellObservation,
  type MatrixCell,
  type MatrixLock,
} from './lock.ts';
import {
  extractDiagnosticCode,
  installMatrixApp,
  matchesStockBuildRefusal,
  runStockBuild,
  type InstallReport,
} from './matrix-install.ts';

/** Structural manifest types only; all values and validators come from the fresh app. */
export interface ComponentManifestComponent {
  readonly module: string;
  readonly export: string;
  readonly entry: string;
  readonly phases: readonly string[];
  readonly source?: string;
  readonly styles?: readonly string[];
  readonly classCandidates?: readonly string[];
}

export interface ComponentManifest {
  readonly schemaVersion: number;
  readonly abiVersion: number;
  readonly packageName: string;
  readonly packageVersion: string;
  readonly runtime: { readonly package: string; readonly version: string };
  readonly components: readonly ComponentManifestComponent[];
}

/** The verified artifacts one cell installs. */
export interface CellArtifactPaths {
  readonly packageTarball: string;
  readonly elementTarball: string;
  readonly protocolTarball: string;
  readonly compilerTarball: string;
  readonly routerTarball: string;
}

/** One evidence row (the matrix's own recording shape). */
export interface MatrixRow {
  readonly row: string;
  readonly expected: string;
  readonly observed: string;
  readonly status: 'PASS' | 'FAIL';
  readonly detail: string;
}

/** The fresh app a cell runs in. */
export interface MatrixApp {
  readonly root: string;
  readonly routeFile: string;
  readonly islandFile: string;
}

/** The installed facts the independent validator is handed (never guessed). */
export interface InstalledFacts {
  readonly packageRoot: string;
  readonly packageName: string;
  readonly packageVersion: string;
  readonly runtimeVersion: string;
  readonly runtimeRoot: string;
  readonly compilerRoot: string;
  readonly protocolRoot: string;
  readonly manifest: ComponentManifest;
  /** The declared row for the composed `Leaf` export. */
  readonly declaredRow: ComponentManifestComponent;
  readonly moduleSpecifier: string;
  readonly moduleText: string;
}

/** The version numbers reported independently for one cell. */
export interface VersionReport {
  readonly schema: {
    readonly declared: number;
    readonly supported: number;
    readonly match: boolean;
  };
  readonly abi: { readonly declared: number; readonly supported: number; readonly match: boolean };
  readonly runtime: {
    readonly packagePin: string;
    readonly resolved: string;
    readonly match: boolean;
  };
}

export interface ValidatorReport {
  readonly accepted: boolean;
  readonly rows: number;
  readonly code?: string;
  readonly message?: string;
}

export interface WitnessReport {
  readonly entry: string;
  readonly accepted: boolean;
  readonly code?: string;
  readonly message?: string;
}

/** Everything one cell observed, plus the rows that prove it. */
export interface CellRun {
  readonly id: string;
  readonly label: string;
  readonly expected: ReturnType<typeof deriveExpectation>;
  readonly artifacts: {
    readonly package: {
      readonly id: string;
      readonly version: string;
      readonly runtimePin: string;
      readonly sha256: readonly string[];
    };
    readonly runtime: {
      readonly id: string;
      readonly version: string;
      readonly sha256: readonly string[];
    };
  };
  readonly install: InstallReport;
  readonly installed: {
    readonly packageName: string;
    readonly packageVersion: string;
    readonly runtimeVersion: string;
    readonly runtimeRoot: string;
  };
  readonly versions: VersionReport;
  readonly witness: WitnessReport;
  readonly validator: ValidatorReport;
  readonly stockBuild: {
    readonly exitCode: number | null;
    readonly completed: boolean;
    readonly timedOut: boolean;
    readonly signal: NodeJS.Signals | null;
    readonly spawnError?: string;
    readonly outcome: 'pass' | 'refused';
    readonly code?: string;
    readonly message?: string;
    readonly rendered: boolean;
    readonly emitted: boolean;
  };
  readonly observation: CellObservation;
  readonly rows: readonly MatrixRow[];
  readonly problems: readonly string[];
  readonly status: 'PASS' | 'FAIL';
}

function must(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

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
 * Materialize the cell's fresh app: the stock app template's `vite.config.ts`
 * and `tsconfig.json` (the ONE consumer contract) plus a one-island page that
 * composes the packaged `Leaf`, and a tarball-only dependency manifest.
 */
export function writeMatrixApp(
  root: string,
  cell: MatrixCell,
  artifacts: CellArtifactPaths,
): MatrixApp {
  mkdirSync(join(root, 'routes'), { recursive: true });
  mkdirSync(join(root, 'islands'), { recursive: true });
  mkdirSync(join(root, '.artifacts'), { recursive: true });
  const staged = Object.fromEntries(
    Object.entries(artifacts).map(([role, source]) => {
      const target = join(root, '.artifacts', basename(source));
      copyFileSync(source, target);
      return [role, `file:.artifacts/${basename(source)}`];
    }),
  ) as Record<keyof CellArtifactPaths, string>;
  copyFileSync(join(APP_SOURCE_DIR, 'vite.config.ts'), join(root, 'vite.config.ts'));
  copyFileSync(join(APP_SOURCE_DIR, 'tsconfig.json'), join(root, 'tsconfig.json'));
  writeFileSync(
    join(root, 'package.json'),
    `${JSON.stringify(
      {
        name: `abi-matrix-${cell.id.replace(/[^a-z0-9]+/g, '-')}`,
        private: true,
        type: 'module',
        dependencies: {
          '@openelement/element': staged.elementTarball,
          '@openelement/protocol': staged.protocolTarball,
          '@openelement/compiler': staged.compilerTarball,
          '@openelement/router': staged.routerTarball,
          '@acme/leaf-kit': staged.packageTarball,
          vite: '8.1.6',
        },
        devDependencies: { '@hono/vite-dev-server': '0.25.3', hono: '4.13.16' },
        overrides: { '@hono/vite-dev-server': DEV_SERVER_DEPENDENCY_OVERRIDES },
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  const routeFile = join(root, 'routes/index.tsx');
  writeFileSync(
    routeFile,
    `import { defineIslandConfig, definePage } from '@openelement/router';

/** A18-05 matrix cell ${cell.id}: one page hosting one island. */
export const openElement = defineIslandConfig({ tag: 'abi-matrix-home', root: 'light' });

export function Home() {
  return (
    <main class="home">
      <abi-matrix-card></abi-matrix-card>
    </main>
  );
}

export default definePage(Home, { head: { title: 'abi matrix ${cell.id}' } });
`,
    'utf8',
  );
  const islandFile = join(root, 'islands/abi-matrix-card.tsx');
  writeFileSync(
    islandFile,
    `import { Leaf } from '@acme/leaf-kit/leaf';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ root: 'light', ssr: true });

/** The stock consumer island: it composes the packaged component by JSX only. */
export default function AbiMatrixCard() {
  return (
    <div class="card">
      <Leaf label="hello" />
    </div>
  );
}
`,
    'utf8',
  );
  return { root, routeFile, islandFile };
}

/** The version the diagnostic reports as the package's declared pin. */
export function extractExpectedVersion(text: string): string | undefined {
  return /runtime\.version is "([^"]+)"/.exec(text)?.[1];
}

/** The version the diagnostic reports as resolved by the consumer build. */
export function extractActualVersion(text: string): string | undefined {
  return /resolves @openelement\/element@([0-9A-Za-z.+-]+)/.exec(text)?.[1];
}

/** Resolve one published subpath through the installed package's own exports map. */
function resolvePublishedSubpath(
  packageRoot: string,
  packageName: string,
  moduleSpecifier: string,
): string {
  const pkg = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as {
    exports?: Record<string, string | { default?: string; import?: string }>;
  };
  const subpath = moduleSpecifier.startsWith(`${packageName}/`)
    ? `./${moduleSpecifier.slice(packageName.length + 1)}`
    : '.';
  const entry = pkg.exports?.[subpath];
  const target = typeof entry === 'string' ? entry : (entry?.default ?? entry?.import);
  must(
    typeof target === 'string' && target.length > 0,
    `installed package ${packageName} does not export ${subpath} (${String(target)})`,
  );
  return join(packageRoot, target);
}

/** Read the facts the validator is handed from the INSTALLED app (never from the lock). */
export async function loadInstalledFacts(root: string): Promise<InstalledFacts> {
  const packageRoot = realpathSync(join(root, 'node_modules/@acme/leaf-kit'));
  const pkg = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as {
    name: string;
    version: string;
  };
  const runtimeRoot = realpathSync(join(root, 'node_modules/@openelement/element'));
  const runtimeVersion = (
    JSON.parse(readFileSync(join(runtimeRoot, 'package.json'), 'utf8')) as { version: string }
  ).version;
  const compilerRoot = realpathSync(join(root, 'node_modules/@openelement/compiler'));
  const protocolRoot = realpathSync(join(root, 'node_modules/@openelement/protocol'));
  const manifestModule = (await import(
    pathToFileURL(join(packageRoot, 'dist/manifest.js')).href
  )) as {
    componentManifest?: unknown;
  };
  must(
    manifestModule.componentManifest !== undefined,
    'the installed package exports no componentManifest',
  );
  const manifest = manifestModule.componentManifest as ComponentManifest;
  const declaredRow = manifest.components.find((row) => row.export === 'Leaf');
  must(declaredRow !== undefined, 'the installed componentManifest declares no Leaf row');
  const moduleFile = resolvePublishedSubpath(packageRoot, pkg.name, declaredRow.module);
  return {
    packageRoot,
    packageName: pkg.name,
    packageVersion: pkg.version,
    runtimeVersion,
    runtimeRoot,
    compilerRoot,
    protocolRoot,
    manifest,
    declaredRow,
    moduleSpecifier: declaredRow.module,
    moduleText: readFileSync(moduleFile, 'utf8'),
  };
}

function diagnosticOf(error: unknown): { code?: string; message: string } {
  const diagnostics = (error as { diagnostics?: Array<{ code?: string; message?: string }> })
    .diagnostics;
  const first = diagnostics?.[0];
  return {
    code: first?.code,
    message: first?.message ?? (error instanceof Error ? error.message : String(error)),
  };
}

interface InstalledCompiler {
  readonly validateComponentPackage: (input: {
    readonly manifest: ComponentManifest;
    readonly moduleSpecifier: string;
    readonly moduleText: string;
    readonly packageName: string;
    readonly packageVersion: string;
    readonly runtimeVersion: string;
    readonly runtimeRoot: string;
  }) => readonly ComponentManifestComponent[];
  readonly witnessComponentEntry: (
    moduleText: string,
    moduleSpecifier: string,
    row: ComponentManifestComponent,
  ) => void;
}

async function importInstalledFile(file: string): Promise<Record<string, unknown>> {
  must(existsSync(file), `installed toolchain file is missing: ${file}`);
  const url = pathToFileURL(file);
  // A content query makes tamper-injection tests and repeated cells observe the
  // bytes on disk now, rather than a previous dynamic import's ESM cache entry.
  url.searchParams.set(
    'abi-matrix-sha256',
    createHash('sha256').update(readFileSync(file)).digest('hex'),
  );
  return (await import(url.href)) as Record<string, unknown>;
}

/** Load only exact files shipped in this fresh app's installed tarballs. */
async function loadInstalledToolchain(facts: InstalledFacts): Promise<{
  compiler: InstalledCompiler;
  schemaVersion: number;
  abiVersion: number;
}> {
  const compilerFile = join(
    facts.compilerRoot,
    'src/internal/compiler/semantic-ir/generated-element/component-package.js',
  );
  const protocolFile = join(facts.protocolRoot, 'src/manifest.js');
  const [compilerModule, protocolModule] = await Promise.all([
    importInstalledFile(compilerFile),
    importInstalledFile(protocolFile),
  ]);
  must(
    typeof compilerModule.validateComponentPackage === 'function' &&
      typeof compilerModule.witnessComponentEntry === 'function',
    `the installed compiler at ${facts.compilerRoot} does not ship validator/witness functions`,
  );
  const schemaVersion = protocolModule.COMPONENT_MANIFEST_SCHEMA_VERSION;
  const abiVersion = protocolModule.COMPONENT_ABI_VERSION;
  must(
    typeof schemaVersion === 'number' && typeof abiVersion === 'number',
    `the installed protocol at ${facts.protocolRoot} does not ship numeric schema/ABI constants`,
  );
  return { compiler: compilerModule as unknown as InstalledCompiler, schemaVersion, abiVersion };
}

/**
 * The independent compiler validator/witness path: dynamically call the exact
 * installed shipped modules with installed facts. No repository compiler or
 * protocol implementation participates in this verdict.
 */
export async function runIndependentValidation(facts: InstalledFacts): Promise<{
  witness: WitnessReport;
  validator: ValidatorReport;
  versions: VersionReport;
}> {
  const { compiler, schemaVersion, abiVersion } = await loadInstalledToolchain(facts);
  const pin = facts.manifest.runtime.version;
  const versions: VersionReport = {
    schema: {
      declared: facts.manifest.schemaVersion,
      supported: schemaVersion,
      match: facts.manifest.schemaVersion === schemaVersion,
    },
    abi: {
      declared: facts.manifest.abiVersion,
      supported: abiVersion,
      match: facts.manifest.abiVersion === abiVersion,
    },
    runtime: {
      packagePin: pin,
      resolved: facts.runtimeVersion,
      match: pin === facts.runtimeVersion,
    },
  };
  let witness: WitnessReport;
  try {
    compiler.witnessComponentEntry(facts.moduleText, facts.moduleSpecifier, facts.declaredRow);
    witness = { entry: facts.declaredRow.entry, accepted: true };
  } catch (error) {
    const diagnostic = diagnosticOf(error);
    witness = { entry: facts.declaredRow.entry, accepted: false, ...diagnostic };
  }
  let validator: ValidatorReport;
  try {
    const rows = compiler.validateComponentPackage({
      manifest: facts.manifest,
      moduleSpecifier: facts.moduleSpecifier,
      moduleText: facts.moduleText,
      packageName: facts.packageName,
      packageVersion: facts.packageVersion,
      runtimeVersion: facts.runtimeVersion,
      runtimeRoot: facts.runtimeRoot,
    });
    validator = { accepted: true, rows: rows.length };
  } catch (error) {
    const diagnostic = diagnosticOf(error);
    validator = { accepted: false, rows: 0, ...diagnostic };
  }
  return { witness, validator, versions };
}

/** Green-cell build assertions: the packaged component renders and bundles. */
function greenBuildMarkers(root: string, rows: MatrixRow[]): void {
  const htmlFile = join(root, 'dist/index.html');
  must(existsSync(htmlFile), 'the green cell produced no dist/index.html');
  const html = readFileSync(htmlFile, 'utf8');
  for (const marker of ['<p class="leaf">', 'hello']) {
    rows.push({
      row: 'stock build: packaged SSR content',
      expected: `prerendered HTML contains ${JSON.stringify(marker)}`,
      observed: html.includes(marker) ? 'present' : 'missing',
      status: html.includes(marker) ? 'PASS' : 'FAIL',
      detail: `${String(html.length)} bytes of prerendered HTML`,
    });
    must(
      html.includes(marker),
      `the prerendered HTML misses the packaged component content ${marker}`,
    );
  }
  const chunk = listFiles(join(root, 'dist/client'))
    .filter((file) => file.endsWith('.js'))
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n');
  const carried = chunk.includes('src/leaf.tsx#Leaf');
  rows.push({
    row: 'stock build: packaged module in the client bundle',
    expected: 'client chunk carries src/leaf.tsx#Leaf',
    observed: carried ? 'present' : 'missing',
    status: carried ? 'PASS' : 'FAIL',
    detail: `${String(chunk.length)} bytes of client JS`,
  });
  must(carried, 'the client bundle does not carry the installed packaged module');
}

/**
 * Run one cell: materialize the app, install, prove the validator/witness path,
 * run the stock build, assert the exact-pin outcome and return the evidence.
 */
export async function runCell(options: {
  readonly lock: MatrixLock;
  readonly cell: MatrixCell;
  readonly artifacts: CellArtifactPaths;
  readonly artifactShas: CellRun['artifacts'];
  readonly root: string;
  readonly cacheDir: string;
  readonly offline?: boolean;
}): Promise<CellRun> {
  const { lock, cell, artifacts, artifactShas, root } = options;
  const expected = deriveExpectation(lock, cell);
  const rows: MatrixRow[] = [];
  const push = (row: MatrixRow): void => {
    rows.push(row);
  };
  const add = (
    row: string,
    expectedText: string,
    observed: string,
    ok: boolean,
    detail = '',
  ): void => {
    push({ row, expected: expectedText, observed, status: ok ? 'PASS' : 'FAIL', detail });
  };

  mkdirSync(root, { recursive: true });
  const app = writeMatrixApp(root, cell, artifacts);
  const install = installMatrixApp(app.root, {
    cellId: cell.id,
    cacheDir: options.cacheDir,
    offline: options.offline,
    allowLegacyFallback: expected.outcome === 'mismatch',
  });
  add(
    'install: tarball-only fresh app',
    'resolved from file: tarballs, never the repository',
    `exit 0 (${install.mode})`,
    true,
    'all framework/component dependencies are file: tarballs outside the repository',
  );
  add(
    'install: npm peer pin (package-manager gate)',
    expected.outcome === 'green'
      ? 'plain npm ci succeeds; no legacy fallback'
      : 'plain npm ci observes ERESOLVE or ETARGET, then legacy ci reaches the product validator',
    install.plainRefused
      ? `refused (${String(install.plainCode)}) then --legacy-peer-deps`
      : `accepted (status ${String(install.plain.status)})`,
    expected.outcome === 'green'
      ? install.mode === 'plain' && !install.plainRefused && install.installed.status === 0
      : install.mode === 'legacy-peer-deps' &&
          install.plainRefused &&
          (install.plainCode === 'ERESOLVE' || install.plainCode === 'ETARGET') &&
          install.installed.status === 0,
    install.plainRefused
      ? 'recorded as the first fail-closed layer; the product build validator is still exercised below'
      : 'every declared peer pin agrees with the installed runtime',
  );

  const facts = await loadInstalledFacts(app.root);
  add(
    'installed identity',
    `${facts.packageName}@${facts.packageVersion} + @openelement/element@${expected.actualVersion}`,
    `${facts.packageName}@${facts.packageVersion} + @openelement/element@${facts.runtimeVersion}`,
    facts.packageVersion === '1.0.0' && facts.runtimeVersion === expected.actualVersion,
    `runtime resolved at ${facts.runtimeRoot}`,
  );

  const { witness, validator, versions } = await runIndependentValidation(facts);
  const generation = lock.artifacts[cell.package]!.generation;
  const lockSchema = lock.versions.schema[generation];
  const lockAbi = lock.versions.abi[generation];
  add(
    'artifact: exact runtime pin',
    `manifest pins ${expected.expectedVersion} (lock)`,
    `manifest pins ${versions.runtime.packagePin}`,
    versions.runtime.packagePin === expected.expectedVersion,
    'the compiled package bytes declare the version they were built against',
  );
  add(
    'independent witness: frozen ABI v1 entry',
    'declared entry witnessed in the shipped module text',
    witness.accepted ? `accepted ${witness.entry}` : `refused ${String(witness.code)}`,
    witness.accepted,
    witness.message ?? '',
  );
  add(
    'independent validator: schemaVersion',
    `declared ${String(lockSchema)} (lock ${generation}) and supported ${String(versions.schema.supported)}`,
    `declared ${String(versions.schema.declared)}`,
    versions.schema.match && versions.schema.declared === lockSchema,
    'schema generation reported separately from ABI and runtime',
  );
  add(
    'independent validator: abiVersion',
    `declared ${String(lockAbi)} (lock ${generation}) and supported ${String(versions.abi.supported)}`,
    `declared ${String(versions.abi.declared)}`,
    versions.abi.match && versions.abi.declared === lockAbi,
    'ABI generation reported separately from schema and runtime',
  );
  if (expected.outcome === 'green') {
    add(
      'independent validator: runtime pin',
      `pin ${expected.expectedVersion} == resolved ${expected.actualVersion}`,
      `pin ${versions.runtime.packagePin} vs resolved ${versions.runtime.resolved}`,
      versions.runtime.match,
      'matching-version cell must pass the exact runtime pin',
    );
    add(
      'independent validator: validateComponentPackage',
      'accepted (declared rows selected)',
      validator.accepted
        ? `accepted ${String(validator.rows)} row(s)`
        : `refused ${String(validator.code)}`,
      validator.accepted && validator.rows === 1,
      validator.message ?? '',
    );
  } else {
    add(
      'independent validator: runtime pin',
      `pin ${expected.expectedVersion} != resolved ${expected.actualVersion}`,
      `pin ${versions.runtime.packagePin} vs resolved ${versions.runtime.resolved}`,
      !versions.runtime.match,
      'cross-version cell must fail the exact runtime pin',
    );
    add(
      'independent validator: coded refusal',
      expected.code ?? 'coded component-ABI diagnostic',
      validator.accepted ? 'accepted' : String(validator.code),
      !validator.accepted && validator.code === expected.code,
      validator.message ?? '',
    );
    if (!validator.accepted) {
      const message = validator.message ?? '';
      const namesExpected = message.includes(`"${expected.expectedVersion}"`);
      const namesActual = message.includes(`@openelement/element@${expected.actualVersion}`);
      add(
        'independent validator: diagnostic names both versions',
        `expected ${expected.expectedVersion} and actual ${expected.actualVersion}`,
        `expected ${namesExpected ? 'named' : 'missing'}, actual ${namesActual ? 'named' : 'missing'}`,
        namesExpected && namesActual,
        '',
      );
    }
  }

  const build = runStockBuild(app.root);
  const code = extractDiagnosticCode(build.output);
  const emitted = existsSync(join(app.root, 'dist'));
  const problemNotes: string[] = [];
  let observation: CellObservation;
  if (expected.outcome === 'green') {
    observation = {
      outcome: build.ok ? 'green' : 'mismatch',
      expectedVersion: facts.runtimeVersion,
      actualVersion: facts.runtimeVersion,
      emitted,
    };
    add(
      'stock Router build',
      'exit 0 and published output emitted',
      `exit ${String(build.exitCode)}`,
      build.ok && emitted,
      code === undefined ? '' : `diagnostic ${code}`,
    );
    if (build.ok && emitted) greenBuildMarkers(app.root, rows);
  } else {
    observation = {
      outcome: build.ok ? 'green' : 'mismatch',
      code,
      expectedVersion: extractExpectedVersion(build.output),
      actualVersion: extractActualVersion(build.output),
      emitted,
    };
    add(
      'stock Router build: fails closed',
      `completed non-zero exit with ${String(expected.code)}`,
      `exit ${String(build.exitCode)}, signal ${String(build.signal)}, timedOut ${String(build.timedOut)}` +
        (code === undefined ? '' : ` (${code})`),
      matchesStockBuildRefusal(build, expected.code),
      build.spawnError ?? '',
    );
    add(
      'stock Router build: names expected/actual versions',
      `${expected.expectedVersion} / ${expected.actualVersion}`,
      `${String(observation.expectedVersion)} / ${String(observation.actualVersion)}`,
      observation.expectedVersion === expected.expectedVersion &&
        observation.actualVersion === expected.actualVersion,
      '',
    );
    add(
      'stock Router build: emits nothing',
      'no dist/ output',
      emitted ? 'dist/ was emitted' : 'nothing emitted',
      !emitted,
      '',
    );
  }
  const failing = rows.filter((row) => row.status === 'FAIL');
  if (failing.length > 0) problemNotes.push(...failing.map((row) => `${row.row}: ${row.observed}`));
  const stockMessage =
    build.ok || code === undefined
      ? undefined
      : (build.output.split('\n').find((line) => line.includes(code)) ?? code);

  return {
    id: cell.id,
    label: cell.label,
    expected,
    artifacts: artifactShas,
    install,
    installed: {
      packageName: facts.packageName,
      packageVersion: facts.packageVersion,
      runtimeVersion: facts.runtimeVersion,
      runtimeRoot: facts.runtimeRoot,
    },
    versions,
    witness,
    validator,
    stockBuild: {
      exitCode: build.exitCode,
      completed: build.completed,
      timedOut: build.timedOut,
      signal: build.signal,
      spawnError: build.spawnError,
      outcome: build.ok ? 'pass' : 'refused',
      code,
      message: stockMessage,
      rendered: build.ok && existsSync(join(app.root, 'dist/index.html')),
      emitted,
    },
    observation,
    rows,
    problems: problemNotes,
    status: failing.length === 0 ? 'PASS' : 'FAIL',
  };
}
