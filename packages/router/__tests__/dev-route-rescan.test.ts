import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import process from 'node:process';
import { expect, test, vi } from 'vitest';
import ts from 'typescript';
import { pageSyntaxError } from '../src/vite/dev-page-hmr.ts';
import * as packages from '../src/vite/plugin-scan-packages.ts';
import { join } from 'node:path';
import { DEV_STYLE_LINKS_MODULE_ID } from '../src/vite/dev-style-components.ts';
import { createOpenPlugin } from '../src/vite/plugin.ts';
import { OpenElementBuildContext } from '../src/vite/build-context.ts';
import { RESOLVED_CLIENT_ENTRY_ID } from '../src/vite/internal/ssg/client-entry-virtual-id.ts';
import { RESOLVED_ENTRY_ID } from '../src/vite/plugin-virtual-modules.ts';
import {
  configureTestWatcher,
  testDevModuleGraphs,
  TestFileWatcher,
  waitFor,
} from './test-watcher.ts';
import { mdxVirtualModuleId } from '../src/vite/internal/mdx-virtual-module.ts';
import { normalizeModuleId } from '../src/vite/internal/module-id.ts';

test('a broken page reports its syntax location without searching for imported packages', () => {
  const file = ts.createSourceFile(
    'page.tsx',
    "import 'uninstalled-package';\nexport const Page = ;",
    ts.ScriptTarget.Latest,
    true,
  );
  const probes = vi.spyOn(ts.sys, 'directoryExists');
  try {
    const error = pageSyntaxError(file);
    expect(probes).not.toHaveBeenCalled();
    expect(error?.loc).toEqual({ file: 'page.tsx', line: 2, column: 20 });
  } finally {
    probes.mockRestore();
  }
});

const INDEX_ROUTE = `import { definePage } from '@openelement/router';
export const tagName = 'test-index-page';
export default definePage({
  render() { return null; },
});
`;

const ABOUT_ROUTE = `import { definePage } from '@openelement/router';
export const tagName = 'test-about-page';
export default definePage({
  render() { return null; },
});
`;

const ENHANCED_INDEX_ROUTE = `import { definePage } from '@openelement/router';
export const tagName = 'test-index-page';
export default definePage({
  renderIntent: { mode: 'dynamic' },
  render() { return <form method='post' data-open-enhance><button>save</button></form>; },
});
`;

type Hooked = {
  config?: (config: unknown, env: unknown) => Promise<unknown>;
  configResolved?: (config: unknown) => void;
  buildStart?: () => Promise<void>;
  configureServer?: (server: unknown) => void;
  load?: (id: string) => unknown;
};

test('route and island additions and removals update both dev environments', async () => {
  const dir = realpathSync(await mkdtemp(join(tmpdir(), 'oe-dev-rescan-')));
  const previousCwd = process.cwd();
  try {
    process.chdir(dir);
    const routesDir = join(dir, 'routes');
    const islandsDir = join(dir, 'islands');
    const aboutRoute = join(routesDir, 'about.tsx');
    const counterIsland = join(islandsDir, 'my-counter.ts');
    await mkdir(routesDir);
    await mkdir(islandsDir);
    await writeFile(join(routesDir, 'index.tsx'), INDEX_ROUTE);
    await writeFile(
      join(islandsDir, 'first-island.ts'),
      'export default class FirstIsland extends HTMLElement {}',
    );

    const options = { routesDir: 'routes', islandsDir: 'islands' };
    const ctx = new OpenElementBuildContext(options);
    const plugins = createOpenPlugin(options, ctx) as Array<Hooked & { name: string }>;
    const byName = (name: string) => plugins.find((plugin) => plugin.name === name)!;
    const core = byName('open:core');
    const entry = () => String(byName('open:virtual-entry').load!(RESOLVED_ENTRY_ID));
    const islandClient = async () =>
      String(await byName('open:dev-island-client').load!(RESOLVED_CLIENT_ENTRY_ID));
    await core.buildStart!();

    expect(ctx.phase1.islandTagNames).toEqual(['first-island']);
    expect(entry()).toContain('index.tsx');
    expect(entry()).toContain('first-island');
    expect(entry()).not.toContain('about.tsx');
    expect(entry()).not.toContain('my-counter');

    const { watcher, sent, invalidated, ssrInvalidated } = await configureTestWatcher(core, dir);
    watcher.emit('add', join(dir, 'elsewhere.tsx'));
    watcher.emit('add', join(routesDir, 'notes.md'));
    watcher.emit('add', join(islandsDir, 'notes.md'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(sent, 'paths outside the declared source sets produce no reload').toEqual([]);

    await writeFile(aboutRoute, ABOUT_ROUTE);
    watcher.emit('add', aboutRoute);
    await waitFor(() => sent.length === 1, 'full-reload after route addition');
    expect(sent[0]).toEqual({ type: 'full-reload' });
    expect(invalidated).toEqual([RESOLVED_ENTRY_ID, DEV_STYLE_LINKS_MODULE_ID]);
    expect(ssrInvalidated).toEqual(invalidated);
    expect(entry()).toContain('about.tsx');

    await rm(aboutRoute);
    watcher.emit('unlink', aboutRoute);
    await waitFor(() => sent.length === 2, 'full-reload after route removal');
    expect(entry()).not.toContain('about.tsx');
    invalidated.length = 0;
    ssrInvalidated.length = 0;

    await writeFile(counterIsland, 'export default class MyCounter extends HTMLElement {}');
    watcher.emit('add', counterIsland);
    await waitFor(() => sent.length === 3, 'full-reload after island addition');
    expect(sent[2]).toEqual({ type: 'full-reload' });
    expect(invalidated).toEqual([
      RESOLVED_ENTRY_ID,
      DEV_STYLE_LINKS_MODULE_ID,
      RESOLVED_CLIENT_ENTRY_ID,
    ]);
    expect(ssrInvalidated).toEqual(invalidated);
    expect(ctx.phase1.islandTagNames).toEqual(['first-island', 'my-counter']);
    expect(ctx.phase1.ssrAdmissionPlan.renderableTags).toContain('my-counter');
    expect(entry()).toContain('my-counter');
    expect(await islandClient()).toContain('my-counter');

    await rm(counterIsland);
    watcher.emit('unlink', counterIsland);
    await waitFor(() => sent.length === 4, 'full-reload after island removal');
    expect(ctx.phase1.islandTagNames).toEqual(['first-island']);
    expect(entry()).not.toContain('my-counter');
    expect(await islandClient()).not.toContain('my-counter');
  } finally {
    process.chdir(previousCwd);
    await rm(dir, { recursive: true }).catch(() => {});
  }
});

test('openPlugin: route content changes rebuild descriptor once after a burst (#1102)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-route-change-rescan-'));
  try {
    const routesDir = join(dir, 'routes');
    const routeFile = join(routesDir, 'index.tsx');
    await mkdir(routesDir, { recursive: true });
    await writeFile(routeFile, INDEX_ROUTE);

    const plugins = createOpenPlugin({ routesDir }) as Hooked[];
    const core = plugins.find((p) => (p as { name?: string }).name === 'open:core')!;
    const virtualEntry = plugins.find(
      (p) => (p as { name?: string }).name === 'open:virtual-entry',
    )!;
    await core.config!({ root: dir }, { command: 'serve', mode: 'development' });
    core.configResolved!({ root: dir });
    await core.buildStart!();
    const devStyles = plugins.find(
      (plugin) => (plugin as { name?: string }).name === 'open:style-components-dev',
    )!;
    expect(String(devStyles.load!(DEV_STYLE_LINKS_MODULE_ID))).toContain(
      '__setSsrRenderableTags([]);',
    );

    const watcher = new TestFileWatcher();
    const sent: unknown[] = [];
    const invalidated: string[] = [];
    const graphs = testDevModuleGraphs((id, env) => invalidated.push(env + ':' + id));
    for (const { moduleGraph: graph } of Object.values(graphs.environments)) {
      Object.defineProperty(graph, 'idToModuleMap', {
        get() {
          throw new Error('unexpected module graph traversal');
        },
      });
    }
    await core.configureServer!({
      config: { root: dir, server: { hmr: { overlay: false } } },
      watcher,
      hot: { send: (value: unknown) => sent.push(value) },
      ...graphs,
      httpServer: null,
    });

    await writeFile(routeFile, ENHANCED_INDEX_ROUTE);
    // Chokidar can coalesce or duplicate editor writes. Three rapid events
    // must produce one serialized descriptor commit from the final file.
    const notes = join(routesDir, 'notes.mdx');
    const guide = join(routesDir, 'guide.mdx');
    watcher.emit('change', notes);
    watcher.emit('change', guide);
    watcher.emit('change', routeFile);
    watcher.emit('change', routeFile);
    watcher.emit('change', routeFile);

    await waitFor(() => sent.length === 1, 'debounced descriptor rescan');
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(sent.length).toEqual(1);
    const entryAfter = String(virtualEntry.load!(RESOLVED_ENTRY_ID));
    expect(entryAfter).toContain('import.meta.env.DEV && true');
    for (const env of ['client', 'ssr']) {
      expect(invalidated).toContain(env + ':' + RESOLVED_ENTRY_ID);
      for (const path of [notes, guide]) {
        expect(invalidated).toContain(env + ':' + mdxVirtualModuleId(normalizeModuleId(path)));
      }
    }

    // Disabling the overlay keeps text patches but delegates syntax errors to a reload.
    const page = `import { definePage } from '@openelement/router';
export const Page = () => <h1>First</h1>;
export default definePage(Page);`;
    const save = async (source: string, watched = routeFile) => {
      sent.length = 0;
      await writeFile(routeFile, source);
      watcher.emit('change', watched);
      await waitFor(() => sent.length > 0, 'page update without overlay');
      return sent[0];
    };
    expect(await save(page)).toMatchObject({ type: 'full-reload' });
    expect(await save(page.replace('First', 'Second'))).toMatchObject({
      type: 'custom',
      event: 'open:page-text',
      data: { from: 'First', to: 'Second' },
    });
    // The second change arrives after the debounce pass already delivered the patch.
    sent.length = 0;
    invalidated.length = 0;
    watcher.emit('change', routeFile);
    await waitFor(
      () => invalidated.includes('ssr:' + DEV_STYLE_LINKS_MODULE_ID),
      'duplicate page change rescan',
    );
    expect(sent).toEqual([]);
    expect(await save(page.replace('First', 'Third'))).toMatchObject({
      event: 'open:page-text',
      data: { from: 'Second', to: 'Third' },
    });
    // The rescan publishes B before admission fails. The browser still has A.
    const missed = page.replace('First', 'Third').replace('<h1>', '<h1 class="new">');
    const admission = vi
      .spyOn(packages, 'collectPackageAdmission')
      .mockRejectedValueOnce(new Error('admission failed'));
    try {
      sent.length = 0;
      await writeFile(routeFile, missed);
      watcher.emit('change', routeFile);
      await waitFor(() => admission.mock.calls.length > 0, 'failed admission after route scan');
      expect(sent).toEqual([]);
    } finally {
      admission.mockRestore();
    }
    // C differs from B only by text. A patch would strand the old class.
    expect(await save(missed.replace('Third', 'Fourth'))).toMatchObject({ type: 'full-reload' });
    expect(await save(missed.replace('Third', 'Fifth'))).toMatchObject({
      event: 'open:page-text',
      data: { from: 'Fourth', to: 'Fifth' },
    });
    // Chokidar reports the link, but only SSR knows the real path has a shared importer.
    const linkedDir = join(dir, 'linked-routes');
    await symlink(routesDir, linkedDir, 'junction');
    const physical = normalizeModuleId(realpathSync.native(routeFile));
    graphs.environments.ssr.moduleGraph.getModulesByFile = (file) =>
      file === physical
        ? new Set([{ id: physical, importers: new Set([{ id: '/shared.ts', type: 'js' }]) }])
        : new Set();
    expect(
      await save(missed.replace('Third', 'Fifth'), join(linkedDir, 'index.tsx')),
    ).toMatchObject({
      type: 'full-reload',
    });
    expect(invalidated).toContain('ssr:' + physical);
    expect(await save(missed.replace('Third', 'Sixth'))).toMatchObject({ type: 'full-reload' });
    expect(await save(page + '\nconst broken = ;')).toMatchObject({ type: 'full-reload' });
  } finally {
    await rm(dir, { recursive: true }).catch(() => {});
  }
});
