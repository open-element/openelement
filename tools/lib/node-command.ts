import process from 'node:process';
import { win32 } from 'node:path';
import { constants } from 'node:os';
import { statSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export type RunCommandOptions = Pick<
  CommandOptions,
  'env' | 'stdin' | 'stdout' | 'stderr' | 'signal'
> & { cwd?: string | URL };

export interface RunWithOutputResult {
  success: boolean;
  code: number;
  stdout: string;
  stderr: string;
}

/** Resolve a string|URL cwd to the string the spawn layer takes. A URL cwd is
 * honored via fileURLToPath — never silently dropped (M-T3). */
function resolveCwd(cwd: string | URL | undefined): string | undefined {
  if (cwd === undefined) return undefined;
  return typeof cwd === 'string' ? cwd : fileURLToPath(cwd);
}

/** Run a command and stream stdio by default. Throws on non-zero exit. */
export async function runCommand(
  command: string,
  args: string[],
  options: RunCommandOptions = {},
): Promise<void> {
  const { cwd, env, stdin = 'inherit', stdout = 'inherit', stderr = 'inherit', signal } = options;
  const effectiveCwd = resolveCwd(cwd);
  console.log(`$ ${[command, ...args].join(' ')}${effectiveCwd ? `  # cwd=${effectiveCwd}` : ''}`);
  const status = await spawnCommand(command, {
    args,
    cwd: effectiveCwd,
    env,
    signal,
    stdin,
    stdout,
    stderr,
  });
  if (!status.success) {
    throw new Error(`Command failed with exit code ${status.code}: ${command} ${args.join(' ')}`);
  }
}

export type RunWithOutputOptions = Pick<RunCommandOptions, 'cwd' | 'env' | 'signal' | 'stdin'>;

/** Run a command capturing stdout/stderr and return the result without throwing. */
export async function runWithOutput(
  command: string,
  args: string[],
  options: RunWithOutputOptions = {},
): Promise<RunWithOutputResult> {
  const { cwd, env, signal } = options;
  const result = await spawnCommand(command, {
    args,
    cwd: resolveCwd(cwd),
    stdin: options.stdin,
    env,
    signal,
    stdout: 'piped',
    stderr: 'piped',
  });
  const decoder = new TextDecoder();
  return {
    success: result.success,
    code: result.code,
    stdout: decoder.decode(result.stdout),
    stderr: decoder.decode(result.stderr),
  };
}

/**
 * Run a command (git, gh, ...) capturing stdout; returns stdout on success.
 * Throws with the command line, exit code, and captured stdout+stderr on
 * failure. Release-flow diagnostics rely on this exact error shape.
 */
export async function runCaptured(
  command: string[],
  options: RunWithOutputOptions = {},
): Promise<string> {
  const result = await runWithOutput(command[0], command.slice(1), options);
  if (!result.success) {
    throw new Error(
      `${command.join(' ')} failed with exit ${result.code}\n${result.stdout}${result.stderr}`,
    );
  }
  return result.stdout;
}

/**
 * First-party subprocess helper over node:child_process.
 *
 * `spawnCommand` / `spawnCommandSync` wait for a child process and resolve
 * with the repository's canonical status shape. The semantics are explicit
 * here because importers depend on them:
 *
 * - The local tool caller chooses the executable, working directory, and child
 *   environment. Direct launches pass an argument array to Node. Windows batch
 *   launches validate and quote each token before calling the system cmd.exe.
 * - A child that exits non-zero or is killed by a signal resolves with
 *   `success: false`; only a spawn failure (missing binary, ENOENT/EACCES)
 *   rejects (async) or throws (sync). Callers treat "could not start"
 *   differently from "ran and failed".
 * - `code` is the child's exit code, or the shell-conventional
 *   `128 + signal number` when a signal killed it (SIGTERM -> 143, SIGKILL ->
 *   137). The arithmetic is kept deliberately, not as residue: check-coverage's
 *   native-crash retry classifies exits >= 128 (`check-coverage.ts`, issue
 *   #1278), run-in/gate pass `code` to process.exit where node's `code: null`
 *   would exit 0, and the release harnesses print it in failure diagnostics.
 *   node-command.test.ts pins the numbers and the classifier link.
 * - `signal` carries the terminating signal name reported by Node, else null.
 *   Windows commands terminated via a PID can report only a nonzero exit
 *   code. Do not infer a signal from that code.
 * - A passed `env` merges over the parent environment (node's raw option
 *   replaces it wholesale and would drop PATH); an absent/empty env inherits
 *   the parent untouched.
 * - Default stdio: stdin `inherit`, stdout/stderr `piped`. Piped streams are
 *   collected into `stdout`/`stderr`; inherited/ignored streams yield empty
 *   Uint8Arrays.
 * - Aborting the `signal` option kills the child with SIGTERM and the wait
 *   STILL RESOLVES (status 128 + SIGTERM); the packed-consumer timeout harness
 *   depends on that to report a timeout instead of an AbortError. Re-verified
 *   on Node 24 by node-command.test.ts.
 * - On win32 only, extension-less commands resolve through PATH x PATHEXT
 *   (planWin32Spawn below) so `.cmd` shims like npm/pnpm execute; POSIX
 *   behavior is untouched.
 */

export interface CommandResult {
  success: boolean;
  /** Exit code, or 128 + signal number when a signal terminated the child. */
  code: number;
  /** Terminating signal name, else null. */
  signal: string | null;
  stdout: Uint8Array;
  stderr: Uint8Array;
}

export type CommandStdio = 'piped' | 'inherit' | 'null';

export interface CommandOptions {
  args?: string[];
  cwd?: string;
  /**
   * Merged over the parent environment; undefined values are omitted,
   * matching node's own child_process env handling.
   */
  env?: Record<string, string | undefined>;
  /** Abort kills the child (SIGTERM); the wait resolves, it does not reject. */
  signal?: AbortSignal;
  /**
   * Kill the child (SIGTERM) after this many milliseconds. The wait resolves
   * with the SIGTERM status exactly like an abort; spawn failures still reject
   * (async) or throw (sync). Useful for harness subprocesses whose callers
   * cannot carry a signal (sync spawn sites).
   */
  timeoutMs?: number;
  stdin?: 'inherit' | 'null';
  stdout?: CommandStdio;
  stderr?: CommandStdio;
}

const NODE_STDIO: Record<CommandStdio, 'pipe' | 'inherit' | 'ignore'> = {
  piped: 'pipe',
  inherit: 'inherit',
  null: 'ignore',
};

function signalNumber(signal: string): number {
  const signals = constants.signals as Record<string, number>;
  return signals[signal] ?? 0;
}

/**
 * node close-status -> repository status shape. See the module header for why
 * `128 + signal` stays: the mapping is a proven caller dependency, pinned by
 * node-command.test.ts.
 */
function exitStatus(
  code: number | null,
  signal: string | null,
): { code: number; signal: string | null; success: boolean } {
  if (signal !== null) {
    return { code: 128 + signalNumber(signal), signal, success: false };
  }
  return { code: code ?? 1, signal: null, success: code === 0 };
}

function mergedEnv(env: CommandOptions['env']): NodeJS.ProcessEnv | undefined {
  if (!env || Object.keys(env).length === 0) return undefined;
  return { ...process.env, ...env };
}

// ---------------------------------------------------------------------------
// win32 spawn planning: npm/pnpm are .cmd shims
// ---------------------------------------------------------------------------

/** The spawn target a command resolves to (win32 only; posix always yields null). */
export interface SpawnPlan {
  args: string[];
  file: string;
  /**
   * Pass windowsVerbatimArguments: the command line is fully pre-quoted, so
   * node must join file+args verbatim instead of applying its MSVCRT quoting
   * (whose `\"` escapes cmd.exe does not parse).
   */
  verbatim: boolean;
}

/** The env keys win32 resolution reads (injectable for tests). */
export interface Win32SpawnEnv {
  PATH?: string;
  PATHEXT?: string;
}

/**
 * Case-insensitive environment read. Windows environment blocks are
 * case-insensitive (`Path`/`PATH`/`path` are one variable), while a plain JS
 * object built from `{...process.env, ...override}` preserves whatever case
 * the parent happened to use and is therefore case-SENSITIVE. Reading PATH /
 * PATHEXT through a literal `env.PATH` is how the packed-starter consumer's
 * `spawn npm` failed with ENOENT on the Windows gate (run 46440860409): the
 * runner's block spells it `Path`, the lookalike key `PATH` was absent, the
 * win32 planner found no candidates and fell back to a raw spawn of `npm`.
 */
function envRead(env: Win32SpawnEnv, name: 'PATH' | 'PATHEXT'): string | undefined {
  const direct = env[name];
  if (direct !== undefined) return direct;
  const lower = name.toLowerCase();
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() !== lower) continue;
    const value = (env as Record<string, string | undefined>)[key];
    if (value !== undefined) return value;
  }
  return undefined;
}

const DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD';

/**
 * Quote a batch-command token. Percent expansion happens inside quotes, and a
 * batch shim may reinsert the token when it forwards its arguments. Reject
 * embedded quotes and line breaks so the surrounding quotes stay intact.
 */
function quoteForCmd(arg: string): string {
  if (/[%"\r\n]/.test(arg) || arg.includes('\0')) {
    throw new Error('cannot pass percent signs, quotes, line breaks, or NUL through cmd.exe');
  }
  return arg === '' || /[\s&|<>^()]/.test(arg) ? `"${arg}"` : arg;
}

function cmdShellPlan(
  resolved: string,
  args: readonly string[],
  systemRoot: string | undefined,
): SpawnPlan {
  if (!systemRoot || !/^[a-z]:[\\/]/i.test(systemRoot)) {
    throw new Error('an absolute Windows SystemRoot is required to start a batch shim');
  }
  const line = [resolved, ...args].map(quoteForCmd).join(' ');
  // Skip AutoRun, disable delayed expansion, and strip only the outer quotes.
  return {
    args: ['/d', '/s', '/v:off', '/c', `"${line}"`],
    file: win32.join(systemRoot, 'System32', 'cmd.exe'),
    verbatim: true,
  };
}

/**
 * Resolve an extension-less command the way cmd.exe would (PATH x PATHEXT) and
 * return the spawn target:
 *
 * - `.exe`/`.com` hit → direct spawn with an argument array, like POSIX.
 * - `.cmd`/`.bat` hit → system `cmd.exe` wrapper. npm
 *   and pnpm on win32 are `.cmd` shims: CreateProcess appends only `.exe`, and
 *   node refuses to spawn `.cmd`/`.bat` without a shell (the CVE-2024-27980
 *   EINVAL hardening), so a resolved shim must go through cmd.exe. Blanket
 *   `shell: true` was rejected on purpose: it drags every extension-less
 *   command's args through cmd parsing; resolution keeps the shell scoped to
 *   the shim class that genuinely requires it.
 * - An explicitly selected absolute `.cmd`/`.bat` (such as the workspace's
 *   own vp shim) uses the same system `cmd.exe` plan.
 * - No hit or another explicit path/extension → null: CreateProcess keeps
 *   its own PATH + `.exe` search. POSIX also returns null.
 */
export function planWin32Spawn(
  command: string,
  args: readonly string[],
  platform: string,
  env: Win32SpawnEnv,
  isFile: (path: string) => boolean,
  context: { cwd?: string; systemRoot?: string },
): SpawnPlan | null {
  if (platform !== 'win32') return null;
  if (win32.isAbsolute(command) && /\.(?:bat|cmd)$/i.test(command)) {
    return cmdShellPlan(command, args, context.systemRoot);
  }
  if (/[:\\/]/.test(command) || /\.[^\\/]+$/.test(command)) return null;
  const cwd = context.cwd ?? process.cwd();
  const extensions = (envRead(env, 'PATHEXT') ?? DEFAULT_PATHEXT).split(';');
  for (const rawDir of (envRead(env, 'PATH') ?? '').split(';')) {
    // Legacy PATH entries may carry surrounding quotes.
    const dir = rawDir.replace(/^"(.*)"$/, '$1');
    if (dir === '') continue;
    for (const ext of extensions) {
      if (!/^\.(?:com|exe|bat|cmd)$/i.test(ext)) continue;
      // Probe and execute the same absolute path even when the child changes cwd.
      const candidate = win32.resolve(cwd, dir, command + ext);
      if (!isFile(candidate)) continue;
      return /^\.(exe|com)$/i.test(ext)
        ? { args: [...args], file: candidate, verbatim: false }
        : cmdShellPlan(candidate, args, context.systemRoot);
    }
  }
  return null;
}

/** Production file probe for planWin32Spawn: existence + regular file. */
function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * Resolution against the environment the child will actually see (a passed env
 * merges over the parent and may retarget PATH), not the parent's alone.
 */
function spawnPlanFor(
  command: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv | undefined,
  cwd: string | undefined,
): SpawnPlan | null {
  // Per-child environment overrides may select a tool through PATH. The system
  // interpreter is part of the parent process's Windows installation.
  return planWin32Spawn(command, args, process.platform, env ?? process.env, isFile, {
    cwd,
    systemRoot: process.env.SystemRoot,
  });
}

/** Combine a caller signal with an optional timeout into one abort signal. */
function timeoutSignal(
  timeoutMs: number | undefined,
  signal: AbortSignal | undefined,
): { signal: AbortSignal | undefined; clear: () => void } {
  if (timeoutMs === undefined) return { signal, clear: () => {} };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const combined =
    signal === undefined ? controller.signal : AbortSignal.any([signal, controller.signal]);
  return { signal: combined, clear: () => clearTimeout(timer) };
}

/** Open the child immediately for callers that own its output and lifecycle. */
export function spawnCommandChild(
  command: string,
  options: Omit<CommandOptions, 'timeoutMs'> & { detached?: boolean } = {},
) {
  const {
    args = [],
    cwd,
    env,
    signal,
    stdin = 'inherit',
    stdout = 'piped',
    stderr = 'piped',
    detached,
  } = options;
  const childEnv = mergedEnv(env);
  const plan = spawnPlanFor(command, args, childEnv, cwd);
  return spawn(plan?.file ?? command, plan?.args ?? args, {
    cwd,
    env: childEnv,
    signal,
    detached,
    stdio: [NODE_STDIO[stdin], NODE_STDIO[stdout], NODE_STDIO[stderr]],
    ...(plan?.verbatim ? { argv0: `"${plan.file}"`, windowsVerbatimArguments: true } : {}),
  });
}

export async function spawnCommand(
  command: string,
  options: CommandOptions = {},
): Promise<CommandResult> {
  const { timeoutMs, signal, stdout = 'piped', stderr = 'piped', ...childOptions } = options;
  const { signal: effectiveSignal, clear } = timeoutSignal(timeoutMs, signal);
  try {
    const child = spawnCommandChild(command, {
      ...childOptions,
      signal: effectiveSignal,
      stdout,
      stderr,
    });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    const out = child.stdout;
    const err = child.stderr;
    if (stdout === 'piped' && out) out.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
    if (stderr === 'piped' && err) err.on('data', (chunk: Buffer) => stderrChunks.push(chunk));
    const status = await new Promise<{ code: number | null; signal: string | null }>(
      (resolve, reject) => {
        child.on('error', (error: Error) => {
          // An aborted child on node 24 emits an ABORT_ERR 'error' event and a
          // SIGTERM 'close' (observed in both orders); the wait below must resolve
          // with the SIGTERM status, so the abort path never rejects. A genuine
          // spawn failure (ENOENT/EACCES) rejects.
          if (!effectiveSignal?.aborted) reject(error);
        });
        child.on('close', (code, sig) => {
          resolve({ code, signal: sig });
        });
      },
    );
    const result = exitStatus(status.code, status.signal);
    return {
      ...result,
      stdout: stdout === 'piped' ? Buffer.concat(stdoutChunks) : new Uint8Array(0),
      stderr: stderr === 'piped' ? Buffer.concat(stderrChunks) : new Uint8Array(0),
    };
  } finally {
    clear();
  }
}

/** Synchronous sibling of `spawnCommand`: same shape, throws on spawn failure. */
export function spawnCommandSync(command: string, options: CommandOptions = {}): CommandResult {
  const {
    args = [],
    cwd,
    env,
    signal,
    timeoutMs,
    stdin = 'inherit',
    stdout = 'piped',
    stderr = 'piped',
  } = options;
  const childEnv = mergedEnv(env);
  const plan = spawnPlanFor(command, args, childEnv, cwd);
  const result = spawnSync(plan?.file ?? command, plan?.args ?? args, {
    cwd,
    env: childEnv,
    signal,
    ...(timeoutMs === undefined ? {} : { timeout: timeoutMs }),
    stdio: [NODE_STDIO[stdin], NODE_STDIO[stdout], NODE_STDIO[stderr]],
    ...(plan?.verbatim ? { argv0: `"${plan.file}"`, windowsVerbatimArguments: true } : {}),
  });
  // A spawn failure (ENOENT/EACCES) throws with the underlying node error; a
  // timeout is a termination, not a spawn failure, and resolves like an abort.
  if (result.error) {
    if ((result.error as NodeJS.ErrnoException).code === 'ETIMEDOUT') {
      return {
        ...exitStatus(null, 'SIGTERM'),
        stdout: stdout === 'piped' ? (result.stdout ?? new Uint8Array(0)) : new Uint8Array(0),
        stderr: stderr === 'piped' ? (result.stderr ?? new Uint8Array(0)) : new Uint8Array(0),
      };
    }
    throw result.error;
  }
  const status = exitStatus(result.status, result.signal);
  return {
    ...status,
    stdout: stdout === 'piped' ? (result.stdout ?? new Uint8Array(0)) : new Uint8Array(0),
    stderr: stderr === 'piped' ? (result.stderr ?? new Uint8Array(0)) : new Uint8Array(0),
  };
}
