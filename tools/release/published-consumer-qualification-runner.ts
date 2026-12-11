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
import { admitsRelease } from './published-consumer-gate.ts';
import {
  type QualificationReport,
  type StepReport,
  nodeConsumerManifest,
  parseQualificationOptions,
  tail,
  writeReport,
} from './published-consumer-options.ts';
import { cdnAvailabilityDecision, npmAvailabilityDecision } from './published-consumer-registry.ts';
import { releaseLineStarterContract } from './published-consumer-release-line.ts';
import {
  assertPublishedStarterInstall,
  preparePublishedStarter,
  runtimeOnlyStarterManifest,
} from './published-consumer-install.ts';
import {
  NODE_ELEMENT_SMOKE_SOURCE,
  NODE_RUNTIME_SMOKE_SOURCE,
  VITE_SMOKE_SOURCE,
} from './published-consumer-runtime.ts';

export async function qualificationMain(args: readonly string[]): Promise<void> {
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
        ['install', '--ignore-scripts', '--no-audit', '--no-fund'],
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

      const cdn = await cdnAvailabilityDecision(options.version);
      report.availability.jsDelivr = cdn;
      console.log(`[published-consumer] jsDelivr: ${cdn.verdict}: ${cdn.reason}`);
      if (!admitsRelease(cdn)) throw new Error(cdn.reason);
    }
  } finally {
    await writeReport(options.reportPath, report);
    await rm(root, { recursive: true }).catch(() => undefined);
  }

  console.log(`[published-consumer] ${options.mode} qualification passed for ${options.version}`);
}
