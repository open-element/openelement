/**
 * stock-consumer-support.ts — the shared plumbing of the STOCK consumer
 * harnesses (A18-04 I2/I3/I6).
 *
 * The stock consumer story is qualified by two row sets over the SAME fresh app:
 * `run-stock-consumer.ts` (the I2/I6 package-discovery contract) and
 * `stock-style-delivery.ts` (the I3 style-delivery contract). Both install the
 * packed tarballs into a temp app, build it through the INSTALLED Router CLI and
 * mutate the installed package copy the same way, so that plumbing lives here
 * once — a second copy would be a second dialect of "fresh app, packed
 * tarballs, mutated installed copy".
 *
 * This module owns no row and no assertion beyond the plumbing's own contract
 * (a failed install/build is a hard failure). Evidence bookkeeping is shared
 * module state by design: both row sets append to the ONE evidence document the
 * driver writes.
 */

import { DEV_SERVER_DEPENDENCY_OVERRIDES } from '../../../packages/create/src/version.ts';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnCommandSync } from '../../../tools/repo/node-command.ts';
import { PACKAGE_VERSION } from '../../../tools/repo/project-constants.ts';

const FIXTURE_DIR = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(FIXTURE_DIR, '../../..');

export const TARBALLS = {
  element: join(REPO_ROOT, `packages/element/openelement-element-${PACKAGE_VERSION}.tgz`),
  protocol: join(REPO_ROOT, `packages/protocol/openelement-protocol-${PACKAGE_VERSION}.tgz`),
  compiler: join(REPO_ROOT, `packages/compiler/openelement-compiler-${PACKAGE_VERSION}.tgz`),
  router: join(REPO_ROOT, `packages/router/openelement-router-${PACKAGE_VERSION}.tgz`),
} as const;

export const EVIDENCE_DEFAULT = join(REPO_ROOT, '.tmp/component-abi-stock-evidence.json');

// ─── evidence bookkeeping ──────────────────────────────────────────────────

export interface CheckRecord {
  readonly name: string;
  readonly status: 'PASS' | 'FAIL' | 'UNRUN';
  readonly detail: string;
}

export interface RowRecord {
  readonly row: string;
  readonly expected: string;
  readonly observed: string;
  readonly status: 'PASS' | 'FAIL';
  readonly detail: string;
}

export const checks: CheckRecord[] = [];
export const rows: RowRecord[] = [];
export const failures: string[] = [];

export function record(name: string, detail = ''): void {
  checks.push({ name, status: 'PASS', detail });
  console.log(`PASS ${name}${detail === '' ? '' : ` — ${detail}`}`);
}

/**
 * Record a check this environment could not run (a browser or a symlink
 * privilege is unavailable). NEVER counted as a pass: the evidence says UNRUN.
 */
export function recordUnrun(name: string, detail: string): void {
  checks.push({ name, status: 'UNRUN', detail });
  console.log(`UNRUN ${name} — ${detail}`);
}

export function fail(name: string, detail: string): never {
  checks.push({ name, status: 'FAIL', detail });
  failures.push(`${name}: ${detail}`);
  throw new Error(`${name}: ${detail}`);
}

/** Keep live HTTP details in the optional terminal diagnostic. */
export function must(
  condition: unknown,
  message: string,
  diagnostic?: () => string,
): asserts condition {
  if (!condition) {
    if (diagnostic !== undefined) console.error(diagnostic());
    failures.push(message);
    throw new Error(message);
  }
}

export function recordRow(
  row: string,
  expected: string,
  observed: string,
  status: 'PASS' | 'FAIL',
  detail = '',
): void {
  rows.push({ row, expected, observed, status, detail });
  console.log(
    `${status} ${row} — expected ${expected}, observed ${observed}${detail === '' ? '' : ` (${detail})`}`,
  );
}

// ─── generic helpers ───────────────────────────────────────────────────────

export function sha256File(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

export function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, 'utf8')) as T;
}

export function writeFile(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

export function listFiles(dir: string): string[] {
  const files: string[] = [];
  if (!existsSync(dir)) return files;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(full));
    else files.push(full);
  }
  return files;
}

export function freePort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const probe = createServer();
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => {
        if (address === null || typeof address === 'string') {
          rejectPort(new Error('could not allocate a free TCP port'));
          return;
        }
        resolvePort(address.port);
      });
    });
    probe.on('error', rejectPort);
  });
}

export async function httpGet(
  url: string,
): Promise<{ readonly status: number; readonly body: string }> {
  try {
    const response = await fetch(url, { redirect: 'manual' });
    return { status: response.status, body: await response.text() };
  } catch (error) {
    return { status: 0, body: `${(error as Error).message}` };
  }
}

export async function waitFor<T>(
  label: string,
  probe: () => Promise<T | null> | T | null,
  timeoutMs = 60_000,
  intervalMs = 250,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  for (;;) {
    try {
      const answer = await probe();
      if (answer !== null && answer !== undefined && answer !== false) return answer;
    } catch (error) {
      last = error;
    }
    if (Date.now() > deadline) {
      throw new Error(
        `timed out waiting for ${label} after ${timeoutMs} ms` +
          (last === undefined ? '' : ` (last error: ${String(last)})`),
      );
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, intervalMs));
  }
}

// ─── fresh app ─────────────────────────────────────────────────────────────

export interface StockApp {
  readonly root: string;
  readonly routeFile: string;
  readonly islandFile: string;
  readonly leafKitRoot: string;
  readonly leafModuleFile: string;
  readonly leafManifestFile: string;
  readonly leafStyleFile: string;
}

/**
 * The stock consumer app fixture being qualified. It is a plain application
 * project (`vite.config.ts`, `routes/`, `islands/`) copied into the temp app;
 * the harness supplies the tarball dependency manifest because `file:` paths
 * are machine-relative.
 */
export const APP_SOURCE_DIR = join(FIXTURE_DIR, 'app');
/** The pristine island source; the dev rows write a label-edited copy into the temp app. */
export const APP_ISLAND_SOURCE = join(APP_SOURCE_DIR, 'islands/stock-card.tsx');

/** Rewrite the temp app's island prop label (dev update rows). */
export function setIslandLabel(islandFile: string, label: string): void {
  writeFile(
    islandFile,
    readFileSync(APP_ISLAND_SOURCE, 'utf8').replace('label="hello"', `label="${label}"`),
  );
}

export function writeStockApp(appRoot: string, fixtureTarball: string): StockApp {
  mkdirSync(appRoot, { recursive: true });
  writeFile(
    join(appRoot, 'package.json'),
    `${JSON.stringify(
      {
        name: 'stock-component-consumer',
        private: true,
        type: 'module',
        dependencies: {
          '@openelement/element': `file:${TARBALLS.element}`,
          '@openelement/protocol': `file:${TARBALLS.protocol}`,
          '@openelement/compiler': `file:${TARBALLS.compiler}`,
          '@openelement/router': `file:${TARBALLS.router}`,
          '@acme/leaf-kit': `file:${fixtureTarball}`,
          vite: '8.1.6',
        },
        devDependencies: {
          '@hono/vite-dev-server': '0.25.3',
          hono: '4.13.16',
        },
        overrides: { '@hono/vite-dev-server': DEV_SERVER_DEPENDENCY_OVERRIDES },
      },
      null,
      2,
    )}\n`,
  );
  cpSync(APP_SOURCE_DIR, appRoot, { recursive: true });
  const routeFile = join(appRoot, 'routes/index.tsx');
  const islandFile = join(appRoot, 'islands/stock-card.tsx');
  return {
    root: appRoot,
    routeFile,
    islandFile,
    leafKitRoot: join(appRoot, 'node_modules/@acme/leaf-kit'),
    leafModuleFile: join(appRoot, 'node_modules/@acme/leaf-kit/dist/leaf.js'),
    leafManifestFile: join(appRoot, 'node_modules/@acme/leaf-kit/dist/manifest.js'),
    leafStyleFile: join(appRoot, 'node_modules/@acme/leaf-kit/styles/leaf.css'),
  };
}

// ─── stock build ───────────────────────────────────────────────────────────

export interface BuildOutcome {
  readonly ok: boolean;
  readonly output: string;
  readonly stderr: string;
}

/** Run the INSTALLED Router's own build CLI in the app (one process per run). */
export function runStockBuild(
  appRoot: string,
  args: string[] = [],
  options?: { readonly preload: string; readonly env: NodeJS.ProcessEnv },
): BuildOutcome {
  const result = spawnSync(
    process.execPath,
    [
      ...(options === undefined ? [] : ['--import', options.preload]),
      join(appRoot, 'node_modules/@openelement/router/src/cli/build.js'),
      ...args,
    ],
    { cwd: appRoot, encoding: 'utf8', timeout: 4 * 60_000, env: options?.env },
  );
  const stderr = result.stderr ?? '';
  return { ok: result.status === 0, output: `${result.stdout ?? ''}\n${stderr}`, stderr };
}

export function clientChunkText(appRoot: string): string {
  const clientDir = join(appRoot, 'dist/client');
  return listFiles(clientDir)
    .filter((file) => file.endsWith('.js'))
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n');
}

export function installApp(appRoot: string): void {
  const started = Date.now();
  const install = spawnCommandSync('npm', {
    args: ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--fetch-retries=1'],
    cwd: appRoot,
    timeoutMs: 5 * 60_000,
  });
  if (!install.success) {
    fail(
      'fresh app: install',
      `npm install failed (${install.code})\n${Buffer.from(install.stdout)}\n${Buffer.from(install.stderr)}`,
    );
  }
  record('fresh app: tarball install', `npm install exit 0 in ${Date.now() - started} ms`);
}

export function writeEvidence(path: string, evidence: Record<string, unknown>): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.stack ?? error.message;
  return String(error);
}

export interface DevServer {
  readonly child: ReturnType<typeof spawn>;
  readonly output: () => string;
  readonly stop: () => Promise<void>;
}

export function startDevServer(appRoot: string, port: number, env = process.env): DevServer {
  const child = spawn(
    process.execPath,
    [
      join(appRoot, 'node_modules/@openelement/router/src/cli/dev.js'),
      '--port',
      String(port),
      '--host',
      '127.0.0.1',
      '--strictPort',
    ],
    { cwd: appRoot, env, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let output = '';
  child.stdout?.on('data', (chunk: Buffer) => {
    output += chunk.toString();
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    output += chunk.toString();
  });
  return {
    child,
    output: () => output,
    async stop() {
      if (child.exitCode !== null) return;
      child.kill('SIGTERM');
      await new Promise<void>((resolveStop) => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          resolveStop();
        }, 5000);
        child.on('exit', () => {
          clearTimeout(timer);
          resolveStop();
        });
      });
    },
  };
}

// ─── published-output static serving + browser probes ──────────────────────

/**
 * A static server over the build's published output (what a static host serves
 * the browser). The I5 three-engine rows and the I3 browser rows share this ONE
 * implementation: a second copy would be a second dialect of "serve
 * dist-public, optionally corrupt one document".
 */
export interface StaticServer {
  readonly url: string;
  readonly close: () => Promise<void>;
}

/** One document rewriting hook (the I5 claim-rollback row serves mismatched SSR bytes). */
export interface StaticServerOptions {
  /**
   * Rewrite one served HTML document. The callback receives the file's bytes and
   * the request pathname; returning the unchanged text is the normal path.
   */
  readonly transformHtml?: (html: string, pathname: string) => string;
}

const STATIC_MIME: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

interface StaticAsset {
  readonly body: Buffer;
  readonly contentType: string;
}

/** Snapshot the completed fixture build before accepting any requests. */
function loadStaticFiles(root: string): Map<string, StaticAsset> {
  const files = new Map<string, StaticAsset>();

  function visit(dir: string, prefix: string): void {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name);
      const pathname = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) visit(file, pathname);
      else if (entry.isFile()) {
        files.set(pathname, {
          body: readFileSync(file),
          contentType: STATIC_MIME[extname(entry.name)] ?? 'application/octet-stream',
        });
      }
    }
  }

  if (!lstatSync(root).isDirectory()) throw new Error(`invalid fixture output directory: ${root}`);
  visit(root, '');
  return files;
}

/** Serve the published output under `dir` on one free port. */
export async function startStaticServer(
  dir: string,
  port: number,
  options: StaticServerOptions = {},
): Promise<StaticServer> {
  const files = loadStaticFiles(resolve(dir));
  const server = createHttpServer((request, response) => {
    let pathname: string;
    try {
      pathname = decodeURIComponent((request.url ?? '/').split('?', 1)[0] ?? '/');
    } catch {
      response.statusCode = 400;
      response.end('invalid path');
      return;
    }

    const key = pathname.replace(/\/$/, '');
    const asset =
      pathname === '/'
        ? files.get('/index.html')
        : (files.get(key) ?? files.get(`${key}/index.html`) ?? files.get(`${key}.html`));
    if (asset === undefined) {
      response.statusCode = 404;
      response.end('not found');
      return;
    }

    const body =
      options.transformHtml !== undefined && asset.contentType === STATIC_MIME['.html']
        ? options.transformHtml(asset.body.toString('utf8'), pathname)
        : asset.body;
    response.statusCode = 200;
    response.setHeader('Content-Type', asset.contentType);
    response.end(body);
  });
  await new Promise<void>((resolveListen, rejectListen) => {
    server.on('error', rejectListen);
    server.listen(port, '127.0.0.1', resolveListen);
  });
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      }),
  };
}

/**
 * Block the island client bootstrap so the page renders its SSR bytes only
 * (the pre-claim half of "styles apply before and after activation").
 */
export async function preClaimPage(
  browser: import('playwright').Browser,
  url: string,
): Promise<import('playwright').Page> {
  const page = await browser.newPage();
  await page.route('**/client/islands/*.js', (route) => route.abort());
  await page.goto(url, { waitUntil: 'load' });
  return page;
}

/** The computed value of one selector (optionally inside a host's shadow root). */
export function computedStyle(
  page: import('playwright').Page,
  hostTag: string | undefined,
  selector: string,
  property: string,
): Promise<string> {
  return page.evaluate(
    ({ hostTag, selector, property }) => {
      const host = hostTag === undefined ? undefined : document.querySelector(hostTag);
      const scope = hostTag === undefined ? document : host?.shadowRoot;
      if (scope === undefined || scope === null) return '';
      const element = scope.querySelector(selector);
      if (element === null) return '';
      return getComputedStyle(element).getPropertyValue(property).trim();
    },
    { hostTag, selector, property },
  );
}

// ─── installed-copy mutation plumbing ─────────────────────────────────────

export function backupInstalledPackage(app: StockApp, backupDir: string): void {
  rmSync(backupDir, { recursive: true, force: true });
  cpSync(app.leafKitRoot, backupDir, { recursive: true });
}

export function restoreInstalledPackage(app: StockApp, backupDir: string): void {
  rmSync(app.leafKitRoot, { recursive: true, force: true });
  cpSync(backupDir, app.leafKitRoot, { recursive: true });
}

export interface PackageMutator {
  manifest(
    change: (
      manifest: { components: Array<Record<string, unknown>> } & Record<string, unknown>,
    ) => void,
  ): void;
  manifestRaw(content: string): void;
  moduleText(change: (text: string) => string): void;
}

export interface MutationTarget {
  readonly manifestFile: string;
  readonly moduleFile: string;
}

/**
 * The manifest row for the composed component. The producer sorts rows by
 * export name (`Badge` before `Leaf`), so a mutation must select the row by the
 * consumer's identity, never by array index.
 */
export function leafRow(manifest: {
  components: Array<Record<string, unknown>>;
}): Record<string, unknown> {
  const row = manifest.components.find((candidate) => candidate.export === 'Leaf');
  must(row !== undefined, 'the installed componentManifest declares no Leaf row');
  return row;
}

/** Apply mutations to one installed copy; the caller restores it afterwards. */
export function mutateInstalledPackage(
  target: MutationTarget,
  mutate: (mutator: PackageMutator) => void,
): void {
  const mutator: PackageMutator = {
    manifest(change) {
      const text = readFileSync(target.manifestFile, 'utf8');
      const start = text.indexOf('{');
      const end = text.lastIndexOf('}');
      must(start !== -1 && end !== -1, 'the installed manifest module carries no document');
      const value = JSON.parse(text.slice(start, end + 1)) as {
        components: Array<Record<string, unknown>>;
      } & Record<string, unknown>;
      change(value);
      writeFile(
        target.manifestFile,
        `export const componentManifest = ${JSON.stringify(value)};\n`,
      );
    },
    manifestRaw(content) {
      writeFile(target.manifestFile, content);
    },
    moduleText(change) {
      const original = readFileSync(target.moduleFile, 'utf8');
      const mutated = change(original);
      must(mutated !== original, `module mutation changed nothing in ${target.moduleFile}`);
      writeFile(target.moduleFile, mutated);
    },
  };
  mutate(mutator);
}
