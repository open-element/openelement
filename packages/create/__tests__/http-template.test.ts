import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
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
  HTTP_PACKAGE_FILES,
  HTTP_SERVER_FILES,
  HTTP_TEMPLATE_FILES,
  resolveVersions,
  type HttpMode,
} from '../src/template-builder.ts';

const repoRoot = join(packageDir, '..', '..');
const routerDir = join(repoRoot, 'packages', 'router');
const executable = join(packageDir, 'src', 'cli.ts');
const requireFromHere = createRequire(import.meta.url);
const requireFromRouter = createRequire(join(routerDir, 'package.json'));
function canResolve(requireFn: ReturnType<typeof createRequire>, specifier: string): boolean {
  try {
    requireFn.resolve(specifier);
    return true;
  } catch {
    return false;
  }
}
function packageDirectory(requireFn: ReturnType<typeof createRequire>, specifier: string): string {
  let current = requireFn.resolve(specifier);
  for (;;) {
    const parent = join(current, '..');
    if (existsSync(join(current, 'package.json'))) return current;
    if (parent === current) throw new Error(`Cannot locate package.json for ${specifier}`);
    current = parent;
  }
}
const repoOxfmtBin = join(repoRoot, 'node_modules', '.bin', 'oxfmt');
const repoOxlintBin = join(repoRoot, 'node_modules', '.bin', 'oxlint');
const oxToolsAvailable = existsSync(repoOxfmtBin) && existsSync(repoOxlintBin);
const missingBuildSmokeDependencies = [
  ...(canResolve(requireFromHere, 'typescript') ? [] : ['typescript']),
  ...(canResolve(requireFromHere, 'vite') ? [] : ['vite']),
  ...(canResolve(requireFromRouter, 'hono') ? [] : ['hono']),
  ...(canResolve(requireFromHere, '@types/node/package.json') ? [] : ['@types/node']),
];
if (process.env.CI && missingBuildSmokeDependencies.length > 0) {
  throw new Error(
    `http-template build smoke dependencies are unavailable in CI: ${missingBuildSmokeDependencies.join(', ')}`,
  );
}
const buildSmokeAvailable =
  process.platform !== 'win32' && missingBuildSmokeDependencies.length === 0;
const tscBin = canResolve(requireFromHere, 'typescript')
  ? join(packageDirectory(requireFromHere, 'typescript'), 'bin', 'tsc')
  : join(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc');

const EXPECTED_HTTP_FILES = [
  ...HTTP_TEMPLATE_FILES.map(([, target]) => target),
  HTTP_PACKAGE_FILES[DEFAULT_HTTP_MODE][1],
  HTTP_SERVER_FILES[DEFAULT_HTTP_MODE][1],
].sort();

/** The only files whose contents depend on `--http`. */
const MODE_SPECIFIC_HTTP_FILES = new Set(['server.ts', 'package.json']);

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

interface BuiltRouteResult {
  status: number;
  body: string;
}

/**
 * Import a generated `dist/server/index.js` in a child process and exercise the
 * default export as `httpApp` does: a plain handler or an app exposing `.fetch`.
 */
function probeBuiltServer(appDir: string): Record<'root' | 'api' | 'missing', BuiltRouteResult> {
  const script = [
    'const { pathToFileURL } = await import("node:url");',
    'const app = (await import(pathToFileURL(process.env.OE_PROBE_APP + "/dist/server/index.js").href)).default;',
    'const call = (request) => typeof app === "function" ? app(request) : app.fetch(request);',
    'const result = {};',
    'for (const [name, path] of [["root", "/"], ["api", "/api/hello"], ["missing", "/missing"]]) {',
    '  const response = await call(new Request("http://localhost" + path));',
    '  result[name] = { status: response.status, body: await response.text() };',
    '}',
    'process.stdout.write(JSON.stringify(result));',
  ].join('\n');
  const probed = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8',
    env: { ...process.env, OE_PROBE_APP: appDir },
    timeout: 60_000,
  });
  expect(probed.status, `route probe:\n${probed.stdout}${probed.stderr}`).toEqual(0);
  return json(probed.stdout);
}

test('one HTTP template: shared files plus server.ts and package.json selected by mode', async () => {
  const versions = resolveVersions();
  const routerManifest = json<PackageManifest>(
    readFileSync(join(routerDir, 'package.json'), 'utf8'),
  );
  const repoManifest = json<PackageManifest>(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
  const byMode = await Promise.all(
    HTTP_MODES.map((mode) => buildTemplates(versions, 'sample-app', 'http', mode)),
  );
  const defaultTemplates = await buildTemplates(versions, 'sample-app', 'http');
  expect(defaultTemplates).toEqual(byMode[0]);

  const shared = Object.fromEntries(
    Object.entries(byMode[0]!).filter(([path]) => !MODE_SPECIFIC_HTTP_FILES.has(path)),
  );
  for (const [index, mode] of HTTP_MODES.entries()) {
    const files = byMode[index]!;
    expect(Object.keys(files), `file map for ${mode}`).toEqual(EXPECTED_HTTP_FILES);
    // Deterministic path order is shared with the showcase builder.
    expect(Object.keys(files)).toEqual(Object.keys(files).toSorted());
    expect(files['server.ts']).toBeTypeOf('string');
    expect(
      Object.fromEntries(
        Object.entries(files).filter(([path]) => !MODE_SPECIFIC_HTTP_FILES.has(path)),
      ),
      `${mode} may only differ in server.ts and package.json`,
    ).toEqual(shared);

    // The page, renderer and JSON route are one shared implementation; only
    // the server entry and opt-in manifest select Hono or framework-neutral.
    expect(files['page.ts']).toContain('@openelement/router/http');
    expect(files['page.ts']).toContain('new Response(');
    expect(files['page.ts']).not.toContain('toHonoHandler');
    expect(files['page.ts']).toContain('export const pageHandler');
    expect(files['render.ts']).toContain('renderDocument');
    expect(files['render.ts']).toContain('<meta name="color-scheme" content="light dark" />');
    // The explicit HTTP starter must stay compiler-free: its Vite facade comes
    // from the dedicated ./vite/http subpath, not the compiler-carrying ./vite.
    expect(files['vite.config.ts']).toContain(
      'import { httpApp } from "@openelement/router/vite/http";',
    );
    expect(files['vite.config.ts']).not.toContain('from "@openelement/router/vite"');
    expect(files['vite.config.ts']).toContain('httpApp({');
    expect(files['vite.config.ts']).toContain('server: "server.ts"');
    expect(files['vite.config.ts']).toContain('prerender: ["/"]');
    expect(files['public/app.css']).toContain('--brand');
    expect(files['public/app.css']).toContain(':focus-visible');
    expect(files['public/app.css']).toContain('outline: 2px solid var(--brand)');
    expect(files['public/app.css']).toContain('overflow-wrap: anywhere');
    expect(files['public/app.css']).toContain('margin-inline: auto');
    expect(files['public/app.css']).toContain('padding-block: 4rem');
    expect(files['public/app.css']).toContain('padding-inline: 1.5rem');
    expect(files['tests/render.test.ts']).toContain('renderDocument');
    expect(files['tests/render.test.ts']).toContain('escapeHtml');
    for (const expected of ['wintercg', 'hono', 'fetch', '--template http', '--http=<mode>']) {
      expect(files['README.md'], expected).toContain(expected);
    }
    expect(files['AGENTS.md']).toContain('explicit HTTP application');
    expect(files['AGENTS.md']).toContain('framework-neutral');
    expect(files['README.md']).not.toContain('around a Hono app');
    expect(files['README.md']).not.toContain('toHonoHandler(createPageHandler');
    expect(files['AGENTS.md']).not.toContain('`wintercg` and `hono` entries import Hono');

    const manifest = json<TemplateManifest>(files['package.json']!);
    expect(manifest.name).toEqual('sample-app');
    expect(manifest.private).toEqual(true);
    expect(Object.keys(manifest.dependencies).sort(), `${mode} dependencies`).toEqual(
      mode === 'hono' ? ['@openelement/router', 'hono'] : ['@openelement/router'],
    );
    expect(manifest.dependencies['@openelement/router']).toEqual(`>=${versions.router}`);
    if (mode === 'hono') {
      expect(manifest.dependencies.hono).toEqual(routerManifest.dependencies.hono);
    } else {
      expect(manifest.dependencies, `${mode} must not install Hono`).not.toHaveProperty('hono');
    }
    expect(Object.keys(manifest.devDependencies).sort()).toEqual([
      '@types/node',
      'oxfmt',
      'oxlint',
      'typescript',
      'vite',
    ]);
    expect(manifest.devDependencies.vite).toEqual(routerManifest.devDependencies.vite);
    expect(manifest.devDependencies.typescript).toEqual(repoManifest.devDependencies.typescript);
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
    expect(manifest.scripts.test).toEqual('node --experimental-strip-types --test');
    expect(manifest.engines).toEqual({ node: '>=22.12' });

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

  // The default and fetch entries are framework-neutral: they use the public
  // `@openelement/router/http` middleware and never import or construct Hono.
  for (const mode of ['wintercg', 'fetch'] as const) {
    const server = serverByMode[mode];
    expect(server, mode).toContain('@openelement/router/http');
    expect(server, mode).toContain('createRouteMiddleware');
    expect(server, mode).toContain('pageHandler');
    expect(server, mode).toContain('/api/hello');
    expect(server, mode).toContain('Not found');
    expect(server, mode).not.toMatch(/from ["']hono["']/);
    expect(server, mode).not.toContain('new Hono');
    expect(server, mode).not.toContain('toFetchHandler');
    expect(server, mode).not.toContain('router/hono');
  }

  // The default `wintercg` entry stays the lean Request/Response boundary;
  // `fetch` adds the three-argument host signature and a middleware chain, so
  // the two framework-free modes keep distinct roles.
  expect(serverByMode.wintercg).toContain('export default function fetchHandler');
  expect(serverByMode.wintercg).toContain('{ GET: pageHandler }');
  expect(serverByMode.wintercg).not.toContain('publicCache');
  expect(serverByMode.wintercg).not.toContain('async function fetchHandler');
  expect(serverByMode.fetch).toContain('export default async function fetchHandler');
  expect(serverByMode.fetch).toContain('publicCache');
  expect(serverByMode.wintercg).not.toEqual(serverByMode.fetch);

  // Only the explicit `hono` entry imports Hono and exports the app directly.
  expect(serverByMode.hono).toContain('import { Hono } from "hono"');
  expect(serverByMode.hono).toContain('new Hono()');
  expect(serverByMode.hono).toContain('export default app;');
  expect(serverByMode.hono).not.toContain('router/hono');

  // The server entry and manifest payloads are the mode-dependent files; the
  // default and fetch modes share one framework-neutral manifest.
  for (const mode of HTTP_MODES) {
    const [payload, target] = HTTP_SERVER_FILES[mode];
    expect(target).toEqual('server.ts');
    expect(existsSync(join(packageDir, 'templates', payload))).toBeTruthy();
    const [packagePayload, packageTarget] = HTTP_PACKAGE_FILES[mode];
    expect(packageTarget).toEqual('package.json');
    expect(existsSync(join(packageDir, 'templates', packagePayload))).toBeTruthy();
  }
  expect(HTTP_PACKAGE_FILES.wintercg[0]).toEqual(HTTP_PACKAGE_FILES.fetch[0]);
  expect(HTTP_PACKAGE_FILES.hono[0]).not.toEqual(HTTP_PACKAGE_FILES.wintercg[0]);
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
      const manifest = json<TemplateManifest>(readFileSync(join(appDir, 'package.json'), 'utf8'));
      expect(manifest.name).toEqual(name);
      if (mode === 'hono') {
        expect(Object.keys(manifest.dependencies).sort()).toEqual(['@openelement/router', 'hono']);
      } else {
        expect(Object.keys(manifest.dependencies), `${mode} must not install Hono`).toEqual([
          '@openelement/router',
        ]);
      }

      // The shipped Node test runs without installing dependencies.
      const tested = spawnSync(process.execPath, ['--experimental-strip-types', '--test'], {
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
        if (MODE_SPECIFIC_HTTP_FILES.has(path)) continue;
        // Everything outside server.ts and package.json is byte-identical.
        const normalized = content.replaceAll(`http-${mode}`, '<project-name>');
        const baseContent = base[path]!.replaceAll(`http-${DEFAULT_HTTP_MODE}`, '<project-name>');
        expect(normalized, `${mode} ${path} must match ${DEFAULT_HTTP_MODE}`).toEqual(baseContent);
      }
    }

    // package.json carries the scaffold's own project name plus the one
    // intentional dependency difference: only `hono` declares Hono.
    const baseManifest = json<TemplateManifest>(base['package.json']!);
    for (const mode of HTTP_MODES) {
      const manifest = json<TemplateManifest>(scaffolds[mode]!['package.json']!);
      expect(manifest.devDependencies, `${mode} devDependencies`).toEqual(
        baseManifest.devDependencies,
      );
      expect(manifest.scripts, `${mode} scripts`).toEqual(baseManifest.scripts);
      expect(manifest.engines, `${mode} engines`).toEqual(baseManifest.engines);
      expect(manifest.dependencies['@openelement/router']).toEqual(
        baseManifest.dependencies['@openelement/router'],
      );
      if (mode === 'hono') {
        expect(manifest.dependencies.hono).toBeTypeOf('string');
      } else {
        expect(manifest.dependencies).not.toHaveProperty('hono');
      }
    }

    expect(scaffolds.wintercg!['server.ts']).toContain('createRouteMiddleware');
    expect(scaffolds.wintercg!['server.ts']).toContain('export default function fetchHandler');
    expect(scaffolds.wintercg!['server.ts']).not.toMatch(/from ["']hono["']/);
    expect(scaffolds.hono!['server.ts']).toContain('export default app;');
    expect(scaffolds.hono!['server.ts']).toContain('import { Hono } from "hono"');
    expect(scaffolds.fetch!['server.ts']).toContain('createRouteMiddleware');
    expect(scaffolds.fetch!['server.ts']).toContain('publicCache');
    expect(scaffolds.fetch!['server.ts']).not.toMatch(/from ["']hono["']/);
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('--http implies the HTTP template, a bare --template http defaults to wintercg', async () => {
  const tmpRoot = mkdtempSync(join(tmpdir(), 'open-create-http-flags-'));
  try {
    const readServer = (name: string) => readFileSync(join(tmpRoot, name, 'server.ts'), 'utf8');
    const readManifest = (name: string) =>
      json<TemplateManifest>(readFileSync(join(tmpRoot, name, 'package.json'), 'utf8'));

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
    expect(readServer('template-http')).toContain('createRouteMiddleware');
    expect(readServer('template-http')).toContain('export default function fetchHandler');
    expect(readServer('template-http')).not.toMatch(/from ["']hono["']/);
    expect(readManifest('template-http').dependencies).not.toHaveProperty('hono');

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
    expect(readServer('implied-hono')).toContain('import { Hono } from "hono"');
    expect(readManifest('implied-hono').dependencies).toHaveProperty('hono');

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
    expect(readServer('bare-http')).toContain('createRouteMiddleware');
    expect(readServer('bare-http')).toContain('export default function fetchHandler');
    expect(readManifest('bare-http').dependencies).not.toHaveProperty('hono');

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
    expect(readServer('space-fetch')).toContain('publicCache');
    expect(readServer('space-fetch')).not.toMatch(/from ["']hono["']/);
    expect(readManifest('space-fetch').dependencies).not.toHaveProperty('hono');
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
        // Only the explicit Hono mode may resolve Hono from the application;
        // the framework-neutral modes must typecheck and build without it.
        if (mode === 'hono') {
          symlinkSync(
            packageDirectory(requireFromRouter, 'hono'),
            join(nodeModules, 'hono'),
            'dir',
          );
        }
        symlinkSync(packageDirectory(requireFromHere, 'vite'), join(nodeModules, 'vite'), 'dir');
        symlinkSync(
          packageDirectory(requireFromHere, 'typescript'),
          join(nodeModules, 'typescript'),
          'dir',
        );
        symlinkSync(
          packageDirectory(requireFromHere, '@types/node/package.json'),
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

        // The built entry keeps the original `/`, `/api/hello` and 404 surface
        // for every mode, including the framework-neutral default.
        const routes = probeBuiltServer(appDir);
        expect(routes.root.status, `${mode} GET /`).toEqual(200);
        expect(routes.root.body).toContain('Hello from an HTTP entry');
        expect(routes.api.status, `${mode} GET /api/hello`).toEqual(200);
        expect(JSON.parse(routes.api.body)).toMatchObject({ route: '/api/hello' });
        expect(routes.missing.status, `${mode} GET /missing`).toEqual(404);
        expect(routes.missing.body).toEqual('Not found');
      }
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  },
  180_000,
);
