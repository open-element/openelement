import { startConsumerProcess, waitForProcessClose } from './consumer-process-tree.ts';
import { relativePathWithin } from '../lib/relative-path-within.ts';
import { pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';
import { readFile, realpath } from 'node:fs/promises';
import { DEV_SERVER_DEPENDENCY_OVERRIDES } from '../../packages/create/src/version.ts';
import { findPackageJSON } from 'node:module';
import { readdirSync } from 'node:fs';
import { createServer } from 'node:net';

/** Fixture installs must not execute dependency scripts or request npm audit data. */
export const CONSUMER_NPM_FLAGS = ['--ignore-scripts', '--no-audit', '--no-fund'] as const;

/**
 * consumer-packaged-process.ts — the subprocess and port primitives of the
 * packed-artifact consumer harness (tools/release/consumer-packaged-native.ts).
 *
 * One bounded subprocess runner shared by every packaged consumer
 * leg, the consumers' convenience runners, the ephemeral-port reservation, and
 * the hermetic-resolution check that keeps a scratch consumer resolving through
 * its own node_modules instead of back into the repository.
 */

export const repoRoot = resolve(import.meta.dirname!, '../..');

/** Verify the dependencies reached from the consumer's real dev-server install. */
export async function assertInstalledDevServerOverrides(consumer: string): Promise<void> {
  const appManifest = pathToFileURL(join(consumer, 'package.json'));
  const devServer = findPackageJSON('@hono/vite-dev-server', appManifest);
  if (devServer === undefined)
    throw new Error(`Packed consumer dev server is missing: ${consumer}`);
  const devServerUrl = pathToFileURL(await realpath(devServer));
  for (const [name, pinned] of Object.entries(DEV_SERVER_DEPENDENCY_OVERRIDES)) {
    const manifest = findPackageJSON(name, devServerUrl);
    const version =
      manifest === undefined ? undefined : JSON.parse(await readFile(manifest, 'utf8')).version;
    if (version !== pinned) {
      throw new Error(`Packed consumer dev server resolves ${name}@${version}; expected ${pinned}`);
    }
  }
}
// Generous ceilings for the real SSG build and cold-cache vite/dev server
// boots; a hung packed router must fail the harness instead of stalling CI
// forever (same contract as consumer-packaged-starter.ts).
// Staging, the install, server probes and teardown share one session and ordering
// contract. The artifact checks consume only files and leave that lifecycle here.

export const NPM_INSTALL_TIMEOUT_MS = 20 * 60_000;
export const BUILD_TIMEOUT_MS = 10 * 60_000;
export const TYPES_TIMEOUT_MS = 5 * 60_000;
export const SERVER_READY_TIMEOUT_MS = 3 * 60_000;
const BROWSER_TIMEOUT_MS = 5 * 60_000;

interface ProcessRunResult {
  success: boolean;
  output: string;
  /**
   * True when the harness aborted the child because `timeoutMs` elapsed
   * (the abort is the harness's decision, not the program's exit status).
   * Optional so existing `{ success, output }` constructors keep working;
   * consumers that classify failures must check it BEFORE inspecting output,
   * because a killed Playwright probe's last line is the teardown error
   * ("Target page, context or browser has been closed"), not the cause.
   */
  timedOut?: boolean;
}

interface ProcessRunOptions {
  /** Stop the process tree after this many ms (defaults to the build deadline). */
  timeoutMs?: number;
  /** Merged over the parent environment (node-command semantics). */
  env?: Record<string, string>;
}

/** Run a packed consumer command with output capture and a bounded lifetime. */
export async function runProcess(
  command: string,
  args: string[],
  cwd: string,
  options: ProcessRunOptions = {},
): Promise<ProcessRunResult> {
  const { timeoutMs = BUILD_TIMEOUT_MS, env } = options;
  const child = await startConsumerProcess(command, args, { cwd, env, stdin: 'inherit' });
  let status;
  try {
    status = await waitForProcessClose(child.closed, timeoutMs);
  } finally {
    await child[Symbol.asyncDispose]();
  }
  if (!status) {
    return {
      success: false,
      timedOut: true,
      output: `Timed out after ${timeoutMs}ms: ${command} ${args.join(' ')}\n${child.output()}`,
    };
  }
  return { success: status.code === 0, output: child.output(), timedOut: false };
}

/**
 * Run a consumer command and fail on a non-zero exit, carrying the child's
 * combined output as the error message (the element authoring proof's
 * contract).
 */
export async function runConsumerOrThrow(
  command: string,
  args: string[],
  cwd: string,
): Promise<string> {
  const result = await runProcess(command, args, cwd);
  if (!result.success) throw new Error(`${command} ${args.join(' ')} failed:\n${result.output}`);
  return result.output;
}

// Let the OS choose from its ephemeral range (same rationale as
// consumer-packaged-starter.ts: fixed ranges collide with parallel CI jobs).
export function reservePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('listening', () => {
      const addr = probe.address() as { port: number };
      probe.close(() => resolve(addr.port));
    });
    probe.once('error', reject);
    probe.listen({ port: 0, host: '127.0.0.1' });
  });
}

/**
 * A packed consumer must resolve dependencies through its scratch node_modules.
 * When the proof names required packages, resolve those paths strictly.
 */
export async function assertConsumerDoesNotResolveIntoRepository(
  nodeModules: string,
  consumer: string,
  options: { requiredPackages?: readonly string[]; repositoryRoot?: string } = {},
): Promise<void> {
  const { requiredPackages, repositoryRoot = repoRoot } = options;
  const physicalRoot = await realpath(repositoryRoot);
  const candidates =
    requiredPackages?.map((name) => join(nodeModules, name)) ?? dependencyPaths(nodeModules);
  for (const path of candidates) {
    const resolved = requiredPackages
      ? await realpath(path)
      : await realpath(path).catch(() => null);
    const fromRepo =
      resolved === null
        ? relativePathWithin(repositoryRoot, path)
        : relativePathWithin(physicalRoot, resolved);
    if (fromRepo !== undefined) {
      throw new Error(
        `${consumer} resolved a dependency into the repository: ${path} -> ${resolved ?? path}`,
      );
    }
  }
}

function dependencyPaths(nodeModules: string): string[] {
  const candidates: string[] = [];
  for (const entry of readdirSync(nodeModules, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const path = join(nodeModules, entry.name);
    if (entry.name.startsWith('@') && entry.isDirectory()) {
      for (const nested of readdirSync(path, { withFileTypes: true })) {
        candidates.push(join(path, nested.name));
      }
    } else {
      candidates.push(path);
    }
  }
  return candidates;
}

/** Drive an existing product suite against an isolated installed app. */
export async function runPackedBrowsers(
  cwd: string,
  script: string,
  url: string,
  outputDir: string,
  {
    args = [],
    variant = 'production',
  }: { args?: string[]; variant?: 'dev' | 'ui' | 'production' | 'unocss' | 'unocss-dev' } = {},
) {
  const result = await runProcess(
    'pnpm',
    ['run', script, '--output', outputDir, ...args],
    join(repoRoot, cwd),
    {
      timeoutMs: BROWSER_TIMEOUT_MS,
      env: { OE_PACKED_SERVER_PORT: new URL(url).port, OE_PACKED_VARIANT: variant },
    },
  );
  if (!result.success) {
    const kind = result.timedOut
      ? 'PROBE-TIMEOUT'
      : /Timeout \d+ms exceeded|Test timeout|Timed out/i.test(result.output)
        ? 'PROBE-WAIT-TIMEOUT'
        : 'ASSERTION-FAILURE';
    throw new Error(`[${kind}] ${cwd} ${variant} ${url}\n${result.output}`);
  }
  console.log(result.output);
}
