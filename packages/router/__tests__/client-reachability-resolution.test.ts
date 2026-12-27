/**
 * RK-11 — client island reachability resolves through the BUNDLER, not a path
 * convention.
 *
 * The defect: `findReachableIslandTags` (the stage that decides which declared
 * islands ship their client chunk and stylesheet) carried its own hand-written
 * traversal. It followed `.`-relative specifiers only and probed extensions on
 * disk, so an island reached through a configured alias, a `package.json`
 * `imports` subpath or a package export path was invisible — the build stayed
 * green while the page rendered markup whose client chunk was never emitted.
 *
 * This suite runs a REAL Vite build on a fixture app and asks the stage with
 * the build's own resolver captured from the plugin context (`this.resolve`),
 * exactly the resolver the open:build hook hands it in production. The A/B is
 * in one fixture:
 *   - `relative.tsx` is reached by a relative specifier (the known-good path);
 *   - `content.tsx` is reached ONLY through `#site-ui/*` (package.json
 *     `imports`) and itself imports `widget.tsx` ONLY through the `@app/`
 *     alias; the declared island module `imported.tsx` is imported through the
 *     alias too and is admitted by its delivery identity, not by a tag string;
 *   - the configured layout shell is imported through the alias.
 * The RED baseline (the retired relative-only traversal) finds the first form
 * and misses every other one; the resolver-driven stage finds all of them.
 */

import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { build, type Plugin } from 'vite';
import { analyzeModuleSemantics } from '@openelement/compiler';
import { OpenElementBuildContext } from '../src/vite/build-context.ts';
import { findReachableIslandTags, type ReachableSourceScan } from '../src/cli/build-client.ts';

const FIXTURE = join(import.meta.dirname!, '../__test_fixtures__/client-reachability');
const ROUTE_FILE = join(FIXTURE, 'app', 'routes', 'index.tsx');
const CANDIDATES = [
  'oe-used',
  'oe-imports',
  'oe-alias',
  'oe-imported',
  'oe-shell',
  'oe-pkg',
  'oe-unused',
];

function write(relative: string, content: string): void {
  const path = join(FIXTURE, relative);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, 'utf8');
}

function reachabilityContext(): OpenElementBuildContext {
  const ctx = new OpenElementBuildContext({});
  ctx.phase3.routesDir = 'app/routes';
  ctx.phase3.islandsDir = 'app/components';
  ctx.phase1.islandTagNames = [
    'oe-used',
    'oe-imports',
    'oe-alias',
    'oe-imported',
    'oe-shell',
    'oe-pkg',
  ];
  ctx.phase1.islandFiles = [
    'used.tsx',
    'imports.tsx',
    'alias.tsx',
    'imported.tsx',
    'shell.tsx',
    'pkg.tsx',
  ];
  ctx.phase1.cachedRoutes = [
    { path: '/', filePath: 'index.tsx', type: 'page', varName: 'route_index' },
  ];
  // The configured layout shell is a specifier (alias form), not a root path.
  ctx.phase3.layout = { tagName: 'oe-shell', import: '@app/layouts/shell.tsx' };
  return ctx;
}

/** The retired traversal, reimplemented for the RED baseline of this suite. */
async function relativeOnlyScan(): Promise<Set<string>> {
  const { readFile } = await import('node:fs/promises');
  const candidateSet = new Set(CANDIDATES);
  const tags = new Set<string>();
  const visited = new Set<string>();
  const queue = [ROUTE_FILE];
  const extensions = ['', '.tsx', '.ts', '.jsx', '.js'];
  while (queue.length > 0) {
    const file = queue.shift()!;
    if (visited.has(file)) continue;
    visited.add(file);
    const source = await readFile(file, 'utf8').catch(() => '');
    const semantics = analyzeModuleSemantics(source, file);
    for (const tag of [
      ...semantics.referencedCustomElementTags,
      ...semantics.definedCustomElementTags,
    ]) {
      if (candidateSet.has(tag)) tags.add(tag);
    }
    for (const specifier of semantics.relativeImports) {
      for (const extension of extensions) {
        const candidate = join(dirname(file), `${specifier}${extension}`);
        if (!existsSync(candidate)) continue;
        queue.push(candidate);
        break;
      }
    }
  }
  return tags;
}

let resolved: ReachableSourceScan;
let baseline: Set<string>;
let errorWithoutResolver: unknown;

beforeAll(async () => {
  rmSync(FIXTURE, { recursive: true, force: true });
  write(
    'package.json',
    JSON.stringify({
      name: 'client-reachability-fixture',
      private: true,
      type: 'module',
      imports: { '#site-ui/*': './app/site-ui/*' },
    }),
  );
  // A workspace package reached through its EXPORTS path (the third non-relative
  // form): the module is outside the app root and addressable only through the
  // bundler's package resolution.
  write(
    'packages/probe-ui/package.json',
    JSON.stringify({
      name: '@probe/ui',
      version: '0.0.0',
      type: 'module',
      exports: { './panel': './dist/panel.tsx' },
    }),
  );
  write(
    'packages/probe-ui/dist/panel.tsx',
    'export default function Panel() { return <oe-pkg />; }\n',
  );
  mkdirSync(join(FIXTURE, 'node_modules', '@probe'), { recursive: true });
  symlinkSync(
    join(FIXTURE, 'packages', 'probe-ui'),
    join(FIXTURE, 'node_modules', '@probe', 'ui'),
    'dir',
  );
  // A build entry the fixture needs only so Vite has something to build; the
  // reachability stage resolves its own roots, independent of the entry.
  write('app/probe-entry.ts', 'export const probe = 1;\n');
  write(
    'app/routes/index.tsx',
    [
      "import Relative from '../components/relative.tsx';",
      "import Content from '#site-ui/content.tsx';",
      "import Imported from '@app/components/imported.tsx';",
      "import Panel from '@probe/ui/panel';",
      'export default Content;',
      'void Relative;',
      'void Imported;',
      'void Panel;',
      '',
    ].join('\n'),
  );
  write(
    'app/components/relative.tsx',
    'export default function Relative() { return <oe-used />; }\n',
  );
  // Reached only through the `imports` subpath; its own edge to `widget.tsx`
  // is alias-only, so ONE hop of the chain in each non-relative form.
  write(
    'app/site-ui/content.tsx',
    [
      "import Widget from '@app/widgets/widget.tsx';",
      'export default function Content() {',
      '  return <div><oe-imports /><Widget /></div>;',
      '}',
      '',
    ].join('\n'),
  );
  // Reached only through the `@app/` alias.
  write('app/widgets/widget.tsx', 'export default function Widget() { return <oe-alias />; }\n');
  // A generated-island capability: no tag string anywhere, only the ISLAND
  // MODULE identity (imported through the alias) makes its declared tag
  // reachable.
  write('app/components/imported.tsx', 'export default function Imported() { return <span />; }\n');
  // The configured layout shell (alias specifier), rendering its island tag.
  write('app/layouts/shell.tsx', 'export default function Shell() { return <oe-shell />; }\n');
  for (const [file, tag] of [
    ['used.tsx', 'oe-used'],
    ['imports.tsx', 'oe-imports'],
    ['alias.tsx', 'oe-alias'],
    ['imported.tsx', 'oe-imported'],
    ['shell.tsx', 'oe-shell'],
    ['pkg.tsx', 'oe-pkg'],
    ['unused.tsx', 'oe-unused'],
  ] as const) {
    write(
      `app/components/${file}`,
      `export default function Island() { return <span>${tag}</span>; }\n`,
    );
  }

  const probe: Plugin = {
    name: 'probe-reachability',
    async buildStart() {
      resolved = await findReachableIslandTags(reachabilityContext(), FIXTURE, 'dist', CANDIDATES, {
        resolve: this,
      });
      errorWithoutResolver = await findReachableIslandTags(
        reachabilityContext(),
        FIXTURE,
        'dist',
        CANDIDATES,
      ).catch((error: unknown) => error);
    },
  };
  baseline = await relativeOnlyScan();

  await build({
    root: FIXTURE,
    logLevel: 'silent',
    configFile: false,
    resolve: { alias: { '@app/': `${FIXTURE}/app/` } },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      rollupOptions: { input: { probe: join(FIXTURE, 'app/probe-entry.ts') } },
    },
    plugins: [probe],
  });
});

afterAll(() => {
  rmSync(FIXTURE, { recursive: true, force: true });
});

test('every non-relative reachability form admits its island', () => {
  expect([...resolved.tags].sort()).toEqual([
    'oe-alias',
    'oe-imported',
    'oe-imports',
    'oe-pkg',
    'oe-shell',
    'oe-used',
  ]);
  expect(resolved.tags.has('oe-unused')).toBe(false);
});

test('the walk records the aliased modules it reached', () => {
  const files = [...resolved.sourceFiles];
  expect(files).toContain(join(FIXTURE, 'app', 'site-ui', 'content.tsx'));
  expect(files).toContain(join(FIXTURE, 'app', 'widgets', 'widget.tsx'));
  expect(files).toContain(join(FIXTURE, 'app', 'components', 'imported.tsx'));
  expect(files).toContain(join(FIXTURE, 'app', 'layouts', 'shell.tsx'));
  expect(files).toContain(join(FIXTURE, 'packages', 'probe-ui', 'dist', 'panel.tsx'));
});

test('the retired relative-only traversal misses exactly the non-relative forms', () => {
  // The baseline is not wrong, it is incomplete: the relative path works.
  expect([...baseline]).toEqual(['oe-used']);
  // …and this is the silent-loss shape RK-11 names: `#site-ui` chain, alias
  // chain, the aliased island identity and the aliased layout shell.
  for (const missed of ['oe-imports', 'oe-alias', 'oe-imported', 'oe-shell', 'oe-pkg']) {
    expect(baseline.has(missed), `${missed} must be invisible to the RED baseline`).toBe(false);
  }
});

test('a route-bearing app fails closed with no resolver instead of narrowing', () => {
  expect(errorWithoutResolver).toBeInstanceOf(Error);
  expect((errorWithoutResolver as Error).message).toMatch(/requires the bundler resolver/);
});
