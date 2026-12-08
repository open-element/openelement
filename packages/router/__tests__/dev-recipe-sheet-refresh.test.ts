/**
 * RK-05 (audit) — a RECIPE-ONLY edit that changes a light-root island's
 * COMPOSED package-sheet set must refresh the dev entry's authored-css link.
 *
 * The A18-04 I3 package-sheet delivery join runs inside the recipe-graph
 * re-derivation (`deriveRecipeModuleGraphScan`), so a local recipe source that
 * adds/removes a composing precompiled package component changes the island
 * style declaration carrier WITHOUT any route or island file changing. The
 * route→document stylesheet fact and the entry descriptor that embeds it are
 * derived from that carrier; before the RK-05 follow-up the watcher's
 * recipe-only branch refreshed the graph (and the class-candidate registry) but
 * never re-derived the route fact, so the document head kept the previous
 * authored-css link until an unrelated route/island rescan.
 *
 * The consumer below is the REAL plugin pipeline: `open:core` buildStart scan →
 * real `configureServer` watcher queue → real recipe-only rescan branch →
 * hardened `deriveDevRouteDocumentStyleLinks` + regenerated entry descriptor.
 * The assertion reads the same facts the dev server serves from:
 * `routeDocumentStyleLinks(ctx)` and the virtual entry module's rendered code
 * (`state.entryDescriptor`), not an internal helper return value.
 *
 * A local resolver double stands in for Vite's resolver exactly like the other
 * dev-rescan unit hosts (relative extension probing + the one installed
 * component-package subpath); every other fact comes from the real scanners.
 */

import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve as resolvePath } from 'node:path';
import process from 'node:process';
import { expect, test } from 'vitest';
import { OpenElementBuildContext } from '../src/vite/build-context.ts';
import type { ModuleWalkResolver } from '../src/vite/internal/module-graph-walk.ts';
import { routeDocumentStyleLinks } from '../src/vite/internal/ssg/route-style-links.ts';
import { DEV_STYLE_LINKS_MODULE_ID } from '../src/vite/dev-style-components.ts';
import { createOpenPlugin } from '../src/vite/plugin.ts';
import { TestFileWatcher, testDevModuleGraphs } from './test-watcher.ts';

const PACKAGE_NAME = '@acme/leaf-kit';
const PACKAGE_VERSION = '1.0.0';
const RUNTIME_VERSION = '1.0.0-test';

/** The frozen ABI v1 entry the shipped-artifact witness accepts. */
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

const COMPONENT_MANIFEST = {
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
};

/** The route page: only its JSX reference to the light island creates the link. */
const INDEX_ROUTE = `/** @jsxImportSource @openelement/element */
import { definePage } from '@openelement/router';

function IndexPage() {
  return (
    <main class='home'>
      <probe-card label='initial'></probe-card>
    </main>
  );
}

export default definePage(IndexPage);
`;

/** The composing LIGHT island: its only sheet comes from the recipe child. */
const ISLAND_TSX = `/** @jsxImportSource @openelement/element */
import { defineIslandConfig } from '@openelement/router';
import { Fields } from '../components/fields.tsx';

export const openElement = defineIslandConfig({
  tag: 'probe-card',
  root: 'light',
  hydrate: 'load',
  ssr: true,
  properties: { label: { default: '' } },
});

export default function ProbeCard(props: { label: string }) {
  return <article class='probe-card'><Fields /></article>;
}
`;

/** The shared local recipe child: composes the installed package component. */
const FIELDS_WITH_PACKAGE = `/** @jsxImportSource @openelement/element */
import { Leaf } from '${PACKAGE_NAME}/leaf';

export function Fields() {
  return <div class='fields'><Leaf label='leaf' /></div>;
}
`;

/** The same child after the composition is removed (recipe-only edit). */
const FIELDS_WITHOUT_PACKAGE = `/** @jsxImportSource @openelement/element */
export function Fields() {
  return <div class='fields'>plain</div>;
}
`;

const RESOLVED_ENTRY_ID = '\0virtual:open-hono-entry';

function writeFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, 'utf8');
}

interface Fixture {
  readonly root: string;
  readonly fieldsPath: string;
}

function createFixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'oe-dev-recipe-sheet-refresh-'));
  writeFile(
    join(root, 'package.json'),
    JSON.stringify({ name: 'dev-recipe-sheet-refresh-fixture', private: true, type: 'module' }),
  );
  writeFile(join(root, 'app/routes/index.tsx'), INDEX_ROUTE);
  writeFile(join(root, 'app/islands/probe-card.tsx'), ISLAND_TSX);
  const fieldsPath = join(root, 'app/components/fields.tsx');
  writeFile(fieldsPath, FIELDS_WITH_PACKAGE);

  const packageRoot = join(root, 'node_modules', PACKAGE_NAME);
  writeFile(
    join(packageRoot, 'package.json'),
    JSON.stringify({
      name: PACKAGE_NAME,
      version: PACKAGE_VERSION,
      type: 'module',
      exports: {
        './leaf': { default: './dist/leaf.js' },
        './manifest': { default: './dist/manifest.js' },
      },
    }),
  );
  writeFile(join(packageRoot, 'dist/leaf.js'), COMPILED_MODULE);
  writeFile(
    join(packageRoot, 'dist/manifest.js'),
    `export const componentManifest = ${JSON.stringify(COMPONENT_MANIFEST)};\n`,
  );
  writeFile(join(packageRoot, 'styles/leaf.css'), '.leaf { color: #123456; }\n');
  // The installed runtime the package's compiled bytes bind to (the host walks
  // the package's OWN node_modules chain first, so the app keeps resolving the
  // real Element package for its other imports).
  writeFile(
    join(packageRoot, 'node_modules/@openelement/element/package.json'),
    JSON.stringify({ name: '@openelement/element', version: RUNTIME_VERSION }),
  );
  return { root, fieldsPath };
}

/** Relative extension probing + the one installed component-package subpath. */
function projectResolver(root: string): ModuleWalkResolver {
  const extensions = ['.tsx', '.ts', '.jsx', '.js'];
  const leafModule = join(root, 'node_modules', PACKAGE_NAME, 'dist/leaf.js');
  const probe = (base: string): string | undefined => {
    const candidates = extname(base) ? [base] : extensions.map((extension) => base + extension);
    for (const candidate of candidates) {
      try {
        if (statSync(candidate).isFile()) return candidate;
      } catch {
        // keep probing
      }
    }
    return undefined;
  };
  return {
    resolve(specifier: string, importer?: string) {
      if (specifier === `${PACKAGE_NAME}/leaf`) return Promise.resolve({ id: leafModule });
      if (!specifier.startsWith('.') || importer === undefined) return Promise.resolve(null);
      const id = probe(resolvePath(dirname(importer), specifier));
      return Promise.resolve(id === undefined ? null : { id });
    },
  };
}

/** Wait until predicate() holds; fails the test after ~3s. */
async function waitFor(predicate: () => boolean, what: string, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for: ${what}`);
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 10));
  }
}

type Hooked = {
  buildStart?: (this: unknown) => Promise<void>;
  configureServer?: (server: unknown) => void;
  load?: (id: string) => unknown;
};

interface Harness {
  readonly ctx: OpenElementBuildContext;
  readonly fieldsPath: string;
  readonly watcher: TestFileWatcher;
  readonly sent: unknown[];
  /** The virtual entry module's rendered code (the dev document entry). */
  readonly entryCode: () => string;
  /** The dev style-links module's rendered content. */
  readonly styleLinksCode: () => string;
}

async function bootHarness(dir: string): Promise<Harness> {
  const ctx = new OpenElementBuildContext({ routesDir: 'app/routes', islandsDir: 'app/islands' });
  const plugins = createOpenPlugin(
    { routesDir: 'app/routes', islandsDir: 'app/islands' },
    ctx,
  ) as unknown as ReadonlyArray<Hooked & { name?: string }>;
  const byName = (name: string): Hooked => plugins.find((plugin) => plugin.name === name) as Hooked;
  const core = byName('open:core');
  const resolver = projectResolver(dir);
  // REAL Vite order: the server is configured first (the dev session claims the
  // style registries and captures its resolver), then the first transform enters
  // `buildStart`, which scans with that resolver and derives the route fact.
  const watcher = new TestFileWatcher();
  const sent: unknown[] = [];
  await core.configureServer!({
    config: { root: dir },
    watcher,
    hot: { send: (payload: unknown) => sent.push(payload) },
    ...testDevModuleGraphs(),
    httpServer: null,
    pluginContainer: {
      resolveId: (specifier: string, importer?: string) => resolver.resolve(specifier, importer),
    },
  });
  await core.buildStart!.call({
    resolve: (specifier: string, importer?: string) => resolver.resolve(specifier, importer),
  });
  const virtualEntry = byName('open:virtual-entry');
  const styleComponents = byName('open:style-components-dev');
  return {
    ctx,
    fieldsPath: join(dir, 'app/components/fields.tsx'),
    watcher,
    sent,
    entryCode: () => String(virtualEntry.load!(RESOLVED_ENTRY_ID)),
    styleLinksCode: () => String(styleComponents.load!(DEV_STYLE_LINKS_MODULE_ID)),
  };
}

let previousCwd: string | undefined;
let fixtureRoot: string | undefined;

function cleanup(): void {
  if (fixtureRoot !== undefined) rmSync(fixtureRoot, { recursive: true, force: true });
  fixtureRoot = undefined;
  if (previousCwd !== undefined) process.chdir(previousCwd);
  previousCwd = undefined;
}

test('a recipe-only edit refreshes the dev entry’s authored-css link (RK-05)', async () => {
  previousCwd = process.cwd();
  const fixture = createFixture();
  fixtureRoot = fixture.root;
  // The island scan joins the islands dir against the project root (cwd for a
  // host without a resolved Vite root), exactly like the dev command does.
  process.chdir(fixture.root);
  try {
    const harness = await bootHarness(fixture.root);

    // 1. The buildStart scan discovers the package component through the local
    //    recipe child, the join writes the sheet onto the light island's
    //    carrier record, and the route fact / entry embed the dev resource link.
    const initialLinks = routeDocumentStyleLinks(harness.ctx)['/'];
    expect(initialLinks, 'the composed sheet is a document link from the start').toHaveLength(1);
    expect(initialLinks![0]).toMatch(/^\/\.openElement\/authored-css\.[0-9a-f]{16}\.css$/);
    expect(harness.entryCode()).toContain('.openElement/authored-css.');
    expect(harness.styleLinksCode()).toContain('.openElement/authored-css.');
    const staleLink = initialLinks![0];

    // 2. A RECIPE-ONLY edit: the shared child stops composing the package
    //    component. No route or island file changes — only the recipe source.
    writeFile(harness.fieldsPath, FIELDS_WITHOUT_PACKAGE);
    const reloadsBefore = harness.sent.length;
    harness.watcher.emit('change', harness.fieldsPath);
    await waitFor(
      () =>
        harness.sent
          .slice(reloadsBefore)
          .some((payload) => (payload as { type?: string }).type === 'full-reload'),
      'the recipe-only rescan to reload',
    );

    // 3. The SAME entry the dev server serves from now carries no authored-css
    //    link, and the route fact is empty — not the previous pass's link. The
    //    entry descriptor was regenerated in the recipe-only branch; no
    //    route/island rescan ran (only the recipe source changed).
    expect(
      routeDocumentStyleLinks(harness.ctx)['/'],
      'the previous pass’s link was dropped by the recipe-only pass',
    ).toBeUndefined();
    expect(harness.entryCode()).not.toContain('.openElement/authored-css.');
    expect(harness.styleLinksCode()).not.toContain('.openElement/authored-css.');
    expect(staleLink).toMatch(/authored-css/);

    // 4. The reverse direction: the child composes the package again, and the
    //    recipe-only pass re-derives the link into the same entry.
    writeFile(harness.fieldsPath, FIELDS_WITH_PACKAGE);
    const reloadsBeforeAdd = harness.sent.length;
    harness.watcher.emit('change', harness.fieldsPath);
    await waitFor(
      () =>
        harness.sent
          .slice(reloadsBeforeAdd)
          .some((payload) => (payload as { type?: string }).type === 'full-reload'),
      'the recipe-only rescan to reload after recomposing',
    );

    const recomposed = routeDocumentStyleLinks(harness.ctx)['/'];
    expect(recomposed, 'the recomposed sheet is a document link again').toHaveLength(1);
    expect(harness.entryCode()).toContain('.openElement/authored-css.');
  } finally {
    cleanup();
  }
});
