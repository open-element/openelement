/**
 * plugin.ts: a dev route rescan must refresh the ROUTE-DERIVED style/tag facts
 * (RK-06).
 *
 * `rescanRoutes` re-scanned the routes + static components and rebuilt the
 * descriptor, so a route added/edited while the dev server ran reached the
 * generated entry (#1028). The facts DERIVED from that same graph were not
 * re-derived in the same pass: the route -> document stylesheet links
 * (`route-style-links.ts`), the declared-tag provider and the page-local style
 * declarations (`plugin-scan-phase1.ts`) kept their `buildStart` answers until a
 * restart.
 *
 * Measured consumer consequence: a route added during dev that references a
 * light-root generated island styled only through its `openElement.styles`
 * declaration renders UNSTYLED — the document head carries no authored-CSS
 * link because the route fact map was still the empty buildStart map. The build
 * gets it right (Phase 2's emitted assets derive the same fact), so dev and
 * build disagree about which sheets a page declares: exactly the drift
 * `deriveDevRouteDocumentStyleLinks` exists to prevent.
 *
 * The declared-tag half: a route edit that newly imports a page-local generated
 * component (sidecar `tag`) leaves that module invisible to the declared-tag
 * scan until restart, so page classification / the generated-element site
 * resolver cannot admit it. The page-local style declarations have the same
 * shape: a newly reachable declaration never enters the carrier, and a removed
 * one never leaves it.
 *
 * Both rows are driven through the REAL core plugin hooks (buildStart,
 * configureServer, the debounced watcher rescan queue) with a resolver-backed
 * module graph so the walk follows project imports exactly as Vite does.
 *
 * 2026-12-08 audit RK-05 amendment (delete direction). The same real-hook
 * harness also proves the fact SHRINKS when its input goes away: the dev
 * derivation is AUTHORITATIVE per pass (`plugin-rescans.ts`
 * `deriveDevRouteDocumentStyleLinks` writes its result even when the result is
 * EMPTY). Deleting the last `styles` declaration of a referenced light island
 * (island rescan) or dropping the last route reference to it (route-only
 * rescan) must clear the recorded fact AND the regenerated virtual entry's
 * authored-CSS link — never keep the previous pass's map baked into the
 * descriptor.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import process from 'node:process';
import { dirname, extname, join, resolve as resolvePath } from 'node:path';
import { expect, test } from 'vitest';
import { DEV_STYLE_LINKS_MODULE_ID } from '../src/vite/dev-style-components.ts';
import { OpenElementBuildContext } from '../src/vite/build-context.ts';
import type { ModuleWalkResolver } from '../src/vite/internal/module-graph-walk.ts';
import { islandStyleDeclarations } from '../src/vite/internal/island-style-declarations.ts';
import { routeDocumentStyleLinks } from '../src/vite/internal/ssg/route-style-links.ts';
import { createOpenPlugin } from '../src/vite/plugin.ts';
import { TestFileWatcher, testDevModuleGraphs } from './test-watcher.ts';

const RESOLVED_ENTRY_ID = '\0virtual:open-hono-entry';

const INDEX_ROUTE = `import { definePage } from '@openelement/router';
export const tagName = 'test-index-page';
export default definePage({
  render() { return null; },
});
`;

/**
 * A light-root generated island whose ONLY styling fact is its sidecar
 * `styles` declaration (the GH #1800 delivery channel): the dev document head
 * must carry the authored-CSS link derived from it.
 */
const LIGHT_STYLED_ISLAND = `import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  root: 'light',
  styles: ['./probe-card.css'],
});

export default function ProbeCard() {
  return <div class='probe-card'>probe</div>;
}
`;

const ISLAND_CSS = `.probe-card { color: rgb(1 2 3); }
`;

/**
 * The same light island after its LAST `styles` declaration was deleted: the
 * island rescan must publish the now-empty route fact (RK-05 delete direction).
 * The island source itself stays reachable, so a stale carrier record — not a
 * removed island file — is what the pass has to overcome.
 */
const LIGHT_UNSTYLED_ISLAND = `import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  root: 'light',
});

export default function ProbeCard() {
  return <div class='probe-card'>probe</div>;
}
`;

/**
 * A route that reaches the light styled island through its host tag — the input
 * of the route → document style fact. Rewriting it to {@link PLAIN_ROUTE} drops
 * that reference without touching the island source (RK-05 route-only pass).
 */
const STYLED_ISLAND_ROUTE = `import { definePage } from '@openelement/router';
import ProbeCard from '../islands/probe-card.tsx';

export default definePage(ProbePage);

export function ProbePage() {
  return (
    <main>
      <probe-card></probe-card>
    </main>
  );
}
`;

/** The same route after the styled-island reference was removed. */
const PLAIN_ROUTE = `import { definePage } from '@openelement/router';

export default definePage({
  render() { return null; },
});
`;

/** A page-local GENERATED component with its own sidecar tag and sheet (P-2). */
const TAGGED_COMPONENT = `import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'probe-tagged',
  root: 'light',
  styles: ['./probe-tagged.css'],
});

export default function ProbeTagged() {
  return <div class='probe-tagged'>tagged</div>;
}
`;

const COMPONENT_CSS = `.probe-tagged { color: rgb(4 5 6); }
`;

/**
 * A plain page that imports the page-local generated component for its sidecar
 * facts only. The route stays a legacy class page (no generated page lane), so
 * the rescan's descriptor rebuild cannot be what makes this row pass.
 */
const COMPONENT_ROUTE = `import '../components/probe-tagged.tsx';
import { definePage } from '@openelement/router';

export default definePage({
  render() { return null; },
});
`;

/** The same route after the component import was removed. */
const COMPONENT_REMOVED_ROUTE = `import { definePage } from '@openelement/router';

export default definePage({
  render() { return null; },
});
`;

/**
 * The page-local component mid-edit: the sidecar is present but unparseable
 * (the island parser refuses the `hydrate` value), exactly the transient shape a
 * write -> break -> revert sequence produces on disk.
 */
const UNREADABLE_TAGGED_COMPONENT = `import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'probe-tagged',
  root: 'light',
  styles: ['./probe-tagged.css'],
  hydrate: 'not-a-strategy',
});

export default function ProbeTagged() {
  return <div class='probe-tagged'>tagged</div>;
}
`;

type Hooked = {
  buildStart?: (this: unknown) => Promise<void>;
  configureServer?: (server: unknown) => void;
  load?: (id: string) => unknown;
};

/** Wait until predicate() holds; fails the test after ~2s. */
async function waitFor(predicate: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 2000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for: ${what}`);
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 10));
  }
}

/**
 * A relative-specifier resolver double. Production resolution is the bundler's;
 * this test only needs the project-relative import graph the router's walk
 * follows (`walkModuleGraph`), so extension probing is the whole contract.
 */
function projectResolver(): ModuleWalkResolver {
  const extensions = ['.tsx', '.ts', '.jsx', '.js'];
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
      if (!specifier.startsWith('.') || importer === undefined) return Promise.resolve(null);
      const id = probe(resolvePath(dirname(importer), specifier));
      return Promise.resolve(id === undefined ? null : { id });
    },
  };
}

interface Harness {
  readonly ctx: OpenElementBuildContext;
  readonly watcher: TestFileWatcher;
  readonly sent: unknown[];
  readonly plugins: Hooked[];
  /** The dev style-links module's rendered content (the dev sheet channel). */
  readonly styleLinksModule: () => string;
}

async function bootHarness(dir: string, routesDir: string, islandsDir: string): Promise<Harness> {
  const ctx = new OpenElementBuildContext({ routesDir, islandsDir });
  const plugins = createOpenPlugin({ routesDir, islandsDir }, ctx) as Hooked[];
  const byName = (name: string) =>
    plugins.find((plugin) => (plugin as { name?: string }).name === name)!;
  const core = byName('open:core');
  // The walk's resolver is the bundler's in production; the double keeps the
  // same relative-import reachability so a route's imported component is
  // visible exactly as it is to the real host.
  const resolver = projectResolver();
  await core.buildStart!.call({
    resolve: (specifier: string, importer?: string) => resolver.resolve(specifier, importer),
  });

  const watcher = new TestFileWatcher();
  const sent: unknown[] = [];
  await core.configureServer!({
    config: { root: dir },
    watcher,
    hot: { send: (payload: unknown) => sent.push(payload) },
    ...testDevModuleGraphs(),
    httpServer: null,
  });
  const styleComponents = byName('open:style-components-dev');
  return {
    ctx,
    watcher,
    sent,
    plugins,
    styleLinksModule: () => String(styleComponents.load!(DEV_STYLE_LINKS_MODULE_ID)),
  };
}

/** The document style link the dev channel publishes for one route, if any. */
function devDocumentLinks(ctx: OpenElementBuildContext, routePath: string): readonly string[] {
  return routeDocumentStyleLinks(ctx)[routePath] ?? [];
}

/** The rendered virtual SSR entry (regenerated from the current descriptor). */
function virtualEntrySource(harness: Harness): string {
  const plugin = harness.plugins.find(
    (candidate) => (candidate as { name?: string }).name === 'open:virtual-entry',
  )!;
  return String(plugin.load!(RESOLVED_ENTRY_ID));
}

/**
 * Boot the styled-island project in `dir` and record a NON-empty route fact with
 * a REAL route-add rescan — the pre-condition of the RK-05 delete rows.
 *
 * `bootHarness` runs `buildStart` then `configureServer` (Vite's own dev order is
 * the reverse), so the dev claim drops the build pass's route fact; the route add
 * is the same pass a real `oe dev` runs after the first route save.
 */
async function bootStyledIslandProject(dir: string): Promise<Harness> {
  const routesDir = join(dir, 'routes');
  const islandsDir = join(dir, 'islands');
  await mkdir(routesDir, { recursive: true });
  await mkdir(islandsDir, { recursive: true });
  await writeFile(join(routesDir, 'index.tsx'), INDEX_ROUTE);
  await writeFile(join(islandsDir, 'probe-card.tsx'), LIGHT_STYLED_ISLAND);
  await writeFile(join(islandsDir, 'probe-card.css'), ISLAND_CSS);
  process.chdir(dir);

  const harness = await bootHarness(dir, 'routes', 'islands');
  await writeFile(join(routesDir, 'probe.tsx'), STYLED_ISLAND_ROUTE);
  harness.watcher.emit('add', join(routesDir, 'probe.tsx'));
  await waitFor(() => harness.sent.length === 1, 'full-reload after the styled route add');

  // Both RK-05 rows start from the same recorded fact: `/probe` reaches the
  // light styled island, so its document link is in the carrier AND the entry.
  expect(devDocumentLinks(harness.ctx, '/probe')).toHaveLength(1);
  expect(virtualEntrySource(harness)).toContain('.openElement/authored-css.');
  return harness;
}

test('route added during dev refreshes the route → document stylesheet links (RK-06)', async () => {
  const previousCwd = process.cwd();
  const dir = await mkdtemp(join(tmpdir(), 'oe-route-rescan-styles-'));
  try {
    const routesDir = join(dir, 'routes');
    const islandsDir = join(dir, 'islands');
    await mkdir(routesDir, { recursive: true });
    await mkdir(islandsDir, { recursive: true });
    await writeFile(join(routesDir, 'index.tsx'), INDEX_ROUTE);
    await writeFile(join(islandsDir, 'probe-card.tsx'), LIGHT_STYLED_ISLAND);
    await writeFile(join(islandsDir, 'probe-card.css'), ISLAND_CSS);
    // The island scan joins the islands dir against `projectRoot(state)` (the
    // RESOLVED Vite root, cwd only for a host that never resolved one), so the
    // unit host chdirs exactly like the dev command does.
    process.chdir(dir);

    const harness = await bootHarness(dir, 'routes', 'islands');
    // The island's declared sheet is admitted at buildStart (the carrier proof).
    expect(
      islandStyleDeclarations(harness.ctx).map((declaration) => declaration.tagName),
    ).toContain('probe-card');
    // No route references it yet: the route fact map is empty.
    expect(devDocumentLinks(harness.ctx, '/probe')).toEqual([]);

    // A route that references the styled light island appears while dev runs.
    await writeFile(
      join(routesDir, 'probe.tsx'),
      `import { definePage } from '@openelement/router';
import ProbeCard from '../islands/probe-card.tsx';

export default definePage(ProbePage);

export function ProbePage() {
  return (
    <main>
      <probe-card></probe-card>
    </main>
  );
}
`,
    );
    harness.watcher.emit('add', join(routesDir, 'probe.tsx'));

    await waitFor(() => harness.sent.length === 1, 'full-reload after route rescan');

    // The rescan re-derived the route -> document stylesheet fact: the new
    // route's page now declares the island's authored-CSS dev resource.
    const links = devDocumentLinks(harness.ctx, '/probe');
    expect(links).toHaveLength(1);
    expect(links[0]).toMatch(/\.openElement\/authored-css\.[0-9a-f]{16}\.css$/);
    // ... and the dev document channel carries the same link (the renderer's
    // `__requestTimeStyleSheetUrls`/route fact is fed from this module).
    expect(harness.styleLinksModule()).toContain('.openElement/authored-css.');
    // The generated entry's descriptor carries the fact too (the SSR entry is
    // regenerated from `routeDocumentStyleLinks(ctx)`).
    const virtualEntry = harness.plugins.find(
      (plugin) => (plugin as { name?: string }).name === 'open:virtual-entry',
    )!;
    expect(String(virtualEntry.load!(RESOLVED_ENTRY_ID))).toContain('.openElement/authored-css.');
  } finally {
    process.chdir(previousCwd);
    await rm(dir, { recursive: true }).catch(() => {});
  }
});

test('route edit refreshes declared tags and page-local style declarations (RK-06)', async () => {
  const previousCwd = process.cwd();
  const dir = await mkdtemp(join(tmpdir(), 'oe-route-rescan-tags-'));
  try {
    const routesDir = join(dir, 'routes');
    const islandsDir = join(dir, 'islands');
    const componentsDir = join(dir, 'components');
    await mkdir(routesDir, { recursive: true });
    await mkdir(islandsDir, { recursive: true });
    await mkdir(componentsDir, { recursive: true });
    await writeFile(join(routesDir, 'index.tsx'), INDEX_ROUTE);
    await writeFile(join(componentsDir, 'probe-tagged.tsx'), TAGGED_COMPONENT);
    await writeFile(join(componentsDir, 'probe-tagged.css'), COMPONENT_CSS);
    process.chdir(dir);

    const harness = await bootHarness(dir, 'routes', 'islands');
    expect([...harness.ctx.phase1.declaredElementTags.values()]).not.toContain('probe-tagged');

    // A route that imports the page-local generated component appears.
    await writeFile(join(routesDir, 'tagged.tsx'), COMPONENT_ROUTE);
    harness.watcher.emit('add', join(routesDir, 'tagged.tsx'));
    await waitFor(() => harness.sent.length === 1, 'full-reload after component route add');

    // The declared-tag provider now names the newly reachable component.
    expect([...harness.ctx.phase1.declaredElementTags.values()]).toContain('probe-tagged');
    // The page-local style declaration entered the carrier, so the dev sheet
    // channel can deliver it (P-2): a light root's authored sheet is a document
    // resource.
    const declarations = islandStyleDeclarations(harness.ctx).filter(
      (declaration) => declaration.tagName === 'probe-tagged',
    );
    expect(declarations).toHaveLength(1);
    expect(declarations[0]!.specifiers).toEqual(['./probe-tagged.css']);

    // Removing the import must REMOVE both facts in the same pass: a rescan is
    // authoritative, never additive.
    await writeFile(join(routesDir, 'tagged.tsx'), COMPONENT_REMOVED_ROUTE);
    harness.watcher.emit('change', join(routesDir, 'tagged.tsx'));
    await waitFor(() => harness.sent.length === 2, 'full-reload after component route removal');

    expect([...harness.ctx.phase1.declaredElementTags.values()]).not.toContain('probe-tagged');
    expect(
      islandStyleDeclarations(harness.ctx).filter(
        (declaration) => declaration.tagName === 'probe-tagged',
      ),
    ).toEqual([]);
  } finally {
    process.chdir(previousCwd);
    await rm(dir, { recursive: true }).catch(() => {});
  }
});

test('a transiently unreadable page-local component keeps its last-known declaration (RK-06)', async () => {
  const previousCwd = process.cwd();
  const dir = await mkdtemp(join(tmpdir(), 'oe-route-rescan-carry-'));
  try {
    const routesDir = join(dir, 'routes');
    const islandsDir = join(dir, 'islands');
    const componentsDir = join(dir, 'components');
    await mkdir(routesDir, { recursive: true });
    await mkdir(islandsDir, { recursive: true });
    await mkdir(componentsDir, { recursive: true });
    await writeFile(join(routesDir, 'index.tsx'), INDEX_ROUTE);
    await writeFile(join(routesDir, 'tagged.tsx'), COMPONENT_ROUTE);
    await writeFile(join(componentsDir, 'probe-tagged.tsx'), TAGGED_COMPONENT);
    await writeFile(join(componentsDir, 'probe-tagged.css'), COMPONENT_CSS);
    process.chdir(dir);

    const harness = await bootHarness(dir, 'routes', 'islands');
    // The healthy buildStart scan knows the declaration.
    expect([...harness.ctx.phase1.declaredElementTags.values()]).toContain('probe-tagged');

    // Mid-edit: the component's sidecar becomes unparseable AND the route is
    // touched, so the debounced rescan reads the broken window.
    await writeFile(join(componentsDir, 'probe-tagged.tsx'), UNREADABLE_TAGGED_COMPONENT);
    await writeFile(
      join(routesDir, 'tagged.tsx'),
      COMPONENT_ROUTE.replace("import '../components", "// edited\nimport '../components"),
    );
    harness.watcher.emit('change', join(routesDir, 'tagged.tsx'));
    await waitFor(
      () => harness.sent.length === 1,
      'full-reload after the transiently broken rescan',
    );

    // The scan reported the unreadable sidecar, but it must not erase the last
    // KNOWN declaration: the generated entry's host pairing is emitted from
    // these maps, and dropping it would make the degradation permanent even
    // after the component is fixed (the #1827 shape).
    expect(harness.ctx.phase1.declaredElementTags.values()).toContain('probe-tagged');
    expect(
      islandStyleDeclarations(harness.ctx).filter(
        (declaration) => declaration.tagName === 'probe-tagged',
      ),
    ).toHaveLength(1);

    // Once readable again, the next pass replaces the carried fact with the
    // fresh answer (authoritative refresh still wins).
    await writeFile(join(componentsDir, 'probe-tagged.tsx'), TAGGED_COMPONENT);
    await writeFile(
      join(routesDir, 'tagged.tsx'),
      COMPONENT_ROUTE.replace("import '../components", "// edited again\nimport '../components"),
    );
    harness.watcher.emit('change', join(routesDir, 'tagged.tsx'));
    await waitFor(() => harness.sent.length === 2, 'full-reload after the component recovered');

    expect([...harness.ctx.phase1.declaredElementTags.values()]).toContain('probe-tagged');
    const declarations = islandStyleDeclarations(harness.ctx).filter(
      (declaration) => declaration.tagName === 'probe-tagged',
    );
    expect(declarations).toHaveLength(1);
    expect(declarations[0]!.specifiers).toEqual(['./probe-tagged.css']);
  } finally {
    process.chdir(previousCwd);
    await rm(dir, { recursive: true }).catch(() => {});
  }
});

/**
 * RK-05 delete direction, ISLAND half: the referenced light island loses its
 * LAST `styles` declaration while dev runs. The island rescan must record the
 * now-EMPTY route fact and regenerate the descriptor from it — the previous
 * pass's authored-CSS links must not survive as a stale map (the defect the
 * always-write derivation in `plugin-rescans.ts` fixes).
 */
test('island rescan after the last styles declaration is deleted clears the route → document fact (RK-05)', async () => {
  const previousCwd = process.cwd();
  const dir = await mkdtemp(join(tmpdir(), 'oe-route-rescan-style-drop-'));
  try {
    const harness = await bootStyledIslandProject(dir);

    // Delete the island's ONLY declared sheet. The source stays reachable, so
    // the rescan must derive "no sheet" from the scan, not from a missing file.
    await writeFile(join(dir, 'islands', 'probe-card.tsx'), LIGHT_UNSTYLED_ISLAND);
    harness.watcher.emit('change', join(dir, 'islands', 'probe-card.tsx'));
    await waitFor(() => harness.sent.length === 2, 'full-reload after the island style removal');

    // The route fact is empty, not the previous pass's map.
    expect(devDocumentLinks(harness.ctx, '/probe')).toEqual([]);
    expect(routeDocumentStyleLinks(harness.ctx)).toEqual({});
    // The regenerated entry no longer bakes the authored-CSS link into the
    // document styles: the fact's ONE consumer must see the empty answer.
    expect(virtualEntrySource(harness)).not.toContain('.openElement/authored-css.');
    // The dev DSD/document style channel follows the same carrier reset.
    expect(harness.styleLinksModule()).not.toContain('.openElement/authored-css.');
  } finally {
    process.chdir(previousCwd);
    await rm(dir, { recursive: true }).catch(() => {});
  }
});

/**
 * RK-05 delete direction, ROUTE half: the page stops referencing the styled
 * island while the island's declaration stays in the carrier. The route-only
 * rescan must recompute the fact to empty — proving it is the FACT that is
 * authoritative per pass, not an additive set that only ever grows.
 */
test('route-only rescan dropping the last styled-island reference clears the route → document fact (RK-05)', async () => {
  const previousCwd = process.cwd();
  const dir = await mkdtemp(join(tmpdir(), 'oe-route-rescan-route-drop-'));
  try {
    const harness = await bootStyledIslandProject(dir);

    // Route-only edit: the page stops importing and rendering the island. The
    // island module, its CSS file and its carrier record are all untouched.
    await writeFile(join(dir, 'routes', 'probe.tsx'), PLAIN_ROUTE);
    harness.watcher.emit('change', join(dir, 'routes', 'probe.tsx'));
    await waitFor(() => harness.sent.length === 2, 'full-reload after the reference removal');

    expect(devDocumentLinks(harness.ctx, '/probe')).toEqual([]);
    expect(routeDocumentStyleLinks(harness.ctx)).toEqual({});
    expect(virtualEntrySource(harness)).not.toContain('.openElement/authored-css.');
    // The route itself is still served (file name unchanged, page still
    // declared), so what dropped is the derived FACT, not the route table.
    expect((harness.ctx.phase1.cachedRoutes || []).some((route) => route.path === '/probe')).toBe(
      true,
    );
    // The island declaration is still in the carrier: a route-only pass must
    // never dispose the island's authored sheet to empty the route fact.
    expect(
      islandStyleDeclarations(harness.ctx).map((declaration) => declaration.tagName),
    ).toContain('probe-card');
  } finally {
    process.chdir(previousCwd);
    await rm(dir, { recursive: true }).catch(() => {});
  }
});
