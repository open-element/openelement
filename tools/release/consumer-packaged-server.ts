/**
 * consumer-packaged-server.ts — the consumer lifecycle server of the
 * packed-artifact consumer harness (tools/release/consumer-packaged-shared.ts).
 *
 * Boots one long-running packed-app server (dev or cli/start) in its own
 * process group, waits for the first probe over the wire, asserts the
 * documented routes, runs an optional browser matrix while it is up, and stops
 * the whole group; plus the dev-session page polling, source-edit and
 * port-closed assertions it serves.
 */

import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { formatError } from '@openelement/element';
import { SERVER_READY_TIMEOUT_MS, reservePort } from './consumer-packaged-process.ts';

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
export interface ConsumerServerExercise {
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

export async function exerciseServer(spec: ConsumerServerExercise): Promise<number> {
  const { label, cwd, env = {}, probes } = spec;
  const port = await reservePort();
  const { command, args } = spec.launch(port);
  const server = spawn(command, args, {
    cwd,
    env: {
      ...process.env,
      ...env,
      OPEN_ELEMENT_PORT: String(port),
      OPEN_ELEMENT_HOST: '127.0.0.1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    // Own process group: the stop below must signal pnpm's node/sh
    // grandchildren (vite, cli/start) too, not just pnpm — orphaned
    // grandchildren keep the inherited stdio pipes open and the piped-output
    // pumps keep this process from ever exiting the success path (observed on
    // macOS; the same teardown contract as withServer above).
    detached: true,
  });
  let exited = false;
  server.addListener('exit', () => {
    exited = true;
  });
  const stdoutChunks: Uint8Array[] = [];
  const stderrChunks: Uint8Array[] = [];
  void (async () => {
    for await (const chunk of server.stdout!) stdoutChunks.push(chunk);
  })();
  void (async () => {
    for await (const chunk of server.stderr!) stderrChunks.push(chunk);
  })();
  const stdoutText = () =>
    new TextDecoder().decode(Buffer.concat(stdoutChunks.map((c) => Buffer.from(c))));
  const stderrText = () =>
    new TextDecoder().decode(Buffer.concat(stderrChunks.map((c) => Buffer.from(c))));
  try {
    const baseUrl = `http://127.0.0.1:${port}`;
    let ready = false;
    const deadline = Date.now() + SERVER_READY_TIMEOUT_MS;
    while (Date.now() < deadline && !exited) {
      try {
        const response = await fetch(`${baseUrl}${probes[0]![0]}`);
        await response.text();
        ready = true;
        break;
      } catch {
        await new Promise((resolveWait) => setTimeout(resolveWait, 150));
      }
    }
    if (!ready) {
      throw new Error(
        `${label} did not become ready within ${SERVER_READY_TIMEOUT_MS}ms:\n${stdoutText()}\n${stderrText()}`,
      );
    }
    for (const [path, marker] of probes) {
      const response = await fetch(`${baseUrl}${path}`);
      const body = await response.text();
      if (response.status !== 200 || !body.includes(marker)) {
        throw new Error(
          `${label} probe ${path} failed: status=${response.status}, missing marker ${marker}`,
        );
      }
    }
    if (spec.afterReady) await spec.afterReady(baseUrl);
    console.log(`${label} passed (port ${port}).`);
  } catch (error) {
    // Preserve the server-side cause of a failed probe (the dev leg's KR-10
    // regression surfaces as SSR output, not as an exit code).
    const failure = error instanceof Error ? error : new Error(String(error));
    failure.message = `${failure.message}\n${stdoutText().slice(-8000)}\n${stderrText().slice(-8000)}`;
    throw failure;
  } finally {
    if (!exited) {
      try {
        // Negative pid: signal the whole process group (see detached above).
        process.kill(-server.pid!, 'SIGTERM');
      } catch {
        // process group already gone
      }
    }
    await new Promise((resolveSettled) => {
      if (exited) resolveSettled(null);
      else server.addListener('exit', () => resolveSettled(null));
    });
  }
  return port;
}

/**
 * Boot one long-running server (a consumer package.json script through pnpm:
 * the vite dev server or cli/start), wait for it to answer HTTP, run the
 * probe callback against it, then stop it. A green exit alone is not
 * lifecycle evidence: the packed artifacts must actually serve the documented
 * routes over the wire.
 * `argsFor` receives the reserved port so servers configured by CLI flag (the
 * vite dev server) and by env (cli/start) share this lifecycle.
 * Resolves to the port so callers can assert the port is freed after stop.
 */
export async function withServer(
  label: string,
  script: string,
  argsFor: (port: number) => string[],
  cwd: string,
  probe: (baseUrl: string) => Promise<void>,
): Promise<number> {
  const port = await reservePort();
  const server = spawn('pnpm', ['run', script, ...argsFor(port)], {
    cwd,
    env: { ...process.env, OPEN_ELEMENT_PORT: String(port), OPEN_ELEMENT_HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    // Own process group: the stop below must signal pnpm's node/sh
    // grandchildren (vite, cli/start) too, not just pnpm. Orphaned
    // grandchildren keep the inherited stdio pipes open, and the piped-output
    // pumps below keep this process alive — the success path never exits
    // (same teardown contract as the packed-starter harness).
    detached: true,
  });
  let exited = false;
  server.addListener('exit', () => {
    exited = true;
  });

  const stdoutChunks: Uint8Array[] = [];
  const stderrChunks: Uint8Array[] = [];
  void (async () => {
    for await (const chunk of server.stdout!) stdoutChunks.push(chunk);
  })();
  void (async () => {
    for await (const chunk of server.stderr!) stderrChunks.push(chunk);
  })();
  const stdoutText = () =>
    new TextDecoder().decode(Buffer.concat(stdoutChunks.map((c) => Buffer.from(c))));
  const stderrText = () =>
    new TextDecoder().decode(Buffer.concat(stderrChunks.map((c) => Buffer.from(c))));
  let failure: unknown;
  try {
    const baseUrl = `http://127.0.0.1:${port}`;
    let ready = false;
    const deadline = Date.now() + SERVER_READY_TIMEOUT_MS;
    while (Date.now() < deadline && !exited) {
      try {
        const response = await fetch(`${baseUrl}/`);
        await response.text();
        ready = true;
        break;
      } catch {
        await new Promise((resolveWait) => setTimeout(resolveWait, 150));
      }
    }
    if (!ready) {
      throw new Error(`${label} did not become ready within ${SERVER_READY_TIMEOUT_MS}ms`);
    }
    await probe(baseUrl);
  } catch (error) {
    failure = error;
  } finally {
    if (!exited) {
      try {
        // Negative pid: signal the whole process group (see detached above).
        process.kill(-server.pid!, 'SIGTERM');
      } catch {
        // process group already gone
      }
    }
    await new Promise((resolveSettled) => {
      if (exited) resolveSettled(null);
      else server.addListener('exit', () => resolveSettled(null));
    });
  }
  if (failure) {
    // Preserve the server-side cause of a failed dev/build probe. Drain only
    // after stopping the process; awaiting live pipes on a readiness timeout
    // would itself hang qualification forever.
    throw new Error(
      `${label}: ${String(failure)}\n${stdoutText().slice(-12000)}\n${stderrText().slice(-12000)}`,
      { cause: failure },
    );
  }
  return port;
}

export function assertIncludes(haystack: string, needle: string, label: string): void {
  if (!haystack.includes(needle)) {
    throw new Error(`Packed consumer assertion failed (${label}): missing ${needle}`);
  }
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolveWait) => setTimeout(resolveWait, ms));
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

/** After a dev server stops, its port must refuse connections (no leftover). */
export async function assertPortClosed(
  port: number,
  label: string,
  timeoutMs = 30_000,
): Promise<void> {
  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/`);
      await response.text();
      await delay(200);
    } catch {
      return;
    }
  }
  throw new Error(`${label}: ${baseUrl} still answers after stop — server or port leaked`);
}
