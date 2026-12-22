/**
 * Shared helpers for the browser-entry-graph suite.
 *
 * Split out of `browser-entry-graph.test.ts` (Alpha18 wave 3b): the CLI paths,
 * fixture builders, Vite driver and build-output collectors live here once; the
 * suite keeps the T1-T7 evidence assertions and its temp-root cleanup hook.
 * Extracted verbatim.
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from 'vitest';
import { build as viteBuild } from 'vite';
import { browserEntryGraphPlugin } from '../src/vite/internal/browser-entry-graph.ts';
import {
  BROWSER_ENTRY_GRAPH_ARTIFACT_FILE,
  evaluateBrowserEntryGraphArtifact,
  type BrowserEntryGraphArtifact,
} from '../src/vite/internal/browser-entry-graph-artifact.ts';

export const REPO_ROOT = join(import.meta.dirname!, '..', '..', '..');

export const ELEMENT_ROOT = join(REPO_ROOT, 'packages', 'element');

export const ROUTER_BUILD_CLI = join(REPO_ROOT, 'packages', 'router', 'src', 'cli', 'build.ts');

export const CHECKER_CLI = join(REPO_ROOT, 'tools', 'repo', 'check-browser-entry-graph.ts');

export const TMP_PREFIX = join(REPO_ROOT, '.tmp-browser-entry-graph-');

export const GRAPH_ASSET = BROWSER_ENTRY_GRAPH_ARTIFACT_FILE;

export const fixtureRoots: string[] = [];

export async function teardownSuite(): Promise<void> {
  for (const root of fixtureRoots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
}

export async function writeFixtureFile(path: string, content: string): Promise<void> {
  await mkdir(path.slice(0, path.lastIndexOf('/')), { recursive: true });
  await writeFile(path, content, 'utf8');
}

export async function makeTempRoot(): Promise<string> {
  const root = await mkdtemp(TMP_PREFIX);
  fixtureRoots.push(root);
  return root;
}

export async function linkRouterPackages(root: string): Promise<void> {
  const nodeModules = join(root, 'node_modules');
  await mkdir(join(nodeModules, '@openelement'), { recursive: true });
  for (const pkg of ['router', 'element', 'compiler', 'protocol']) {
    await symlink(join(REPO_ROOT, 'packages', pkg), join(nodeModules, '@openelement', pkg), 'dir');
  }
  await symlink(join(REPO_ROOT, 'node_modules', 'vite'), join(nodeModules, 'vite'), 'dir');
  await symlink(
    join(REPO_ROOT, 'packages', 'router', 'node_modules', 'hono'),
    join(nodeModules, 'hono'),
    'dir',
  );
  const devServer = join(REPO_ROOT, 'node_modules', '@hono', 'vite-dev-server');
  if (existsSync(devServer)) {
    await symlink(devServer, join(nodeModules, '@hono', 'vite-dev-server'), 'dir');
  }
}

export const PAGE_SOURCE = `import { definePage } from '@openelement/router';

export function ProbeHome() {
  return (
    <main>
      <h1>module graph probe</h1>
      <probe-counter></probe-counter>
    </main>
  );
}

export default definePage(ProbeHome, { head: { title: 'module graph probe' } });
`;

export const ISLAND_HELPER = `import { renderToString } from '@openelement/element';

export const helperReachesTheRootBarrel = typeof renderToString;
`;

export function islandSource(hydrate: string, ssr: boolean, dsd: boolean): string {
  const enableInteraction =
    hydrate === 'only'
      ? ` onClick={() => {
    void import('../utils/probe-lazy.ts').then((mod) => mod.run());
  }}`
      : '';
  return `import { defineIslandConfig } from '@openelement/router';
import { helperReachesTheRootBarrel } from './probe-helper.ts';

export const openElement = defineIslandConfig({
  tag: 'probe-counter',
  root: 'shadow',
  hydrate: '${hydrate}',
  ssr: ${ssr},
  dsd: ${dsd},
  styles: ['./probe-counter.css'],
  properties: { count: { attribute: false, default: 0 } },
});

export default function ProbeCounter(props: { count: number }) {
  return <span id="count" data-barrel={helperReachesTheRootBarrel}${enableInteraction}>{props.count}</span>;
}
`;
}

export const ISLAND_CLASS = islandSource('only', false, false);

export async function makeRouterFixture(): Promise<string> {
  const root = await makeTempRoot();
  await writeFixtureFile(
    join(root, 'package.json'),
    JSON.stringify({ name: 'oe-browser-graph-router-probe', private: true, type: 'module' }),
  );
  await writeFixtureFile(
    join(root, 'vite.config.ts'),
    [
      "import { openElement } from '@openelement/router/vite';",
      "import { defineConfig } from 'vite';",
      '',
      "export default defineConfig({ base: '/', plugins: [...openElement({ layout: false })] });",
      '',
    ].join('\n'),
  );
  await writeFixtureFile(join(root, 'app', 'islands', 'probe-helper.ts'), ISLAND_HELPER);
  await writeFixtureFile(
    join(root, 'app', 'utils', 'probe-lazy.ts'),
    'export function run() { console.info("probe"); }',
  );
  await writeFixtureFile(join(root, 'app', 'islands', 'probe-counter.tsx'), ISLAND_CLASS);
  await writeFixtureFile(
    join(root, 'app', 'islands', 'probe-counter.css'),
    ':host { display: inline-block; }\n',
  );
  await writeFixtureFile(join(root, 'app', 'routes', 'index.tsx'), PAGE_SOURCE);
  await linkRouterPackages(root);
  return root;
}

export async function makeDirectFixture(name: string, entrySource: string): Promise<string> {
  const root = await makeTempRoot();
  await writeFixtureFile(
    join(root, 'package.json'),
    JSON.stringify({ name: `oe-browser-graph-${name}`, private: true, type: 'module' }),
  );
  await writeFixtureFile(join(root, 'src', 'entry.ts'), entrySource);
  const nodeModules = join(root, 'node_modules');
  await mkdir(join(nodeModules, '@openelement'), { recursive: true });
  await symlink(
    join(REPO_ROOT, 'packages', 'element'),
    join(nodeModules, '@openelement', 'element'),
    'dir',
  );
  return root;
}

export interface RouterBuildResult {
  code: number | null;
  output: string;
  root: string;
}

export function runRouterBuild(root: string): Promise<RouterBuildResult> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [ROUTER_BUILD_CLI], { cwd: root });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('exit', (code) => resolve({ code, output, root }));
  });
}

export interface EmittedChunk {
  fileName: string;
  code: string;
  moduleIds: string[];
  imports: string[];
  dynamicImports: string[];
}

export interface DirectBuildResult {
  chunks: EmittedChunk[];
  assets: Map<string, string>;
}

export interface BuildOutputItem {
  type?: string;
  fileName?: string;
  code?: string;
  source?: string | Uint8Array;
  modules?: Record<string, unknown>;
  imports?: string[];
  dynamicImports?: string[];
}

export function collectDirectBuildOutput(result: unknown): DirectBuildResult {
  const builds = Array.isArray(result) ? result : [result];
  const chunks: EmittedChunk[] = [];
  const assets = new Map<string, string>();
  for (const build of builds) {
    const output = (build as { output?: BuildOutputItem[] } | null)?.output ?? [];
    for (const item of output) {
      if (item.type === 'asset' && typeof item.fileName === 'string') {
        const source = item.source;
        assets.set(
          item.fileName,
          typeof source === 'string' ? source : Buffer.from(source ?? '').toString('utf8'),
        );
        continue;
      }
      if (
        item.type !== 'chunk' ||
        typeof item.fileName !== 'string' ||
        typeof item.code !== 'string'
      ) {
        continue;
      }
      chunks.push({
        fileName: item.fileName,
        code: item.code,
        moduleIds: Object.keys(item.modules ?? {}).sort(),
        imports: [...(item.imports ?? [])].sort(),
        dynamicImports: [...(item.dynamicImports ?? [])].sort(),
      });
    }
  }
  chunks.sort((left, right) =>
    left.fileName < right.fileName ? -1 : left.fileName > right.fileName ? 1 : 0,
  );
  return { chunks, assets };
}

export function directPluginOptions(root: string): Parameters<typeof browserEntryGraphPlugin>[0] {
  return {
    root,
    outDir: join(root, 'dist', 'client'),
    base: '/',
    workspaceRoot: REPO_ROOT,
    clientEntryModuleId: '\0virtual:open-client-entry',
    getElementPackageRoot: () => ELEMENT_ROOT,
    islands: [],
    islandModuleIds: new Map(),
  };
}

export interface DirectBuildOptions {
  root: string;
  entry?: string;
  plugin?: boolean;
  /** Exact module-id alias (test-only): bare specifier → absolute module path. */
  aliases?: Record<string, string>;
}

export async function runDirectBuild(options: DirectBuildOptions): Promise<DirectBuildResult> {
  const aliasEntries = Object.entries(options.aliases ?? {}).map(([find, replacement]) => ({
    find,
    replacement,
  }));
  const result = await viteBuild({
    configFile: false,
    root: options.root,
    base: '/',
    logLevel: 'warn',
    ...(aliasEntries.length === 0 ? {} : { resolve: { alias: aliasEntries } }),
    build: {
      write: false,
      minify: false,
      manifest: false,
      rollupOptions: {
        input: { client: options.entry ?? join(options.root, 'src', 'entry.ts') },
        output: {
          format: 'esm',
          entryFileNames: 'islands/[name].js',
          chunkFileNames: 'islands/[name]-[hash].js',
        },
      },
    },
    plugins:
      options.plugin === true ? [browserEntryGraphPlugin(directPluginOptions(options.root))] : [],
  });
  return collectDirectBuildOutput(result);
}

export const SHELL_ENTRY = [
  "import { createGeneratedElementClass } from '@openelement/element/internal/compiled/generated-element/shell';",
  '// A real side effect: an app build tree-shakes an exports-only entry to an',
  '// empty chunk (measured), so the fixture must keep the shell reachable.',
  'globalThis.__oeBrowserGraphProbe = typeof createGeneratedElementClass;',
  '',
].join('\n');

export interface RealEvidence {
  t1: BrowserEntryGraphArtifact;
  t2?: string;
}

export function readGraphArtifact(source: string, label: string): BrowserEntryGraphArtifact {
  const evaluation = evaluateBrowserEntryGraphArtifact(JSON.parse(source) as unknown);
  expect(evaluation.reason, `${label}: ${evaluation.detail ?? 'no detail'}`).toBeNull();
  return JSON.parse(source) as BrowserEntryGraphArtifact;
}

export interface SubprocessResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export function runChecker(args: string[]): Promise<SubprocessResult> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CHECKER_CLI, ...args], { cwd: REPO_ROOT });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('exit', (code) => resolve({ code, stdout, stderr }));
  });
}

// Read the bundler's tag-to-chunk attribution, independent of filename conventions.
export async function islandChunks(root: string) {
  const client = join(root, 'dist', 'client');
  const graph = readGraphArtifact(await readFile(join(client, GRAPH_ASSET), 'utf8'), root);
  const chunks = new Map<string, string>();
  for (const { tag, chunkFile } of graph.islands) {
    expect(chunks.has(tag), tag).toBe(false);
    expect(existsSync(join(client, chunkFile)), chunkFile).toBe(true);
    chunks.set(tag, chunkFile);
  }
  return chunks;
}
