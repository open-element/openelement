/**
 * ADR-0185 dev pipeline — the generated-shape HOT-UPDATE comparison must compile
 * a recipe module with the SAME admission facts the transform used.
 *
 * `handleHotUpdate` decides between ordinary Vite HMR and a bounded full reload
 * by comparing the module's emitted text. That comparison is only meaningful if
 * it compiles the module it is comparing: the hot path used to pass only
 * `{ recipeModule, site }`, so the A18-06 shapes that need the host resolver or
 * the own-state admission (children projection, depth-2 composition, own
 * resources) THREW inside the comparison, hit the catch, dropped the recorded
 * shape and always full-reloaded — even for an edit whose emitted bytes are
 * identical (the A18-06 increment-A verifier's G1).
 *
 * Pinned here, at the hook level against the REAL `open:core` hooks:
 *
 * - a CHILDREN-projecting recipe child with own state: an edit that does not
 *   change the emitted text keeps the shape (ordinary HMR, no reload); a real
 *   content change still takes exactly one bounded full reload;
 * - a DEPTH-2 recipe child (imports and composes a grandchild): the same two
 *   outcomes, which requires the hot path to be handed the host resolver.
 */

import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { ModuleWalkResolver } from '../src/vite/internal/module-graph-walk.ts';
import { OpenElementBuildContext } from '../src/vite/build-context.ts';
import { createOpenPlugin } from '../src/vite/plugin.ts';

const EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js'];

async function write(root: string, relative: string, content: string): Promise<string> {
  const file = join(root, relative);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content, 'utf8');
  return file;
}

/** A relative-only resolver over the fixture files (the bundler's job, inlined). */
function fixtureResolver(root: string): ModuleWalkResolver {
  return {
    resolve(specifier, importer) {
      if (!specifier.startsWith('.') || importer === undefined) return Promise.resolve(null);
      const base = join(dirname(importer), specifier);
      const target = [base, ...EXTENSIONS.map((extension) => `${base}${extension}`)].find(
        (candidate) => candidate.startsWith(root) && candidate !== importer,
      );
      return Promise.resolve(target === undefined ? null : { id: target });
    },
  };
}

interface HookedPlugin {
  name?: string;
  configResolved?: (config: unknown) => void;
  buildStart?: (this: unknown) => Promise<void>;
  transform?: (this: unknown, code: string, id: string) => Promise<{ code: string } | null>;
  handleHotUpdate?: (context: unknown) => Promise<unknown[]>;
}

function pluginContext(
  root: string,
  failClosed = true,
): {
  resolve: ModuleWalkResolver['resolve'];
  error: (message: unknown) => never | undefined;
} {
  const resolver = fixtureResolver(root);
  return {
    resolve: resolver.resolve,
    error(message: unknown): never | undefined {
      if (!failClosed) return undefined;
      throw message instanceof Error ? message : new Error(String(message));
    },
  };
}

const INDEX_ROUTE = `import { definePage } from '@openelement/router';
export default definePage({
  render() { return null; },
});
`;

const LIGHT_ISLAND = (
  specifier: string,
  imported: string,
  body: string,
): string => `/** @jsxImportSource @openelement/element */
import { defineIslandConfig } from '@openelement/router';
import { ${imported} } from '${specifier}';

export const openElement = defineIslandConfig({ hydrate: 'load', ssr: true, root: 'light' });

export default function Root() {
  return <article class="dev-root">${body}</article>;
}
`;

interface HotServer {
  readonly sent: unknown[];
  readonly server: {
    ws: { send: (payload: unknown) => void };
    environments: Record<string, never>;
  };
}

function hotContext(
  file: string,
  sent: unknown[],
): { file: string; modules: object[] } & HotServer {
  const modules = [{ id: file }];
  return {
    file,
    modules,
    sent,
    server: {
      ws: { send: (payload: unknown) => sent.push(payload) },
      environments: {},
    },
  };
}

interface CoreHooks {
  configResolved(config: unknown): void;
  buildStart(this: unknown): Promise<void>;
  transform(this: unknown, code: string, id: string): Promise<{ code: string } | null>;
  handleHotUpdate(context: unknown): Promise<unknown[]>;
}

async function bootCore(
  root: string,
  fixture: {
    readonly islands: readonly { readonly relative: string; readonly source: string }[];
    readonly files: readonly { readonly relative: string; readonly source: string }[];
  },
): Promise<CoreHooks> {
  await write(root, 'app/routes/index.tsx', INDEX_ROUTE);
  for (const entry of [...fixture.islands, ...fixture.files]) {
    await write(root, entry.relative, entry.source);
  }
  const ctx = new OpenElementBuildContext({ routesDir: 'app/routes', islandsDir: 'app/islands' });
  const plugins = createOpenPlugin(
    { routesDir: 'app/routes', islandsDir: 'app/islands' },
    ctx,
  ) as unknown as HookedPlugin[];
  const core = plugins.find((plugin) => plugin.name === 'open:core')!;
  core.configResolved!({ root });
  await core.buildStart!.call(pluginContext(root));
  return core as unknown as CoreHooks;
}

let previousCwd = '';
const roots: string[] = [];

beforeAll(() => {
  previousCwd = process.cwd();
});

afterAll(async () => {
  process.chdir(previousCwd);
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe('recipe-module hot-update comparison uses the transform admission facts', () => {
  test('a children-projecting, own-state child keeps its shape on a text-identical edit', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'oe-recipe-hmr-children-')));
    roots.push(root);
    process.chdir(root);
    const islandRelative = 'app/islands/dev-frame.tsx';
    const childRelative = 'app/components/frame.tsx';
    const islandSource = LIGHT_ISLAND(
      '../components/frame.tsx',
      'Frame',
      '<Frame label="dev"><b class="kid">kid</b></Frame>',
    );
    const childSource = `/** @jsxImportSource @openelement/element */
import { signal } from '@openelement/element';
export function Frame(props: { label: string }) {
  const hits = signal(0);
  return <p class="frame" onClick={() => { hits.value = hits.value + 1; }}>{props.label}:{hits.value}<span class="slot">{props.children}</span></p>;
}
`;
    const core = await bootCore(root, {
      islands: [{ relative: islandRelative, source: islandSource }],
      files: [{ relative: childRelative, source: childSource }],
    });
    const islandFile = join(root, islandRelative);
    const childFile = join(root, childRelative);
    // Sanity: both transforms admit through their real chains.
    const island = await core.transform.call(pluginContext(root, false), islandSource, islandFile);
    expect(island!.code).toContain('__oe_component_Frame');
    const child = await core.transform.call(pluginContext(root, false), childSource, childFile);
    expect(child!.code).toContain('export const __oe_component_Frame = Object.freeze({');
    expect(child!.code).toContain('const hits = signal((0));');

    // First hot-update call records the shape (no previous shape, no reload).
    const sentFirst: unknown[] = [];
    await core.handleHotUpdate(hotContext(childFile, sentFirst));
    expect(sentFirst).toEqual([]);

    // A comment-only edit lowers to the SAME emitted text: the shape must be
    // recognised and ordinary HMR must own the update (the G1 regression).
    // A same-line comment edit: the emitted module embeds authored line/column
    // origins, so only an edit that does not move a single authored span can
    // legitimately leave the emitted text identical.
    writeFileSync(
      childFile,
      childSource.replace(
        '/** @jsxImportSource @openelement/element */',
        '/** @jsxImportSource @openelement/element */ // dev edit comment',
      ),
      'utf8',
    );
    const sentIdentical: unknown[] = [];
    const identicalModules = await core.handleHotUpdate(hotContext(childFile, sentIdentical));
    expect(sentIdentical).toEqual([]);
    expect(identicalModules).toHaveLength(1);

    // A real content edit changes the emitted text: exactly one bounded reload.
    writeFileSync(childFile, childSource.replace('class="frame"', 'class="frame2"'), 'utf8');
    const sentChanged: unknown[] = [];
    const changedModules = await core.handleHotUpdate(hotContext(childFile, sentChanged));
    expect(changedModules).toEqual([]);
    expect(sentChanged).toEqual([{ type: 'full-reload' }]);
  });

  test('a depth-2 recipe child keeps its shape on a text-identical edit', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'oe-recipe-hmr-depth2-')));
    roots.push(root);
    process.chdir(root);
    const islandRelative = 'app/islands/dev-mid.tsx';
    const midRelative = 'app/components/mid.tsx';
    const grandRelative = 'app/components/grand.tsx';
    const islandSource = LIGHT_ISLAND('../components/mid.tsx', 'Mid', '<Mid label="dev" />');
    const midSource = `/** @jsxImportSource @openelement/element */
import { Leaf } from './grand.tsx';
export function Mid(props: { label: string }) {
  return <section class="mid"><Leaf label={props.label} /><b class="own">{props.label}</b></section>;
}
`;
    const grandSource = `/** @jsxImportSource @openelement/element */
export function Leaf(props: { label: string }) {
  return <i class="leaf">{props.label}</i>;
}
`;
    const core = await bootCore(root, {
      islands: [{ relative: islandRelative, source: islandSource }],
      files: [
        { relative: midRelative, source: midSource },
        { relative: grandRelative, source: grandSource },
      ],
    });
    const islandFile = join(root, islandRelative);
    const midFile = join(root, midRelative);
    const island = await core.transform.call(pluginContext(root, false), islandSource, islandFile);
    expect(island!.code).toContain('__oe_component_Mid');
    const mid = await core.transform.call(pluginContext(root, false), midSource, midFile);
    expect(mid!.code).toContain('__oe_component_Leaf');

    const sentFirst: unknown[] = [];
    await core.handleHotUpdate(hotContext(midFile, sentFirst));
    expect(sentFirst).toEqual([]);

    writeFileSync(
      midFile,
      midSource.replace(
        '/** @jsxImportSource @openelement/element */',
        '/** @jsxImportSource @openelement/element */ // dev edit comment',
      ),
      'utf8',
    );
    const sentIdentical: unknown[] = [];
    const identicalModules = await core.handleHotUpdate(hotContext(midFile, sentIdentical));
    expect(sentIdentical).toEqual([]);
    expect(identicalModules).toHaveLength(1);

    writeFileSync(midFile, midSource.replace('class="own"', 'class="own2"'), 'utf8');
    const sentChanged: unknown[] = [];
    const changedModules = await core.handleHotUpdate(hotContext(midFile, sentChanged));
    expect(changedModules).toEqual([]);
    expect(sentChanged).toEqual([{ type: 'full-reload' }]);
  });
});
