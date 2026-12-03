/**
 * published-consumer-qualification-runner.ts — the qualification matrix runner
 * of tools/release/published-consumer-qualification.ts.
 *
 * Exercises the currently published support distribution from a clean
 * temporary directory and writes the portable JSON report CI uploads even when
 * a platform-specific command fails.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runWithOutput } from '../lib/process.ts';
import {
  type QualificationReport,
  type StepReport,
  createBinName,
  nodeConsumerManifest,
  parseQualificationOptions,
  tail,
  writeReport,
} from './published-consumer-options.ts';
import { releaseLineStarterContract } from './published-consumer-release-line.ts';
import {
  assertPublishedStarterInstall,
  preparePublishedStarter,
  runtimeOnlyStarterManifest,
} from './published-consumer-install.ts';
import { NODE_RUNTIME_SMOKE_SOURCE, VITE_SMOKE_SOURCE } from './published-consumer-smoke.ts';

export async function qualificationMain(): Promise<void> {
  const options = parseQualificationOptions(process.argv.slice(2));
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
      stderr: tail(result.stderr),
      stdout: tail(result.stdout),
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
      // The create package declares its npm bins in the packed manifest
      // (npm-manifest.ts CREATE_BIN); the qualification installs the published
      // package into the scratch root and runs the CLI through its real bin —
      // `npm exec <bin>` resolves the local node_modules/.bin shim (which is
      // why the install shares the exec cwd), never the entry file directly
      // (same contract consumer-packaged-starter exercises).
      await writeFile(
        join(root, 'package.json'),
        JSON.stringify({ private: true, type: 'module' }, null, 2),
      );
      await runStep(
        'install the published create CLI',
        'npm',
        [
          'install',
          '--ignore-scripts',
          '--no-audit',
          '--no-fund',
          `@openelement/create@${options.version}`,
        ],
        root,
      );
      await runStep(
        'generate exact-version starter',
        'npm',
        ['exec', createBinName(), '--', 'starter', '--no-install'],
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

      const production = join(root, 'starter-production');
      await mkdir(production);
      await writeFile(join(production, 'package.json'), manifest);
      await runStep(
        'install production starter dependencies',
        'npm',
        ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'],
        production,
      );
      await assertPublishedStarterInstall(production, options.version, release, 'production');

      const runtimeOnly = join(root, 'starter-runtime-only');
      await mkdir(runtimeOnly);
      await writeFile(join(runtimeOnly, 'package.json'), runtimeOnlyStarterManifest(manifest));
      await runStep(
        'install runtime-only starter dependencies',
        'npm',
        ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'],
        runtimeOnly,
      );
      await assertPublishedStarterInstall(runtimeOnly, options.version, release, 'runtime-only');
      for (const task of ['typecheck', 'test', 'build']) {
        await runStep(`starter ${task}`, 'pnpm', ['run', task], starter);
      }
    }

    if (options.mode === 'runtime' || options.mode === 'all') {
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
        ['install', '--ignore-scripts', '--no-audit', '--no-fund'],
        nodeConsumer,
      );
      await runStep('Node ESM public runtime execution', 'node', ['smoke.mjs'], nodeConsumer);
      await runStep(
        'Node ESM router/vite entry execution',
        'node',
        ['vite-entry.mjs'],
        nodeConsumer,
      );
    }
  } finally {
    await writeReport(options.reportPath, report);
    await rm(root, { recursive: true }).catch(() => undefined);
  }

  console.log(`[published-consumer] ${options.mode} qualification passed for ${options.version}`);
}

// ---------------------------------------------------------------------------
// Pre-publish create-initializer alias probe (offline; local tarball)
// ---------------------------------------------------------------------------
//
// The documented bootstrap is `npm create @openelement <name>`: npm's
// initializer alias maps the bare scope to `@openelement/create` and installs
// and runs that package's bin through npm exec. Two layers of that surface are
// separable, and only one is coverable before the version is published:
//
// - Alias RESOLUTION (`@openelement` -> `@openelement/create@<tag>`): proven
//   offline against a cold npm cache. The probe runs `npm create
//   @openelement` with `--offline` and asserts the failed resolution NAMES
//   `@openelement/create` — that is npm's alias mapping and nothing more.
// - Alias EXECUTION cannot be covered pre-publish: npm resolves the package
//   from the registry, so with the candidate version unpublished the only
//   honest pre-publish outcome is the cold-cache failure the probe records
//   (see the internal working ledger, not published). The post-publish smoke runs
//   the real alias where the registry exists.
// - Equivalent EXECUTION: `npm exec --yes --package=<local tarball> -- <bin>`
//   is the install-and-run mechanism npm's own init uses, fed the packed
//   candidate instead of a registry specifier. It runs fully offline and
//   generates a real app from the artifact under qualification.
// - Packed CLI + printed usage: the tarball is extracted and `node
//   <tarball>/src/cli.js` runs with no arguments; its usage line must equal
//   the canonical command string the create package exports (#1414).
