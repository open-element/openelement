import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  isSourceModulePath,
  SOURCE_MODULE_EXTENSIONS,
  stripSourceModuleExtension,
} from '../src/vite/internal/source-extensions.ts';
import { scanIslands } from '../src/vite/internal/ssg/island-scanner.ts';
import { scanRoutes } from '../src/vite/internal/ssg/route-scanner.ts';
import { createServerComponentSourceResolver } from '../src/vite/internal/server-component-host.ts';
import { resolveLocalIsland } from '../src/vite/internal/ssg/page-module-paths.ts';
import type { PageClassificationContext } from '../src/vite/internal/ssg/page-classification.ts';
import { walkModuleGraph } from '../src/vite/internal/module-graph-walk.ts';

const CANONICAL_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.mts'];

describe('the shared source-module vocabulary', () => {
  test('states every authored source spelling once, in probe order', () => {
    expect([...SOURCE_MODULE_EXTENSIONS]).toEqual(CANONICAL_EXTENSIONS);
    expect(new Set(SOURCE_MODULE_EXTENSIONS).size).toBe(CANONICAL_EXTENSIONS.length);
    for (const extension of SOURCE_MODULE_EXTENSIONS) {
      expect(isSourceModulePath(`module${extension}`), extension).toBe(true);
      expect(isSourceModulePath(`/app/deep/module${extension}`), extension).toBe(true);
    }
  });

  test('rejects non-source spellings, and does not strip a query itself', () => {
    for (const spelling of [
      'module.cts',
      'module.cjs',
      'data.json',
      'style.css',
      'page.mdx',
      'README.md',
      'module',
      '/app.v2/module',
      'module.TS',
      'module.ts?query',
    ]) {
      expect(isSourceModulePath(spelling), spelling).toBe(false);
    }
    // `.d.ts` ends in `.ts` syntactically; that is the pre-existing resolver
    // behavior, not a declaration-closure extension table.
    expect(isSourceModulePath('types.d.ts')).toBe(true);
  });

  test('strip removes exactly one trailing source extension and is total', () => {
    for (const extension of SOURCE_MODULE_EXTENSIONS) {
      expect(stripSourceModuleExtension(`/app/module${extension}`)).toBe('/app/module');
      expect(stripSourceModuleExtension(`module${extension}`)).toBe('module');
    }
    expect(stripSourceModuleExtension('data.json')).toBe('data.json');
    expect(stripSourceModuleExtension('module')).toBe('module');
    expect(stripSourceModuleExtension('/a.b/module')).toBe('/a.b/module');
    expect(stripSourceModuleExtension('module.ts?query')).toBe('module.ts?query');
  });
});

let fixtureRoot: string;

beforeAll(async () => {
  fixtureRoot = await realpath(await mkdtemp(join(tmpdir(), 'oe-source-extensions-')));
});

afterAll(async () => {
  await rm(fixtureRoot, { recursive: true, force: true });
});

async function write(relative: string, content: string): Promise<string> {
  const file = join(fixtureRoot, relative);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content, 'utf8');
  return file;
}

describe('every converged consumer sees .mts and .mjs source modules', () => {
  test('island discovery scans .mts islands and skips non-sources', async () => {
    const islandsDir = join(fixtureRoot, 'islands');
    await write('islands/counter.mts', 'export default function Counter() { return null; }\n');
    await write('islands/plain.cts', 'export default function Plain() { return null; }\n');
    await write('islands/notes.txt', 'not an island\n');
    expect(await scanIslands(islandsDir)).toEqual(['counter.mts']);
  });

  test('route discovery scans .mts and .mjs routes only', async () => {
    const routesDir = join(fixtureRoot, 'routes');
    await write('routes/about.mts', 'export default function About() { return null; }\n');
    await write('routes/feed.cts', 'export default function Feed() { return null; }\n');
    await write('routes/data.mjs', 'export default function Data() { return null; }\n');
    await write('routes/legacy.cjs', 'export default function Legacy() { return null; }\n');
    await write('routes/readme.md', 'not a route\n');
    const routes = await scanRoutes(routesDir);
    expect(routes.map((route) => route.filePath).sort()).toEqual(['about.mts', 'data.mjs']);
    expect(routes.map((route) => route.path).sort()).toEqual(['/about', '/data']);
  });

  test('the server-component source resolver probes .mts targets only', async () => {
    const root = join(fixtureRoot, 'server-app');
    const importer = await write('server-app/app/page.tsx', 'export default null;\n');
    const mts = await write('server-app/app/helper-mts.mts', 'export const value = 1;\n');
    await write('server-app/app/helper-cts.cts', 'export const value = 2;\n');
    const asset = await write('server-app/app/note.json', '{}\n');
    const resolve = createServerComponentSourceResolver({ root });
    // Extensionless specifiers probe the canonical extension list.
    expect(resolve('./helper-mts', importer)?.fileName).toBe(mts);
    expect(resolve('./helper-cts', importer)).toBeNull();
    expect(resolve('./helper-mts.mts', importer)?.fileName).toBe(mts);
    expect(resolve('./helper-cts.cts', importer)).toBeNull();
    // A non-source spelling is never answered with a source sibling.
    expect(resolve('./note.json', importer)).toBeNull();
    expect(resolve('./note', importer)).toBeNull();
    expect(resolve('./note.json', importer)).not.toBe(asset);
  });

  test('the page-component probe matches an .mts/.mjs island file', () => {
    const context: PageClassificationContext = {
      routesDir: 'app/routes',
      islandsDir: 'app/components',
      islands: [
        { filePath: 'panel.mts', tagName: 'panel', generatedLaneKind: undefined },
        { filePath: 'group/index.mjs', tagName: 'group-panel', generatedLaneKind: undefined },
      ],
      declaredComponents: new Map(),
    };
    expect(resolveLocalIsland('../components/panel', 'index.tsx', context)?.filePath).toBe(
      'panel.mts',
    );
    expect(resolveLocalIsland('../components/group', 'index.tsx', context)?.filePath).toBe(
      'group/index.mjs',
    );
    expect(resolveLocalIsland('../components/missing', 'index.tsx', context)).toBeUndefined();
  });

  test('the resolver-driven module walk follows .mts and .mjs edges', async () => {
    const entry = await write(
      'walk-app/entry.tsx',
      "import { leaf } from './leaf.mts';\nexport const root = leaf;\n",
    );
    const leaf = await write(
      'walk-app/leaf.mts',
      "import { other } from './other.mjs';\nexport const leaf = other;\n",
    );
    const other = await write('walk-app/other.mjs', 'export const other = 1;\n');
    const walk = await walkModuleGraph(
      {
        resolve: (specifier, importer) => {
          if (!specifier.startsWith('.')) return Promise.resolve(null);
          return Promise.resolve({ id: join(dirname(importer), specifier) });
        },
      },
      [entry],
    );
    expect(walk.files).toEqual([entry, leaf, other]);
    expect(walk.skipped.nonSource).toBe(0);
  });
});
