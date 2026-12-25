import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { expect, test } from 'vitest';
import {
  assertCleanError,
  packageDir,
  runCreateExpectingFailure,
  runCreateOk,
} from './cli-fixture.ts';
import {
  buildTemplates,
  DEFAULT_HTTP_MODE,
  HTTP_MODES,
  HTTP_SERVER_FILES,
  HTTP_TEMPLATE_FILES,
  resolveVersions,
  type HttpMode,
} from '../src/template-builder.ts';

const repoRoot = join(packageDir, '..', '..');
const routerDir = join(repoRoot, 'packages', 'router');
const executable = join(packageDir, 'src', 'cli.ts');
const repoOxfmtBin = join(repoRoot, 'node_modules', '.bin', 'oxfmt');
const repoOxlintBin = join(repoRoot, 'node_modules', '.bin', 'oxlint');
const tscBin = join(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc');
const oxToolsAvailable = existsSync(repoOxfmtBin) && existsSync(repoOxlintBin);
const buildSmokeAvailable =
  process.platform !== 'win32' &&
  existsSync(tscBin) &&
  existsSync(join(repoRoot, 'node_modules', 'vite')) &&
  existsSync(join(routerDir, 'node_modules', 'hono')) &&
  existsSync(join(packageDir, 'node_modules', '@types', 'node'));

const EXPECTED_HTTP_FILES = [
  ...HTTP_TEMPLATE_FILES.map(([, target]) => target),
  HTTP_SERVER_FILES[DEFAULT_HTTP_MODE][1],
].sort();

interface TemplateManifest {
  name: string;
  private: boolean;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  scripts: Record<string, string>;
  engines: Record<string, string>;
}

interface TemplateTsconfig {
  compilerOptions: {
    types: string[];
    strict: boolean;
    allowImportingTsExtensions: boolean;
  };
  include: string[];
}

interface PackageManifest {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
}

function json<T>(text: string): T {
  return JSON.parse(text) as T;
}

function readScaffold(dir: string, files: readonly string[]): Record<string, string> {
  return Object.fromEntries(files.map((path) => [path, readFileSync(join(dir, path), 'utf8')]));
}

test('one HTTP template: the file map is shared and only server.ts changes by mode', async () => {
  const versions = resolveVersions();
  const routerManifest = json<PackageManifest>(
    readFileSync(join(routerDir, 'package.json'), 'utf8'),
  );
  const compilerManifest = json<PackageManifest>(
    readFileSync(join(repoRoot, 'packages', 'compiler', 'package.json'), 'utf8'),
  );
  const repoManifest = json<PackageManifest>(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
  const byMode = await Promise.all(
    HTTP_MODES.map((mode) => buildTemplates(versions, 'sample-app', 'http', mode)),
  );
  const defaultTemplates = await buildTemplates(versions, 'sample-app', 'http');
  expect(defaultTemplates).toEqual(byMode[0]);

  const shared = Object.fromEntries(
    Object.entries(byMode[0]!).filter(([path]) => path !== 'server.ts'),
  );
  for (const [index, mode] of HTTP_MODES.entries()) {
    const files = byMode[index]!;
    expect(Object.keys(files), `file map for ${mode}`).toEqual(EXPECTED_HTTP_FILES);
    // Deterministic path order is shared with the showcase builder.
    expect(Object.keys(files)).toEqual(Object.keys(files).toSorted());
    expect(files['server.ts']).toBeTypeOf('string');
    expect(
      Object.fromEntries(Object.entries(files).filter(([path]) => path !== 'server.ts')),
      `${mode} may only differ in server.ts`,
    ).toEqual(shared);

    // The page, renderer and JSON route are one shared implementation; only
    // the server entry selects Hono / thin WinterCG / plain fetch.
    expect(files['page.ts']).toContain('createPageHandler(page');
    expect(files['page.ts']).toContain('definePage(HomePage');
    expect(files['page.ts']).not.toContain('toHonoHandler');
    expect(files['page.ts']).toContain('export const pageHandler');
    expect(files['render.ts']).toContain('renderDocument');
    expect(files['vite.config.ts']).toContain('httpApp({');
    expect(files['vite.config.ts']).toContain('server: "server.ts"');
    expect(files['vite.config.ts']).toContain('prerender: ["/"]');
    expect(files['public/app.css']).toContain('--brand');
    expect(files['tests/render.test.ts']).toContain('renderDocument');
    expect(files['tests/render.test.ts']).toContain('escapeHtml');
    expect(files['README.md']).toContain('one shared template');
    expect(files['README.md']).toContain('swaps only `server.ts`');
    for (const expected of ['wintercg', 'hono', 'fetch', '--template http', '--http=<mode>']) {
      expect(files['README.md'], expected).toContain(expected);
    }
    expect(files['AGENTS.md']).toContain('explicit HTTP application');

    const manifest = json<TemplateManifest>(files['package.json']!);
    expect(manifest.name).toEqual('sample-app');
    expect(manifest.private).toEqual(true);
    expect(Object.keys(manifest.dependencies).sort()).toEqual(['@openelement/router', 'hono']);
    expect(manifest.dependencies['@openelement/router']).toEqual(`>=${versions.router}`);
    expect(manifest.dependencies.hono).toEqual(routerManifest.dependencies.hono);
    expect(Object.keys(manifest.devDependencies).sort()).toEqual([
      '@types/node',
      'oxfmt',
      'oxlint',
      'typescript',
      'vite',
    ]);
    expect(manifest.devDependencies.vite).toEqual(routerManifest.dependencies.vite);
    expect(manifest.devDependencies.typescript).toEqual(compilerManifest.dependencies.typescript);
    expect(manifest.devDependencies.oxfmt).toEqual(repoManifest.devDependencies.oxfmt);
    expect(manifest.devDependencies.oxlint).toEqual(repoManifest.devDependencies.oxlint);
    expect(manifest.devDependencies['@types/node']).toEqual(
      repoManifest.devDependencies['@types/node'],
    );
    expect(manifest.devDependencies).not.toHaveProperty('@openelement/compiler');
    expect(manifest.devDependencies).not.toHaveProperty('@openelement/element');
    expect(Object.keys(manifest.scripts).sort()).toEqual([
      'build',
      'dev',
      'fmt',
      'lint',
      'start',
      'test',
      'typecheck',
    ]);
    expect(manifest.scripts.dev).toEqual('oe dev');
    expect(manifest.scripts.test).toEqual('node --test');
    expect(manifest.engines).toEqual({ node: '>=24.2' });

    const tsconfig = json<TemplateTsconfig>(files['tsconfig.json']!);
    expect(tsconfig.compilerOptions.types).toEqual(['node']);
    expect(tsconfig.compilerOptions.strict).toEqual(true);
    expect(tsconfig.compilerOptions.allowImportingTsExtensions).toEqual(true);
    expect(tsconfig.include).toEqual([
      'page.ts',
      'render.ts',
      'server.ts',
      'tests',
      'vite.config.ts',
    ]);
  }

  const serverByMode = Object.fromEntries(
    HTTP_MODES.map((mode, index) => [mode, byMode[index]!['server.ts']!]),
  ) as Record<HttpMode, string>;
  expect(serverByMode.wintercg).toContain('import { Hono } from "hono"');
  expect(serverByMode.wintercg).toContain(
    'import { toFetchHandler, toHonoHandler } from "@openelement/router/hono"',
  );
  expect(serverByMode.wintercg).toContain('toHonoHandler(pageHandler)');
  expect(serverByMode.wintercg).toContain('export default toFetchHandler(app);');

  expect(serverByMode.hono).toContain('new Hono()');
  expect(serverByMode.hono).toContain('toHonoHandler(pageHandler)');
  expect(serverByMode.hono).toContain('export default app;');
  expect(serverByMode.hono).not.toContain('toFetchHandler');

  expect(serverByMode.fetch).toContain('createRouteMiddleware');
  expect(serverByMode.fetch).toContain('pageHandler');
  expect(serverByMode.fetch).toContain('export default async function fetchHandler');
  expect(serverByMode.fetch).not.toMatch(/from ["']hono["']/);
  expect(serverByMode.fetch).not.toContain('toFetchHandler');
  expect(serverByMode.fetch).not.toContain('new Hono');

  // The three server payloads are the template's only mode-dependent files.
  for (const mode of HTTP_MODES) {
    const [payload, target] = HTTP_SERVER_FILES[mode];
    expect(target).toEqual('server.ts');
    expect(existsSync(join(packageDir, 'templates', payload))).toBeTruthy();
  }
});

test('HTTP template rejects an unknown mode and never combines --http with another template', async () => {
  const versions = resolveVersions();
  await expect(buildTemplates(versions, 'sample-app', 'http', 'deno' as HttpMode)).rejects.toThrow(
    'Unknown HTTP mode "deno"',
  );
  await expect(buildTemplates(versions, 'sample-app', 'showcase', 'hono')).rejects.toThrow(
    'only available with the "http" template',
  );
});

test('HTTP TypeScript sources are pack-safe template payloads', () => {
  for (const [source, target] of [...HTTP_TEMPLATE_FILES, ...Object.values(HTTP_SERVER_FILES)]) {
    if (!/\.tsx?$/.test(target)) continue;
    expect(source.endsWith('.tmpl'), `${target} must ship as a .tmpl payload`).toBe(true);
    expect(existsSync(join(packageDir, 'templates', source)), source).toBe(true);
  }
});

test('CLI scaffolds all three HTTP server entries with --no-install and no shared drift', async () => {
  const tmpRoot = mkdtempSync(join(tmpdir(), 'open-create-http-'));
  try {
    const scaffolds: Record<string, Record<string, string>> = {};
    for (const mode of HTTP_MODES) {
      const name = `http-${mode}`;
      const stdout = await runCreateOk(
        executable,
        tmpRoot,
        name,
        '--template',
        'http',
        '--http',
        mode,
        '--no-install',
        '--no-git',
      );
      const appDir = join(tmpRoot, name);
      expect(stdout, mode).toContain(`template: http, http: ${mode}`);
      expect(stdout, mode).toContain('openElement HTTP starter ready');
      expect(stdout, mode).toContain(`HTTP entry: ${mode}`);
      expect(stdout, mode).toContain('npm install');
      expect(stdout, mode).toContain('npm run dev');
      expect(existsSync(join(appDir, '.git')), `${mode} must skip git init`).toBeFalsy();
      expect(existsSync(join(appDir, '.gitignore'))).toBeTruthy();
      expect(existsSync(join(appDir, 'server.ts'))).toBeTruthy();
      expect(existsSync(join(appDir, 'tests', 'render.test.ts'))).toBeTruthy();
      expect(
        json<TemplateManifest>(readFileSync(join(appDir, 'package.json'), 'utf8')).name,
      ).toEqual(name);

      // The shipped Node test runs without installing dependencies.
      const tested = spawnSync(process.execPath, ['--test'], {
        cwd: appDir,
        encoding: 'utf8',
        timeout: 60_000,
      });
      expect(tested.status, `${mode} node --test:\n${tested.stdout}${tested.stderr}`).toEqual(0);
      expect(tested.stdout).toContain('renderDocument serializes the page head and body');

      scaffolds[mode] = readScaffold(appDir, EXPECTED_HTTP_FILES);
    }

    const base = scaffolds[DEFAULT_HTTP_MODE]!;
    for (const mode of HTTP_MODES) {
      for (const [path, content] of Object.entries(scaffolds[mode]!)) {
        if (path === 'server.ts') continue;
        // package.json carries the scaffold's own project name, the one
        // intentional per-run difference; everything else is byte-identical.
        const normalized = content.replaceAll(`http-${mode}`, '<project-name>');
        const baseContent = base[path]!.replaceAll(`http-${DEFAULT_HTTP_MODE}`, '<project-name>');
        expect(normalized, `${mode} ${path} must match ${DEFAULT_HTTP_MODE}`).toEqual(baseContent);
      }
    }
    expect(scaffolds.wintercg!['server.ts']).toContain('export default toFetchHandler(app);');
    expect(scaffolds.hono!['server.ts']).toContain('export default app;');
    expect(scaffolds.fetch!['server.ts']).toContain('createRouteMiddleware');
    expect(scaffolds.fetch!['server.ts']).not.toMatch(/from ["']hono["']/);
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('--http implies the HTTP template, a bare --template http defaults to wintercg', async () => {
  const tmpRoot = mkdtempSync(join(tmpdir(), 'open-create-http-flags-'));
  try {
    const readServer = (name: string) => readFileSync(join(tmpRoot, name, 'server.ts'), 'utf8');

    const defaultOut = await runCreateOk(
      executable,
      tmpRoot,
      'template-http',
      '--template',
      'http',
      '--no-install',
      '--no-git',
    );
    expect(defaultOut).toContain('template: http, http: wintercg');
    expect(readServer('template-http')).toContain('export default toFetchHandler(app);');

    const impliedOut = await runCreateOk(
      executable,
      tmpRoot,
      'implied-hono',
      '--http=hono',
      '--no-install',
      '--no-git',
    );
    expect(impliedOut).toContain('template: http, http: hono');
    expect(impliedOut).not.toContain('template: showcase');
    expect(readServer('implied-hono')).toContain('export default app;');

    // Bare `--http` before the project name selects the default entry and
    // leaves the name as the positional.
    const bareOut = await runCreateOk(
      executable,
      tmpRoot,
      '--http',
      'bare-http',
      '--no-install',
      '--no-git',
    );
    expect(bareOut).toContain('template: http, http: wintercg');
    expect(readServer('bare-http')).toContain('export default toFetchHandler(app);');

    const spaceOut = await runCreateOk(
      executable,
      tmpRoot,
      'space-fetch',
      '--http',
      'fetch',
      '--no-install',
      '--no-git',
    );
    expect(spaceOut).toContain('template: http, http: fetch');
    expect(readServer('space-fetch')).toContain('createRouteMiddleware');
    expect(existsSync(join(tmpRoot, 'fetch'))).toBeFalsy();
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('--http rejects unknown modes and conflicts with another template before writing', async () => {
  const tmpRoot = mkdtempSync(join(tmpdir(), 'open-create-http-errors-'));
  try {
    const cases: Array<[string[], string]> = [
      [['--http=deno'], 'Unknown HTTP mode "deno"'],
      [['--template', 'http', '--http=deno'], 'Unknown HTTP mode "deno"'],
      [['--template', 'showcase', '--http=hono'], '--http selects a server entry'],
      [['--template', 'oros', '--http'], '--http selects a server entry'],
      [['--http=wintercg', '--template', 'oros'], '--http selects a server entry'],
      [['--template', 'nope', '--http=fetch'], 'Unknown template "nope"'],
    ];
    for (const [extra, fragment] of cases) {
      const stderr = await runCreateExpectingFailure(
        executable,
        tmpRoot,
        'rejected-app',
        ...extra,
        '--no-install',
        '--no-git',
      );
      expect(stderr, `${extra.join(' ')}: ${fragment}`).toContain(fragment);
      assertCleanError(stderr);
    }
    expect(existsSync(join(tmpRoot, 'rejected-app'))).toBeFalsy();
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('help documents the http template and its three server entries', () => {
  const result = spawnSync(process.execPath, [executable, '--help'], {
    cwd: packageDir,
    encoding: 'utf8',
  });
  expect(result.status, result.stderr).toEqual(0);
  const stdout = result.stdout;
  expect(stdout).toContain('showcase, oros, or http');
  expect(stdout).toContain('--http <mode>');
  expect(stdout).toContain('wintercg, hono, or fetch');
  expect(stdout).toContain('(default: wintercg)');
  expect(stdout).toContain('implies --template http');
  expect(stdout).toContain('bare --http');
});

test.skipIf(!oxToolsAvailable)(
  'the generated HTTP variants pass the toolchain they ship to (oxfmt --check + oxlint)',
  async () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'open-create-http-lint-'));
    try {
      for (const mode of HTTP_MODES) {
        const name = `lint-${mode}`;
        await runCreateOk(
          executable,
          tmpRoot,
          name,
          '--template',
          'http',
          '--http',
          mode,
          '--no-install',
          '--no-git',
        );
        const opts = {
          cwd: join(tmpRoot, name),
          encoding: 'utf8' as const,
          stdio: ['ignore', 'pipe', 'pipe'] as const,
          timeout: 120_000,
        };
        const fmt = spawnSync(repoOxfmtBin, ['--check', '.'], opts);
        expect(fmt.status, `${mode} oxfmt --check:\n${fmt.stdout}${fmt.stderr}`).toEqual(0);
        const lint = spawnSync(repoOxlintBin, [], opts);
        expect(lint.status, `${mode} oxlint:\n${lint.stdout}${lint.stderr}`).toEqual(0);
      }
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  },
);

test.skipIf(!buildSmokeAvailable)(
  'each generated HTTP variant typechecks and builds with workspace packages',
  async () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'open-create-http-build-'));
    try {
      for (const mode of HTTP_MODES) {
        const name = `build-${mode}`;
        await runCreateOk(
          executable,
          tmpRoot,
          name,
          '--template',
          'http',
          '--http',
          mode,
          '--no-install',
          '--no-git',
        );
        const appDir = join(tmpRoot, name);
        const nodeModules = join(appDir, 'node_modules');
        mkdirSync(join(nodeModules, '@openelement'), { recursive: true });
        mkdirSync(join(nodeModules, '@types'), { recursive: true });
        symlinkSync(routerDir, join(nodeModules, '@openelement', 'router'), 'dir');
        symlinkSync(join(routerDir, 'node_modules', 'hono'), join(nodeModules, 'hono'), 'dir');
        symlinkSync(join(repoRoot, 'node_modules', 'vite'), join(nodeModules, 'vite'), 'dir');
        symlinkSync(
          join(repoRoot, 'node_modules', 'typescript'),
          join(nodeModules, 'typescript'),
          'dir',
        );
        symlinkSync(
          join(packageDir, 'node_modules', '@types', 'node'),
          join(nodeModules, '@types', 'node'),
          'dir',
        );

        const tsc = spawnSync(process.execPath, [tscBin, '--noEmit'], {
          cwd: appDir,
          encoding: 'utf8',
          timeout: 120_000,
        });
        expect(tsc.status, `${mode} tsc --noEmit:\n${tsc.stdout}${tsc.stderr}`).toEqual(0);

        const build = spawnSync(
          process.execPath,
          [join(routerDir, 'src', 'cli', 'cli.ts'), 'build'],
          {
            cwd: appDir,
            encoding: 'utf8',
            timeout: 120_000,
          },
        );
        expect(build.status, `${mode} oe build:\n${build.stdout}${build.stderr}`).toEqual(0);
        expect(
          readFileSync(join(appDir, 'dist-public', 'index.html'), 'utf8'),
          `${mode} prerendered index.html`,
        ).toContain('Hello from an HTTP entry');
        expect(
          readFileSync(join(appDir, 'dist-public', 'app.css'), 'utf8'),
          `${mode} copied app.css`,
        ).toContain('--brand');
        expect(existsSync(join(appDir, 'dist', 'server', 'index.js')), mode).toBeTruthy();
      }
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  },
  180_000,
);
