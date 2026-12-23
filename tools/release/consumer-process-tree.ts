/** Process trees owned by packed-consumer qualification. */
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createConnection } from 'node:net';
import { win32 } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { promisify } from 'node:util';
import { spawnCommandChild } from '../lib/node-command.ts';

const STOP_GRACE_MS = 2_000;
const FORCE_STOP_MS = 5_000;
const runFile = promisify(execFile);
const isWindows = process.platform === 'win32';

interface ExitStatus {
  code: number | null;
  signal: NodeJS.Signals | null;
}

interface ConsumerProcess extends AsyncDisposable {
  readonly exit: ExitStatus | undefined;
  readonly closed: Promise<ExitStatus>;
  output(): string;
}

export async function waitForProcessClose(
  closed: Promise<ExitStatus>,
  timeoutMs: number,
): Promise<ExitStatus | undefined> {
  const timer = new AbortController();
  try {
    return await Promise.race([closed, pause(timeoutMs, undefined, { signal: timer.signal })]);
  } finally {
    timer.abort();
  }
}

async function killWindowsTree(pid: number): Promise<void> {
  const root = process.env.SystemRoot;
  if (!root || !/^[a-z]:[\\/]/i.test(root)) {
    throw new Error('an absolute Windows SystemRoot is required to stop the consumer process tree');
  }
  await runFile(win32.join(root, 'System32', 'taskkill.exe'), ['/T', '/F', '/PID', String(pid)], {
    timeout: FORCE_STOP_MS,
    windowsHide: true,
  });
}

function signalProcessGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}

/** Check a fresh TCP connection without reusing an HTTP keep-alive socket. */
async function verifyPortReleased(port: number): Promise<void> {
  const deadline = Date.now() + STOP_GRACE_MS;
  while (Date.now() < deadline) {
    const socket = createConnection({ host: '127.0.0.1', port });
    try {
      await once(socket, 'connect', {
        signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
      });
    } catch (error) {
      const detail = error as NodeJS.ErrnoException;
      if (detail.code === 'ECONNREFUSED') return;
      if (detail.name !== 'AbortError') throw error;
    } finally {
      socket.destroy();
    }
    await pause(100);
  }
  throw new Error(`127.0.0.1:${port} did not refuse connections after teardown`);
}

export async function startConsumerProcess(
  command: string,
  args: string[],
  options: {
    cwd: string;
    env?: Record<string, string>;
    stdin?: 'inherit' | 'null';
    serverPort?: number;
  },
): Promise<ConsumerProcess> {
  const { serverPort, ...launch } = options;
  const child = spawnCommandChild(command, {
    stdin: 'null',
    ...launch,
    // Package runners can expose repository dependencies to isolated consumers.
    env: { ...launch.env, NODE_PATH: '' },
    args,
    // On POSIX the detached child leads a process group. Windows uses its
    // process tree as identified by the root PID, without a separate console.
    detached: !isWindows,
  });
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  child.stdout?.on('data', (chunk: Buffer) => stdout.push(chunk));
  child.stderr?.on('data', (chunk: Buffer) => stderr.push(chunk));

  let exit: ExitStatus | undefined;
  let failure: Error | undefined;
  child.once('exit', (code, signal) => {
    exit = { code, signal };
  });
  child.on('error', (error: Error) => {
    failure = error;
  });
  child.stdout?.on('error', (error: Error) => {
    failure ??= error;
  });
  child.stderr?.on('error', (error: Error) => {
    failure ??= error;
  });
  const closed = new Promise<ExitStatus>((resolve) => {
    child.once('close', (code, signal) => resolve({ code, signal }));
  });
  try {
    await once(child, 'spawn');
  } catch (error) {
    await waitForProcessClose(closed, FORCE_STOP_MS);
    throw new Error(`Could not start ${command}: ${String(error)}`, { cause: error });
  }
  const pid = child.pid!;

  const stop = async () => {
    try {
      if (isWindows) {
        if (exit === undefined) await killWindowsTree(pid);
      } else {
        signalProcessGroup(pid, 'SIGTERM');
        if (!(await waitForProcessClose(closed, STOP_GRACE_MS))) {
          signalProcessGroup(pid, 'SIGKILL');
        }
      }
      if (!(await waitForProcessClose(closed, FORCE_STOP_MS))) {
        throw new Error(`process or inherited output pipes stayed open for ${FORCE_STOP_MS}ms`);
      }
      // Foreground server scripts keep their process roots alive. If an
      // escaped descendant survives without inherited pipes, a successful
      // child close alone cannot establish that teardown finished.
      if (serverPort !== undefined) await verifyPortReleased(serverPort);
      if (failure) throw failure;
    } catch (error) {
      throw new Error(`Could not stop ${command} (pid ${pid}): ${String(error)}`, { cause: error });
    } finally {
      // A teardown failure must not also leave the harness waiting on the
      // process or inherited pipes after it reports the error.
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.unref();
    }
  };

  let stopping: Promise<void> | undefined;
  return {
    get exit() {
      return exit;
    },
    closed,
    output: () => Buffer.concat(stdout).toString('utf8') + Buffer.concat(stderr).toString('utf8'),
    [Symbol.asyncDispose]: () => (stopping ??= stop()),
  };
}

/** Wait for a response and consume its body within the readiness deadline. */
export async function waitForConsumerServer(
  server: ConsumerProcess,
  url: string,
  label: string,
  timeoutMs: number,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && server.exit === undefined) {
    try {
      const remaining = Math.max(1, deadline - Date.now());
      const response = await fetch(url, {
        signal: AbortSignal.timeout(Math.min(remaining, 5_000)),
      });
      await response.text();
      return;
    } catch {
      await pause(150);
    }
  }
  const exit = server.exit;
  const reason =
    exit === undefined
      ? `did not become ready within ${timeoutMs}ms`
      : `exited before becoming ready (code=${exit.code}, signal=${exit.signal})`;
  throw new Error(`${label} ${reason}: ${url}\n${server.output().slice(-12_000)}`);
}
