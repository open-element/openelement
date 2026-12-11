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
 * The real `open:core` hooks share one scan for the successful fixture shapes:
 *
 * - a CHILDREN-projecting recipe child with own state: an edit that does not
 *   change the emitted text keeps the shape (ordinary HMR, no reload); a real
 *   content change still takes exactly one bounded full reload;
 * - a DEPTH-2 recipe child (imports and composes a grandchild): the same two
 *   outcomes, which requires the hot path to be handed the host resolver.
 */

import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { CompiledElementError } from '@openelement/compiler';
import type { ModuleWalkResolver } from '../src/vite/internal/module-graph-walk.ts';
import { OpenElementBuildContext } from '../src/vite/build-context.ts';
import { createOpenPlugin } from '../src/vite/plugin.ts';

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
      const id = join(dirname(importer), specifier);
      return Promise.resolve(id.startsWith(root) && id !== importer ? { id } : null);
    },
  };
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
  name?: string;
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
  ) as unknown as CoreHooks[];
  const core = plugins.find((plugin) => plugin.name === 'open:core')!;
  core.configResolved({ root });
  await core.buildStart.call(pluginContext(root));
  return core;
}

const frameIslandPath = 'app/islands/dev-frame.tsx';
const framePath = 'app/components/frame.tsx';
const frameIslandSource = LIGHT_ISLAND(
  '../components/frame.tsx',
  'Frame',
  '<Frame label="dev"><b class="kid">kid</b></Frame>',
);
const frameSource = `/** @jsxImportSource @openelement/element */
import { signal } from '@openelement/element';
export function Frame(props: { label: string }) {
  const hits = signal(0);
  return <p class="frame" onClick={() => { hits.value = hits.value + 1; }}>{props.label}:{hits.value}<span class="slot">{props.children}</span></p>;
}
`;

const midIslandPath = 'app/islands/dev-mid.tsx';
const midPath = 'app/components/mid.tsx';
const leafPath = 'app/components/grand.tsx';
const midIslandSource = LIGHT_ISLAND('../components/mid.tsx', 'Mid', '<Mid label="dev" />');
const midSource = `/** @jsxImportSource @openelement/element */
import { Leaf } from './grand.tsx';
export function Mid(props: { label: string }) {
  return <section class="mid"><Leaf label={props.label} /><b class="own">{props.label}</b></section>;
}
`;
const leafSource = `/** @jsxImportSource @openelement/element */
export function Leaf(props: { label: string }) {
  return <i class="leaf">{props.label}</i>;
}
`;

let root: string;
let core: CoreHooks;
const previousCwd = process.cwd();

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'oe-recipe-dev-')));
  process.chdir(root);
  core = await bootCore(root, {
    islands: [
      { relative: frameIslandPath, source: frameIslandSource },
      { relative: midIslandPath, source: midIslandSource },
    ],
    files: [
      { relative: framePath, source: frameSource },
      { relative: midPath, source: midSource },
      { relative: leafPath, source: leafSource },
    ],
  });
});

afterAll(async () => {
  process.chdir(previousCwd);
  if (root) await rm(root, { recursive: true, force: true });
});

test('dev transform uses the scan’s recipe imports and emits a content-only leaf', async () => {
  const mid = await core.transform.call(pluginContext(root), midSource, join(root, midPath));
  expect(mid?.code).toContain(
    'import { __oe_component_Leaf as __oe_extComponent0 } from "./grand.tsx";',
  );
  expect(mid?.code).toContain('__oe_extComponent0.mount(');
  expect(mid?.code).toContain('__oe_extComponent0.claim(');
  expect(mid?.code).toContain('__oe_extComponent0.ssr(');

  const leaf = await core.transform.call(pluginContext(root), leafSource, join(root, leafPath));
  expect(leaf?.code).toContain('export const __oe_component_Leaf = Object.freeze({');
  expect(leaf?.code).not.toContain('customElements.define');
  expect(leaf?.code).not.toContain('generated-element/shell');
  expect(leaf?.code).not.toContain('export default');
});

test('a children-projecting, own-state child keeps its shape on a text-identical edit', async () => {
  const islandFile = join(root, frameIslandPath);
  const childFile = join(root, framePath);
  // Sanity: both transforms admit through their real chains.
  const island = await core.transform.call(
    pluginContext(root, false),
    frameIslandSource,
    islandFile,
  );
  expect(island!.code).toContain('__oe_component_Frame');
  const child = await core.transform.call(pluginContext(root, false), frameSource, childFile);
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
    frameSource.replace(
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
  writeFileSync(childFile, frameSource.replace('class="frame"', 'class="frame2"'), 'utf8');
  const sentChanged: unknown[] = [];
  const changedModules = await core.handleHotUpdate(hotContext(childFile, sentChanged));
  expect(changedModules).toEqual([]);
  expect(sentChanged).toEqual([{ type: 'full-reload' }]);
});

test('a depth-2 recipe child keeps its shape on a text-identical edit', async () => {
  const islandFile = join(root, midIslandPath);
  const midFile = join(root, midPath);
  const island = await core.transform.call(pluginContext(root, false), midIslandSource, islandFile);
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

test('dev transform refuses a cross-module cycle at the authored import', async () => {
  const cycleRoot = await realpath(await mkdtemp(join(tmpdir(), 'oe-recipe-dev-cycle-')));
  try {
    await write(
      cycleRoot,
      'app/islands/loop.tsx',
      `/** @jsxImportSource @openelement/element */\nimport { defineIslandConfig } from '@openelement/router';\nimport { CyclA } from '../components/cycl-a.tsx';\nexport const openElement = defineIslandConfig({ hydrate: 'load', ssr: true, root: 'light' });\nexport default function Loop() { return <div><CyclA /></div>; }\n`,
    );
    const cyclA = await write(
      cycleRoot,
      'app/components/cycl-a.tsx',
      `/** @jsxImportSource @openelement/element */\nimport { CyclB } from './cycl-b.tsx';\nexport function CyclA() { return <section><CyclB /></section>; }\n`,
    );
    await write(
      cycleRoot,
      'app/components/cycl-b.tsx',
      `/** @jsxImportSource @openelement/element */\nimport { CyclA } from './cycl-a.tsx';\nexport function CyclB() { return <section><CyclA /></section>; }\n`,
    );
    process.chdir(cycleRoot);
    try {
      const core = await bootCore(cycleRoot, { islands: [], files: [] });
      let thrown: unknown;
      try {
        await core.transform.call(
          pluginContext(cycleRoot, false),
          await readFile(cyclA, 'utf8'),
          cyclA,
        );
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(CompiledElementError);
      const diagnostic = (thrown as CompiledElementError).diagnostics[0]!;
      expect(diagnostic.code).toBe('OEIR_GENERATED_ELEMENT_COMPONENT_MODULE_CYCLE');
      expect(diagnostic.file).toBe('app/components/cycl-a.tsx');
      expect(diagnostic.line).toBe(2);
      expect(diagnostic.message).toContain(
        'app/components/cycl-a.tsx -> app/components/cycl-b.tsx -> app/components/cycl-a.tsx',
      );
      // The island entry the scan is rooted at is not itself a recipe module: the
      // cycle is reported for the composed modules, never for the seed.
      expect(diagnostic.message).not.toContain('app/islands/loop.tsx');
    } finally {
      process.chdir(root);
    }
  } finally {
    await rm(cycleRoot, { recursive: true, force: true });
  }
});
