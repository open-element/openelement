/**
 * B4-11 — `oe explain` agent-first toolchain contract.
 *
 * Covers the `openelement.explain/1` JSON schema, canonical liveness/root/
 * hydrate/styles/driver/bytes facts, build-ledger closure bytes, human output,
 * non-TTY non-interactive behavior, and the mechanical error→fix agent loop.
 */
import { afterEach, expect, test } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO_ROOT = join(import.meta.dirname!, '..', '..', '..');
const CLI_BIN = join(REPO_ROOT, 'packages', 'router', 'src', 'cli', 'cli.ts');
const cleanup: string[] = [];

afterEach(async () => {
  for (const dir of cleanup.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function createProject(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'oe-explain-'));
  cleanup.push(root);
  for (const [relative, content] of Object.entries(files)) {
    const target = join(root, relative);
    await mkdir(join(target, '..'), { recursive: true });
    await writeFile(target, content, 'utf8');
  }
  return root;
}

interface CliRun {
  code: number;
  stdout: string;
  stderr: string;
}

async function runCli(
  args: readonly string[],
  cwd: string,
  options: { readonly keepStdinOpen?: boolean } = {},
): Promise<CliRun> {
  const child = spawn(process.execPath, [CLI_BIN, ...args], { cwd });
  if (!options.keepStdinOpen) child.stdin?.end();
  const [out, err] = await Promise.all([
    Array.fromAsync(child.stdout),
    Array.fromAsync(child.stderr),
  ]);
  const code = await new Promise<number>((resolve) => {
    child.once('exit', (value) => resolve(value ?? -1));
  });
  return {
    code,
    stdout: Buffer.concat(out).toString(),
    stderr: Buffer.concat(err).toString(),
  };
}

function assertDiagnosticEnvelope(value: unknown): asserts value is {
  code: string;
  severity: string;
  loc: { file: string | null; line: number | null; column: number | null };
  reason: string;
  fix: string;
} {
  expect(value).toHaveProperty('code');
  expect(value).toHaveProperty('severity');
  expect(value).toHaveProperty('loc');
  expect(value).toHaveProperty('reason');
  expect(value).toHaveProperty('fix');
  const diagnostic = value as Record<string, unknown>;
  expect(typeof diagnostic.code).toBe('string');
  expect(['error', 'warning', 'info']).toContain(diagnostic.severity);
  expect(diagnostic.loc).toHaveProperty('file');
  expect(diagnostic.loc).toHaveProperty('line');
  expect(diagnostic.loc).toHaveProperty('column');
  expect(typeof diagnostic.reason).toBe('string');
  expect(diagnostic.reason.length).toBeGreaterThan(0);
  expect(typeof diagnostic.fix).toBe('string');
  expect(diagnostic.fix.length).toBeGreaterThan(0);
}

const liveCounterCard = `import { ref, signal } from '@openelement/element';
import './counter-card.css';
export default function CounterCard({ start = 0 }: { start?: number }) {
  const count = signal(start);
  const button = ref<HTMLButtonElement>();
  return (
    <button ref={button} type="button" onClick={() => count.value++}>
      {count.value}
    </button>
  );
}
`;

test('explain --json reports live component facts with the stable explain/1 schema', async () => {
  const root = await createProject({
    'package.json': JSON.stringify({ name: 'explain-fixture', private: true, type: 'module' }),
    'vite.config.ts': `import { openElement } from '@openelement/router/vite';\nexport default { plugins: [...openElement()] };\n`,
    'app/components/counter-card.tsx': liveCounterCard,
    'app/components/counter-card.css': '.counter { color: rgb(1, 2, 3); }',
    'app/routes/index.tsx': `export default function HomePage() { return <main>home</main>; }\n`,
  });
  const run = await runCli(['explain', 'app/components/counter-card.tsx', '--json'], root);
  expect(run.code, run.stderr).toBe(0);
  expect(run.stderr).toBe('');
  const report = JSON.parse(run.stdout) as {
    schemaVersion: string;
    ok: boolean;
    target: { kind: string; path?: string };
    components: Array<Record<string, unknown>>;
    items: unknown[];
    entries: unknown[];
    diagnostics: unknown[];
    warnings: unknown[];
    hints: string[];
    ledger: { found: boolean; path: string | null };
  };
  expect(report.schemaVersion).toBe('openelement.explain/1');
  expect(report.ok).toBe(true);
  expect(report.target.kind).toBe('component');
  expect(report.components).toHaveLength(1);
  expect(report.items).toHaveLength(1);
  expect(report.entries).toHaveLength(1);
  expect(report.ledger.found).toBe(false);
  expect(report.diagnostics).toEqual([]);
  expect(report.warnings).toEqual([]);
  expect(report.hints.some((hint) => hint.includes('oe build'))).toBe(true);

  const component = report.components[0]!;
  expect(component.kind).toBe('component');
  expect(component.liveness).toBe('live');
  expect(component.reason).toContain('signal()');
  expect(component.triggerLoc).toMatchObject({
    file: expect.stringContaining('counter-card.tsx'),
    line: 4,
    column: expect.any(Number),
  });
  expect(component.tag).toBe('counter-card');
  expect(component.rootMode).toBe('light');
  expect(component.defaultHydrate).toBe('load');
  expect(component.formAssociated).toBe(false);
  expect(component.styles).toEqual(['./counter-card.css']);
  expect(component.driver).toMatchObject({
    tier: expect.stringMatching(/^(direct|generic|none)$/),
    factory: expect.anything(),
    reason: null,
  });
  if ((component.driver as { tier: string }).tier === 'generic') {
    expect(typeof (component.driver as { reason: unknown }).reason).toBe('string');
  }
  expect(component.bytes).toBeNull();
  expect(String(component.bytesHint)).toContain('oe build');
  expect(component.diagnostics).toEqual([]);
  expect(component.warnings).toEqual([]);
});

test('explain project target reports components, routes and legacy sidecar warnings', async () => {
  const root = await createProject({
    'package.json': JSON.stringify({ name: 'explain-project', private: true, type: 'module' }),
    'vite.config.ts': `import { openElement } from '@openelement/router/vite';\nexport default { plugins: [...openElement()] };\n`,
    'app/components/counter-card.tsx': liveCounterCard,
    'app/components/counter-card.css': '.counter { color: rgb(1, 2, 3); }',
    'app/components/legacy-hero.tsx': `export const openElement = {
  root: 'shadow',
  hydrate: 'idle',
  formAssociated: true,
  styles: ['./legacy-hero.css'],
};
export default function LegacyHero() {
  return (
    <template shadowrootmode="open">
      <slot name="title"></slot>
      <slot></slot>
      <p>legacy</p>
    </template>
  );
}
`,
    'app/components/legacy-hero.css': '.hero { color: blue; }',
    'app/components/static-card.tsx': `export default function StaticCard({ title }: { title: string }) {
  return <article>{title}</article>;
}
`,
    'app/routes/index.tsx': `import CounterCard from '../components/counter-card';
export default function HomePage() {
  return <main><CounterCard start={3} /></main>;
}
`,
  });
  const run = await runCli(['explain', '--json'], root);
  expect(run.code, run.stderr).toBe(0);
  const report = JSON.parse(run.stdout) as {
    schemaVersion: string;
    components: Array<Record<string, unknown>>;
    routes: Array<Record<string, unknown>>;
    warnings: unknown[];
    diagnostics: unknown[];
  };
  expect(report.schemaVersion).toBe('openelement.explain/1');
  const byTag = new Map(report.components.map((item) => [item.tag, item]));
  expect([...byTag.keys()].sort()).toEqual(['counter-card', 'legacy-hero', 'static-card']);

  const counter = byTag.get('counter-card')!;
  expect(counter.liveness).toBe('live');
  expect(counter.defaultHydrate).toBe('load');
  expect(counter.driver).toMatchObject({ tier: 'direct' });

  const legacy = byTag.get('legacy-hero')!;
  expect(legacy.liveness).toBe('live');
  expect(legacy.rootMode).toBe('shadow-open');
  expect(legacy.defaultHydrate).toBe('idle');
  expect(legacy.formAssociated).toBe(true);
  expect(legacy.styles).toEqual(['./legacy-hero.css']);
  expect(legacy.sidecar).toBe(true);
  const legacyWarnings = legacy.warnings as unknown[];
  expect(legacyWarnings.length).toBeGreaterThan(0);
  for (const warning of legacyWarnings) assertDiagnosticEnvelope(warning);
  expect(
    (legacyWarnings[0] as { code: string; loc: { file: string }; reason: string; fix: string })
      .code,
  ).toBe('OEC9051');
  expect((legacyWarnings[0] as { loc: { file: string } }).loc.file).toContain('legacy-hero.tsx');
  expect((legacyWarnings[0] as { fix: string }).fix).toContain('codemod');

  const staticCard = byTag.get('static-card')!;
  expect(staticCard.liveness).toBe('static');
  expect(staticCard.driver).toMatchObject({ tier: 'none', factory: null });
  expect(staticCard.reason).toContain('no reactive primitives');

  expect(report.routes).toHaveLength(1);
  const route = report.routes[0]!;
  expect(route).toMatchObject({
    path: '/',
    type: 'page',
    liveness: 'live',
    tag: 'index-page',
    rootMode: 'light',
    defaultHydrate: 'load',
    formAssociated: false,
  });
  expect(route.reason).toContain("composes live imported component 'CounterCard'");
  expect(route.driver).toMatchObject({ tier: 'generic' });
  expect(typeof (route.driver as { reason: unknown }).reason).toBe('string');
  for (const warning of report.warnings as unknown[]) assertDiagnosticEnvelope(warning);
  expect(
    (report.warnings as Array<{ code: string }>).some((warning) => warning.code === 'OEC9051'),
  ).toBe(true);
});

test('explain route targets report the route entry by file path and route URL', async () => {
  const root = await createProject({
    'package.json': JSON.stringify({ name: 'route-fixture', private: true, type: 'module' }),
    'vite.config.ts': `import { openElement } from '@openelement/router/vite';\nexport default { plugins: [...openElement()] };\n`,
    'app/components/counter-card.tsx': liveCounterCard,
    'app/components/counter-card.css': '.counter { color: rgb(1, 2, 3); }',
    'app/routes/index.tsx': `import CounterCard from '../components/counter-card';
export default function HomePage() {
  return <main><CounterCard start={3} /></main>;
}
`,
  });
  for (const target of ['app/routes/index.tsx', '/']) {
    const run = await runCli(['explain', target, '--json'], root);
    expect(run.code, run.stderr).toBe(0);
    const report = JSON.parse(run.stdout) as {
      target: { kind: string; route?: string };
      components: unknown[];
      routes: Array<Record<string, unknown>>;
    };
    expect(report.target.kind).toBe('route');
    if (target === '/') expect(report.target.route).toBe('/');
    expect(report.components).toEqual([]);
    expect(report.routes).toHaveLength(1);
    expect(report.routes[0]).toMatchObject({
      path: '/',
      relativeFile: 'app/routes/index.tsx',
      liveness: 'live',
      tag: 'index-page',
      rootMode: 'light',
      defaultHydrate: 'load',
      formAssociated: false,
    });
    expect(report.routes[0]!.triggerLoc).toMatchObject({
      file: expect.stringContaining('routes/index.tsx'),
    });
  }
});

test('explain human output is a concise table with reason, trigger and build hint', async () => {
  const root = await createProject({
    'package.json': JSON.stringify({ name: 'human-fixture', private: true, type: 'module' }),
    'vite.config.ts': `import { openElement } from '@openelement/router/vite';\nexport default { plugins: [...openElement()] };\n`,
    'app/components/counter-card.tsx': liveCounterCard,
    'app/components/counter-card.css': '.counter { color: rgb(1, 2, 3); }',
  });
  const run = await runCli(['explain', 'app/components/counter-card.tsx'], root);
  expect(run.code, run.stderr).toBe(0);
  expect(run.stdout).toContain('OpenElement explain');
  expect(run.stdout).toContain('LIVENESS');
  expect(run.stdout).toContain('counter-card');
  expect(run.stdout).toContain('live');
  expect(run.stdout).toContain("calls reactive primitive 'signal()'");
  expect(run.stdout).toContain('./counter-card.css');
  expect(run.stdout).toContain('oe build');
  expect(run.stdout).toContain('Summary:');
});

test('explain resolves custom dirs from the canonical Vite config options', async () => {
  const root = await createProject({
    'package.json': JSON.stringify({ name: 'custom-dirs', private: true, type: 'module' }),
    'vite.config.ts': `import { openElement } from '@openelement/router/vite';
export default {
  plugins: [
    ...openElement({ dirs: { routes: 'src/pages', components: 'src/ui' } }),
  ],
};
`,
    'src/ui/toggle.tsx': liveCounterCard,
    'src/ui/counter-card.css': '.counter { color: rgb(1, 2, 3); }',
    'src/pages/index.tsx': `export default function Page() { return <main>custom dirs</main>; }\n`,
  });
  const run = await runCli(['explain', '--json'], root);
  expect(run.code, run.stderr).toBe(0);
  const report = JSON.parse(run.stdout) as {
    project: { routesDir: string; componentsDir: string };
    components: unknown[];
    routes: unknown[];
  };
  expect(report.project).toMatchObject({ routesDir: 'src/pages', componentsDir: 'src/ui' });
  expect(report.components).toHaveLength(1);
  expect(report.routes).toHaveLength(1);
});

test('explain reads closure bytes from a dist-public build ledger and island manifest', async () => {
  const root = await createProject({
    'package.json': JSON.stringify({ name: 'bytes-fixture', private: true, type: 'module' }),
    'vite.config.ts': `import { openElement } from '@openelement/router/vite';\nexport default { plugins: [...openElement()] };\n`,
    'app/components/counter-card.tsx': liveCounterCard,
    'app/components/counter-card.css': '.counter { color: rgb(1, 2, 3); }',
    'dist-public/oe-ledger.json': JSON.stringify({
      version: 1,
      pages: [],
      assets: [
        {
          path: 'client/islands/counter-card-abc123.js',
          bytes: 1000,
          gzipBytes: 400,
        },
        { path: 'client/islands/shared-xyz.js', bytes: 500, gzipBytes: 200 },
      ],
      components: [
        { file: 'app/components/counter-card.tsx', name: 'CounterCard', tagName: 'counter-card' },
      ],
    }),
    'dist-public/client/.vite/manifest.json': JSON.stringify({
      entry: { file: 'islands/counter-card-abc123.js', imports: ['shared'] },
      shared: { file: 'islands/shared-xyz.js' },
    }),
    'dist-public/island-manifests/page-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.json':
      JSON.stringify({
        route: '/',
        islands: [{ tagName: 'counter-card', chunkUrl: '/client/islands/counter-card-abc123.js' }],
      }),
  });
  const run = await runCli(['explain', 'app/components/counter-card.tsx', '--json'], root);
  expect(run.code, run.stderr).toBe(0);
  const report = JSON.parse(run.stdout) as {
    ledger: { found: boolean; path: string | null };
    components: Array<{ bytes: Record<string, unknown> | null; bytesHint: string | null }>;
    hints: string[];
  };
  expect(report.ledger).toMatchObject({ found: true, path: 'dist-public/oe-ledger.json' });
  const [component] = report.components;
  expect(component!.bytes).not.toBeNull();
  expect(component!.bytes).toMatchObject({
    raw: 1500,
    gzip: 600,
    bytes: 1500,
    gzipBytes: 600,
  });
  expect(component!.bytes!.files).toEqual([
    'client/islands/counter-card-abc123.js',
    'client/islands/shared-xyz.js',
  ]);
  expect(component!.bytesHint).toBeNull();
  expect(report.hints.filter((hint) => hint.includes('oe build'))).toEqual([]);
});

test('error-to-fix agent loop: SSR DOM global and unprovable spread diagnostics repair cleanly', async () => {
  const root = await createProject({
    'package.json': JSON.stringify({ name: 'agent-loop', private: true, type: 'module' }),
    'vite.config.ts': `import { openElement } from '@openelement/router/vite';\nexport default { plugins: [...openElement()] };\n`,
    'app/components/bad-width.tsx': `import { signal } from '@openelement/element';
export default function BadWidth() {
  const width = signal(window.innerWidth);
  return <span>{width.value}</span>;
}
`,
    'app/components/bad-spread.tsx': `export default function BadSpread() {
  const hidden = getProps();
  return <div {...hidden}>x</div>;
}
declare function getProps(): Record<string, unknown>;
`,
  });

  const domRun = await runCli(['explain', 'app/components/bad-width.tsx', '--json'], root);
  expect(domRun.code).toBe(1);
  const domReport = JSON.parse(domRun.stdout) as {
    ok: boolean;
    diagnostics: unknown[];
    components: Array<{ diagnostics: unknown[] }>;
  };
  expect(domReport.ok).toBe(false);
  const domDiagnostic = (domReport.components[0]!.diagnostics[0] ?? domReport.diagnostics[0]) as {
    code: string;
    loc: { file: string; line: number; column: number };
    reason: string;
    fix: string;
  };
  assertDiagnosticEnvelope(domDiagnostic);
  expect(domDiagnostic.code).toBe('OEC9043');
  expect(domDiagnostic.loc.file).toContain('bad-width.tsx');
  expect(domDiagnostic.loc.line).toBe(3);
  expect(domDiagnostic.loc.column).toBeGreaterThan(0);
  expect(domDiagnostic.reason).toContain("browser/DOM global 'window'");
  expect(domDiagnostic.fix).toContain('onConnect()');

  const spreadRun = await runCli(['explain', 'app/components/bad-spread.tsx', '--json'], root);
  expect(spreadRun.code).toBe(1);
  const spreadReport = JSON.parse(spreadRun.stdout) as {
    ok: boolean;
    diagnostics: unknown[];
    components: Array<{ diagnostics: unknown[] }>;
  };
  expect(spreadReport.ok).toBe(false);
  const spreadDiagnostic = (spreadReport.components[0]!.diagnostics[0] ??
    spreadReport.diagnostics[0]) as {
    code: string;
    loc: { file: string; line: number; column: number };
    reason: string;
    fix: string;
  };
  assertDiagnosticEnvelope(spreadDiagnostic);
  expect(spreadDiagnostic.code).toBe('OEC9050');
  expect(spreadDiagnostic.loc.file).toContain('bad-spread.tsx');
  expect(spreadDiagnostic.loc.line).toBe(3);
  expect(spreadDiagnostic.reason).toContain('unknown key set');
  expect(spreadDiagnostic.fix).toContain('attribute');

  await writeFile(
    join(root, 'app/components/bad-width.tsx'),
    `import { onConnect, signal } from '@openelement/element';
export default function GoodWidth() {
  const width = signal(0);
  onConnect(() => {
    width.value = window.innerWidth;
  });
  return <span>{width.value}</span>;
}
`,
  );
  await writeFile(
    join(root, 'app/components/bad-spread.tsx'),
    `export default function FixedSpread({ label }: { label: string }) {
  return <button type="button">{label}</button>;
}
`,
  );

  for (const file of ['app/components/bad-width.tsx', 'app/components/bad-spread.tsx']) {
    const fixed = await runCli(['explain', file, '--json'], root);
    expect(fixed.code, fixed.stderr).toBe(0);
    const report = JSON.parse(fixed.stdout) as {
      ok: boolean;
      diagnostics: unknown[];
      warnings: unknown[];
      components: Array<{ liveness: string }>;
    };
    expect(report.ok).toBe(true);
    expect(report.diagnostics).toEqual([]);
    expect(report.warnings).toEqual([]);
    expect(report.components[0]!.liveness).toMatch(/^(live|static)$/);
  }
});

test('explain --json fails closed for missing targets and never touches stdin', async () => {
  const root = await createProject({
    'package.json': JSON.stringify({ name: 'tty-fixture', private: true, type: 'module' }),
    'vite.config.ts': `import { openElement } from '@openelement/router/vite';\nexport default { plugins: [...openElement()] };\n`,
    'app/components/counter-card.tsx': liveCounterCard,
    'app/components/counter-card.css': '.counter { color: rgb(1, 2, 3); }',
    'app/routes/index.tsx': `export default function HomePage() { return <main>home</main>; }\n`,
  });
  const missing = await runCli(['explain', 'app/components/missing.tsx', '--json'], root);
  expect(missing.code).toBe(1);
  const report = JSON.parse(missing.stdout) as {
    ok: boolean;
    diagnostics: Array<{ code: string; severity: string; fix: string }>;
  };
  expect(report.ok).toBe(false);
  expect(report.diagnostics[0]).toMatchObject({
    code: 'OE_EXPLAIN_TARGET_NOT_FOUND',
    severity: 'error',
  });
  expect(report.diagnostics[0]!.fix.length).toBeGreaterThan(0);

  // Non-TTY stdin stays open here: the command must still answer and exit.
  const nonTty = await Promise.race([
    runCli(['explain', '--json'], root, { keepStdinOpen: true }),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('oe explain hung waiting for stdin')), 15_000),
    ),
  ]);
  expect(nonTty.code, nonTty.stderr).toBe(0);
  expect(JSON.parse(nonTty.stdout)).toHaveProperty('schemaVersion', 'openelement.explain/1');
});
