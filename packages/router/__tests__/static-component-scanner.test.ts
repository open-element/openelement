import { readFileSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import {
  dirname,
  isAbsolute,
  join,
  relative as relativePath,
  resolve as resolvePath,
  extname,
} from 'node:path';
import { expect, test } from 'vitest';
import { assertRejectsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import type { RouteEntry } from '@openelement/protocol/framework';
import {
  scanStaticComponents,
  StaticScanDiagnosticCode,
} from '../src/vite/internal/ssg/static-component-scanner.ts';
import { buildPageModuleFacts } from '../src/vite/internal/ssg/page-module-source.ts';
import { createScanPass } from '../src/vite/internal/scan-pass.ts';
import { createDirectScanSources } from '../src/vite/internal/scan-module-sources.ts';
import type { ModuleWalkResolver } from '../src/vite/internal/module-graph-walk.ts';

async function write(root: string, path: string, source: string): Promise<void> {
  const url = new URL(path, `file://${root}/`);
  await mkdir(new URL('.', url), { recursive: true });
  await writeFile(url, source);
}

const ROUTES: RouteEntry[] = [
  { path: '/', filePath: 'index.tsx', type: 'page', varName: 'pageIndex' },
];

/**
 * A resolver DOUBLE for the scanner's unit contract: relative specifiers with
 * extension probing, plus the root `package.json` `imports` map. The scanner
 * itself is resolver-driven by design (the same `walkModuleGraph` the build
 * uses); production resolution is the bundler's, and the build-level proof that
 * an aliased component is admitted lives in
 * `tailwind-css-only-build.test.ts`.
 */
function resolverFor(root: string): ModuleWalkResolver {
  const extensions = ['.tsx', '.ts', '.jsx', '.js'];
  const probe = (base: string): string | undefined => {
    const candidates = extname(base)
      ? [base]
      : [...extensions.map((extension) => base + extension)];
    for (const candidate of candidates) {
      try {
        if (statSync(candidate).isFile()) return candidate;
      } catch {
        // keep probing
      }
    }
    return undefined;
  };
  const importsMap = JSON.parse(
    // The fixture writes its package.json before any scan runs.
    readFileSync(join(root, 'package.json'), 'utf8'),
  ) as { imports?: Record<string, string> };
  return {
    resolve(specifier: string, importer?: string) {
      const map = importsMap.imports ?? {};
      if (specifier.startsWith('#')) {
        const key = Object.keys(map).find((pattern) =>
          pattern.endsWith('*')
            ? specifier.startsWith(pattern.slice(0, -1))
            : pattern === specifier,
        );
        if (key === undefined) return Promise.resolve(null);
        const target = map[key]!;
        const substituted = key.endsWith('*')
          ? target.slice(0, -1) + specifier.slice(key.length - 1)
          : target;
        const id = probe(resolvePath(root, substituted));
        return Promise.resolve(id === undefined ? null : { id });
      }
      if (!specifier.startsWith('.')) return Promise.resolve(null);
      if (importer === undefined) return Promise.resolve(null);
      const id = probe(resolvePath(dirname(importer), specifier));
      return Promise.resolve(id === undefined ? null : { id });
    },
  };
}

/** Whether the resolved id stays inside the project root. */
const insideRoot = (root: string, id: string): boolean => {
  const relative = relativePath(root, id);
  return relative === '' || (!relative.startsWith('..') && !isAbsolute(relative));
};

test('page styles use the same route snapshot as the walk until the next scan', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-page-snapshot-'));
  try {
    const file = 'app/routes/index.tsx';
    const page = (style: string) => `
      import { defineIslandConfig } from '@openelement/router';
      export const openElement = defineIslandConfig({ tag: 'probe-page', styles: ['${style}'] });`;
    await write(root, 'package.json', '{"name":"snapshot"}');
    await write(root, file, page('./first.css'));
    const scan = async (sources: ReturnType<typeof createScanPass>) => {
      const result = await scanStaticComponents({
        root,
        routesDir: 'app/routes',
        islandsDir: 'app/islands',
        routes: ROUTES,
        resolve: resolverFor(root),
        sources,
      });
      return result.styleDeclarations.map((declaration) => declaration.specifiers);
    };
    const inputs = createDirectScanSources();
    const pass = createScanPass(inputs);
    await pass.readSource(join(root, file));
    await write(root, file, page('./next.css'));
    expect(await scan(pass)).toEqual([['./first.css']]);
    expect(await scan(createScanPass(inputs))).toEqual([['./next.css']]);
  } finally {
    await rm(root, { recursive: true });
  }
});

test('scanStaticComponents follows the local route graph deterministically', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-static-components-'));
  try {
    await write(root, 'package.json', JSON.stringify({ name: 'proof', type: 'module' }));
    await write(
      root,
      'app/routes/index.tsx',
      `import { OpenElement } from '@openelement/element';\nimport '../components/article.tsx';\nimport '../islands/counter.tsx';\nexport default class Route extends OpenElement {}`,
    );
    await write(
      root,
      'app/components/article.tsx',
      `import { element, OpenElement } from '@openelement/element';\nimport './reading-shell.tsx';\n@element('open-article-view')\nexport default class Article extends OpenElement {}`,
    );
    await write(
      root,
      'app/components/reading-shell.tsx',
      `import { element, OpenElement } from '@openelement/element';\n@element('open-reading-shell')\nexport default class ReadingShell extends OpenElement { render() { return <button onClick={() => this.open()}>Open</button>; } open() {} }`,
    );
    await write(
      root,
      'app/islands/counter.tsx',
      `import { element, OpenElement } from '@openelement/element';\n@element('open-counter')\nexport default class Counter extends OpenElement {}`,
    );

    const staticScan = await scanStaticComponents({
      root,
      routesDir: 'app/routes',
      islandsDir: 'app/islands',
      routes: ROUTES,
      resolve: resolverFor(root),
    });
    expect(staticScan.declarations).toEqual([
      {
        tagName: 'open-article-view',
        modulePath: '/app/components/article.tsx',
        compilerInteractionEvents: [],
      },
      {
        tagName: 'open-reading-shell',
        modulePath: '/app/components/reading-shell.tsx',
        compilerInteractionEvents: ['click'],
      },
    ]);
  } finally {
    await rm(root, { recursive: true });
  }
});

test('scanStaticComponents reaches a component through the imports map (defect B)', async () => {
  // The defect: a component reached ONLY through a `package.json` `imports`
  // subpath was invisible to the scanner, so the server rendered its host tag
  // with no DSD template — while the build reported success. Reachability is
  // the RESOLVER's, so every specifier form the bundler understands is
  // followed.
  const root = await mkdtemp(join(tmpdir(), 'oe-static-components-alias-'));
  try {
    await write(
      root,
      'package.json',
      JSON.stringify({
        name: 'proof',
        type: 'module',
        imports: { '#components/*': './app/components/*' },
      }),
    );
    await write(
      root,
      'app/routes/index.tsx',
      `import { OpenElement } from '@openelement/element';\nimport '#components/alias-card.tsx';\nexport default class Route extends OpenElement {}`,
    );
    await write(
      root,
      'app/components/alias-card.tsx',
      `import { element, OpenElement } from '@openelement/element';\n@element('oe-alias-card')\nexport default class AliasCard extends OpenElement {}`,
    );

    const { declarations: decls } = await scanStaticComponents({
      root,
      routesDir: 'app/routes',
      islandsDir: 'app/islands',
      routes: ROUTES,
      resolve: resolverFor(root),
    });
    expect(decls.map((decl) => decl.tagName)).toEqual(['oe-alias-card']);
    expect(insideRoot(root, resolvePath(root, decls[0]!.modulePath.slice(1)))).toBe(true);
  } finally {
    await rm(root, { recursive: true });
  }
});

test('scanStaticComponents fails closed on duplicate reachable tags', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-static-components-duplicate-'));
  try {
    await write(root, 'package.json', JSON.stringify({ name: 'proof', type: 'module' }));
    await write(
      root,
      'app/routes/index.tsx',
      `export * from '../components/first.tsx';\nexport * from '../components/second.tsx';`,
    );
    for (const file of ['first', 'second']) {
      await write(
        root,
        `app/components/${file}.tsx`,
        `import { element, OpenElement } from '@openelement/element';\n@element('open-duplicate')\nexport default class Duplicate extends OpenElement {}`,
      );
    }

    await assertRejectsIncludes(
      () =>
        scanStaticComponents({
          root,
          routesDir: 'app/routes',
          islandsDir: 'app/islands',
          routes: ROUTES,
          resolve: resolverFor(root),
        }),
      Error,
      'declared by both',
    );
  } finally {
    await rm(root, { recursive: true });
  }
});

test('scanStaticComponents reports the walk bound instead of shipping a partial registry silently', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-static-components-bound-'));
  try {
    await write(root, 'package.json', JSON.stringify({ name: 'proof', type: 'module' }));
    await write(
      root,
      'app/routes/index.tsx',
      `import { OpenElement } from '@openelement/element';\nimport '../components/bound-card.tsx';\nexport default class Route extends OpenElement {}`,
    );
    await write(
      root,
      'app/components/bound-card.tsx',
      `import { element, OpenElement } from '@openelement/element';\n@element('oe-bound-card')\nexport default class BoundCard extends OpenElement {}`,
    );

    // maxModules: 1 stops the walk before the seed's edges are followed, so
    // the component is never reached — and the stop itself is a coded note on
    // the result, not a fact only the build log carries.
    const { declarations, notes } = await scanStaticComponents({
      root,
      routesDir: 'app/routes',
      islandsDir: 'app/islands',
      routes: ROUTES,
      resolve: resolverFor(root),
      maxModules: 1,
    });
    expect(declarations).toEqual([]);
    expect(notes.map((note) => note.code)).toEqual([
      StaticScanDiagnosticCode.MODULE_BOUND_EXCEEDED,
    ]);
    expect(notes[0]!.message).toContain('module bound');
  } finally {
    await rm(root, { recursive: true });
  }
});

test('generic definePage imports retain their generated host pair and nested dependencies', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-page-components-'));
  try {
    await write(root, 'package.json', JSON.stringify({ name: 'proof', type: 'module' }));
    const routeSource = `import { definePage } from '@openelement/router';
import Page from '../components/page.tsx';
interface PageData { title: string; }
export default definePage<PageData>(Page);`;
    await write(root, 'app/routes/index.tsx', routeSource);
    await write(
      root,
      'app/components/page.tsx',
      `import { defineIslandConfig } from '@openelement/router';
import './nested.tsx';
export const openElement = defineIslandConfig({ tag: 'x-page', root: 'shadow' });
export default function Page() { return <x-nested></x-nested>; }`,
    );
    await write(
      root,
      'app/components/nested.tsx',
      `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ tag: 'x-nested', root: 'shadow' });
export default function Nested() { return <span>nested</span>; }`,
    );

    const routesWithFacts = [
      {
        ...ROUTES[0],
        pageModule: buildPageModuleFacts({
          source: routeSource,
          filePath: 'index.tsx',
          definePage: true,
          compiledElement: false,
          functionPage: undefined,
        }),
      },
    ] as RouteEntry[];
    for (const routes of [ROUTES, routesWithFacts]) {
      const { declarations } = await scanStaticComponents({
        root,
        routesDir: 'app/routes',
        islandsDir: 'app/islands',
        routes,
        resolve: resolverFor(root),
      });

      expect(declarations).toMatchObject([
        {
          tagName: 'x-nested',
          pageComponentDependency: true,
          generatedHostExport: expect.any(String),
        },
        { tagName: 'x-page', pageComponent: true, generatedHostExport: expect.any(String) },
      ]);
      expect(declarations[0]).not.toHaveProperty('pageComponent');
    }

    // A plain RouteEntry has no saved page argument. Change the disk copy
    // between discovery and classification without changing this pass.
    const base = createDirectScanSources();
    const pass = createScanPass(base);
    await pass.readSource(join(root, 'app/routes/index.tsx'));
    await write(
      root,
      'app/routes/index.tsx',
      routeSource.replace('definePage<PageData>(Page)', 'definePage(() => null)'),
    );
    const classify = async (sources: typeof pass) => {
      const { declarations } = await scanStaticComponents({
        root,
        routesDir: 'app/routes',
        islandsDir: 'app/islands',
        routes: ROUTES,
        resolve: resolverFor(root),
        sources,
      });
      return declarations.find((row) => row.tagName === 'x-page')?.pageComponent;
    };
    expect(await classify(pass)).toBe(true);
    expect(await classify(createScanPass(base))).toBeUndefined();
  } finally {
    await rm(root, { recursive: true });
  }
});

test('function page route graph admits nested static tags through aliases and commented side-effect imports', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-function-page-component-graph-'));
  try {
    await write(
      root,
      'package.json',
      JSON.stringify({
        name: 'proof',
        type: 'module',
        imports: {
          '#islands/*': './app/islands/*',
          '#components/*': './app/components/*',
        },
      }),
    );
    const routeSource = `import { definePage } from '@openelement/router';
import '#islands/lab.tsx'; // the page's declared light-root island
export function FunctionPage() { return <x-lab></x-lab>; }
export default definePage(FunctionPage);`;
    await write(root, 'app/routes/index.tsx', routeSource);
    await write(
      root,
      'app/islands/lab.tsx',
      `import { defineIslandConfig } from '@openelement/router';
import '#components/layout.tsx'; // the island's static shadow child
export const openElement = defineIslandConfig({ tag: 'x-lab', root: 'light', hydrate: 'load', ssr: true });
export default function Lab() { return <x-layout></x-layout>; }`,
    );
    await write(
      root,
      'app/components/layout.tsx',
      `import { defineIslandConfig } from '@openelement/router';
import '#components/nested.tsx'; // a nested light-root component
export const openElement = defineIslandConfig({ tag: 'x-layout', root: 'shadow' });
export default function Layout() { return <x-nested></x-nested>; }`,
    );
    await write(
      root,
      'app/components/nested.tsx',
      `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ tag: 'x-nested', root: 'light' });
export default function Nested() { return <span>nested</span>; }`,
    );

    const routesWithFacts = [
      {
        ...ROUTES[0],
        pageModule: buildPageModuleFacts({
          source: routeSource,
          filePath: 'index.tsx',
          definePage: true,
          compiledElement: false,
          functionPage: 'FunctionPage',
        }),
      },
    ] as RouteEntry[];
    const { declarations } = await scanStaticComponents({
      root,
      routesDir: 'app/routes',
      islandsDir: 'app/islands',
      routes: routesWithFacts,
      resolve: resolverFor(root),
    });

    expect(declarations).toMatchObject([
      {
        tagName: 'x-layout',
        pageComponentDependency: true,
        generatedHostExport: expect.any(String),
      },
      {
        tagName: 'x-nested',
        pageComponentDependency: true,
      },
    ]);
    expect(declarations[1]).not.toHaveProperty('generatedHostExport');
  } finally {
    await rm(root, { recursive: true });
  }
});
