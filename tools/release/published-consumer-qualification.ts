#!/usr/bin/env node
import {
  normalizeVersion,
  releaseLineStarterContract,
  assertStarterIsPackageManagerNeutral,
  DEV_SERVER_PACKAGE,
  type ReleaseLineStarterContract,
} from './published-consumer-release-line.ts';
import { parseArgs } from 'node:util';
import { formatJson } from '@openelement/element/build-utils';
import { PACKAGE_VERSION } from '../lib/release-roster.ts';
import {
  type GateDecision,
  admitsRelease,
  cdnAvailabilityDecision,
  npmAvailabilityDecision,
} from './published-consumer-registry.ts';
import { runWithOutput } from '../lib/node-command.ts';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdir, mkdtemp, rm, writeFile, readFile, realpath } from 'node:fs/promises';
import { CONSUMER_NPM_FLAGS } from './consumer-packaged-process.ts';
import { prepublishAliasMain } from './published-consumer-create-alias.ts';
import { pathToFileURL } from 'node:url';
import { findPackageJSON } from 'node:module';
import { existsSync } from 'node:fs';

type QualificationMode = 'starter' | 'runtime' | 'all';

interface QualificationOptions {
  mode: QualificationMode;
  reportPath: string;
  version: string;
}

interface StepReport {
  command: string[];
  cwd: string;
  durationMs: number;
  exitCode: number;
  name: string;
  stderr: string;
  stdout: string;
}

interface QualificationReport {
  availability?: { npm: GateDecision; jsDelivr?: GateDecision };
  environment: Record<string, string>;
  mode: QualificationMode;
  platform: { arch: string; os: string };
  startedAt: string;
  steps: StepReport[];
  version: string;
}

export function parseQualificationOptions(
  args: readonly string[],
  environment: Record<string, string | undefined> = process.env,
): QualificationOptions {
  const { values } = parseArgs({
    args: [...args],
    options: {
      mode: { type: 'string' },
      report: { type: 'string' },
      version: { type: 'string' },
    },
  });
  const mode = values.mode ?? 'all';
  if (mode !== 'starter' && mode !== 'runtime' && mode !== 'all') {
    throw new Error(`--mode must be starter, runtime, or all; received ${mode}`);
  }
  return {
    mode,
    reportPath: values.report ?? 'published-consumer-report.json',
    version: normalizeVersion(
      values.version || environment.OPEN_ELEMENT_PUBLISHED_VERSION || PACKAGE_VERSION,
    ),
  };
}

/**
 * The runtime-mode node-consumer manifest. `@openelement/router/vite`
 * top-level-imports vite (packages/router/src/vite/plugin-config.ts), and the
 * published router declares vite only as an OPTIONAL peer — npm never
 * auto-installs optional peers, so the verifier's dependency set must carry
 * the tagged release's dev pin (same pin the packaged-element author proof
 * installs through consumer-packaged-element.ts). This is a harness gap, not
 * a product defect: the `./vite` subpath requires vite by definition.
 */
export function nodeConsumerManifest(
  version: string,
  vitePin: string,
): {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  private: boolean;
  type: 'module';
} {
  return {
    dependencies: Object.fromEntries(
      ['element', 'router'].map((pkg) => [`@openelement/${pkg}`, version]),
    ),
    devDependencies: { vite: vitePin },
    private: true,
    type: 'module',
  };
}

const FRAMEWORK_PACKAGES = ['@openelement/router', '@openelement/element'] as const;

/** Prove the tagged ranges first, then qualify the requested versions. */
export async function preparePublishedStarter(
  starter: string,
  context: string,
  version: string,
  release: ReleaseLineStarterContract,
): Promise<string> {
  await assertStarterIsPackageManagerNeutral(starter, context, release);
  const path = join(starter, 'package.json');
  const manifest = JSON.parse(await readFile(path, 'utf8')) as {
    dependencies: Record<string, string>;
  };
  for (const name of FRAMEWORK_PACKAGES) {
    const actual = manifest.dependencies?.[name];
    const expected = (release.frameworkRange ?? '^') + version;
    if (actual !== expected) {
      throw new Error(
        `${context} dependency ${name}=${actual ?? '<missing>'}, expected ${expected}`,
      );
    }
    manifest.dependencies[name] = version;
  }
  const pinnedManifest = `${JSON.stringify(manifest, null, 2)}\n`;
  await writeFile(path, pinnedManifest);
  return pinnedManifest;
}

async function assertInstalledVersion(name: string, from: URL, expected: string): Promise<string> {
  const path = findPackageJSON(name, from);
  if (!path) throw new Error(`Cannot resolve ${name} from ${from.pathname}`);
  const manifest = JSON.parse(await readFile(path, 'utf8')) as { version?: unknown };
  if (manifest.version !== expected) {
    throw new Error(
      `Resolved ${name}@${manifest.version} from ${from.pathname}; expected ${expected}`,
    );
  }
  return path;
}

/** Use the runtime manifest for a deployment that installs only production dependencies. */
export function runtimeOnlyStarterManifest(manifest: string): string {
  const { devDependencies: _devDependencies, ...runtime } = JSON.parse(manifest);
  return `${JSON.stringify(runtime, null, 2)}\n`;
}

async function assertDevServerPins(
  pluginManifest: string,
  pins: Readonly<Record<string, string>>,
): Promise<void> {
  const plugin = pathToFileURL(await realpath(pluginManifest));
  for (const [name, expected] of Object.entries(pins))
    await assertInstalledVersion(name, plugin, expected);
}

export async function assertPublishedStarterInstall(
  appDir: string,
  version: string,
  release: ReleaseLineStarterContract,
  mode: 'development' | 'production' | 'runtime-only',
): Promise<void> {
  const from = pathToFileURL(join(appDir, 'package.json'));
  for (const name of FRAMEWORK_PACKAGES) await assertInstalledVersion(name, from, version);
  const server = release.devServer;
  if (mode === 'development') {
    await assertInstalledVersion('vite', from, release.pin);
    const pluginManifest = findPackageJSON(DEV_SERVER_PACKAGE, from);
    if (!pluginManifest) throw new Error(`Cannot resolve ${DEV_SERVER_PACKAGE} from ${appDir}`);
    await assertDevServerPins(pluginManifest, server.pins);
    return;
  }

  // npm keeps omitted entries in its lockfile. Check that no matching entry
  // actually exists on disk, including nested installations.
  const lock = JSON.parse(await readFile(join(appDir, 'package-lock.json'), 'utf8')) as {
    packages: Record<string, unknown>;
  };
  const devServerNames = [DEV_SERVER_PACKAGE, 'hono', ...Object.keys(server.pins)];
  for (const path of Object.keys(lock.packages)) {
    const name = path.split('node_modules/').at(-1);
    const installed = join(appDir, path, 'package.json');
    if (!name || !devServerNames.includes(name) || !existsSync(installed)) continue;
    if (mode === 'runtime-only') {
      throw new Error(
        `Runtime-only starter installed the dev-server dependency ${name} at ${path}`,
      );
    }
    // npm can retain a declared devDependency when Router also names it as
    // an optional peer. Its installed tree must still honor the release pins.
    if (name === DEV_SERVER_PACKAGE) await assertDevServerPins(installed, server.pins);
  }
}

/**
 * Qualify the published starter and runtime from clean temporary directories.
 * The JSON report records the commands that ran and the registry and CDN
 * verdicts, including when qualification fails. The separate
 * `--prepublish-alias` probe exercises the packed initializer offline.
 */

// Probe the public runtime exports shared by the supported release lines.
const ELEMENT_RUNTIME_IMPORT =
  "import { computed, escapeAttr, escapeHtml, HYDRATION_STRATEGIES, isValidTagName, renderToString, signal } from '@openelement/element';";

const ELEMENT_RUNTIME_ASSERTIONS = [
  "if (![computed, escapeAttr, escapeHtml, isValidTagName, renderToString, signal].every((value) => typeof value === 'function')) throw new Error('expected Element runtime exports');",
  "if (!Array.isArray(HYDRATION_STRATEGIES) || !HYDRATION_STRATEGIES.includes('load') || !HYDRATION_STRATEGIES.includes('visible')) throw new Error('expected hydration strategies');",
  'const count = signal(0);',
  'const doubled = computed(() => count.value * 2);',
  'count.value = 21;',
  "if (doubled.value !== 42) throw new Error('computed signal update failed');",
  "if (escapeHtml('<b>&</b>') !== '&lt;b&gt;&amp;&lt;/b&gt;') throw new Error('HTML escaping failed');",
  "if (escapeHtml(String.fromCharCode(34, 39)) !== '&quot;&#39;') throw new Error('HTML quote escaping failed');",
  "if (escapeAttr('a&b\"c') !== 'a&amp;b&quot;c') throw new Error('attribute escaping failed');",
  "if (!isValidTagName('my-counter') || isValidTagName('invalid') || isValidTagName('xml-counter')) throw new Error('tag validation failed');",
].join('\n');

export const NODE_ELEMENT_SMOKE_SOURCE = [
  "import { readFileSync } from 'node:fs';",
  ELEMENT_RUNTIME_IMPORT,
  ELEMENT_RUNTIME_ASSERTIONS,
  "const lock = JSON.parse(readFileSync(new URL('./package-lock.json', import.meta.url), 'utf8'));",
  "const forbidden = Object.keys(lock.packages).find((path) => ['@openelement/router', 'vite'].includes(path.split('node_modules/').at(-1)));",
  'if (forbidden) throw new Error(`Element installed an unexpected runtime dependency at ${forbidden}`);',
  "console.log('published Element runtime works without Router or Vite');",
].join('\n');

export const NODE_RUNTIME_SMOKE_SOURCE = [
  ELEMENT_RUNTIME_IMPORT,
  "import { defineIslandConfig, definePage } from '@openelement/router';",
  ELEMENT_RUNTIME_ASSERTIONS,
  "if (![defineIslandConfig, definePage].every((value) => typeof value === 'function')) throw new Error('expected published Router exports');",
  "if (defineIslandConfig({ hydrate: 'only' }).hydrate !== 'only') throw new Error('island config failed');",
  "if (typeof definePage(() => null) !== 'function') throw new Error('function page definition failed');",
  "console.log('published Element and Router runtime imports and behavior passed');",
].join('\n');

export const VITE_SMOKE_SOURCE = [
  "import { openPipeline } from '@openelement/router/vite';",
  "if (typeof openPipeline !== 'function') throw new Error('expected published public function');",
].join('\n');

async function qualificationMain(args: readonly string[]): Promise<void> {
  const options = parseQualificationOptions(args);
  const report: QualificationReport = {
    environment: Object.fromEntries(
      ['CI', 'GITHUB_ACTIONS', 'GITHUB_RUN_ID', 'RUNNER_ARCH', 'RUNNER_OS'].flatMap((key) =>
        process.env[key] === undefined ? [] : [[key, process.env[key]!]],
      ),
    ),
    mode: options.mode,
    platform: { arch: process.arch, os: process.platform },
    startedAt: new Date().toISOString(),
    steps: [],
    version: options.version,
  };
  const root = await mkdtemp(join(tmpdir(), 'openelement-published-consumer-'));

  const runStep = async (name: string, command: string, args: string[], cwd: string) => {
    const started = performance.now();
    const result = await runWithOutput(command, args, { cwd });
    const step: StepReport = {
      command: [command, ...args],
      cwd,
      durationMs: Math.round(performance.now() - started),
      exitCode: result.code,
      name,
      stderr: result.stderr.slice(-12_000),
      stdout: result.stdout.slice(-12_000),
    };
    report.steps.push(step);
    console.log(`[published-consumer] ${name}: exit ${result.code} (${step.durationMs}ms)`);
    if (!result.success) {
      throw new Error(`${name} failed (exit ${result.code})\n${step.stderr || step.stdout}`);
    }
  };

  try {
    const release = await releaseLineStarterContract(options.version);
    if (options.mode === 'starter' || options.mode === 'all') {
      // Exercise npm's initializer alias against the registry, then use its
      // scaffold for the existing development and production installs.
      await runStep(
        'generate exact-version starter',
        'npm',
        ['create', `@openelement@${options.version}`, 'starter', '--yes', '--', '--no-install'],
        root,
      );
      const starter = join(root, 'starter');
      const manifest = await preparePublishedStarter(
        starter,
        'Published starter',
        options.version,
        release,
      );
      await runStep('install starter dependencies', 'pnpm', ['install'], starter);
      await assertPublishedStarterInstall(starter, options.version, release, 'development');

      for (const mode of ['production', 'runtime-only'] as const) {
        const dir = join(root, `starter-${mode}`);
        await mkdir(dir);
        await writeFile(
          join(dir, 'package.json'),
          mode === 'production' ? manifest : runtimeOnlyStarterManifest(manifest),
        );
        await runStep(
          `install ${mode} starter dependencies`,
          'npm',
          ['install', '--omit=dev', ...CONSUMER_NPM_FLAGS],
          dir,
        );
        await assertPublishedStarterInstall(dir, options.version, release, mode);
      }
      for (const task of ['typecheck', 'test', 'build']) {
        await runStep(`starter ${task}`, 'pnpm', ['run', task], starter);
      }
    }

    if (options.mode === 'runtime' || options.mode === 'all') {
      const npm = await npmAvailabilityDecision('@openelement/element', options.version);
      report.availability = { npm };
      console.log(`[published-consumer] npm: ${npm.verdict}: ${npm.reason}`);
      if (!admitsRelease(npm)) throw new Error(npm.reason);

      const elementConsumer = join(root, 'element-consumer');
      await mkdir(elementConsumer);
      await writeFile(
        join(elementConsumer, 'package.json'),
        JSON.stringify({
          private: true,
          type: 'module',
          dependencies: { '@openelement/element': options.version },
        }),
      );
      await writeFile(join(elementConsumer, 'smoke.mjs'), NODE_ELEMENT_SMOKE_SOURCE);
      await runStep(
        'install Element-only Node ESM dependencies',
        'npm',
        ['install', ...CONSUMER_NPM_FLAGS],
        elementConsumer,
      );
      await runStep('Node ESM Element-only execution', 'node', ['smoke.mjs'], elementConsumer);

      const nodeConsumer = join(root, 'node-consumer');
      await mkdir(nodeConsumer);
      await writeFile(
        join(nodeConsumer, 'package.json'),
        JSON.stringify(nodeConsumerManifest(options.version, release.pin), null, 2),
      );
      await writeFile(join(nodeConsumer, 'smoke.mjs'), NODE_RUNTIME_SMOKE_SOURCE);
      await writeFile(join(nodeConsumer, 'vite-entry.mjs'), VITE_SMOKE_SOURCE);
      await runStep(
        'install Node ESM public runtime dependencies',
        'npm',
        ['install', ...CONSUMER_NPM_FLAGS],
        nodeConsumer,
      );
      await runStep('Node ESM public runtime execution', 'node', ['smoke.mjs'], nodeConsumer);
      await runStep(
        'Node ESM router/vite entry execution',
        'node',
        ['vite-entry.mjs'],
        nodeConsumer,
      );

      const cdn = await cdnAvailabilityDecision(options.version);
      report.availability.jsDelivr = cdn;
      console.log(`[published-consumer] jsDelivr: ${cdn.verdict}: ${cdn.reason}`);
      if (!admitsRelease(cdn)) throw new Error(cdn.reason);
    }
  } finally {
    await mkdir(dirname(options.reportPath), { recursive: true });
    await writeFile(options.reportPath, formatJson(report));
    await rm(root, { recursive: true }).catch(() => undefined);
  }

  console.log(`[published-consumer] ${options.mode} qualification passed for ${options.version}`);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.includes('--prepublish-alias')) await prepublishAliasMain(args);
  else await qualificationMain(args);
}
