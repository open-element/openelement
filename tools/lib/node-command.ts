import process from 'node:process';
import { constants } from 'node:os';
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { normalizeSpawnCommand } from 'tinyexec';

type RunCommandOptions = Pick<CommandOptions, 'env' | 'stdin' | 'stdout' | 'stderr' | 'signal'> & {
  cwd?: string | URL;
};

interface RunWithOutputResult {
  success: boolean;
  code: number;
  stdout: string;
  stderr: string;
}

/** Resolve a string|URL cwd to the string the spawn layer takes. */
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

type RunWithOutputOptions = Pick<RunCommandOptions, 'cwd' | 'env' | 'signal' | 'stdin'>;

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
 * Throws with the command line, exit code, and captured stdout+stderr on failure.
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

export interface CommandResult {
  success: boolean;
  /** Exit code, or 128 + signal number when a signal terminated the child. */
  code: number;
  /** Terminating signal name, else null. */
  signal: string | null;
  stdout: Uint8Array;
  stderr: Uint8Array;
}

type CommandStdio = 'piped' | 'inherit' | 'null';

interface CommandOptions {
  args?: string[];
  cwd?: string;
  /** Merged over the parent environment; undefined values are omitted. */
  env?: Record<string, string | undefined>;
  /** Abort kills the child (SIGTERM); the wait resolves, it does not reject. */
  signal?: AbortSignal;
  /** Kill the child (SIGTERM) after this many milliseconds; wait still resolves. */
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

/**
 * Open the child immediately for callers that own its output and lifecycle.
 * Delegates cross-platform command normalization (Windows `.cmd`/`.bat` shims,
 * shebangs, argument quoting) to `tinyexec`'s `normalizeSpawnCommand`.
 */
export function spawnCommandChild(
  command: string,
  options: Omit<CommandOptions, 'timeoutMs'> & { detached?: boolean } = {},
): ChildProcess {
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
  const normalized = normalizeSpawnCommand(command, args, {
    cwd,
    env: childEnv,
    signal,
    detached,
    stdio: [NODE_STDIO[stdin], NODE_STDIO[stdout], NODE_STDIO[stderr]],
  });
  return spawn(normalized.command, [...normalized.args], normalized.options);
}

/**
 * Wait for a child process and resolve with the repository's canonical status
 * shape (`128 + signal` on signal termination; spawn errors reject).
 */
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
    if (stdout === 'piped' && child.stdout) {
      child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
    }
    if (stderr === 'piped' && child.stderr) {
      child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));
    }
    const status = await new Promise<{ code: number | null; signal: string | null }>(
      (resolve, reject) => {
        child.on('error', (error: Error) => {
          if (!effectiveSignal?.aborted) reject(error);
        });
        child.on('close', (code, sig) => resolve({ code, signal: sig }));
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
