/**
 * ADR-0207 (B4-02b) Router integration: zero-sidecar liveness scan, native DSD
 * root, shadow CSS imports, sidecar deprecation, and build ledger facts.
 */
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, test } from 'vitest';
import { buildApp } from '../src/vite/index.ts';
import { scanIslandMeta, scanIslands } from '../src/vite/internal/ssg/island-scanner.ts';
import { resetBuildExitRecords } from '../src/vite/internal/build-diagnostics.ts';

const REPO_ROOT = join(import.meta.dirname, '../../..');
const cleanupDirs: string[] = [];

afterEach(async () => {
  resetBuildExitRecords();
  for (const dir of cleanupDirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function createProject(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'oe-b4-02b-'));
  cleanupDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const target = join(dir, rel);
    await mkdir(join(target, '..'), { recursive: true });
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

const liveCounter = `
import { signal } from '@openelement/element';
export default function Counter({ start = 0 }: { start?: number }) {
  const count = signal(start);
  return <button type="button" onClick={() => count.value++}>{count.value}</button>;
}
`;

const staticCard = `
export function StaticCard(props: { title: string }) {
  return <article class="static-card"><h2>{props.title}</h2></article>;
}
`;

const shadowHero = `
import { signal } from '@openelement/element';
import './hero-island.css';
export default function HeroIsland() {
  const name = signal('my-app');
  return (
    <template shadowrootmode="open" shadowrootdelegatesfocus>
      <p class="hero-name">{name.value}</p>
    </template>
  );
}
`;

const namedPill = `
import { signal } from '@openelement/element';
export function NamedPill() {
  const count = signal(0);
  return <button type="button" onClick={() => count.value++}>{count.value}</button>;
}
`;

const formStepper = `
import { signal, useFormInternals } from '@openelement/element';
export default function FormStepper() {
  const internals = useFormInternals();
  const qty = signal(1);
  return (
    <template shadowrootmode="open">
      <button type="button" onClick={() => {
        qty.value++;
        internals.setFormValue(String(qty.value));
      }}>{qty.value}</button>
    </template>
  );
}
`;

const composedChild = `
import { signal } from '@openelement/element';
export function ComposedChild() {
  const count = signal(1);
  return <span onClick={() => count.value++}>{count.value}</span>;
}
`;

const composedParent = `
import { ComposedChild } from './composed-child.tsx';
export default function ComposedParent() {
  return <section><ComposedChild /></section>;
}
`;

test('scanIslandMeta: zero-sidecar live/native-DSD components are islands; static stays server', async () => {
  const root = await createProject({
    'app/components/counter.tsx': liveCounter,
    'app/components/static-card.tsx': staticCard,
    'app/components/hero-island.tsx': shadowHero,
    'app/components/hero-island.css': '.hero-name { color: rgb(1, 2, 3); }',
    'app/components/composed-child.tsx': composedChild,
    'app/components/composed-parent.tsx': composedParent,
  });
  const islandsRoot = join(root, 'app/components');
  const islandFiles = await scanIslands(islandsRoot);
  const livenessLedger: import('@openelement/compiler').ComponentLivenessFact[] = [];
  const meta = await scanIslandMeta(
    islandsRoot,
    islandFiles,
    root,
    undefined,
    undefined,
    {},
    { livenessLedger },
  );
  expect(Object.keys(meta).sort()).toEqual(['composed-parent', 'hero-island', 'oe-counter']);
  expect(meta['composed-parent']).toMatchObject({
    liveness: {
      liveness: 'live',
      reason: expect.stringContaining("composes live imported component 'ComposedChild'"),
    },
  });
  expect(meta['oe-counter']).toMatchObject({
    tagName: 'oe-counter',
    generatedTag: 'oe-counter',
    root: 'light',
    hydrate: 'load',
    liveness: {
      liveness: 'live',
      rootMode: 'light',
      defaultHydrate: 'load',
      sidecar: false,
    },
  });
  expect(meta['hero-island']).toMatchObject({
    root: 'shadow',
    hydrate: 'load',
    styles: ['./hero-island.css'],
    liveness: {
      liveness: 'live',
      rootMode: 'shadow-open',
      defaultHydrate: 'load',
    },
  });
  expect(livenessLedger.map((fact) => [fact.name, fact.liveness]).sort()).toEqual([
    ['ComposedChild', 'live'],
    ['ComposedParent', 'live'],
    ['Counter', 'live'],
    ['HeroIsland', 'live'],
    ['StaticCard', 'static'],
  ]);
});

test('scanIslandMeta: legacy sidecar still works and records a structured deprecation warning', async () => {
  const root = await createProject({
    'app/components/legacy-card.tsx': `
export const openElement = { root: 'light', hydrate: 'idle' };
export default function LegacyCard() { return <p>legacy</p>; }
`,
  });
  const islandsRoot = join(root, 'app/components');
  const islandFiles = await scanIslands(islandsRoot);
  const meta = await scanIslandMeta(islandsRoot, islandFiles, root);
  expect(meta['legacy-card']).toMatchObject({
    tagName: 'legacy-card',
    root: 'light',
    hydrate: 'idle',
    liveness: { liveness: 'live', sidecar: true },
    deprecationWarnings: [
      {
        code: 'OEC9051',
        severity: 'warning',
        file: join(root, 'app/components/legacy-card.tsx'),
        line: 2,
        fix: expect.stringContaining('codemod'),
      },
    ],
  });
});

test('buildApp: zero-sidecar live/static/native-DSD islands build with ledger facts and shadow CSS', async () => {
  const root = await createProject({
    'package.json': JSON.stringify({
      name: 'beta4-zero-sidecar-app',
      private: true,
      type: 'module',
    }),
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
    'app/components/counter.tsx': liveCounter,
    'app/components/static-card.tsx': staticCard,
    'app/components/hero-island.tsx': shadowHero,
    'app/components/hero-island.css': '.hero-name { color: rgb(1, 2, 3); }',
    'app/components/named-pill.tsx': namedPill,
    'app/components/form-stepper.tsx': formStepper,
    'app/routes/index.tsx': `import Counter from '../components/counter.tsx';
import '../components/hero-island.tsx';
import '../components/named-pill.tsx';
import '../components/form-stepper.tsx';
import { StaticCard } from '../components/static-card.tsx';

export default function HomePage() {
  return (
    <main>
      <StaticCard title="Server rendered" />
      <Counter start={2} />
      <hero-island></hero-island>
      <named-pill></named-pill>
      <form-stepper></form-stepper>
    </main>
  );
}
`,
  });
  await buildApp({ root, logLevel: 'silent' });
  const html = await readFile(join(root, 'dist-public/index.html'), 'utf8');
  expect(html).toContain('Server rendered');
  expect(html).not.toContain('<static-card');
  expect(html).toContain('<oe-counter');
  expect(html).toContain('<hero-island');
  expect(html).toContain('<named-pill');
  expect(html).toContain('<form-stepper');
  expect(html.match(/<template shadowrootmode="open"/g)?.length).toBeGreaterThanOrEqual(2);
  expect(html).toContain('<template shadowrootmode="open" shadowrootdelegatesfocus>');
  expect(html).toContain('hero-name');
  // Side-effect CSS is attached inside the DSD template, never document head.
  const templateStart = html.indexOf('<template shadowrootmode="open"');
  const templateMarkup = html.slice(templateStart);
  expect(templateMarkup).toContain('data-oe-static-styles');
  const shadowStyleLink = templateMarkup.match(
    /<link\s+rel="stylesheet"\s+href="(\/client\/assets\/[^"]+\.css)"[^>]*data-oe-static-styles/,
  );
  expect(shadowStyleLink, templateMarkup.slice(0, 500)).not.toBeNull();
  const shadowCss = await readFile(
    join(root, 'dist-public', shadowStyleLink![1]!.slice(1)),
    'utf8',
  );
  expect(shadowCss).toContain('.hero-name');
  const head = html.slice(0, html.indexOf('</head>'));
  expect(head).not.toContain('hero-island');
  expect(head).not.toContain('data-oe-static-styles');

  const ledgerPath = join(root, 'dist/oe-ledger.json');
  expect(existsSync(ledgerPath)).toBe(true);
  const ledger = JSON.parse(await readFile(ledgerPath, 'utf8')) as {
    components: Array<Record<string, unknown>>;
  };
  const byName = new Map(ledger.components.map((entry) => [entry.name, entry]));
  expect(byName.get('Counter')).toMatchObject({
    liveness: 'live',
    rootMode: 'light',
    defaultHydrate: 'load',
    triggerLoc: { file: expect.stringContaining('counter.tsx') },
    reason: expect.stringContaining('signal()'),
  });
  expect(byName.get('StaticCard')).toMatchObject({
    liveness: 'static',
    rootMode: 'light',
    defaultHydrate: 'load',
  });
  expect(byName.get('HeroIsland')).toMatchObject({
    liveness: 'live',
    rootMode: 'shadow-open',
    defaultHydrate: 'load',
  });

  const manifestDir = join(root, 'dist/island-manifests');
  const { readdir } = await import('node:fs/promises');
  const manifestFiles = await readdir(manifestDir);
  const manifestText = await readFile(join(manifestDir, manifestFiles[0]!), 'utf8');
  const manifest = JSON.parse(manifestText) as {
    route: string;
    islands: Array<Record<string, unknown>>;
    componentLiveness?: Array<Record<string, unknown>>;
  };
  expect(manifest.route).toBe('/');
  const islandByTag = new Map(manifest.islands.map((entry) => [String(entry.tagName), entry]));
  expect(islandByTag.get('oe-counter')).toMatchObject({
    liveness: 'live',
    rootMode: 'light',
    defaultHydrate: 'load',
    triggerLoc: { file: expect.stringContaining('counter.tsx') },
  });
  expect(islandByTag.get('hero-island')).toMatchObject({
    liveness: 'live',
    rootMode: 'shadow-open',
    defaultHydrate: 'load',
  });
  expect(manifest.componentLiveness?.find((entry) => entry.name === 'StaticCard')).toMatchObject({
    liveness: 'static',
    rootMode: 'light',
    defaultHydrate: 'load',
  });
}, 60_000);
