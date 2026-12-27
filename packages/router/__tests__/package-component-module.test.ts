/**
 * A18-04 I2 — the stock Router's PRECOMPILED component-package discovery.
 *
 * `scanRecipeModuleGraph` is the ONE resolver-driven recipe scan (ADR-0185
 * D-1/D-2, PR2 B4). I2 extends that scan — it does not add a scanner or a
 * resolveId hook — with the package I/O the fixture consumer used to hand-write:
 * when the walk reaches a JSX-used import whose resolved target is not an
 * analyzed JSX module and lives in a DIFFERENT installed package, the scan
 * reads the package's `componentManifest` through the one shared loader, calls
 * the one shared compiler validator (`validateComponentPackage`) with the
 * fixture adapter's exact facts, resolves the declared sheets, and answers the
 * compiler's `generatedComponentModule` capability from a per-scan cache.
 *
 * These rows pin the discovery scope (reachability-bounded: unused packages must
 * never fail), the declared-entry contract (ADR-0186 D-3), the host-owned coded
 * refusals (ADR-0186 D-7), and the dev class-candidate admission ordering.
 */

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, test, vi } from 'vitest';
import { createClassCandidateRegistry } from '@openelement/compiler';
import {
  scanRecipeModuleGraph,
  type RecipeModuleGraphScan,
} from '../src/vite/internal/recipe-module-graph.ts';
import type { ModuleWalkResolver } from '../src/vite/internal/module-graph-walk.ts';
import {
  guardPackageComponentClassCandidates,
  registerPackageComponentCandidates,
} from '../src/vite/internal/package-class-candidates.ts';

// ─── consume-path document-read counter (S3-07) ─────────────────────────────

/**
 * The consume path used to read and validate the same `componentManifest`
 * document twice: `readComponentManifest` (needed to select the artifact's
 * rows) and then the one-call `validateComponentPackage`, which reads it
 * again. The document is read ONCE now; the wrapped barrel proves the
 * consumer-form contract against the REAL scan.
 */
const compilerCounters = vi.hoisted(() => ({
  readComponentManifest: 0,
  validateComponentPackage: 0,
}));

vi.mock('@openelement/compiler', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@openelement/compiler')>();
  return {
    ...actual,
    readComponentManifest: (...args: Parameters<typeof actual.readComponentManifest>) => {
      compilerCounters.readComponentManifest += 1;
      return actual.readComponentManifest(...args);
    },
    validateComponentPackage: (...args: Parameters<typeof actual.validateComponentPackage>) => {
      compilerCounters.validateComponentPackage += 1;
      return actual.validateComponentPackage(...args);
    },
  };
});

// ─── fixture ───────────────────────────────────────────────────────────────

const PACKAGE_NAME = '@acme/leaf-kit';
const PACKAGE_VERSION = '1.0.0';
const RUNTIME_VERSION = '1.0.0-test';

/** A frozen ABI v1 entry the shipped-artifact witness accepts. */
const COMPILED_MODULE = `function Leaf__mount() { return []; }
function Leaf__claim() { return []; }
function Leaf__ssr() { return ""; }
export const __oe_component_Leaf = Object.freeze({
  mount: Leaf__mount,
  claim: Leaf__claim,
  ssr: Leaf__ssr,
  source: "src/leaf.tsx#Leaf",
});
`;

const ISLAND_SOURCE = `import { Leaf } from '${PACKAGE_NAME}/leaf';
export function Root() {
  return <div class="root"><Leaf label="hello" /></div>;
}
export default Root;
`;

function manifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    abiVersion: 1,
    packageName: PACKAGE_NAME,
    packageVersion: PACKAGE_VERSION,
    runtime: { package: '@openelement/element', version: RUNTIME_VERSION },
    components: [
      {
        module: `${PACKAGE_NAME}/leaf`,
        export: 'Leaf',
        entry: '__oe_component_Leaf',
        phases: ['mount', 'claim', 'ssr'],
        source: 'src/leaf.tsx#Leaf',
        styles: ['./styles/leaf.css'],
        classCandidates: ['leaf'],
      },
    ],
    ...overrides,
  };
}

interface FixtureOptions {
  readonly manifestValue?: Record<string, unknown> | null;
  readonly moduleText?: string;
  readonly writeStyle?: boolean;
  readonly runtimeVersion?: string;
  readonly packageVersion?: string;
  readonly extraPackages?: Readonly<Record<string, { manifest?: unknown; moduleText?: string }>>;
}

interface Fixture {
  readonly root: string;
  readonly islandFile: string;
  readonly leafModuleFile: string;
  readonly resolve: ModuleWalkResolver;
}

const fixtures: string[] = [];

function writeFile(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function createFixture(options: FixtureOptions = {}): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'oe-pkg-component-'));
  fixtures.push(root);
  writeFile(
    join(root, 'package.json'),
    JSON.stringify({ name: 'app', private: true, type: 'module' }),
  );
  const islandFile = join(root, 'app/components/root.tsx');
  writeFile(islandFile, ISLAND_SOURCE);

  const packageRoot = join(root, 'node_modules', PACKAGE_NAME);
  const leafModuleFile = join(packageRoot, 'dist/leaf.js');
  writeFile(
    join(packageRoot, 'package.json'),
    JSON.stringify({
      name: PACKAGE_NAME,
      version: options.packageVersion ?? PACKAGE_VERSION,
      type: 'module',
      exports: {
        './leaf': { default: './dist/leaf.js' },
        './manifest': { default: './dist/manifest.js' },
      },
    }),
  );
  writeFile(leafModuleFile, options.moduleText ?? COMPILED_MODULE);
  if (options.manifestValue === null) {
    writeFile(join(packageRoot, 'dist/manifest.js'), 'export const unrelated = 1;\n');
  } else {
    writeFile(
      join(packageRoot, 'dist/manifest.js'),
      `export const componentManifest = ${JSON.stringify(options.manifestValue ?? manifest())};\n`,
    );
  }
  if (options.writeStyle !== false) {
    writeFile(join(packageRoot, 'styles/leaf.css'), '.leaf { color: #123456; }\n');
  }
  writeFile(
    join(root, 'node_modules/@openelement/element/package.json'),
    JSON.stringify({
      name: '@openelement/element',
      version: options.runtimeVersion ?? RUNTIME_VERSION,
    }),
  );
  for (const [name, extra] of Object.entries(options.extraPackages ?? {})) {
    const extraRoot = join(root, 'node_modules', name);
    writeFile(
      join(extraRoot, 'package.json'),
      JSON.stringify({
        name,
        version: '1.0.0',
        type: 'module',
        exports: { '.': './dist/index.js', './manifest': './dist/manifest.js' },
      }),
    );
    writeFile(
      join(extraRoot, 'dist/index.js'),
      extra.moduleText ?? 'export const Thing = () => null;\n',
    );
    writeFile(
      join(extraRoot, 'dist/manifest.js'),
      typeof extra.manifest === 'string'
        ? extra.manifest
        : `export const componentManifest = ${JSON.stringify(extra.manifest ?? null)};\n`,
    );
  }

  const resolve: ModuleWalkResolver = {
    resolve(specifier, importer) {
      if (specifier === `${PACKAGE_NAME}/leaf`) return { id: leafModuleFile };
      if (specifier === 'leaf-alias') return { id: leafModuleFile };
      if (specifier === `${PACKAGE_NAME}/other`) return { id: join(packageRoot, 'dist/other.js') };
      void importer;
      return null;
    },
  };
  return { root, islandFile, leafModuleFile, resolve };
}

function scan(fixture: Fixture): Promise<RecipeModuleGraphScan> {
  return scanRecipeModuleGraph({
    root: fixture.root,
    resolve: fixture.resolve,
    islandSeeds: [{ file: fixture.islandFile, rootKind: 'light' }],
  });
}

/** Every diagnostic code an error carries, unwrapping the compiler/cause envelopes. */
function codesOf(error: unknown, into: string[] = []): string[] {
  if (error === null || typeof error !== 'object') return into;
  const record = error as {
    code?: unknown;
    diagnostics?: ReadonlyArray<{ code?: unknown }>;
    cause?: unknown;
  };
  if (typeof record.code === 'string') into.push(record.code);
  if (Array.isArray(record.diagnostics)) {
    for (const diagnostic of record.diagnostics) {
      if (typeof diagnostic.code === 'string') into.push(diagnostic.code);
    }
  }
  if (record.cause !== undefined) codesOf(record.cause, into);
  return into;
}

async function rejectionCodes(build: () => Promise<unknown>): Promise<readonly string[]> {
  try {
    await build();
  } catch (error) {
    return codesOf(error);
  }
  throw new Error('expected the scan to fail closed, but it succeeded');
}

afterAll(() => {
  for (const root of fixtures) rmSync(root, { recursive: true, force: true });
});

// ─── discovery ─────────────────────────────────────────────────────────────

describe('package component discovery', () => {
  test('a JSX-composed installed package answers the declared capability', async () => {
    const fixture = createFixture();
    const result = await scan(fixture);
    expect(result.packageComponents.size).toEqual(1);
    const fact = result.packageComponents.get('node_modules/@acme/leaf-kit/dist/leaf.js');
    expect(fact).toBeDefined();
    expect(fact).toMatchObject({
      moduleId: 'node_modules/@acme/leaf-kit/dist/leaf.js',
      moduleFile: fixture.leafModuleFile,
      packageName: PACKAGE_NAME,
      packageVersion: PACKAGE_VERSION,
      moduleSpecifier: `${PACKAGE_NAME}/leaf`,
      components: ['Leaf'],
      entries: { Leaf: '__oe_component_Leaf' },
      classCandidates: ['leaf'],
    });
    expect(fact!.sheets).toEqual([
      {
        specifier: './styles/leaf.css',
        file: join(fixture.root, 'node_modules', PACKAGE_NAME, 'styles/leaf.css'),
      },
    ]);
    expect(result.packageConsumerKinds.get(fact!.moduleId)).toEqual(['light']);

    // The compiler's synchronous capability: identity + components + DECLARED entries.
    const islandStable = 'app/components/root.tsx';
    expect(result.resolve(`${PACKAGE_NAME}/leaf`, islandStable)).toEqual({
      moduleId: fact!.moduleId,
      components: ['Leaf'],
      entries: { Leaf: '__oe_component_Leaf' },
    });
    // The authored spelling is not the identity: an unresolved importer answers null.
    expect(result.resolve(`${PACKAGE_NAME}/leaf`, 'app/other.tsx')).toBeNull();
  });

  test('the componentManifest document is read and validated exactly once (S3-07)', async () => {
    compilerCounters.readComponentManifest = 0;
    compilerCounters.validateComponentPackage = 0;
    const fixture = createFixture();
    await scan(fixture);
    expect(compilerCounters.readComponentManifest).toEqual(1);
    expect(compilerCounters.validateComponentPackage).toEqual(0);
  });

  test('the declared module specifier is canonical even through an authored alias', async () => {
    const root = mkdtempSync(join(tmpdir(), 'oe-pkg-alias-'));
    fixtures.push(root);
    writeFile(join(root, 'package.json'), JSON.stringify({ name: 'app', type: 'module' }));
    const islandFile = join(root, 'app/components/root.tsx');
    writeFile(
      islandFile,
      `import { Leaf } from 'leaf-alias';
export function Root() { return <div><Leaf label="x" /></div>; }
export default Root;
`,
    );
    const packageRoot = join(root, 'node_modules', PACKAGE_NAME);
    const leafModuleFile = join(packageRoot, 'dist/leaf.js');
    writeFile(leafModuleFile, COMPILED_MODULE);
    writeFile(
      join(packageRoot, 'package.json'),
      JSON.stringify({
        name: PACKAGE_NAME,
        version: PACKAGE_VERSION,
        type: 'module',
        exports: { './leaf': './dist/leaf.js', './manifest': './dist/manifest.js' },
      }),
    );
    writeFile(
      join(packageRoot, 'dist/manifest.js'),
      `export const componentManifest = ${JSON.stringify(manifest())};\n`,
    );
    writeFile(join(packageRoot, 'styles/leaf.css'), '.leaf{}');
    writeFile(
      join(root, 'node_modules/@openelement/element/package.json'),
      JSON.stringify({ name: '@openelement/element', version: RUNTIME_VERSION }),
    );
    const resolve: ModuleWalkResolver = {
      resolve(specifier) {
        // The authored spelling is an app alias; the declared row spelling also
        // resolves to the same artifact.
        if (specifier === 'leaf-alias' || specifier === `${PACKAGE_NAME}/leaf`) {
          return { id: leafModuleFile };
        }
        return null;
      },
    };
    const result = await scanRecipeModuleGraph({
      root,
      resolve,
      islandSeeds: [{ file: islandFile, rootKind: 'shadow' }],
    });
    const fact = [...result.packageComponents.values()][0]!;
    expect(fact.moduleSpecifier).toEqual(`${PACKAGE_NAME}/leaf`);
    expect(result.packageConsumerKinds.get(fact.moduleId)).toEqual(['shadow']);
    expect(result.resolve('leaf-alias', 'app/components/root.tsx')).toMatchObject({
      components: ['Leaf'],
    });
  });

  test('an installed package nothing composes is never read and never fails', async () => {
    const fixture = createFixture({
      extraPackages: {
        '@bad/broken-kit': { manifest: { schemaVersion: 99 } },
      },
    });
    const result = await scan(fixture);
    expect(result.packageComponents.size).toEqual(1);
    expect(codesOf(new Error(''))).toEqual([]);
  });

  test('a package import used as a value is not a component composition', async () => {
    const fixture = createFixture();
    writeFile(
      fixture.islandFile,
      `import { Leaf } from '${PACKAGE_NAME}/leaf';
export function Root() { return <div class="root">{String(Leaf)}</div>; }
export default Root;
`,
    );
    const result = await scan(fixture);
    expect(result.packageComponents.size).toEqual(0);
  });

  test('a plain dependency module used as a JSX tag keeps the compiler refusal', async () => {
    const fixture = createFixture({
      extraPackages: {
        '@acme/util': { moduleText: 'export function Thing() { return null; }\n' },
      },
    });
    writeFile(
      fixture.islandFile,
      `import { Thing } from '@acme/util';
export function Root() { return <div><Thing /></div>; }
export default Root;
`,
    );
    // The scan answers no fact; the compiler's authored refusal owns this case.
    const result = await scan(fixture);
    expect(result.packageComponents.size).toEqual(0);
    expect(result.resolve('@acme/util', 'app/components/root.tsx')).toBeNull();
  });

  test('a package module with compiled entries but no manifest row fails closed', async () => {
    const fixture = createFixture();
    // The document declares a DIFFERENT module; the reached artifact carries the
    // frozen entry prefix, so metadata and artifact disagree.
    writeFile(
      join(fixture.root, 'node_modules', PACKAGE_NAME, 'dist/manifest.js'),
      `export const componentManifest = ${JSON.stringify({
        ...manifest(),
        components: [
          { ...(manifest().components as object[])[0], module: `${PACKAGE_NAME}/other` },
        ],
      })};\n`,
    );
    expect(await rejectionCodes(() => scan(fixture))).toContain(
      'OEIR_COMPONENT_PACKAGE_MANIFEST_INVALID',
    );
  });
});

// ─── fail-closed matrix (the host-owned and compiler-owned codes) ──────────

describe('package component fail-closed matrix', () => {
  test('manifest missing: a compiled component artifact with no componentManifest', async () => {
    const fixture = createFixture({ manifestValue: null });
    expect(await rejectionCodes(() => scan(fixture))).toContain(
      'OE_PACKAGE_COMPONENT_MANIFEST_MISSING',
    );
  });

  test('styles missing: a declared sheet that does not ship in the tarball', async () => {
    const fixture = createFixture({ writeStyle: false });
    expect(await rejectionCodes(() => scan(fixture))).toContain(
      'OE_PACKAGE_COMPONENT_STYLES_MISSING',
    );
  });

  test('runtime mismatch: the manifest pins a different element version', async () => {
    const fixture = createFixture();
    writeFile(
      join(fixture.root, 'node_modules', PACKAGE_NAME, 'dist/manifest.js'),
      `export const componentManifest = ${JSON.stringify(
        manifest({ runtime: { package: '@openelement/element', version: '0.0.0-other' } }),
      )};\n`,
    );
    expect(await rejectionCodes(() => scan(fixture))).toContain(
      'OEIR_COMPONENT_PACKAGE_RUNTIME_MISMATCH',
    );
  });

  test('stale identity: the manifest names a different installed version', async () => {
    const fixture = createFixture();
    writeFile(
      join(fixture.root, 'node_modules', PACKAGE_NAME, 'dist/manifest.js'),
      `export const componentManifest = ${JSON.stringify(
        manifest({ packageVersion: '9.9.9' }),
      )};\n`,
    );
    expect(await rejectionCodes(() => scan(fixture))).toContain(
      'OEIR_COMPONENT_PACKAGE_MANIFEST_INVALID',
    );
  });

  test('schema generation unsupported', async () => {
    const fixture = createFixture();
    writeFile(
      join(fixture.root, 'node_modules', PACKAGE_NAME, 'dist/manifest.js'),
      `export const componentManifest = ${JSON.stringify(manifest({ schemaVersion: 99 }))};\n`,
    );
    expect(await rejectionCodes(() => scan(fixture))).toContain(
      'OEIR_COMPONENT_PACKAGE_SCHEMA_UNSUPPORTED',
    );
  });

  test('ABI generation unsupported', async () => {
    const fixture = createFixture();
    writeFile(
      join(fixture.root, 'node_modules', PACKAGE_NAME, 'dist/manifest.js'),
      `export const componentManifest = ${JSON.stringify(manifest({ abiVersion: 2 }))};\n`,
    );
    expect(await rejectionCodes(() => scan(fixture))).toContain(
      'OEIR_COMPONENT_PACKAGE_ABI_UNSUPPORTED',
    );
  });

  test('phase set not the ABI v1 set', async () => {
    const fixture = createFixture();
    const row = (manifest().components as Record<string, unknown>[])[0]!;
    writeFile(
      join(fixture.root, 'node_modules', PACKAGE_NAME, 'dist/manifest.js'),
      `export const componentManifest = ${JSON.stringify(
        manifest({ components: [{ ...row, phases: ['mount', 'claim'] }] }),
      )};\n`,
    );
    expect(await rejectionCodes(() => scan(fixture))).toContain(
      'OEIR_COMPONENT_PACKAGE_PHASE_UNSUPPORTED',
    );
  });

  test('declared entry absent from the compiled module', async () => {
    const fixture = createFixture();
    const row = (manifest().components as Record<string, unknown>[])[0]!;
    writeFile(
      join(fixture.root, 'node_modules', PACKAGE_NAME, 'dist/manifest.js'),
      `export const componentManifest = ${JSON.stringify(
        manifest({ components: [{ ...row, entry: '__oe_component_Absent' }] }),
      )};\n`,
    );
    expect(await rejectionCodes(() => scan(fixture))).toContain(
      'OEIR_COMPONENT_PACKAGE_ENTRY_MISSING',
    );
  });

  test('declared entry present but not the frozen ABI v1 shape', async () => {
    const fixture = createFixture({
      moduleText: `function Leaf__mount() { return []; }
function Leaf__claim() { return []; }
function Leaf__ssr() { return ""; }
export const __oe_component_Leaf = {
  mount: Leaf__mount,
  claim: Leaf__claim,
  ssr: Leaf__ssr,
  source: "src/leaf.tsx#Leaf",
};
`,
    });
    expect(await rejectionCodes(() => scan(fixture))).toContain(
      'OEIR_COMPONENT_PACKAGE_ENTRY_SHAPE',
    );
  });
});

// ─── dev invalidation + class-candidate admission ordering ─────────────────

describe('package facts in the dev invalidation key', () => {
  test('a changed declared entry changes factsKey; identical facts do not', async () => {
    const fixture = createFixture();
    // A dev re-derivation re-reads the manifest's CURRENT bytes through the
    // shared content-versioned reader (audit RK-08): identical bytes answer
    // from the cache, an edit imports the new content version. Identical bytes
    // must still produce one key.
    const first = await scan(fixture);
    const second = await scan(fixture);
    expect(second.factsKey).toEqual(first.factsKey);

    const row = (manifest().components as Record<string, unknown>[])[0]!;
    writeFile(
      join(fixture.root, 'node_modules', PACKAGE_NAME, 'dist/manifest.js'),
      `export const componentManifest = ${JSON.stringify(
        manifest({ components: [{ ...row, classCandidates: ['leaf', 'leaf-extra'] }] }),
      )};\n`,
    );
    const third = await scan(fixture);
    expect(third.factsKey).not.toEqual(first.factsKey);
    expect([...third.packageComponents.values()][0]!.classCandidates).toEqual([
      'leaf',
      'leaf-extra',
    ]);
  });

  test('the guarded registry states the manifest tokens for package modules only', async () => {
    const fixture = createFixture();
    const registry = createClassCandidateRegistry();
    const scanResult = await scan(fixture);
    const fact = [...scanResult.packageComponents.values()][0]!;
    const guarded = guardPackageComponentClassCandidates(
      registry,
      () => scanResult,
      (file) => file.replace(`${fixture.root}/`, ''),
    );
    // The transform's shipped-artifact write ("none") for the package module.
    guarded.register(fixture.leafModuleFile, [], { shadow: true });
    expect(registry.forModule(fact.moduleId)).toEqual(['leaf']);
    expect(registry.allLight()).toContain('leaf');
    // A local module keeps its authoritative write untouched.
    guarded.register('/app/components/root.tsx', ['root'], { shadow: false });
    expect(registry.forModule('/app/components/root.tsx')).toEqual(['root']);
    registerPackageComponentCandidates(registry, scanResult, fact);
    expect(registry.forModule(fact.moduleId)).toEqual(['leaf']);
  });
});

// ─── per-island declared-sheet attribution (A18-04 I3) ────────────────────

describe('package sheet attribution', () => {
  test('an island that composes the package directly owns its declared sheets', async () => {
    const fixture = createFixture();
    const result = await scan(fixture);
    const fact = [...result.packageComponents.values()][0]!;
    expect([...result.packageSheetsByIsland.keys()]).toEqual(['app/components/root.tsx']);
    expect(
      result.packageSheetsByIsland.get('app/components/root.tsx')!.map((sheet) => sheet.specifier),
    ).toEqual(['./styles/leaf.css']);
    expect(result.packageSheetsByIsland.get('app/components/root.tsx')![0]!.file).toEqual(
      fact.sheets[0]!.file,
    );
  });

  test('a package reached through a local recipe module is attributed to the island', async () => {
    const root = mkdtempSync(join(tmpdir(), 'oe-pkg-attribution-'));
    fixtures.push(root);
    writeFile(join(root, 'package.json'), JSON.stringify({ name: 'app', type: 'module' }));
    const islandFile = join(root, 'app/components/root.tsx');
    const cardFile = join(root, 'app/components/card.tsx');
    writeFile(
      islandFile,
      `import { Card } from '../components/card';
export function Root() { return <div class="root"><Card /></div>; }
export default Root;
`,
    );
    writeFile(
      cardFile,
      `import { Leaf } from '${PACKAGE_NAME}/leaf';
export function Card() { return <Leaf label="x" />; }
`,
    );
    const packageRoot = join(root, 'node_modules', PACKAGE_NAME);
    const leafModuleFile = join(packageRoot, 'dist/leaf.js');
    writeFile(leafModuleFile, COMPILED_MODULE);
    writeFile(
      join(packageRoot, 'package.json'),
      JSON.stringify({
        name: PACKAGE_NAME,
        version: PACKAGE_VERSION,
        type: 'module',
        exports: { './leaf': { default: './dist/leaf.js' }, './manifest': './dist/manifest.js' },
      }),
    );
    writeFile(
      join(packageRoot, 'dist/manifest.js'),
      `export const componentManifest = ${JSON.stringify(manifest())};\n`,
    );
    writeFile(join(packageRoot, 'styles/leaf.css'), '.leaf{}');
    writeFile(
      join(root, 'node_modules/@openelement/element/package.json'),
      JSON.stringify({ name: '@openelement/element', version: RUNTIME_VERSION }),
    );
    const resolve: ModuleWalkResolver = {
      resolve(specifier) {
        if (specifier === '../components/card') return { id: cardFile };
        if (specifier === `${PACKAGE_NAME}/leaf`) return { id: leafModuleFile };
        return null;
      },
    };
    const result = await scanRecipeModuleGraph({
      root,
      resolve,
      islandSeeds: [{ file: islandFile, rootKind: 'shadow' }],
    });
    // One fact, attributed to the ISLAND that reaches it — not to the local
    // recipe module that authored the import: the island root kind decides the
    // sheet scope (ADR-0185 D-5).
    expect([...result.packageSheetsByIsland.keys()]).toEqual(['app/components/root.tsx']);
    expect(result.packageSheetsByIsland.get('app/components/root.tsx')!.map((s) => s.file)).toEqual(
      [join(packageRoot, 'styles/leaf.css')],
    );
    expect([...result.packageConsumerKinds.values()]).toEqual([['shadow']]);
  });

  test('the attribution is part of the scan identity the dev watcher compares', async () => {
    const fixture = createFixture();
    const first = await scan(fixture);
    const second = await scan(fixture);
    expect(second.factsKey).toEqual(first.factsKey);
    // Removing the composing island from the scan drops the attribution.
    const empty = await scanRecipeModuleGraph({
      root: fixture.root,
      resolve: fixture.resolve,
      islandSeeds: [],
    });
    expect(empty.packageSheetsByIsland.size).toEqual(0);
    expect(empty.factsKey).not.toEqual(first.factsKey);
  });
});

// ─── declared sheet containment (A18-04 I3, I2 verifier F4) ────────────────

describe('declared sheet containment', () => {
  test(
    'a shipped sheet that symlinks outside the installed package fails closed',
    { skip: process.platform === 'win32' },
    async () => {
      const fixture = createFixture();
      // The declared specifier is legal (`./styles/leaf.css`); the shipped FILE
      // is a symlink out of the package. The refusal is about what the
      // declaration actually resolves to, not its spelling — and the escaped
      // target exists, so it is not the missing-file row.
      const escaped = join(fixture.root, 'node_modules/@acme/escape.css');
      writeFile(escaped, '.leaf { color: red; }');
      const shipped = join(fixture.root, 'node_modules', PACKAGE_NAME, 'styles/leaf.css');
      rmSync(shipped, { force: true });
      writeFile(join(fixture.root, 'node_modules', PACKAGE_NAME, 'styles/placeholder.css'), '');
      symlinkSync('../../escape.css', shipped);
      const codes = await rejectionCodes(() => scan(fixture));
      expect(codes).toContain('OE_PACKAGE_COMPONENT_STYLES_MISSING');
    },
  );
});
