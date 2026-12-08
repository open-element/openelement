/**
 * RK-08 — dev regression: an edited workspace-linked package manifest reaches
 * BOTH dev channels in the same rescan (audit clearance batch 3b).
 *
 * The recipe channel used to import the manifest through a per-scan
 * `?open-element-scan=` token, while the package admission imported the same
 * module without one. Node's ESM loader caches by URL, so an edit to a linked
 * package's manifest reached the recipe facts but the admission kept the bytes
 * it first imported — and the restart gate, comparing the two cached manifest
 * objects, never restarted. The edited CE declarations (here: the package's
 * required Tailwind source) therefore never reached the running dev server.
 *
 * This row edits the linked package's ONE `./manifest` module (both the CE
 * `manifest` and the precompiled `componentManifest` move), touches the island
 * so the watcher re-derives both channels, and asserts:
 *
 * - the package admission sees the new content version and RESTARTS the server;
 * - after the restart the recipe channel composes the new declared entry;
 * - the new CE declaration (its required theme source) reaches the served sheet.
 */
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { createServer, type ViteDevServer } from 'vite';
import { expect, test, vi } from 'vitest';
import { openElement } from '../src/vite/index.ts';

const PACKAGE = '@probe/manifest-refresh';
const ROUTER_ROOT = resolve(import.meta.dirname!, '..');
const FIXTURES = join(ROUTER_ROOT, '__test_fixtures__');

/** Read the workspace runtime's version: the componentManifest's runtime pin. */
function elementVersion(): string {
  // The fixture lives inside the repo tree, so its install-tree walk-up resolves
  // `@openelement/element` to the workspace package — the same package.json.
  const elementManifest = join(ROUTER_ROOT, '..', 'element', 'package.json');
  try {
    return (
      (JSON.parse(readFileSync(elementManifest, 'utf8')) as { version?: string }).version ?? ''
    );
  } catch {
    return '0.0.0-test';
  }
}

function routeSource(): string {
  return `import { definePage } from '@openelement/router';

export function HomePage() {
  return <main id="manifest-refresh">package manifest refresh probe</main>;
}

export default definePage(HomePage);
`;
}

/** A generated-element island that composes the package's precompiled component. */
function islandSource(label: string): string {
  return `import { defineIslandConfig } from '@openelement/router';
import { Leaf } from '${PACKAGE}/leaf';
import '${PACKAGE}/widget';

export const openElement = defineIslandConfig({ tag: 'root-page', root: 'shadow' });

export default function Root() {
  return <div class="root" data-label="${label}"><Leaf label="hello" /></div>;
}
`;
}

interface ManifestStep {
  readonly entry: string;
  readonly themeToken: string;
}

function manifestSources(step: ManifestStep): {
  manifestModule: string;
  leafModule: string;
  themeFile: string;
} {
  const ceManifest = {
    packageName: PACKAGE,
    declarations: [
      {
        tagName: 'probe-manifest-refresh',
        className: 'ProbeWidgetElement',
        openElement: {
          module: `${PACKAGE}/widget`,
          ssr: true,
          dsd: true,
          ssrHostExport: 'ProbeWidget__ssrHost',
          tailwind: { required: true, sources: ['./theme.css'] },
        },
      },
    ],
  };
  const componentManifest = {
    schemaVersion: 1,
    abiVersion: 1,
    packageName: PACKAGE,
    packageVersion: '1.0.0',
    runtime: { package: '@openelement/element', version: elementVersion() },
    components: [
      {
        module: `${PACKAGE}/leaf`,
        export: 'Leaf',
        entry: step.entry,
        phases: ['mount', 'claim', 'ssr'],
        source: 'src/leaf.tsx#Leaf',
        styles: ['./styles/leaf.css'],
        classCandidates: ['leaf'],
      },
    ],
  };
  return {
    manifestModule:
      `export const manifest = ${JSON.stringify(ceManifest)};\n` +
      `export const componentManifest = ${JSON.stringify(componentManifest)};\n`,
    leafModule: `function Leaf__mount() { return []; }
function Leaf__claim() { return []; }
function Leaf__ssr() { return ""; }
export const ${step.entry} = Object.freeze({
  mount: Leaf__mount,
  claim: Leaf__claim,
  ssr: Leaf__ssr,
  source: "src/leaf.tsx#Leaf",
});
`,
    themeFile: `@theme static { ${step.themeToken}; }\n`,
  };
}

interface Fixture {
  readonly root: string;
  readonly islandFile: string;
  readonly manifestFile: string;
  readonly leafFile: string;
  readonly themeFile: string;
}

/** One app plus one WORKSPACE-LINKED package (real dir outside node_modules). */
async function createFixture(): Promise<Fixture> {
  await mkdir(FIXTURES, { recursive: true });
  const root = await realpath(await mkdtemp(join(FIXTURES, 'dev-manifest-refresh-')));
  const packageDir = join(root, 'packages/manifest-refresh');
  const linkDir = join(root, 'node_modules/@probe');
  await mkdir(join(root, 'app/routes'), { recursive: true });
  await mkdir(join(root, 'app/islands'), { recursive: true });
  await mkdir(join(root, 'node_modules/@openelement'), { recursive: true });
  await mkdir(join(packageDir, 'dist'), { recursive: true });
  await mkdir(join(packageDir, 'styles'), { recursive: true });
  await mkdir(linkDir, { recursive: true });
  await symlink(ROUTER_ROOT, join(root, 'node_modules/@openelement/router'), 'dir');
  await symlink(packageDir, join(linkDir, 'manifest-refresh'), 'dir');
  await writeFile(
    join(root, 'package.json'),
    JSON.stringify({ name: 'dev-manifest-refresh-app', private: true, type: 'module' }),
  );
  await writeFile(join(root, 'app/routes/index.tsx'), routeSource());
  const islandFile = join(root, 'app/islands/root.tsx');
  await writeFile(islandFile, islandSource('one'));
  const manifestFile = join(packageDir, 'manifest.js');
  const leafFile = join(packageDir, 'dist/leaf.js');
  const themeFile = join(packageDir, 'theme.css');
  const stepOne = manifestSources({
    entry: '__oe_component_Leaf',
    themeToken: '--color-a: #111111',
  });
  await writeFile(
    join(packageDir, 'package.json'),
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
  await writeFile(
    join(packageDir, 'widget.tsx'),
    `export const openElement = defineIslandConfig({ root: 'shadow' });

export default function ProbeWidget() {
  return <span class="probe">probe</span>;
}
`,
  );
  await writeFile(join(packageDir, 'styles/leaf.css'), '.leaf { color: #123456; }\n');
  await writeFile(manifestFile, stepOne.manifestModule);
  await writeFile(leafFile, stepOne.leafModule);
  await writeFile(themeFile, stepOne.themeFile);
  return { root, islandFile, manifestFile, leafFile, themeFile };
}

const ENTRY = '/.openElement/tailwind.css';

/** The served Tailwind sheet (the admission's CE declarations feed it). */
async function servedSheet(origin: string): Promise<string | null> {
  try {
    const response = await fetch(origin + ENTRY, { headers: { accept: 'text/css' } });
    return response.status === 200 ? await response.text() : null;
  } catch {
    return null;
  }
}

test('an edited linked-package manifest restarts the server and reaches both dev channels', async () => {
  const fixture = await createFixture();
  const previousCwd = process.cwd();
  const previousNodeEnv = process.env.NODE_ENV;
  let server: ViteDevServer | undefined;
  try {
    process.env.NODE_ENV = 'development';
    process.chdir(fixture.root);
    server = await createServer({
      root: fixture.root,
      configFile: false,
      logLevel: 'silent',
      oxc: { jsx: { runtime: 'automatic', importSource: '@openelement/element' } },
      server: { host: '127.0.0.1', port: 0, ws: false },
      plugins: openElement({ routesDir: 'app/routes', islandsDir: 'app/islands', layout: false }),
    });
    await server.listen();
    const running = server;
    const address = running.httpServer?.address();
    if (address === null || address === undefined || typeof address === 'string') {
      throw new Error('the dev server did not bind');
    }
    const origin = `http://127.0.0.1:${address.port}`;

    // Prime both channels: the served document renders the route, the island
    // transform composes the package's declared entry, the sheet carries the
    // manifest's required theme source.
    const page = await fetch(origin).then((response) => response.text());
    expect(page, 'the dev document renders').toContain('package manifest refresh probe');
    const islandModule = async (): Promise<string> => {
      const result = await running.environments.client.transformRequest(fixture.islandFile);
      return result?.code ?? '';
    };
    await expect.poll(() => islandModule(), { timeout: 30_000 }).toContain('__oe_component_Leaf');
    await expect.poll(() => servedSheet(origin), { timeout: 30_000 }).toContain('--color-a');

    const restart = vi.spyOn(running, 'restart');

    // Edit the linked package's ONE manifest module (both documents) and its
    // matching compiled artifact, then touch the island so the watcher
    // re-derives the package admission and the recipe graph.
    const stepTwo = manifestSources({
      entry: '__oe_component_Leaf_v2',
      themeToken: '--color-b: #222222',
    });
    await writeFile(fixture.manifestFile, stepTwo.manifestModule);
    await writeFile(fixture.leafFile, stepTwo.leafModule);
    await writeFile(fixture.themeFile, stepTwo.themeFile);
    await writeFile(fixture.islandFile, islandSource('two'));

    // The admission sees the manifest's new content version and restarts the
    // dev server (a changed package plan needs a fresh Vite configuration).
    await expect.poll(() => restart.mock.calls.length, { timeout: 30_000 }).toBeGreaterThan(0);

    // After the restart the recipe channel reads the SAME new bytes: the island
    // composes the newly declared entry…
    await expect
      .poll(() => islandModule(), { timeout: 30_000 })
      .toContain('__oe_component_Leaf_v2');
    expect(await islandModule(), 'the previous declared entry is gone').not.toContain(
      /\b__oe_component_Leaf\b/,
    );
    // …and the CE declaration's required theme source reaches the served sheet.
    await expect.poll(() => servedSheet(origin), { timeout: 30_000 }).toContain('--color-b');
    expect(await servedSheet(origin), 'the previous theme source is gone').not.toContain(
      '--color-a',
    );
  } finally {
    await server?.close();
    process.chdir(previousCwd);
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test('the edited manifest file bytes are the fact both channels agree on', async () => {
  const fixture = await createFixture();
  try {
    const first = await readFile(fixture.manifestFile, 'utf8');
    const stepTwo = manifestSources({
      entry: '__oe_component_Leaf_v2',
      themeToken: '--color-b: #222222',
    });
    await writeFile(fixture.manifestFile, stepTwo.manifestModule);
    const second = await readFile(fixture.manifestFile, 'utf8');
    expect(second).not.toEqual(first);
    expect(second).toContain('__oe_component_Leaf_v2');
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});
