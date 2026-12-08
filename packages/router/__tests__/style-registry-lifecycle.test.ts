/**
 * Process-level style registry lifecycle (audit RK-03 + RK-04).
 *
 * The generated-island style declaration carrier, the compiler style-edge
 * registry and the route→document style fact are process-level by design (one
 * orchestration's phases are separate plugin instances/builds). They used to be
 * ownerless: a dev server never cleared a previous build's edges, and a second
 * session could read a closed one's declarations. `style-registry-lifecycle.ts`
 * is the ONE owner:
 *
 * - a claim at the real entry point (`buildStart` / `configureServer`) drops the
 *   previous session's facts;
 * - a same-owner claim keeps its own facts (one session can re-enter its own
 *   pass, e.g. a buildStart per environment/rebuild);
 * - a dev release is identity-checked, so a Vite restart's outgoing close
 *   (which runs AFTER the replacement's configureServer) cannot wipe the
 *   replacement's facts.
 *
 * The last section exercises the REAL plugin hooks (`open:core`'s
 * configureServer/closeBundle) so the wiring is a consumer form, not only the
 * module's own unit contract.
 */

import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  clearStyleRequests,
  hasStyleImporter,
  registerStyleEdges,
  styleRequestModuleId,
  styleRequestsForImporter,
} from '@openelement/compiler';
import {
  devStyleResourceEdgeKey,
  setDevStyleResourceEdge,
} from '../src/vite/internal/dev-style-resource-index.ts';
import {
  islandStyleDeclarations,
  registerIslandStyleDeclaration,
  resetIslandStyleDeclarations,
} from '../src/vite/internal/island-style-declarations.ts';
import {
  claimStyleRegistries,
  claimStyleRegistriesForBuildPass,
  ownsStyleRegistries,
  releaseStyleRegistries,
} from '../src/vite/internal/style-registry-lifecycle.ts';
import {
  routeDocumentStyleLinks,
  setRouteDocumentStyleLinks,
} from '../src/vite/internal/ssg/route-style-links.ts';
import { TestFileWatcher, testDevModuleGraphs } from './test-watcher.ts';

const ISLAND_MODULE = '/app/app/islands/open-styled.tsx';

const DECLARATION = {
  tagName: 'open-styled',
  root: 'light' as const,
  moduleId: ISLAND_MODULE,
  filePath: 'open-styled.tsx',
  islandsDir: '/app/app/islands',
  specifiers: ['./open-styled.css'],
};

/** The dev resource digest of the seeded edge (the endpoint's opaque URL segment). */
const DEV_DIGEST = '0123456789abcdef';
/** The compiler style-edge registry key the digest maps to. */
const DEV_REGISTRY_KEY = styleRequestModuleId(
  ISLAND_MODULE,
  './open-styled.css',
  DECLARATION.tagName,
);

/** Register one island declaration, one style edge, one dev resource index entry and one route link fact. */
function seedSession(context: object): void {
  registerIslandStyleDeclaration(DECLARATION);
  registerStyleEdges(ISLAND_MODULE, DECLARATION.specifiers, DECLARATION.tagName);
  // DES-03: the dev digest index points into the compiler edge registry, so it
  // is seeded with the same session and must die with it.
  setDevStyleResourceEdge(DEV_DIGEST, DEV_REGISTRY_KEY);
  setRouteDocumentStyleLinks(context, { '/': ['/client/assets/open-styled.css'] });
}

function expectSessionEmpty(context: object): void {
  expect(islandStyleDeclarations(), 'no island declaration survives').toHaveLength(0);
  expect(hasStyleImporter(ISLAND_MODULE), 'no style edge survives').toBe(false);
  expect(styleRequestsForImporter(ISLAND_MODULE), 'no edge request survives').toHaveLength(0);
  expect(routeDocumentStyleLinks(context), 'no route style fact survives').toEqual({});
  expect(
    devStyleResourceEdgeKey(DEV_DIGEST),
    'no dev resource index entry survives',
  ).toBeUndefined();
}

beforeEach(() => {
  // Start every test from a clean process-global registry, independent of the
  // lifecycle owner the previous test left behind.
  resetIslandStyleDeclarations();
  clearStyleRequests();
});

describe('style registry lifecycle owner', () => {
  test('a claim drops the previous session’s declarations, edges and route links', () => {
    const context = {};
    const previous = {};
    claimStyleRegistries(previous, context);
    seedSession(context);
    expect(islandStyleDeclarations()).toHaveLength(1);

    const next = {};
    claimStyleRegistries(next, context);

    // RK-04 regression: a dev server starting after a build in the same process
    // must not inherit the build's style edges.
    expectSessionEmpty(context);
    expect(ownsStyleRegistries(previous)).toBe(false);
    expect(ownsStyleRegistries(next)).toBe(true);
  });

  test('a same-owner claim keeps the facts it already collected', () => {
    const context = {};
    const owner = {};
    claimStyleRegistries(owner, context);
    seedSession(context);

    // A second buildStart of the same session/environment is the same lifetime.
    claimStyleRegistries(owner, context);

    expect(islandStyleDeclarations()).toHaveLength(1);
    expect(hasStyleImporter(ISLAND_MODULE)).toBe(true);
    expect(routeDocumentStyleLinks(context)).toEqual({
      '/': ['/client/assets/open-styled.css'],
    });
    // DES-03: the dev digest index shares this session's lifetime.
    expect(devStyleResourceEdgeKey(DEV_DIGEST)).toEqual(DEV_REGISTRY_KEY);
  });

  test('a build pass claims its context and drops another context’s facts', () => {
    const context = {};
    const buildState = {};
    claimStyleRegistriesForBuildPass(buildState, context);
    seedSession(context);
    // The same build's second environment/rebuild re-enters its own lifetime.
    claimStyleRegistriesForBuildPass(buildState, context);
    expect(islandStyleDeclarations()).toHaveLength(1);

    // A build for another context is a NEW session: the previous facts go.
    claimStyleRegistriesForBuildPass({}, {});
    expectSessionEmpty(context);
  });

  test('a dev server adopting its instance’s own build pass keeps the carrier only', () => {
    const context = {};
    const buildState = {};
    claimStyleRegistriesForBuildPass(buildState, context);
    seedSession(context);

    // Unit hosts (and an instance adopting its own Phase-1 output) call
    // buildStart before configureServer: the carrier records are this
    // instance's own scan output and must survive the dev claim, while the
    // transient compiler edges/route fact are re-derived by the dev pass.
    const server = {};
    claimStyleRegistries(server, context);
    expect(islandStyleDeclarations(), 'the carrier records are kept').toHaveLength(1);
    expect(hasStyleImporter(ISLAND_MODULE), 'stale compiler edges are dropped').toBe(false);
    expect(routeDocumentStyleLinks(context), 'stale route facts are dropped').toEqual({});
    // DES-03: the dev digest index points into the dropped compiler edges.
    expect(devStyleResourceEdgeKey(DEV_DIGEST), 'stale dev digests are dropped').toBeUndefined();
    expect(ownsStyleRegistries(server)).toBe(true);
    expect(ownsStyleRegistries(buildState)).toBe(false);

    // The adopting dev server's close is the disposal point.
    expect(releaseStyleRegistries(server, context)).toBe(true);
    expectSessionEmpty(context);
  });

  test('a release clears its own facts and only the current owner may release', () => {
    const context = {};
    const owner = {};
    claimStyleRegistries(owner, context);
    seedSession(context);

    expect(releaseStyleRegistries(owner, context), 'the owner released').toBe(true);
    expectSessionEmpty(context);
    expect(ownsStyleRegistries(owner)).toBe(false);

    // A second close is a no-op, never a second wipe.
    expect(releaseStyleRegistries(owner, context), 'an already released owner').toBe(false);

    // An object that never claimed the registries cannot release them.
    claimStyleRegistries(owner, context);
    seedSession(context);
    expect(releaseStyleRegistries({}, context), 'a foreign session').toBe(false);
    expect(islandStyleDeclarations()).toHaveLength(1);
    releaseStyleRegistries(owner, context);
  });

  test('a Vite restart: the outgoing close cannot wipe the replacement’s facts', () => {
    const context = {};
    const outgoing = {};
    claimStyleRegistries(outgoing, context);
    seedSession(context);

    // Vite order: the replacement's configureServer runs BEFORE the outgoing
    // server's closeBundle. The claim is a NEW session, so the old facts go.
    const replacement = {};
    claimStyleRegistries(replacement, context);
    expectSessionEmpty(context);
    registerIslandStyleDeclaration({ ...DECLARATION, tagName: 'open-replacement' });
    registerStyleEdges(ISLAND_MODULE, ['./replacement.css'], 'open-replacement');

    // The outgoing server's close lands last: it must not own the registries.
    expect(releaseStyleRegistries(outgoing, context), 'outgoing close is not the owner').toBe(
      false,
    );
    expect(islandStyleDeclarations()).toHaveLength(1);
    expect(islandStyleDeclarations()[0]!.tagName).toEqual('open-replacement');

    // The replacement's own close is the one that disposes.
    expect(releaseStyleRegistries(replacement, context)).toBe(true);
    expectSessionEmpty(context);
  });
});

/**
 * The REAL plugin hooks: `open:core.configureServer` claims, its closeBundle
 * disposal path releases. This is the consumer form of the wiring — the fake
 * server models Vite's close order (`watcher.closed = true` before
 * closeBundle) exactly like `dev-watch-cleanup.test.ts`.
 */
describe('open:core dev server lifecycle binding', () => {
  type Hooked = {
    buildStart?: () => Promise<void>;
    configureServer?: (server: unknown) => Promise<void>;
    closeBundle?: () => void;
  };

  class FakeWatcher extends TestFileWatcher {
    closed = false;
    override add(_path: string): void {}
  }

  const dirs: string[] = [];
  let previousCwd: string | undefined;

  afterEach(async () => {
    if (previousCwd !== undefined) process.chdir(previousCwd);
    previousCwd = undefined;
    for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
  });

  async function createHarness(): Promise<{
    dir: string;
    core: Hooked;
    addServer: () => Promise<{ server: unknown; watcher: FakeWatcher }>;
  }> {
    const dir = realpathSync(await mkdtemp(join(tmpdir(), 'oe-style-registry-lifecycle-')));
    dirs.push(dir);
    previousCwd = process.cwd();
    process.chdir(dir);
    const routesDir = join(dir, 'routes');
    await mkdir(routesDir, { recursive: true });
    await writeFile(
      join(routesDir, 'index.tsx'),
      "import { definePage } from '@openelement/router';\nexport const tagName = 'test-index-page';\nexport default definePage({ render() { return null; } });\n",
    );
    const { createOpenPlugin } = await import('../src/vite/plugin.ts');
    const core = (
      createOpenPlugin({ routesDir: 'routes', islandsDir: 'islands' }) as Hooked[]
    ).find((plugin) => (plugin as { name?: string }).name === 'open:core')!;
    const addServer = async (): Promise<{ server: unknown; watcher: FakeWatcher }> => {
      const watcher = new FakeWatcher();
      const server = {
        config: { root: dir },
        watcher,
        hot: { send: () => {} },
        ...testDevModuleGraphs(() => {}),
        httpServer: null,
        pluginContainer: { resolveId: () => Promise.resolve(null) },
      };
      await core.configureServer!(server);
      return { server, watcher };
    };
    return { dir, core, addServer };
  }

  test('configureServer drops a previous session’s style facts before serving', async () => {
    const { addServer } = await createHarness();
    // A previous build/session in the same process left a style edge behind.
    registerIslandStyleDeclaration(DECLARATION);
    registerStyleEdges(ISLAND_MODULE, DECLARATION.specifiers, DECLARATION.tagName);
    expect(hasStyleImporter(ISLAND_MODULE)).toBe(true);

    await addServer();

    // RK-04 regression: the dev server starts from a clean registry, never from
    // the previous process-level session's edges/declarations.
    expect(hasStyleImporter(ISLAND_MODULE)).toBe(false);
    expect(islandStyleDeclarations()).toHaveLength(0);
  });

  test('buildStart claims the registries for the build pass and drops stale facts', async () => {
    const { core } = await createHarness();
    registerStyleEdges(ISLAND_MODULE, DECLARATION.specifiers, DECLARATION.tagName);
    expect(hasStyleImporter(ISLAND_MODULE)).toBe(true);

    await core.buildStart!();

    // The build's own pass claims the process-level registries; the stale edge
    // from whatever ran before this build in the process is gone before any
    // transform could resolve it.
    expect(hasStyleImporter(ISLAND_MODULE)).toBe(false);
  });

  test('a closing dev server disposes the process-level style facts it collected', async () => {
    const { core, addServer } = await createHarness();
    const { watcher } = await addServer();
    await core.buildStart!();
    seedSession({});
    expect(islandStyleDeclarations()).toHaveLength(1);

    // Vite close order: the watcher flag flips before closeBundle.
    watcher.closed = true;
    core.closeBundle!();

    expect(islandStyleDeclarations(), 'the closed server left no declaration').toHaveLength(0);
    expect(hasStyleImporter(ISLAND_MODULE), 'the closed server left no style edge').toBe(false);
  });

  test('a replacement server keeps the current session’s facts (restart order)', async () => {
    const { core, addServer } = await createHarness();
    const outgoing = await addServer();
    // Restart order: replacement configureServer first (new claim clears the old
    // facts), then the outgoing closeBundle must be a no-op for the new session.
    await addServer();
    seedSession({});

    outgoing.watcher.closed = true;
    core.closeBundle!();

    expect(islandStyleDeclarations(), 'replacement facts survive the outgoing close').toHaveLength(
      1,
    );
  });
});
