/**
 * ADR-0207 §4/§5 (B4-03) Router integration: direct JSX imports of live
 * components, deterministic short tags, call-site hydrate overrides, tiered
 * props validation and ledger/manifest facts.
 */
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test } from 'vitest';
import { buildApp } from '../src/vite/index.ts';
import { scanIslandMeta, scanIslands } from '../src/vite/internal/ssg/island-scanner.ts';
import { resetBuildExitRecords } from '../src/vite/internal/build-diagnostics.ts';
import { COMPONENT_JSX_DIAGNOSTIC, COMPONENT_TAG_DIAGNOSTIC } from '@openelement/compiler';

const REPO_ROOT = join(import.meta.dirname, '../../..');
const cleanupDirs: string[] = [];

afterEach(async () => {
  resetBuildExitRecords();
  for (const dir of cleanupDirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function createProject(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'oe-b4-03-'));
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

const counter = `
import { signal } from '@openelement/element';
export default function Counter({ start = 0 }: { start?: number }) {
  const count = signal(start);
  return <button type="button" onClick={() => count.value++}>{count.value}</button>;
}
`;

const VITE_CONFIG = `import { openElement } from '@openelement/router/vite';
export default {
  plugins: [...openElement({
    routesDir: 'app/routes',
    islandsDir: 'app/components',
    layout: false,
    ledger: true,
  })],
};
`;

describe('deterministic tag collisions', () => {
  test('cross-directory collision fails closed with code, loc, reason and fix naming both files', async () => {
    const root = await createProject({
      'app/components/a/counter.tsx': counter,
      'app/components/b/counter.tsx': counter,
    });
    const islandsRoot = join(root, 'app/components');
    const files = await scanIslands(islandsRoot);
    let thrown: unknown;
    try {
      await scanIslandMeta(islandsRoot, files, root);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    const error = thrown as Error & {
      code?: string;
      loc?: { file: string; line: number; column: number };
      reason?: string;
      fix?: string;
      diagnostics?: Array<Record<string, unknown>>;
    };
    expect(error.code).toBe(COMPONENT_TAG_DIAGNOSTIC.TAG_COLLISION);
    expect(error.loc).toMatchObject({ file: 'b/counter.tsx', line: 1, column: 1 });
    expect(error.reason).toContain('a/counter.tsx');
    expect(error.reason).toContain('b/counter.tsx');
    expect(error.reason).toContain('oe-counter');
    expect(error.fix).toContain('rename');
    expect(error.message).toContain('a/counter.tsx');
    expect(error.message).toContain('b/counter.tsx');
    expect(error.diagnostics?.[0]).toMatchObject({
      code: COMPONENT_TAG_DIAGNOSTIC.TAG_COLLISION,
      reason: expect.stringContaining('oe-counter'),
      fix: expect.stringContaining('rename'),
    });
  });

  test('single-word and hyphenated modules derive deterministic short tags', async () => {
    const root = await createProject({
      'app/components/counter.tsx': counter,
      'app/components/my-counter.tsx': counter,
    });
    const islandsRoot = join(root, 'app/components');
    const files = await scanIslands(islandsRoot);
    const meta = await scanIslandMeta(islandsRoot, files, root);
    expect(Object.keys(meta).sort()).toEqual(['my-counter', 'oe-counter']);
    expect(meta['my-counter']).toMatchObject({
      tagName: 'my-counter',
      generatedTag: 'my-counter',
    });
    expect(meta['oe-counter']).toMatchObject({
      tagName: 'oe-counter',
      generatedTag: 'oe-counter',
      liveness: { liveness: 'live' },
    });
  });
});

describe('direct JSX import of live components', () => {
  test('page imports <Counter />, lowers deterministic tag, forwards hydrate and records ledger/manifest facts', async () => {
    const root = await createProject({
      'package.json': JSON.stringify({
        name: 'b4-03-direct-import',
        private: true,
        type: 'module',
      }),
      'vite.config.js': VITE_CONFIG,
      'app/components/counter.tsx': counter,
      'app/routes/index.tsx': `import Counter from '../components/counter';

export default function HomePage() {
  return (
    <main>
      <Counter start={3} hydrate="visible" />
      <Counter start={5} />
    </main>
  );
}
`,
    });
    await buildApp({ root, logLevel: 'silent' });
    const html = await readFile(join(root, 'dist-public/index.html'), 'utf8');
    expect(html).toContain('<oe-counter');
    expect(html).not.toContain('<my-counter');
    expect(html).not.toContain('hydrate=');
    expect(html).toContain('data-island-activate="visible"');
    expect(html).toContain('<!--oe:t:0-->3<!--oe:/t:0-->');
    expect(html).toContain('<!--oe:t:0-->5<!--oe:/t:0-->');
    expect(html.match(/<oe-counter\b/g)?.length).toBe(2);

    const ledger = JSON.parse(await readFile(join(root, 'dist/oe-ledger.json'), 'utf8')) as {
      components: Array<Record<string, unknown>>;
      callSites?: Array<Record<string, unknown>>;
    };
    const counterFact = ledger.components.find((entry) => entry.name === 'Counter')!;
    expect(counterFact).toMatchObject({
      liveness: 'live',
      tagName: 'oe-counter',
      generatedTag: 'oe-counter',
      propsContract: {
        props: expect.arrayContaining([
          expect.objectContaining({ name: 'start', serializable: true }),
        ]),
      },
    });
    expect(
      (counterFact.callSites as Array<Record<string, unknown>>).some(
        (site) => site.hydrate === 'visible' && site.tag === 'oe-counter',
      ),
    ).toBe(true);
    expect(
      ledger.callSites?.some((site) => site.hydrate === 'visible' && site.tag === 'oe-counter'),
    ).toBe(true);

    const manifestDir = join(root, 'dist/island-manifests');
    const manifestFiles = await readdir(manifestDir);
    const manifest = JSON.parse(await readFile(join(manifestDir, manifestFiles[0]!), 'utf8')) as {
      route: string;
      islands: Array<Record<string, unknown>>;
      componentLiveness?: Array<Record<string, unknown>>;
    };
    expect(manifest.route).toBe('/');
    const island = manifest.islands.find((entry) => entry.tagName === 'oe-counter')!;
    expect(island).toMatchObject({
      tagName: 'oe-counter',
      strategy: 'visible',
      liveness: 'live',
      propsContract: {
        props: expect.arrayContaining([
          expect.objectContaining({ name: 'start', serializable: true }),
        ]),
      },
      hydrateOverrides: [expect.objectContaining({ component: 'Counter', hydrate: 'visible' })],
    });
    expect(
      (island.callSites as Array<Record<string, unknown>>).map((site) => site.component),
    ).toEqual(['Counter', 'Counter']);
    expect(manifest.componentLiveness?.find((entry) => entry.name === 'Counter')).toMatchObject({
      tagName: 'oe-counter',
      generatedTag: 'oe-counter',
    });
  }, 60_000);

  test('hand-written <my-counter> still works with a structured deprecation warning', async () => {
    const root = await createProject({
      'package.json': JSON.stringify({ name: 'b4-03-legacy-tag', private: true, type: 'module' }),
      'vite.config.js': VITE_CONFIG,
      'app/components/my-counter.tsx': counter,
      'app/routes/index.tsx': `import '../components/my-counter';

export default function HomePage() {
  return <main><my-counter start={4}></my-counter></main>;
}
`,
    });
    await buildApp({ root, logLevel: 'silent' });
    const html = await readFile(join(root, 'dist-public/index.html'), 'utf8');
    expect(html).toContain('<my-counter');
    expect(html).toContain('<!--oe:t:0-->4<!--oe:/t:0-->');
    const ledger = JSON.parse(await readFile(join(root, 'dist/oe-ledger.json'), 'utf8')) as {
      deprecationWarnings?: Array<Record<string, unknown>>;
      components: Array<Record<string, unknown>>;
    };
    expect(
      ledger.deprecationWarnings?.some(
        (warning) =>
          warning.code === COMPONENT_JSX_DIAGNOSTIC.LEGACY_TAG_DEPRECATED &&
          String(warning.reason).includes('<Component />') &&
          String(warning.fix).includes('codemod'),
      ),
    ).toBe(true);
    const counterFact = ledger.components.find((entry) => entry.name === 'Counter')!;
    const calls = counterFact.callSites as Array<Record<string, unknown>>;
    expect(calls.some((site) => site.tag === 'my-counter')).toBe(true);
  }, 60_000);
});

test('named import <MyCounter /> and hydrate="only" placeholder build with ledger facts', async () => {
  const root = await createProject({
    'package.json': JSON.stringify({ name: 'b4-03-named-only', private: true, type: 'module' }),
    'vite.config.js': VITE_CONFIG,
    'app/components/pill.tsx': `
import { signal } from '@openelement/element';
export function MyCounter({ start = 0 }: { start?: number }) {
  const count = signal(start);
  return <button type="button" onClick={() => count.value++}>{count.value}</button>;
}
`,
    'app/routes/index.tsx': `import { MyCounter } from '../components/pill';
export default function HomePage() {
  return <MyCounter start={7} hydrate="only" />;
}
`,
  });
  await buildApp({ root, logLevel: 'silent' });
  const html = await readFile(join(root, 'dist-public/index.html'), 'utf8');
  expect(html).toContain('<oe-pill');
  expect(html).toContain('data-island-activate="only"');
  expect(html).not.toContain('hydrate=');
  // hydrate="only" skips SSR island markup: the host is an empty placeholder.
  expect(html).not.toContain('<!--oe:t:0-->7<!--oe:/t:0-->');
  const ledger = JSON.parse(await readFile(join(root, 'dist/oe-ledger.json'), 'utf8')) as {
    components: Array<Record<string, unknown>>;
  };
  const fact = ledger.components.find((entry) => entry.name === 'MyCounter')!;
  expect(fact).toMatchObject({ tagName: 'oe-pill', generatedTag: 'oe-pill' });
}, 60_000);

test('per-instance hydrate marker drives the scheduler bucket without leaking hydrate', async () => {
  const { createIslandScheduler } = await import('../src/vite/internal/ssg/island-scheduler.ts');
  const { FakeElement, STRATEGIES, makeDoc, makeObservers, makeWin } =
    await import('./island-scheduler-testlib.ts');
  const host = new FakeElement('oe-counter');
  Object.assign(host, {
    getAttribute: (name: string) => (name === 'data-island-activate' ? 'visible' : null),
  });
  const body = new FakeElement('body');
  body.children.push(host);
  const ready: Array<{ strategy: string; islands: readonly string[] }> = [];
  const doc = makeDoc(body, ready);
  Object.assign(doc, {
    querySelector: (selector: string) => (selector === '[data-island-activate]' ? host : null),
  });
  const { FakeIO, observed } = makeObservers();
  let loads = 0;
  createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin({ IntersectionObserver: FakeIO }),
    doc,
    map: {
      'oe-counter': () => {
        loads += 1;
        return Promise.resolve();
      },
    },
    strategies: STRATEGIES({ load: ['oe-counter'] }),
    onIslandLoaded: null,
  } as never);
  expect(loads).toBe(0);
  expect(observed).toEqual([host]);
  expect(ready).toEqual([]);
  FakeIO.instances[0]!.intersect();
  expect(loads).toBe(1);
  expect(ready).toEqual([{ strategy: 'visible', islands: ['oe-counter'] }]);
});

async function expectBuildDiagnostic(
  files: Record<string, string>,
  check: (error: unknown) => void,
): Promise<void> {
  const root = await createProject({
    'package.json': JSON.stringify({ name: 'b4-03-refusal', private: true, type: 'module' }),
    'vite.config.js': VITE_CONFIG,
    ...files,
  });
  let thrown: unknown;
  try {
    await buildApp({ root, logLevel: 'silent' });
  } catch (error) {
    thrown = error;
  }
  expect(thrown, 'the build must fail closed').toBeDefined();
  check(thrown);
}

function diagnosticsOf(error: unknown): Array<Record<string, unknown>> {
  const candidate = error as {
    diagnostics?: Array<Record<string, unknown>>;
    cause?: { diagnostics?: Array<Record<string, unknown>>; cause?: unknown };
    message?: string;
  };
  if (Array.isArray(candidate.diagnostics)) return candidate.diagnostics;
  const cause = candidate.cause;
  if (cause && Array.isArray(cause.diagnostics)) return cause.diagnostics;
  // Vite/Rolldown may flatten structured errors into a code-framed message.
  const message = String(candidate.message ?? error);
  const match = /(OEC\d{4})/.exec(message);
  return match ? [{ code: match[1], message }] : [];
}

describe('tiered props and reserved hydrate diagnostics', () => {
  test('server page passing a callback fails closed with OEC9055 at the prop', async () => {
    await expectBuildDiagnostic(
      {
        'app/components/counter.tsx': counter,
        'app/routes/index.tsx': `import Counter from '../components/counter';
export default function HomePage() {
  return <Counter start={3} onChange={() => {}} />;
}
`,
      },
      (error) => {
        const diagnostics = diagnosticsOf(error);
        const diagnostic = diagnostics.find(
          (entry) => entry.code === COMPONENT_JSX_DIAGNOSTIC.NON_SERIALIZABLE_PROP,
        );
        expect(diagnostic, JSON.stringify(diagnostics)).toBeDefined();
        const message = String(diagnostic!.message ?? error);
        expect(message).toContain('onChange');
        expect(message).toContain('fix:');
        expect(message).toMatch(/index\.tsx:3:/);
      },
    );
  }, 60_000);

  test('reserved hydrate prop declaration fails closed with OEC9053', async () => {
    await expectBuildDiagnostic(
      {
        'app/components/bad-counter.tsx': `import { signal } from '@openelement/element';
export default function BadCounter({ hydrate }: { hydrate: string }) {
  const n = signal(0);
  return <button onClick={() => n.value++}>{hydrate}{n.value}</button>;
}
`,
        'app/routes/index.tsx': `import BadCounter from '../components/bad-counter';
export default function HomePage() {
  return <BadCounter hydrate="visible" />;
}
`,
      },
      (error) => {
        const diagnostics = diagnosticsOf(error);
        const diagnostic = diagnostics.find(
          (entry) => entry.code === COMPONENT_JSX_DIAGNOSTIC.RESERVED_HYDRATE_PROP,
        );
        expect(diagnostic, JSON.stringify(diagnostics)).toBeDefined();
        const message = String(diagnostic!.message ?? error);
        expect(message).toContain('hydrate');
        expect(message).toContain('fix:');
      },
    );
  }, 60_000);

  test('cross-directory tag collision fails build closed with OEC9056 naming both files', async () => {
    await expectBuildDiagnostic(
      {
        'app/components/a/counter.tsx': counter,
        'app/components/b/counter.tsx': counter,
        'app/routes/index.tsx': `export default function HomePage() { return <main>ok</main>; }`,
      },
      (error) => {
        const diagnostics = diagnosticsOf(error);
        const diagnostic = diagnostics.find(
          (entry) => entry.code === COMPONENT_TAG_DIAGNOSTIC.TAG_COLLISION,
        );
        expect(diagnostic, JSON.stringify(diagnostics)).toBeDefined();
        const message = String(diagnostic!.message ?? error);
        expect(message).toContain('a/counter.tsx');
        expect(message).toContain('b/counter.tsx');
        expect(message).toContain('fix:');
      },
    );
  }, 60_000);
});

describe('live-to-live composition boundary', () => {
  test('live parent passing callback, object and Signal to live child compiles and renders', async () => {
    const root = await createProject({
      'package.json': JSON.stringify({ name: 'b4-03-live-compose', private: true, type: 'module' }),
      'vite.config.js': VITE_CONFIG,
      'app/components/child.tsx': `
import { signal } from '@openelement/element';
export function Child(props: { label?: string; meta?: { count: number }; onPick?: () => void }) {
  const local = signal(1);
  return <button type="button" onClick={() => props.onPick?.()}>{props.label}{local.value}{props.meta?.count}</button>;
}
`,
      'app/components/parent.tsx': `
import { signal } from '@openelement/element';
import { Child } from './child';
export default function Parent() {
  const count = signal(2);
  return <div><Child label="n=" meta={{ count: count.value }} onPick={() => { count.value++; }} /></div>;
}
`,
      'app/routes/index.tsx': `import Parent from '../components/parent';
export default function HomePage() {
  return <Parent />;
}
`,
    });
    await buildApp({ root, logLevel: 'silent' });
    const html = await readFile(join(root, 'dist-public/index.html'), 'utf8');
    expect(html).toContain('<oe-parent');
    expect(html).toContain('n=');
    expect(html).toContain('2');
    const ledger = JSON.parse(await readFile(join(root, 'dist/oe-ledger.json'), 'utf8')) as {
      components: Array<Record<string, unknown>>;
    };
    const child = ledger.components.find((entry) => entry.name === 'Child');
    expect(child).toMatchObject({ liveness: 'live' });
  }, 60_000);
});
