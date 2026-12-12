/**
 * A18-05 ABI matrix — fresh-app installation and stock Router process execution.
 * Process completion remains distinct from ordinary nonzero product refusals.
 */

import { spawnSync, type SpawnSyncOptions, type SpawnSyncReturns } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

/** The real completion state of a child process; null is never converted into an exit code. */
export interface ProcessCompletion {
  readonly status: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly timedOut: boolean;
  readonly spawnError?: string;
}

/** How the fresh app was installed (the npm peer pin is the first fail-closed layer). */
export interface InstallReport {
  readonly mode: 'plain' | 'legacy-peer-deps';
  /** The plain attempt was refused by npm's peer/version resolution before any install happened. */
  readonly plainRefused: boolean;
  /** Only a real `ERESOLVE` or `ETARGET` refusal lets a cross-version cell bypass the pin. */
  readonly plainCode?: string;
  readonly plainOutput: string;
  readonly plain: ProcessCompletion;
  readonly installed: ProcessCompletion;
}

export interface StockBuildOutcome {
  readonly ok: boolean;
  readonly completed: boolean;
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly timedOut: boolean;
  readonly spawnError?: string;
  readonly output: string;
}

function must(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export type SpawnRunner = (
  command: string,
  args: readonly string[],
  options: SpawnSyncOptions,
) => SpawnSyncReturns<string>;

const defaultSpawnRunner: SpawnRunner = (command, args, options) =>
  spawnSync(command, args, { ...options, encoding: 'utf8' }) as SpawnSyncReturns<string>;

export interface MonitoredProcess extends ProcessCompletion {
  readonly stdout: string;
  readonly stderr: string;
}

/** Spawn without laundering timeout/signal/spawn failures into an ordinary exit code. */
export function spawnMonitored(
  command: string,
  args: readonly string[],
  options: SpawnSyncOptions & { readonly runner?: SpawnRunner },
): MonitoredProcess {
  const { runner = defaultSpawnRunner, ...spawnOptions } = options;
  const result = runner(command, args, { ...spawnOptions, encoding: 'utf8' });
  const error = result.error as (Error & { code?: string }) | undefined;
  return {
    status: result.status,
    signal: result.signal,
    timedOut: error?.code === 'ETIMEDOUT',
    spawnError: error === undefined ? undefined : error.message,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

function outputOf(result: MonitoredProcess): string {
  return `${result.stdout}\n${result.stderr}`;
}

/** Nonzero exits are valid observations; abnormal completion is never one. */
export function assertProcessExited(result: MonitoredProcess, label: string): void {
  must(
    !result.timedOut &&
      result.spawnError === undefined &&
      result.signal === null &&
      result.status !== null,
    `${label} did not complete normally (status=${String(result.status)}, ` +
      `signal=${String(result.signal)}, timedOut=${String(result.timedOut)}, ` +
      `spawnError=${result.spawnError ?? 'none'}):\n${outputOf(result)}`,
  );
}

/** Offline installation lacks a reviewed lock or a complete prefilled npm cache. */
export class OfflineInstallIncompleteError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(`offline npm install closure is incomplete: ${message}`, options);
    this.name = 'OfflineInstallIncompleteError';
  }
}

export interface InstallMatrixOptions {
  readonly cellId: string;
  readonly cacheDir: string;
  readonly offline?: boolean;
  /** Only cross-version cells may bypass a real ERESOLVE or ETARGET observation. */
  readonly allowLegacyFallback: boolean;
  readonly runner?: SpawnRunner;
  readonly timeoutMs?: number;
}

function npmCode(output: string): string | undefined {
  return /npm error code ([A-Z0-9]+)/.exec(output)?.[1];
}

function validatePackageLock(root: string, offline: boolean): void {
  const file = join(root, 'package-lock.json');
  try {
    const lock = JSON.parse(readFileSync(file, 'utf8')) as {
      lockfileVersion?: unknown;
      packages?: unknown;
    };
    must(
      typeof lock.lockfileVersion === 'number' &&
        typeof lock.packages === 'object' &&
        lock.packages !== null,
      `${file} is not an npm package lock`,
    );
  } catch (error) {
    if (offline) {
      throw new OfflineInstallIncompleteError(
        `the persisted package-lock.json is unusable: ${String(error)}`,
        {
          cause: error,
        },
      );
    }
    throw error;
  }
}

/**
 * Install from a portable lock and a prefilled npm cache. Online runs deliberately
 * regenerate and persist the lock for the current verified tarballs. Offline runs
 * can only copy that lock and execute `npm ci --offline`; ENOTCACHED or any other
 * legacy-install failure is UNRUN, never a registry fallback or a green cell.
 */
export function installMatrixApp(root: string, options: InstallMatrixOptions): InstallReport {
  const offline = options.offline === true;
  const timeout = options.timeoutMs ?? 6 * 60_000;
  const npmCache = join(options.cacheDir, 'npm-cache');
  const installDir = join(options.cacheDir, 'install-locks', options.cellId);
  const persistedLock = join(installDir, 'package-lock.json');
  const appLock = join(root, 'package-lock.json');
  const baseArgs = [
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    '--no-update-notifier',
    '--fetch-retries=1',
    '--cache',
    npmCache,
  ];
  const runNpm = (command: 'install' | 'ci', extra: readonly string[] = []): MonitoredProcess =>
    spawnMonitored('npm', [command, ...baseArgs, ...extra], {
      cwd: root,
      timeout,
      ...(offline
        ? {
            env: {
              ...process.env,
              npm_config_offline: 'true',
              npm_config_proxy: 'http://127.0.0.1:9',
              npm_config_https_proxy: 'http://127.0.0.1:9',
              HTTP_PROXY: 'http://127.0.0.1:9',
              HTTPS_PROXY: 'http://127.0.0.1:9',
              NO_PROXY: '',
              no_proxy: '',
            },
          }
        : {}),
      ...(options.runner === undefined ? {} : { runner: options.runner }),
    });

  if (offline) {
    if (!existsSync(persistedLock) || !existsSync(npmCache)) {
      throw new OfflineInstallIncompleteError(
        `cell ${options.cellId} needs both ${persistedLock} and the prefilled ${npmCache}`,
      );
    }
    copyFileSync(persistedLock, appLock);
  } else {
    rmSync(appLock, { force: true });
    const locked = runNpm('install', ['--package-lock-only', '--legacy-peer-deps']);
    assertProcessExited(locked, 'npm package-lock generation');
    must(
      locked.status === 0,
      `npm could not produce the reproducible install closure (exit ${String(locked.status)}):\n` +
        outputOf(locked),
    );
    validatePackageLock(root, false);
    mkdirSync(installDir, { recursive: true });
    const tmp = join(installDir, `package-lock.json.tmp-${String(process.pid)}`);
    copyFileSync(appLock, tmp);
    renameSync(tmp, persistedLock);
  }
  validatePackageLock(root, offline);

  const offlineArgs = offline ? ['--offline'] : [];
  const plain = runNpm('ci', offlineArgs);
  assertProcessExited(plain, `npm ci for ${options.cellId}`);
  const plainOutput = outputOf(plain);
  const plainCode = npmCode(plainOutput);
  if (plain.status === 0) {
    must(
      !options.allowLegacyFallback,
      `cross-version cell ${options.cellId} installed plainly; the expected ERESOLVE or ETARGET ` +
        'peer/version gate was not observed, so the matrix refuses to fabricate a legacy fallback',
    );
    const completion: ProcessCompletion = {
      status: plain.status,
      signal: plain.signal,
      timedOut: plain.timedOut,
    };
    return {
      mode: 'plain',
      plainRefused: false,
      plainOutput,
      plain: completion,
      installed: completion,
    };
  }

  if (!options.allowLegacyFallback) {
    if (offline && plainCode !== 'ERESOLVE') {
      throw new OfflineInstallIncompleteError(
        `plain npm ci could not satisfy the persisted lock (${String(plainCode ?? plain.status)}):\n` +
          plainOutput,
      );
    }
    throw new Error(
      `matching-version cell ${options.cellId} must install plainly, without --legacy-peer-deps ` +
        `(exit ${String(plain.status)}, code ${String(plainCode)}):\n${plainOutput}`,
    );
  }
  if (plainCode !== 'ERESOLVE' && plainCode !== 'ETARGET') {
    if (offline) {
      throw new OfflineInstallIncompleteError(
        `plain npm ci ended with ${String(plainCode ?? `exit ${String(plain.status)}`)} instead of ` +
          `the declared ERESOLVE or ETARGET:\n${plainOutput}`,
      );
    }
    throw new Error(
      `cross-version cell ${options.cellId} did not fail with an allowed ERESOLVE or ETARGET ` +
        `refusal (code ${String(plainCode)}):\n${plainOutput}`,
    );
  }

  rmSync(join(root, 'node_modules'), { recursive: true, force: true });
  const legacy = runNpm('ci', [...offlineArgs, '--legacy-peer-deps']);
  assertProcessExited(legacy, `npm ci --legacy-peer-deps for ${options.cellId}`);
  if (legacy.status !== 0 && offline) {
    throw new OfflineInstallIncompleteError(
      `npm ci --offline --legacy-peer-deps failed (${String(npmCode(outputOf(legacy)) ?? legacy.status)}):\n` +
        outputOf(legacy),
    );
  }
  must(
    legacy.status === 0,
    `npm ci --legacy-peer-deps failed in the matrix app (${String(legacy.status)}):\n` +
      outputOf(legacy),
  );
  return {
    mode: 'legacy-peer-deps',
    plainRefused: true,
    plainCode,
    plainOutput,
    plain: {
      status: plain.status,
      signal: plain.signal,
      timedOut: plain.timedOut,
    },
    installed: {
      status: legacy.status,
      signal: legacy.signal,
      timedOut: legacy.timedOut,
    },
  };
}

/** Run the INSTALLED Router build CLI (the stock product path) in the app. */
export function runStockBuild(
  root: string,
  options: { readonly runner?: SpawnRunner; readonly timeoutMs?: number } = {},
): StockBuildOutcome {
  const result = spawnMonitored(
    process.execPath,
    [join(root, 'node_modules/@openelement/router/src/cli/build.js')],
    {
      cwd: root,
      timeout: options.timeoutMs ?? 5 * 60_000,
      ...(options.runner === undefined ? {} : { runner: options.runner }),
    },
  );
  const completed =
    !result.timedOut &&
    result.spawnError === undefined &&
    result.signal === null &&
    result.status !== null;
  return {
    ok: completed && result.status === 0,
    completed,
    exitCode: result.status,
    signal: result.signal,
    timedOut: result.timedOut,
    spawnError: result.spawnError,
    output: outputOf(result),
  };
}

/** A coded refusal is valid only after real process completion. */
export function matchesStockBuildRefusal(
  build: StockBuildOutcome,
  code: string | undefined,
): boolean {
  return (
    build.completed &&
    !build.ok &&
    code !== undefined &&
    extractDiagnosticCode(build.output) === code
  );
}

/** The first component-ABI diagnostic token in one log/string. */
export function extractDiagnosticCode(text: string): string | undefined {
  return (
    /OEIR_COMPONENT_PACKAGE_[A-Z_]+/.exec(text)?.[0] ??
    /OE_[A-Z_]*(?:PACKAGE|COMPONENT)[A-Z_]*/.exec(text)?.[0]
  );
}
