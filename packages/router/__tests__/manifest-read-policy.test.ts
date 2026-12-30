/**
 * RK-08 — the package manifest read policy (audit clearance batch 3b).
 *
 * Node's ESM loader caches a module by URL for the whole process, so every
 * channel that reads an installed package's `./manifest` must go through the
 * SAME content-versioned reader: the recipe scan and the package admission are
 * the two dev channels, and before this fix the recipe channel passed its own
 * `?open-element-scan=` token while the admission passed nothing. An edited
 * workspace-linked manifest then reached the recipe facts but not the admitted
 * set, and the restart gate (comparing two stale objects) never restarted.
 *
 * This suite pins the policy on ONE installed package whose `./manifest`
 * module carries BOTH documents (the CE `manifest` the admission reads and the
 * precompiled `componentManifest` the recipe scan reads), then edits that one
 * module and asserts both channels observe the new bytes in the same rescan:
 *
 * - the recipe channel sees the new declared entry;
 * - the admission channel sees the new CE declaration AND a changed content
 *   version (the restart gate's input).
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import {
  scanRecipeModuleGraph,
  type RecipeModuleGraphScan,
} from '../src/vite/internal/recipe-module-graph.ts';
import {
  deriveAdmittedPackages,
  type DerivedAdmission,
} from '../src/vite/internal/ssg/derived-admission.ts';
import type { ModuleWalkResolver } from '../src/vite/internal/module-graph-walk.ts';
import type { OpenPluginState } from '../src/vite/plugin-config.ts';
import { collectPackageAdmission } from '../src/vite/plugin-scan-packages.ts';

const PACKAGE = '@probe/dual';
const RUNTIME_VERSION = '1.0.0-test';

const roots: string[] = [];

afterAll(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function write(root: string, path: string, source: string): void {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, source, 'utf8');
}

/** A generated-element module (the sidecar is what the admission derivation reads). */
const WIDGET_SOURCE = `export const openElement = ({ root: 'shadow' });

export default function ProbeWidget() {
  return <span class="probe">probe</span>;
}
`;

/** The island that reaches BOTH package modules: the JSX composition (recipe) and the element module (admission). */
const ISLAND_SOURCE = `import { Leaf } from '${PACKAGE}/leaf';
import '${PACKAGE}/widget';

export function Root() {
  return <div class="root"><Leaf label="hello" /></div>;
}
export default Root;
`;

/** A frozen ABI v1 entry the shipped-artifact witness accepts (entry name swapped per step). */
function compiledModule(entry: string): string {
  return `function Leaf__mount() { return []; }
function Leaf__claim() { return []; }
function Leaf__ssr() { return ""; }
export const ${entry} = Object.freeze({
  mount: Leaf__mount,
  claim: Leaf__claim,
  ssr: Leaf__ssr,
  source: "src/leaf.tsx#Leaf",
});
`;
}

interface Step {
  readonly entry: string;
  readonly tag: string;
  readonly moduleSource: string;
}

/** One state of the ONE manifest module: both documents move together. */
function manifestStep(step: 'one' | 'two'): Step {
  const entry = step === 'one' ? '__oe_component_Leaf' : '__oe_component_Leaf_v2';
  const tag = step === 'one' ? 'probe-dual-one' : 'probe-dual-two';
  const manifest = {
    packageName: PACKAGE,
    declarations: [
      {
        tagName: tag,
        className: 'ProbeLeaf',
        openElement: { module: `${PACKAGE}/leaf`, ssr: true, dsd: true },
      },
    ],
  };
  const componentManifest = {
    schemaVersion: 1,
    abiVersion: 1,
    packageName: PACKAGE,
    packageVersion: '1.0.0',
    runtime: { package: '@openelement/element', version: RUNTIME_VERSION },
    components: [
      {
        module: `${PACKAGE}/leaf`,
        export: 'Leaf',
        entry,
        phases: ['mount', 'claim', 'ssr'],
        source: 'src/leaf.tsx#Leaf',
        styles: ['./styles/leaf.css'],
        classCandidates: ['leaf'],
      },
    ],
  };
  return {
    entry,
    tag,
    moduleSource:
      `export const manifest = ${JSON.stringify(manifest)};\n` +
      `export const componentManifest = ${JSON.stringify(componentManifest)};\n`,
  };
}

interface Fixture {
  readonly root: string;
  readonly islandFile: string;
  readonly resolve: ModuleWalkResolver;
}

/** One app with one installed package carrying BOTH manifest documents. */
function createFixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'oe-manifest-read-policy-'));
  roots.push(root);
  write(root, 'package.json', JSON.stringify({ name: 'manifest-policy-app', private: true }));
  const islandFile = join(root, 'app/components/root.tsx');
  write(root, 'app/components/root.tsx', ISLAND_SOURCE);
  const packageRoot = join(root, 'node_modules', PACKAGE);
  write(
    root,
    `node_modules/${PACKAGE}/package.json`,
    JSON.stringify({
      name: PACKAGE,
      version: '1.0.0',
      type: 'module',
      exports: {
        './leaf': { default: './dist/leaf.js' },
        './widget': './widget.tsx',
        './manifest': './manifest.js',
      },
    }),
  );
  write(root, `node_modules/${PACKAGE}/dist/leaf.js`, compiledModule('__oe_component_Leaf'));
  write(root, `node_modules/${PACKAGE}/widget.tsx`, WIDGET_SOURCE);
  write(root, `node_modules/${PACKAGE}/styles/leaf.css`, '.leaf { color: #123456; }\n');
  write(root, `node_modules/${PACKAGE}/manifest.js`, manifestStep('one').moduleSource);
  // The runtime pin the componentManifest declares: a node-host identity, never
  // the repo checkout (this suite reads manifests only, never the runtime).
  write(
    root,
    'node_modules/@openelement/element/package.json',
    JSON.stringify({ name: '@openelement/element', version: RUNTIME_VERSION }),
  );
  const resolve: ModuleWalkResolver = {
    resolve(specifier) {
      if (specifier === `${PACKAGE}/leaf`) {
        return Promise.resolve({ id: join(packageRoot, 'dist/leaf.js') });
      }
      if (specifier === `${PACKAGE}/widget`) {
        return Promise.resolve({ id: join(packageRoot, 'widget.tsx') });
      }
      return Promise.resolve(null);
    },
  };
  return { root, islandFile, resolve };
}

function scanRecipe(fixture: Fixture): Promise<RecipeModuleGraphScan> {
  return scanRecipeModuleGraph({
    root: fixture.root,
    resolve: fixture.resolve,
    islandSeeds: [{ file: fixture.islandFile, rootKind: 'light' }],
  });
}

function deriveAdmission(fixture: Fixture): Promise<DerivedAdmission> {
  return deriveAdmittedPackages({
    root: fixture.root,
    resolve: fixture.resolve,
    routes: [],
    routesDir: 'app/routes',
    islandsDir: 'app/components',
    islandFiles: ['root.tsx'],
  });
}

/** Rewrite the package's ONE manifest module and its matching artifact (one edit). */
function editManifest(fixture: Fixture, step: Step): void {
  write(fixture.root, `node_modules/${PACKAGE}/manifest.js`, step.moduleSource);
  write(fixture.root, `node_modules/${PACKAGE}/dist/leaf.js`, compiledModule(step.entry));
}

test('an edited manifest is observed by BOTH the recipe scan and the package admission', async () => {
  const fixture = createFixture();
  const firstStep = manifestStep('one');

  // Initial state: both channels read the SAME manifest module's first version.
  const firstRecipe = await scanRecipe(fixture);
  const firstFact = [...firstRecipe.packageComponents.values()][0]!;
  expect(firstFact.entries).toEqual({ Leaf: firstStep.entry });
  const firstAdmission = await deriveAdmission(fixture);
  expect(firstAdmission.manifests).toHaveLength(1);
  expect(firstAdmission.manifests[0]!.declarations[0]!.tagName).toEqual(firstStep.tag);
  const firstVersion = firstAdmission.manifestVersions.get(PACKAGE);
  expect(firstVersion, 'the admission records the manifest content version').toBeTruthy();

  // Edit the ONE manifest file (both documents move): the recipe channel sees
  // the new declared entry, the admission the new declaration — one rescan.
  const secondStep = manifestStep('two');
  editManifest(fixture, secondStep);

  const secondRecipe = await scanRecipe(fixture);
  const secondFact = [...secondRecipe.packageComponents.values()][0]!;
  expect(secondFact.entries).toEqual({ Leaf: secondStep.entry });
  const secondAdmission = await deriveAdmission(fixture);
  expect(secondAdmission.manifests[0]!.declarations[0]!.tagName).toEqual(secondStep.tag);

  // The restart gate's input is content, not object identity: the version of
  // the edited manifest differs from the previous admission's.
  const secondVersion = secondAdmission.manifestVersions.get(PACKAGE);
  expect(secondVersion).toBeTruthy();
  expect(secondVersion, 'the edited manifest changes the admission content version').not.toEqual(
    firstVersion,
  );
});

test('an unchanged manifest answers from the content cache (no re-import, same version)', async () => {
  const fixture = createFixture();
  const first = await deriveAdmission(fixture);
  const second = await deriveAdmission(fixture);
  expect(second.manifestVersions.get(PACKAGE)).toEqual(first.manifestVersions.get(PACKAGE));
  // One content version per manifest file: both channels read the same row.
  const recipe = await scanRecipe(fixture);
  expect([...recipe.packageComponents.values()][0]!.entries).toEqual({
    Leaf: '__oe_component_Leaf',
  });
});

// ─── RK-08 adversarial remediation: the admission digest's load-source rule ──

/**
 * The dual-copy layout: the explicit list resolves the package from the APP
 * root, while the derivation reaches a DIFFERENT install copy nested under a
 * dependency's `node_modules`. `mergeAdmittedManifests` keeps the explicit
 * manifest and drops the same-named derived one, so the restart digest must
 * follow the EXPLICIT load's bytes. A digest keyed by package name alone let
 * the derived channel overwrite the explicit row, so the digest described a
 * copy the admission never admitted: editing the admitted manifest moved no
 * digest row and the dev restart gate stayed shut (the adversarial probe
 * reproduced exactly this).
 */
const DUAL = '@probe/dual-copy';
const DUAL_HOST = '@probe/dual-host';

function dualManifestSource(tag: string): string {
  return `export const manifest = ${JSON.stringify({
    packageName: DUAL,
    declarations: [
      {
        tagName: tag,
        className: 'DualLeaf',
        openElement: { module: `${DUAL}/widget`, ssr: true, dsd: true },
      },
    ],
  })};\n`;
}

function dualPackageJsonSource(name: string): string {
  return JSON.stringify({
    name,
    version: '1.0.0',
    type: 'module',
    exports: { './widget': './widget.tsx', './manifest': './manifest.js' },
  });
}

interface DualCopyFixture {
  readonly root: string;
  /** The app-root install the explicit list resolves — the ADMITTED copy. */
  readonly admittedManifest: string;
  /** The nested install only the derivation reaches — the DROPPED copy. */
  readonly derivedManifest: string;
  readonly resolve: ModuleWalkResolver;
}

function createDualCopyFixture(): DualCopyFixture {
  const root = mkdtempSync(join(tmpdir(), 'oe-rk08-dual-copy-'));
  roots.push(root);
  write(root, 'package.json', JSON.stringify({ name: 'dual-copy-app', private: true }));
  write(root, 'app/components/root.ts', `import '${DUAL_HOST}';\nexport const root = 1;\n`);
  const admittedManifest = join(root, `node_modules/${DUAL}/manifest.js`);
  write(root, `node_modules/${DUAL}/package.json`, dualPackageJsonSource(DUAL));
  write(root, `node_modules/${DUAL}/manifest.js`, dualManifestSource('dual-admitted-v1'));
  write(root, `node_modules/${DUAL}/widget.tsx`, WIDGET_SOURCE);
  write(
    root,
    `node_modules/${DUAL_HOST}/package.json`,
    JSON.stringify({ name: DUAL_HOST, version: '1.0.0', type: 'module' }),
  );
  write(
    root,
    `node_modules/${DUAL_HOST}/index.js`,
    `import '${DUAL}/widget';\nexport const host = 1;\n`,
  );
  const nested = `node_modules/${DUAL_HOST}/node_modules/${DUAL}`;
  const derivedManifest = join(root, `${nested}/manifest.js`);
  write(root, `${nested}/package.json`, dualPackageJsonSource(DUAL));
  write(root, `${nested}/manifest.js`, dualManifestSource('dual-derived-v1'));
  write(root, `${nested}/widget.tsx`, WIDGET_SOURCE);
  const resolve: ModuleWalkResolver = {
    resolve(specifier, importer) {
      if (specifier === DUAL_HOST) {
        return Promise.resolve({ id: join(root, `node_modules/${DUAL_HOST}/index.js`) });
      }
      if (specifier === `${DUAL}/widget`) {
        // Nearest-node_modules resolution, exactly what the bundler does: from
        // the dependency's importer the NESTED copy is the one that answers.
        let dir = dirname(importer ?? join(root, 'app/components'));
        for (;;) {
          const candidate = join(dir, 'node_modules', DUAL, 'widget.tsx');
          if (existsSync(candidate)) return Promise.resolve({ id: candidate });
          const parent = dirname(dir);
          if (parent === dir) return Promise.resolve(null);
          dir = parent;
        }
      }
      return Promise.resolve(null);
    },
  };
  return { root, admittedManifest, derivedManifest, resolve };
}

/** The admission driver over a hand-built state: the scanner's unit contract. */
function collectDualCopyAdmission(fixture: DualCopyFixture) {
  const state = {
    viteRoot: fixture.root,
    resolvedOptions: {
      packageIslands: [DUAL],
      routesDir: 'app/routes',
      islandsDir: 'app/components',
    },
  } as unknown as OpenPluginState;
  return collectPackageAdmission(state, [], {
    resolve: fixture.resolve,
    islandFiles: ['root.ts'],
  });
}

test('a same-name explicit/derived install collision digests the ADMITTED copy', async () => {
  const fixture = createDualCopyFixture();
  const first = await collectDualCopyAdmission(fixture);
  expect(first.manifests).toHaveLength(1);
  expect(first.manifests[0]!.packageName).toBe(DUAL);
  expect(
    first.manifests[0]!.declarations[0]!.tagName,
    'the explicit copy is the admitted one',
  ).toBe('dual-admitted-v1');
  const firstDigest = first.manifestVersion;

  // Edit the ADMITTED (explicit) copy's bytes: the restart gate's digest must
  // move even though the derivation's same-named copy is untouched.
  writeFileSync(fixture.admittedManifest, dualManifestSource('dual-admitted-v2'), 'utf8');
  const second = await collectDualCopyAdmission(fixture);
  expect(second.manifests[0]!.declarations[0]!.tagName).toBe('dual-admitted-v2');
  expect(second.manifestVersion, 'the admitted copy’s bytes are the digest input').not.toBe(
    firstDigest,
  );

  // The dropped derived copy is NOT the admitted bytes: editing it changes
  // nothing the restart gate compares.
  writeFileSync(fixture.derivedManifest, dualManifestSource('dual-derived-v2'), 'utf8');
  const third = await collectDualCopyAdmission(fixture);
  expect(third.manifests[0]!.declarations[0]!.tagName).toBe('dual-admitted-v2');
  expect(
    third.manifestVersion,
    'the dropped derived copy never stands in for the admitted one',
  ).toBe(second.manifestVersion);
});

// ─── RK-08 adversarial remediation: the documented failure boundary ─────────

const FAILURE = '@probe/failure';

function failureManifestSource(body: string): string {
  return (
    `${body}\n` +
    `export const manifest = ${JSON.stringify({
      packageName: FAILURE,
      declarations: [
        {
          tagName: 'probe-failure',
          className: 'ProbeFailure',
          openElement: { module: `${FAILURE}/widget`, ssr: true, dsd: true },
        },
      ],
    })};\n`
  );
}

interface FailureFixture {
  readonly root: string;
  readonly manifestFile: string;
  readonly dependencyFile: string;
  readonly resolve: ModuleWalkResolver;
}

function createFailureFixture(manifestBody: string): FailureFixture {
  const root = mkdtempSync(join(tmpdir(), 'oe-rk08-failure-'));
  roots.push(root);
  write(root, 'package.json', JSON.stringify({ name: 'failure-app', private: true }));
  write(root, 'app/components/root.tsx', `import '${FAILURE}/widget';\nexport default 1;\n`);
  const installed = `node_modules/${FAILURE}`;
  write(
    root,
    `${installed}/package.json`,
    JSON.stringify({
      name: FAILURE,
      version: '1.0.0',
      type: 'module',
      exports: { './widget': './widget.tsx', './manifest': './manifest.js' },
    }),
  );
  write(root, `${installed}/widget.tsx`, WIDGET_SOURCE);
  write(root, `${installed}/manifest.js`, failureManifestSource(manifestBody));
  write(root, `${installed}/data.js`, `throw new Error('dep-boom');\n`);
  return {
    root,
    manifestFile: join(root, `${installed}/manifest.js`),
    dependencyFile: join(root, `${installed}/data.js`),
    resolve: {
      resolve(specifier) {
        if (specifier === `${FAILURE}/widget`) {
          return Promise.resolve({ id: join(root, `${installed}/widget.tsx`) });
        }
        return Promise.resolve(null);
      },
    },
  };
}

function deriveFailureFixture(fixture: FailureFixture): Promise<DerivedAdmission> {
  return deriveAdmittedPackages({
    root: fixture.root,
    resolve: fixture.resolve,
    routes: [],
    routesDir: 'app/routes',
    islandsDir: 'app/components',
    islandFiles: ['root.tsx'],
  });
}

test('a repaired manifest FILE recovers on the next scan (new bytes, new URL)', async () => {
  const fixture = createFailureFixture(`throw new Error('manifest-boom');`);
  await expect(deriveFailureFixture(fixture)).rejects.toThrow(/manifest-boom/);

  // The manifest's own bytes are the version: repairing the file changes the
  // content version, so the next scan imports a different URL and recovers.
  writeFileSync(fixture.manifestFile, failureManifestSource(''), 'utf8');
  const recovered = await deriveFailureFixture(fixture);
  expect(recovered.manifests.map((manifest) => manifest.packageName)).toEqual([FAILURE]);
});

test('a repaired TRANSITIVE dependency with unchanged manifest bytes needs a restart', async () => {
  const fixture = createFailureFixture(`import './data.js';`);
  await expect(deriveFailureFixture(fixture)).rejects.toThrow(/dep-boom/);

  // Repair ONLY the transitive dependency: the manifest file's bytes (and so
  // its import URL) are unchanged, and Node keeps the rejected dependency
  // module record by URL — the failure is replayed, exactly the documented
  // restart boundary. The reader drops its own entry, but a rejected module
  // record is Node's, not the reader's.
  writeFileSync(fixture.dependencyFile, `export const ok = true;\n`, 'utf8');
  await expect(deriveFailureFixture(fixture)).rejects.toThrow(/dep-boom/);

  // Editing the manifest file itself is not a recovery for this shape either:
  // the new manifest URL re-executes, but its dependency import resolves to
  // the SAME rejected dependency URL. Only a dev-server restart re-creates the
  // module loader state (documented in seams.md; pinned here so a silent scope
  // change is a test failure).
  writeFileSync(
    fixture.manifestFile,
    failureManifestSource(`// version bump, dependency unchanged\nimport './data.js';`),
    'utf8',
  );
  await expect(deriveFailureFixture(fixture)).rejects.toThrow(/dep-boom/);
});
