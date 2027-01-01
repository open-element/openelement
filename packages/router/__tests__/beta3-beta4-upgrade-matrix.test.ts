/**
 * B4-04 + B4-12b — Beta 3 → Beta 4 upgrade/rollback matrix:
 *
 * 1. an unmigrated Beta 3 app (sidecars + hand-written tags) still builds on
 *    Beta 4 with only deprecation warnings;
 * 2. the codemod-migrated app builds and produces equivalent SSR HTML;
 * 3. a precompiled Beta 3-style component package (ABI v1) is still consumable
 *    per ADR-0186.
 */
import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, test } from 'vitest';
import {
  analyzeComponentJsxCallSites,
  analyzeGeneratedComponentModule,
  analyzeModuleLiveness,
  compileGeneratedRecipeModuleIfAdmitted,
  IN_BUILD_RECIPE_MODULE_OPTIONS,
} from '@openelement/compiler';
import { buildApp } from '../src/vite/index.ts';
import { resetBuildExitRecords } from '../src/vite/internal/build-diagnostics.ts';
import { scanIslandMeta, scanIslands } from '../src/vite/internal/ssg/island-scanner.ts';
import { migrateProject } from '../src/cli/migrate.ts';

const REPO_ROOT = join(import.meta.dirname!, '../../..');
const FIXTURES = join(import.meta.dirname!, 'fixtures/beta3-starter-migrate');
const cleanupDirs: string[] = [];

afterEach(async () => {
  resetBuildExitRecords();
  for (const dir of cleanupDirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function createProject(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'oe-upgrade-matrix-'));
  cleanupDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const target = join(dir, rel);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content, 'utf8');
  }
  await mkdir(join(dir, 'node_modules/@openelement'), { recursive: true });
  for (const pkg of ['protocol', 'element', 'compiler', 'router'] as const) {
    await symlink(
      await realpath(join(REPO_ROOT, 'packages', pkg)),
      join(dir, 'node_modules/@openelement', pkg),
      'dir',
    );
  }
  await symlink(
    await realpath(dirname(fileURLToPath(import.meta.resolve('vite/package.json')))),
    join(dir, 'node_modules/vite'),
    'dir',
  );
  return dir;
}

function mainMarkup(html: string): string {
  return /<main[\s\S]*?<\/main>/.exec(html)?.[0] ?? '';
}

test('unmigrated Beta 3 app builds with only deprecation warnings; migrated app renders equivalent SSR HTML', async () => {
  const root = await createProject({
    'package.json': JSON.stringify({ name: 'beta3-upgrade-app', private: true, type: 'module' }),
    'vite.config.js': `import { openElement } from '@openelement/router/vite';
export default {
  plugins: [...openElement({
    routesDir: 'app/routes',
    islandsDir: 'app/components',
    layout: false,
    ledger: true,
  })],
};
`,
  });
  await cp(join(FIXTURES, 'beta3/app'), join(root, 'app'), { recursive: true });

  await buildApp({ root, logLevel: 'silent' });
  const beforeHtml = await readFile(join(root, 'dist-public/index.html'), 'utf8');
  const beforeMain = mainMarkup(beforeHtml);
  expect(beforeMain).toContain('<my-counter');
  expect(beforeMain).toContain('<live-timer');
  expect(beforeMain).toContain('<template shadowrootmode="open">');

  const islands = await scanIslands(join(root, 'app/components'));
  const meta = await scanIslandMeta(join(root, 'app/components'), islands, root);
  expect(Object.values(meta).flatMap((entry) => entry.deprecationWarnings ?? [])).toEqual([
    expect.objectContaining({ code: 'OEC9051', severity: 'warning' }),
    expect.objectContaining({ code: 'OEC9051', severity: 'warning' }),
  ]);
  const routeSource = await readFile(join(root, 'app/routes/index.tsx'), 'utf8');
  const routeCalls = analyzeComponentJsxCallSites(routeSource, join(root, 'app/routes/index.tsx'), {
    knownIslandTags: new Set(Object.keys(meta)),
    warnLegacyTags: true,
  });
  expect(routeCalls.diagnostics).toEqual([]);
  expect(routeCalls.warnings.map((warning) => warning.code)).toEqual(['OEC9058', 'OEC9058']);
  const beforeLedger = JSON.parse(await readFile(join(root, 'dist/oe-ledger.json'), 'utf8')) as {
    deprecationWarnings?: Array<{ code: string }>;
  };
  expect([
    ...new Set((beforeLedger.deprecationWarnings ?? []).map((warning) => warning.code)),
  ]).toEqual(['OEC9058']);

  resetBuildExitRecords();
  await rm(join(root, 'dist'), { recursive: true, force: true });
  await rm(join(root, 'dist-public'), { recursive: true, force: true });
  const migration = migrateProject({ root, paths: ['app'] });
  expect(migration.report.files.every((file) => file.todos.length === 0)).toBe(true);
  await buildApp({ root, logLevel: 'silent' });
  const afterHtml = await readFile(join(root, 'dist-public/index.html'), 'utf8');
  expect(mainMarkup(afterHtml)).toBe(beforeMain);
  expect(mainMarkup(afterHtml)).toContain('<my-counter');
  expect(mainMarkup(afterHtml)).toContain('<live-timer');

  for (const relativePath of ['app/components/my-counter.tsx', 'app/components/live-timer.tsx']) {
    const source = await readFile(join(root, relativePath), 'utf8');
    const liveness = analyzeModuleLiveness(source, join(root, relativePath));
    expect(liveness.warnings.filter((warning) => warning.code === 'OEC9051')).toEqual([]);
  }
  const migratedRoute = await readFile(join(root, 'app/routes/index.tsx'), 'utf8');
  const migratedCalls = analyzeComponentJsxCallSites(
    migratedRoute,
    join(root, 'app/routes/index.tsx'),
    { knownIslandTags: new Set(['my-counter', 'live-timer']), warnLegacyTags: true },
  );
  expect(migratedCalls.warnings.filter((warning) => warning.code === 'OEC9058')).toEqual([]);
  const afterLedger = JSON.parse(await readFile(join(root, 'dist/oe-ledger.json'), 'utf8')) as {
    deprecationWarnings?: unknown[];
  };
  expect(afterLedger.deprecationWarnings ?? []).toEqual([]);
}, 120_000);

test('a precompiled Beta 3-style component package (ABI v1) is still consumable per ADR-0186', async () => {
  const elementVersion = (
    JSON.parse(await readFile(join(REPO_ROOT, 'packages/element/package.json'), 'utf8')) as {
      version: string;
    }
  ).version;
  const leafSource = `export function Leaf({ label = 'package-leaf' }: { label?: string }) {
  return <p class="leaf">{label}</p>;
}
`;
  const analysis = analyzeGeneratedComponentModule(leafSource, 'src/leaf.tsx');
  expect(analysis).not.toBeNull();
  const compiled = compileGeneratedRecipeModuleIfAdmitted(leafSource, 'src/leaf.tsx', {
    recipeModule: { components: analysis!.components },
    ...IN_BUILD_RECIPE_MODULE_OPTIONS,
  });
  expect(compiled).not.toBeNull();
  const component = compiled!.components.find((entry) => entry.name === 'Leaf')!;
  const componentManifest = {
    schemaVersion: 1,
    abiVersion: 1,
    packageName: '@acme/legacy-kit',
    packageVersion: '1.0.0',
    runtime: { package: '@openelement/element', version: elementVersion },
    components: [
      {
        module: '@acme/legacy-kit/leaf',
        export: 'Leaf',
        entry: component.entryName,
        phases: ['mount', 'claim', 'ssr'],
        source: 'src/leaf.tsx#Leaf',
        ...(compiled!.classCandidates.length === 0
          ? {}
          : { classCandidates: [...compiled!.classCandidates] }),
      },
    ],
  };
  const root = await createProject({
    'package.json': JSON.stringify({
      name: 'legacy-package-consumer',
      private: true,
      type: 'module',
    }),
    'vite.config.js': `import { openElement } from '@openelement/router/vite';
export default {
  plugins: [...openElement({
    routesDir: 'app/routes',
    islandsDir: 'app/components',
    layout: false,
  })],
};
`,
    'node_modules/@acme/legacy-kit/package.json': JSON.stringify({
      name: '@acme/legacy-kit',
      version: '1.0.0',
      type: 'module',
      exports: {
        './leaf': { default: './dist/leaf.js' },
        './manifest': { default: './dist/manifest.js' },
      },
    }),
    'node_modules/@acme/legacy-kit/dist/leaf.js': `${compiled!.code}\n`,
    'node_modules/@acme/legacy-kit/dist/manifest.js': `export const componentManifest = ${JSON.stringify(componentManifest)};\n`,
    'app/components/legacy-card.tsx': `import { signal } from '@openelement/element';
import { Leaf } from '@acme/legacy-kit/leaf';
export default function LegacyCard() {
  const count = signal(0);
  return (
    <section>
      <Leaf label="from-beta3-package" />
      <button type="button" onClick={() => count.value++}>{count.value}</button>
    </section>
  );
}
`,
    'app/routes/index.tsx': `import LegacyCard from '../components/legacy-card';
export default function HomePage() {
  return <main><LegacyCard /></main>;
}
`,
  });
  await buildApp({ root, logLevel: 'silent' });
  const html = await readFile(join(root, 'dist-public/index.html'), 'utf8');
  expect(html).toContain('from-beta3-package');
  expect(html).toContain('<p class="leaf"');
}, 120_000);
