/**
 * consumer-packaged-process.ts — the subprocess and port primitives of the
 * packed-artifact consumer harness (tools/release/consumer-packaged-shared.ts).
 *
 * One bounded subprocess runner shared by every packaged consumer
 * leg, the consumers' convenience runners, the ephemeral-port reservation, and
 * the hermetic-resolution check that keeps a scratch consumer resolving through
 * its own node_modules instead of back into the repository.
 */

import { createServer } from 'node:net';
import { readdirSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { startConsumerProcess, waitForProcessClose } from './consumer-process-tree.ts';

export const repoRoot = resolve(import.meta.dirname!, '../..');
// Generous ceilings for the real SSG build and cold-cache vite/dev server
// boots; a hung packed router must fail the harness instead of stalling CI
// forever (same contract as consumer-packaged-starter.ts).
// Staging, the install, server probes and teardown share one session and ordering
// contract. The artifact checks consume only files and leave that lifecycle here.

export const BUILD_TIMEOUT_MS = 10 * 60_000;
export const TYPES_TIMEOUT_MS = 5 * 60_000;
export const SERVER_READY_TIMEOUT_MS = 3 * 60_000;
export const BROWSER_TIMEOUT_MS = 5 * 60_000;

export interface ProcessRunResult {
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

export interface ProcessRunOptions {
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
 * The consumer harnesses' one convenience runner: `runProcess` with the
 * timeout/env knobs in a single options object. Every consumer script used to
 * carry its own pass-through `run(...)` re-spelling this call (and two of them
 * disagreed on the parameter order).
 */
export function runConsumer(
  command: string,
  args: string[],
  cwd: string,
  options: ProcessRunOptions = {},
): Promise<ProcessRunResult> {
  return runProcess(command, args, cwd, options);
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
): Promise<void> {
  const result = await runProcess(command, args, cwd);
  if (!result.success) throw new Error(result.output);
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
 * A packed consumer must resolve its dependencies through the scratch
 * project's node_modules, never back into the repository (a workspace link
 * would qualify source, not the packed artifact). One implementation, three
 * consumers: the starter, the UI appliance and the UnoCSS leg each had their
 * own copy.
 */
export async function assertConsumerDoesNotResolveIntoRepository(
  nodeModules: string,
  consumer: string,
): Promise<void> {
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
  for (const path of candidates) {
    const resolved = await realpath(path).catch(() => path);
    const fromRepo = relative(repoRoot, resolved);
    if (!isAbsolute(fromRepo) && fromRepo !== '..' && !fromRepo.startsWith(`..${sep}`)) {
      throw new Error(
        `${consumer} resolved a dependency into the repository: ${path} -> ${resolved}`,
      );
    }
  }
}
