/**
 * consumer-packaged-server.ts — the consumer lifecycle server of the
 * packed-artifact consumer harness (tools/release/consumer-packaged-native.ts).
 *
 * Boots one long-running packed-app server (dev or cli/start) in its own
 * process group, waits for the first probe over the wire, asserts the
 * documented routes, runs an optional browser matrix while it is up, and stops
 * the whole group; plus the dev-session page polling, source-edit and
 * port-closed assertions it serves.
 */

import { setTimeout as delay } from 'node:timers/promises';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { formatError } from '@openelement/element';
import { SERVER_READY_TIMEOUT_MS, reservePort } from './consumer-packaged-process.ts';
import { startConsumerProcess, waitForConsumerServer } from './consumer-process-tree.ts';

/**
 * One consumer lifecycle server: reserve a port, boot the packed app's
 * dev/start command, wait until it answers the first probe over the wire,
 * assert every `[path, marker]` probe, optionally run the browser matrix while
 * the server is up, then stop the whole process group.
 *
 * A green exit alone is not lifecycle evidence: the packed artifacts must
 * actually serve the documented routes. The starter and ui-app harnesses each
 * spelled this server lifecycle out twice (and drifted in the failure path);
 * this is the one implementation both now call.
 */
interface ConsumerServerExercise {
  label: string;
  /**
   * Command + argv for one launch. The reserved port is passed in so servers
   * configured by CLI flag (vite dev) and by env (cli/start) share the
   * lifecycle.
   */
  launch: (port: number) => { command: string; args: string[] };
  cwd: string;
  /** Extra environment merged over process.env, under the OPEN_ELEMENT_* pins. */
  env?: Record<string, string>;
  /** `[path, marker]` probes asserted over the wire once the server answers. */
  probes: ReadonlyArray<readonly [string, string]>;
  /** Runs while the server is up, after the HTTP probes (the browser matrix). */
  afterReady?: (baseUrl: string) => Promise<void>;
}

export function npmServerScript(mode: 'dev' | 'start'): ConsumerServerExercise['launch'] {
  return (port) => ({
    command: 'npm',
    args:
      mode === 'dev'
        ? ['run', 'dev', '--', '--host', '127.0.0.1', '--port', String(port), '--strictPort']
        : ['run', 'start'],
  });
}

export async function exerciseServer(spec: ConsumerServerExercise): Promise<number> {
  const { label, cwd, probes } = spec;
  const port = await runConsumerServer(
    label,
    spec.launch,
    cwd,
    spec.env,
    probes[0]![0],
    async (baseUrl) => {
      for (const [path, marker] of probes) {
        const response = await fetch(`${baseUrl}${path}`, {
          signal: AbortSignal.timeout(SERVER_READY_TIMEOUT_MS),
        });
        const body = await response.text();
        if (response.status !== 200 || !body.includes(marker)) {
          throw new Error(
            `${label} probe ${path} failed: status=${response.status}, missing marker ${marker}`,
          );
        }
      }
      if (spec.afterReady) await spec.afterReady(baseUrl);
    },
  );
  console.log(`${label} passed (port ${port}).`);
  return port;
}

/** Run a packed consumer script and return its port after teardown. */
export function withServer(
  label: string,
  script: string,
  argsFor: (port: number) => string[],
  cwd: string,
  probe: (baseUrl: string) => Promise<void>,
  packageManager: 'npm' | 'pnpm' = 'pnpm',
): Promise<number> {
  return runConsumerServer(
    label,
    (port) => ({
      command: packageManager,
      args: ['run', script, ...(packageManager === 'npm' ? ['--'] : []), ...argsFor(port)],
    }),
    cwd,
    undefined,
    '/',
    probe,
  );
}

async function runConsumerServer(
  label: string,
  launch: ConsumerServerExercise['launch'],
  cwd: string,
  env: ConsumerServerExercise['env'],
  readyPath: string,
  probe: (baseUrl: string) => Promise<void>,
): Promise<number> {
  const port = await reservePort();
  const { command, args } = launch(port);
  await using server = await startConsumerProcess(command, args, {
    cwd,
    serverPort: port,
    env: { ...env, OPEN_ELEMENT_PORT: String(port), OPEN_ELEMENT_HOST: '127.0.0.1' },
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  await waitForConsumerServer(server, baseUrl + readyPath, label, SERVER_READY_TIMEOUT_MS);
  try {
    await probe(baseUrl);
  } catch (error) {
    throw new Error(`${label}: ${String(error)}\n${server.output().slice(-12_000)}`, {
      cause: error,
    });
  }
  return port;
}

export function assertIncludes(haystack: string, needle: string, label: string): void {
  if (!haystack.includes(needle)) {
    throw new Error(`Packed consumer assertion failed (${label}): missing ${needle}`);
  }
}

/**
 * Poll one dev-server page until the expected state holds or the deadline
 * passes. A timed-out poll throws — a source edit that never reaches the
 * served document is a FAIL, never a silent PASS; an injected error that
 * keeps answering 200 with stale content is a FAIL for the same reason.
 */
export async function pollDevPage(
  baseUrl: string,
  path: string,
  expect: { status?: number; present?: string[]; absent?: string[] },
  label: string,
  timeoutMs = 60_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let last = 'no response yet';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}${path}`);
      const body = await response.text();
      const statusOk = response.status === (expect.status ?? 200);
      const missing = (expect.present ?? []).filter((marker) => !body.includes(marker));
      const leaked = (expect.absent ?? []).filter((marker) => body.includes(marker));
      if (statusOk && missing.length === 0 && leaked.length === 0) return;
      last = `status=${response.status}, missing=[${missing.join(', ')}], leaked=[${leaked.join(
        ', ',
      )}]`;
    } catch (error) {
      last = formatError(error);
    }
    await delay(300);
  }
  throw new Error(`${label}: page state not reached within ${timeoutMs}ms (last: ${last})`);
}

/**
 * Replace `from` with `to` in one materialized consumer source file. The edit
 * target must be present and the replacement absent beforehand — otherwise
 * the dev-feedback proof could pass against content that never changed.
 */
export function editConsumerSource(tmp: string, path: string, from: string, to: string): string {
  const file = join(tmp, path);
  const text = readFileSync(file, 'utf8');
  if (!text.includes(from)) {
    throw new Error(`dev feedback edit: ${path} does not contain the expected source ${from}`);
  }
  if (text.includes(to)) {
    throw new Error(
      `dev feedback edit: ${path} already contains ${to} — the proof would be vacuous`,
    );
  }
  writeFileSync(file, text.replace(from, to));
  return text;
}
