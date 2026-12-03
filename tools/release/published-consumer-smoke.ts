/**
 * published-consumer-smoke.ts — the post-publish consumer smoke
 * (`--smoke`) phases of tools/release/published-consumer-qualification.ts.
 *
 * Creates temporary consumer projects and verifies @openelement/element can be
 * consumed from npm on Node (core imports and the router/vite build entry), and
 * the exact-version starter through both documented bootstrap surfaces — the
 * `npm exec <bin>` form and the real `npm create @openelement@<version>`
 * initializer alias.
 */

import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PACKAGE_VERSION } from '../repo/project-constants.ts';
import { runWithOutput } from '../lib/process.ts';
import { normalizeVersion } from './published-consumer-gate.ts';
import {
  assertStarterIsPackageManagerNeutral,
  releaseLineVitePin,
} from './published-consumer-release-line.ts';
import { createBinName } from './published-consumer-options.ts';

// ---------------------------------------------------------------------------
// Post-publish consumer smoke (--smoke)
// ---------------------------------------------------------------------------

export interface ConsumerSmokeOptions {
  local: boolean;
  version: string;
  versionProvided: boolean;
  runJsDelivr: boolean;
  runNitro: boolean;
}

export function parseConsumerSmokeOptions(
  args: readonly string[],
  packageVersion: string = PACKAGE_VERSION,
): ConsumerSmokeOptions {
  const local = args.includes('--local');
  const versionIndex = args.indexOf('--version');
  const versionArg =
    versionIndex !== -1 && versionIndex + 1 < args.length ? args[versionIndex + 1] : null;
  // An empty --version (e.g. an unset workflow input) falls back to the
  // workspace version instead of counting as an explicit npm version.
  const version = normalizeVersion(versionArg || packageVersion);
  const versionProvided = versionArg !== null && versionArg !== '';
  return {
    local,
    version,
    versionProvided,
    runJsDelivr: args.includes('--jsdelivr') || (versionProvided && !local),
    runNitro: args.includes('--nitro') || (versionProvided && !local),
  };
}

async function readJson<T = unknown>(path: string | URL): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T;
}

// Post-publish smoke surfaces use names that are stable across the published
// alpha.15 line and the alpha.16 candidate. That keeps one consumer check valid
// for both registry truth and the local candidate without importing retired
// class/decorator authoring. The Vite entry has its own smoke below.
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
  ELEMENT_RUNTIME_IMPORT,
  ELEMENT_RUNTIME_ASSERTIONS,
  "console.log('published Element runtime imports and behavior passed');",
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

export function normalizeSlashes(path: string): string {
  return path.replace(/\\/g, '/');
}

export async function run(
  cmd: string,
  args: string[],
  cwd?: string,
): Promise<{ success: boolean; output: string }> {
  const result = await runWithOutput(cmd, args, { cwd });
  return {
    success: result.success,
    output: (result.stdout + result.stderr).slice(0, 2000),
  };
}

const nodeSource = NODE_ELEMENT_SMOKE_SOURCE;

export async function nodeEsmSmoke(
  version: string,
  projectRoot: string,
  local: boolean,
): Promise<void> {
  const tmpDir = await mkdtemp(join(tmpdir(), 'openelement-smoke-node-'));
  console.log(`\n[Node ESM consumer] ${tmpDir}`);

  try {
    if (local) {
      // The release toolchain packs the workspace (one pack produces every
      // retained tarball next to the package sources).
      console.log('  pnpm --dir tools/release run pack:dry-run');
      const pack = await run(
        'pnpm',
        ['--dir', 'tools/release', 'run', 'pack:dry-run'],
        projectRoot,
      );
      if (!pack.success) {
        console.error(`  pack failed:\n${pack.output}`);
        process.exit(1);
      }
    }

    const dep = local ? 'file:./openelement-element.tgz' : `^${version}`;
    const localDeps = local
      ? {
          '@openelement/element': 'file:./openelement-element.tgz',
          '@openelement/protocol': 'file:./openelement-protocol.tgz',
          '@preact/signals-core': '^1.12.1',
        }
      : { '@openelement/element': dep };

    const manifest = {
      type: 'module',
      dependencies: localDeps,
      ...(local
        ? {
            // Element's packed manifest pins the matching unpublished
            // protocol version. Reuse both root file: artifacts for that
            // transitive edge instead of asking npm for the registry copy.
            overrides: {
              '@openelement/element': '$@openelement/element',
              '@openelement/protocol': '$@openelement/protocol',
            },
          }
        : {}),
    };
    await writeFile(`${tmpDir}/package.json`, JSON.stringify(manifest, null, 2));
    if (local) {
      // The pack:dry-run artifact lands next to the package sources; the
      // consumer's file: dep expects it beside the generated package.json.
      const artifact = join(
        projectRoot,
        'packages',
        'element',
        `openelement-element-${version}.tgz`,
      );
      await copyFile(artifact, `${tmpDir}/openelement-element.tgz`);
      const protocolArtifact = join(
        projectRoot,
        'packages',
        'protocol',
        `openelement-protocol-${version}.tgz`,
      );
      await copyFile(protocolArtifact, `${tmpDir}/openelement-protocol.tgz`);
    }
    await writeFile(`${tmpDir}/smoke.mjs`, nodeSource);

    console.log('  npm install');
    const install = await run('npm', ['install'], tmpDir);
    if (!install.success) {
      console.error(`  install failed:\n${install.output}`);
      process.exit(1);
    }

    console.log('  node smoke.mjs');
    const exec = await run('node', ['smoke.mjs'], tmpDir);
    if (!exec.success) {
      console.error(`  run failed:\n${exec.output}`);
      process.exit(1);
    }
    console.log(`  ok: ${exec.output.trim().split('\n').slice(-1)[0]}`);
  } finally {
    try {
      await rm(tmpDir, { recursive: true });
    } catch {
      /* ok */
    }
  }
}

export async function exactVersionStarterSmoke(version: string): Promise<void> {
  const tmpDir = await mkdtemp(join(tmpdir(), 'openelement-smoke-starter-'));
  console.log(`\n[Exact-version starter] ${tmpDir}`);
  try {
    // The create package ships real npm bins (npm-manifest.ts CREATE_BIN);
    // the smoke installs it into the smoke root and runs the CLI through its
    // bin via npm exec — the documented consumer surface — not by reaching
    // into node_modules for the entry file. The install shares the exec cwd
    // so npm exec resolves the local node_modules/.bin shim.
    await writeFile(
      join(tmpDir, 'package.json'),
      JSON.stringify({ private: true, type: 'module' }, null, 2),
    );
    const install = await run(
      'npm',
      ['install', '--ignore-scripts', '--no-audit', '--no-fund', `@openelement/create@${version}`],
      tmpDir,
    );
    if (!install.success) throw new Error(`create install failed:\n${install.output}`);
    const create = await run('npm', ['exec', createBinName(), '--', 'starter'], tmpDir);
    if (!create.success) throw new Error(`starter generation failed:\n${create.output}`);
    const manifest = (await readJson(`${tmpDir}/starter/package.json`)) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    for (const pkg of ['router', 'element']) {
      // Caret range over the published version (owner ruling 2026-10-09):
      // the starter floats on the 1.0 line rather than pinning it exactly.
      const expected = `^${version}`;
      const actual = manifest.dependencies[`@openelement/${pkg}`];
      if (actual !== expected) {
        throw new Error(`starter dependency @openelement/${pkg}=${actual}, expected=${expected}`);
      }
    }
    // The package-manager-neutral form (alpha15+): the manifest pins `vite`
    // itself at its own release's version and carries no pnpm-only specifier,
    // and limits workspace settings to dependency overrides. A scaffold that regressed to
    // the retired Vite+ catalog form is named here, before the install. The
    // expected pin is read from `version`'s release tag, never from this
    // checkout (#1717).
    await assertStarterIsPackageManagerNeutral(
      `${tmpDir}/starter`,
      'Exact-version starter',
      await releaseLineVitePin(version),
    );
    await run('pnpm', ['install'], `${tmpDir}/starter`);
    const typecheck = await run('pnpm', ['run', 'typecheck'], `${tmpDir}/starter`);
    if (!typecheck.success) throw new Error(`starter typecheck failed:\n${typecheck.output}`);

    // The documented bootstrap ITSELF: `npm create @openelement@<version>`
    // rides npm's initializer alias, which resolves the PUBLISHED package from
    // the registry — the one layer the pre-publish probe cannot execute (it
    // proves the offline alias mapping only, probeCreateInitializerAlias).
    // This post-publish smoke is where the real alias call belongs.
    const aliasApp = 'create-alias-starter';
    const alias = await run(
      'npm',
      ['create', `@openelement@${version}`, aliasApp, '--yes'],
      tmpDir,
    );
    if (!alias.success) {
      throw new Error(`npm create @openelement@${version} failed:\n${alias.output}`);
    }
    const aliasManifest = (await readJson(`${tmpDir}/${aliasApp}/package.json`)) as {
      dependencies: Record<string, string>;
    };
    for (const pkg of ['router', 'element']) {
      const actual = aliasManifest.dependencies[`@openelement/${pkg}`];
      const expected = `^${version}`;
      if (actual !== expected) {
        throw new Error(
          `npm create @openelement@${version} generated starter dependency ` +
            `@openelement/${pkg}=${actual ?? '<missing>'}, expected=${expected}`,
        );
      }
    }
    console.log(`  ok: npm create @openelement@${version} generated the published starter`);
  } finally {
    await rm(tmpDir, { recursive: true }).catch(() => undefined);
  }
}
