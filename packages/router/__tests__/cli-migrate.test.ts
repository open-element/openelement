/**
 * B4-04 — `oe migrate beta4` codemod contract: golden fixture migration,
 * `--dry-run` unified diff, the `openelement.migrate/1` JSON schema,
 * idempotency, TODO preservation and AST-scope globalThis stripping.
 */
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, test } from 'vitest';
import { analyzeModuleLiveness } from '@openelement/compiler';
import { analyzeComponentJsxCallSites } from '@openelement/compiler';
import { buildApp } from '../src/vite/index.ts';
import { resetBuildExitRecords } from '../src/vite/internal/build-diagnostics.ts';
import { scanIslandMeta, scanIslands } from '../src/vite/internal/ssg/island-scanner.ts';
import { migrateProject } from '../src/cli/migrate.ts';

const REPO_ROOT = join(import.meta.dirname!, '../../..');
const CLI_BIN = join(REPO_ROOT, 'packages/router/src/cli/cli.ts');
const FIXTURES = join(import.meta.dirname!, 'fixtures/beta3-starter-migrate');
const cleanup: string[] = [];

afterEach(async () => {
  resetBuildExitRecords();
  for (const dir of cleanup.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function runCli(
  args: readonly string[],
  cwd: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const child = spawn(process.execPath, [CLI_BIN, ...args], { cwd });
  child.stdin?.end();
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

async function createProject(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'oe-migrate-'));
  cleanup.push(dir);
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

async function createStarterProject(): Promise<string> {
  const dir = await createProject({
    'package.json': JSON.stringify({ name: 'beta3-starter', private: true, type: 'module' }),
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
  await cp(join(FIXTURES, 'beta3/app'), join(dir, 'app'), { recursive: true });
  return dir;
}

test('migrates the Beta 3 starter fixture to golden files, dry-runs, reports JSON and is idempotent', async () => {
  const root = await createStarterProject();
  const beforeCounter = await readFile(join(root, 'app/components/my-counter.tsx'), 'utf8');

  const dry = await runCli(['migrate', 'beta4', '--dry-run', 'app'], root);
  expect(dry.code, dry.stderr).toBe(0);
  expect(dry.stderr).toBe('');
  expect(dry.stdout).toContain('--- a/app/components/my-counter.tsx');
  expect(dry.stdout).toContain('+++ b/app/components/my-counter.tsx');
  expect(dry.stdout).toContain('-export const openElement = {');
  expect(dry.stdout).toContain("+import './my-counter.css';");
  expect(dry.stdout).toContain('+    <template shadowrootmode="open">');
  expect(await readFile(join(root, 'app/components/my-counter.tsx'), 'utf8')).toBe(beforeCounter);

  const jsonDry = await runCli(['migrate', 'beta4', '--dry-run', '--json', 'app'], root);
  expect(jsonDry.code, jsonDry.stderr).toBe(0);
  const report = JSON.parse(jsonDry.stdout) as {
    schemaVersion: string;
    files: Array<{
      file: string;
      changes: Array<{ kind: string; message: string }>;
      todos: unknown[];
    }>;
  };
  expect(report.schemaVersion).toBe('openelement.migrate/1');
  expect(report.files.map((entry) => entry.file)).toEqual([
    'app/components/live-timer.tsx',
    'app/components/my-counter.tsx',
    'app/routes/index.tsx',
  ]);
  const counterReport = report.files.find((entry) => entry.file.endsWith('my-counter.tsx'))!;
  expect(counterReport.changes.map((change) => change.kind)).toEqual(
    expect.arrayContaining(['remove-sidecar', 'add-style-import', 'wrap-dsd-root']),
  );
  const routeReport = report.files.find((entry) => entry.file.endsWith('index.tsx'))!;
  expect(routeReport.changes.map((change) => change.kind)).toEqual(
    expect.arrayContaining(['add-jsx-import', 'rewrite-tag', 'add-hydrate', 'strip-globalThis']),
  );
  expect(report.files.every((entry) => Array.isArray(entry.todos))).toBe(true);
  expect(await readFile(join(root, 'app/components/my-counter.tsx'), 'utf8')).toBe(beforeCounter);

  const applied = await runCli(['migrate', 'beta4', 'app'], root);
  expect(applied.code, applied.stderr).toBe(0);
  for (const relativePath of [
    'app/components/my-counter.tsx',
    'app/components/live-timer.tsx',
    'app/routes/index.tsx',
  ]) {
    expect(await readFile(join(root, relativePath), 'utf8'), relativePath).toBe(
      await readFile(join(FIXTURES, 'beta4', `${relativePath}.golden`), 'utf8'),
    );
  }

  const second = await runCli(['migrate', 'beta4', '--json', 'app'], root);
  expect(second.code, second.stderr).toBe(0);
  expect(JSON.parse(second.stdout)).toEqual({
    schemaVersion: 'openelement.migrate/1',
    files: [],
  });

  // The migrated app compiles with zero OEC9051/OEC9058 deprecation warnings.
  const migratedComponents = ['app/components/my-counter.tsx', 'app/components/live-timer.tsx'];
  for (const relativePath of migratedComponents) {
    const source = await readFile(join(root, relativePath), 'utf8');
    const liveness = analyzeModuleLiveness(source, join(root, relativePath));
    expect(
      liveness.warnings.filter((warning) => warning.code === 'OEC9051'),
      relativePath,
    ).toEqual([]);
  }
  const routeSource = await readFile(join(root, 'app/routes/index.tsx'), 'utf8');
  const routeCalls = analyzeComponentJsxCallSites(routeSource, join(root, 'app/routes/index.tsx'), {
    knownIslandTags: new Set(['my-counter', 'live-timer']),
    warnLegacyTags: true,
  });
  expect(routeCalls.warnings.filter((warning) => warning.code === 'OEC9058')).toEqual([]);
  const islands = await scanIslands(join(root, 'app/components'));
  const meta = await scanIslandMeta(join(root, 'app/components'), islands, root);
  for (const island of Object.values(meta)) {
    expect(island.deprecationWarnings ?? []).toEqual([]);
  }

  await buildApp({ root, logLevel: 'silent' });
  const html = await readFile(join(root, 'dist-public/index.html'), 'utf8');
  expect(html).toContain('<my-counter');
  expect(html).toContain('<live-timer');
  expect(html).toContain('<template shadowrootmode="open">');
}, 120_000);

test('emits a TODO comment and report entry when a non-default hydrate has no rewritten call site', async () => {
  const root = await createProject({
    'package.json': JSON.stringify({ name: 'todo-fixture', private: true, type: 'module' }),
    'app/components/only.tsx': `import { signal } from '@openelement/element';
export const openElement = { hydrate: 'visible', root: 'light' };
export default function Only() {
  const count = signal(0);
  return <button type="button" onClick={() => count.value++}>{count.value}</button>;
}
`,
  });
  const result = migrateProject({ root, paths: ['app/components/only.tsx'] });
  const file = result.report.files.find((entry) => entry.file.endsWith('only.tsx'))!;
  expect(file.todos).toEqual([
    expect.objectContaining({
      code: 'OE_MIGRATE_HYDRATE_CALLSITE',
      reason: expect.stringContaining('hydrate "visible"'),
      fix: expect.stringContaining('hydrate="visible"'),
    }),
  ]);
  const migrated = await readFile(join(root, 'app/components/only.tsx'), 'utf8');
  expect(migrated.startsWith('// TODO(openelement beta4):')).toBe(true);
  expect(migrated).toContain('hydrate="visible"');
  expect(migrated).not.toContain('export const openElement');
  const second = migrateProject({ root, paths: ['app/components/only.tsx'] });
  expect(second.report.files).toEqual([]);
});

test('rewrites local live component tags and leaves third-party tags untouched', async () => {
  const root = await createProject({
    'package.json': JSON.stringify({ name: 'tags-fixture', private: true, type: 'module' }),
    'app/components/my-counter.tsx': `import { signal } from '@openelement/element';
export default function MyCounter() {
  const count = signal(0);
  return <button type="button" onClick={() => count.value++}>{count.value}</button>;
}
`,
    'app/routes/index.tsx': `export default function Page() {
  return (
    <main>
      <my-counter foo="1" />
      <third-party-widget foo="1">external</third-party-widget>
    </main>
  );
}
`,
  });
  migrateProject({ root, paths: ['app'] });
  const route = await readFile(join(root, 'app/routes/index.tsx'), 'utf8');
  expect(route).toContain("import MyCounter from '../components/my-counter';");
  expect(route).toContain('<MyCounter foo={1} />');
  expect(route).toContain('<third-party-widget foo="1">external</third-party-widget>');
});

test('strips globalThis only on admitted tier globals and keeps shadowed or SSR-only accesses', async () => {
  const root = await createProject({
    'package.json': JSON.stringify({ name: 'globals-fixture', private: true, type: 'module' }),
    'app/components/globals.tsx': `import { signal } from '@openelement/element';
const Math = { max: () => 0 };
export default function Globals() {
  const count = signal(0);
  const top = globalThis.setInterval(() => {}, 1);
  const shadowed = globalThis.Math.max(1, 2);
  return (
    <button
      type="button"
      onClick={() => {
        const id = globalThis.setInterval(() => {}, 1);
        globalThis.clearInterval(id);
        globalThis.Math.max(1, 2);
        count.value++;
      }}
    >
      {top}{shadowed}{count.value}
    </button>
  );
}
`,
  });
  const result = migrateProject({ root, paths: ['app/components/globals.tsx'] });
  const source = await readFile(join(root, 'app/components/globals.tsx'), 'utf8');
  // Tier 2 at SSR setup is not admitted by B4-02a: keep the prefix.
  expect(source).toContain('const top = globalThis.setInterval');
  // A shadowing local binding keeps `globalThis.Math` intact.
  expect(source).toContain('const shadowed = globalThis.Math.max');
  expect(source).toContain('globalThis.Math.max(1, 2);');
  // Inside the client-only event handler the prefixes are redundant.
  expect(source).toContain('const id = setInterval(() => {}, 1);');
  expect(source).toContain('clearInterval(id);');
  const file = result.report.files.find((entry) => entry.file.endsWith('globals.tsx'))!;
  expect(file.changes.filter((change) => change.kind === 'strip-globalThis')).toHaveLength(2);
});

test('migrate skips symlinked files/dirs and fails closed on paths escaping the project root', async () => {
  const root = await createProject({
    'package.json': JSON.stringify({ name: 'symlink-fixture', private: true, type: 'module' }),
    'app/components/inside.tsx': `export const openElement = { hydrate: 'load', root: 'light' };
export default function Inside() {
  return <div>inside</div>;
}
`,
  });
  const outside = await mkdtemp(join(await realpath(tmpdir()), 'oe-migrate-outside-'));
  cleanup.push(outside);
  const externalSource = `export const openElement = { hydrate: 'load', root: 'light' };
export default function External() {
  return <div>external</div>;
}
`;
  await writeFile(join(outside, 'external.tsx'), externalSource, 'utf8');
  await symlink(join(outside, 'external.tsx'), join(root, 'app/components/external-link.tsx'));
  await symlink(outside, join(root, 'app/linked-outside'), 'dir');
  await symlink(join(root, 'app/components'), join(root, 'app/components/loop'), 'dir');
  await symlink(join(root, 'app/components/inside.tsx'), join(root, 'inside-link.tsx'));

  const result = migrateProject({ root, paths: ['app'] });
  expect(result.report.files.some((entry) => entry.file.includes('external-link'))).toBe(false);
  expect(result.report.files.some((entry) => entry.file.includes('linked-outside'))).toBe(false);
  expect(await readFile(join(outside, 'external.tsx'), 'utf8')).toBe(externalSource);
  expect(result.report.files.some((entry) => entry.file.endsWith('inside.tsx'))).toBe(true);

  // A requested symlink inside the root is skipped outright (never followed).
  const directInsideLink = migrateProject({ root, paths: ['inside-link.tsx'] });
  expect(directInsideLink.report.files).toEqual([]);

  // A requested path whose realpath escapes the root is refused before any file is touched.
  const escaping = relative(root, join(outside, 'external.tsx'));
  expect(() => migrateProject({ root, paths: [escaping] })).toThrow(/escapes project root/);
  expect(() => migrateProject({ root, paths: [outside] })).toThrow(/escapes project root/);
  expect(() => migrateProject({ root, paths: ['app/components/external-link.tsx'] })).toThrow(
    /escapes project root/,
  );
  expect(await readFile(join(outside, 'external.tsx'), 'utf8')).toBe(externalSource);
});
