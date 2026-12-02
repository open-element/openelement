/**
 * Contract tests for `tools/repo/node-command.ts` — the shapes importers
 * actually rely on.
 *
 * The win32 spawn-planner unit suite lives in node-command.test.ts. This file
 * pins the process semantics instead: exit codes, signal termination, abort
 * propagation, env inheritance/merge, stdout/stderr capture and spawn-failure
 * handling. Every assertion here was written against the call sites that
 * depend on the behaviour (check-coverage's native-crash retry, the
 * packed-consumer timeout harness, run-in/gate exit-code pass-through) so a
 * future reshuffle of the module cannot silently change the observable
 * contract.
 */
import { spawnSync } from 'node:child_process';
import { afterEach, expect, test } from 'vitest';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { spawnCommand, spawnCommandSync } from './node-command.ts';
import { classifyTestExit, describeNativeCrash } from './check-coverage.ts';

const NODE = process.execPath;
const isWindows = process.platform === 'win32';
const selfTerminate = isWindows ? { code: 1, signal: null } : { code: 143, signal: 'SIGTERM' };
const decoder = new TextDecoder();

afterEach(() => {
  delete process.env.OE_N1_CONTRACT_MARK;
});

test('clean exit resolves with success, code 0 and a null signal', async () => {
  const result = await spawnCommand(NODE, { args: ['-e', 'process.exit(0)'] });
  expect(result.success).toBe(true);
  expect(result.code).toEqual(0);
  expect(result.signal).toEqual(null);
  expect(result.stdout.length).toEqual(0);
  expect(result.stderr.length).toEqual(0);
});

test('run-in forwards inherited stdout and stderr through its process boundary', async () => {
  const cwd = resolve(import.meta.dirname, '../..');
  const runIn = join(cwd, 'tools', 'repo', 'run-in.ts');
  const result = await spawnCommand(NODE, {
    cwd,
    args: [
      runIn,
      '--root',
      cwd,
      '--',
      NODE,
      '-e',
      "console.log('stdout'); console.error('stderr');",
    ],
  });
  expect(result.success).toBe(true);
  expect(decoder.decode(result.stdout).trim()).toBe('stdout');
  expect(decoder.decode(result.stderr).trim()).toBe('stderr');
});

test('non-zero exit resolves with the child code and success false', async () => {
  const result = await spawnCommand(NODE, { args: ['-e', 'process.exit(7)'] });
  expect(result.success).toBe(false);
  expect(result.code).toEqual(7);
  expect(result.signal).toEqual(null);
});

test('self-termination preserves Node exit status on each platform', async () => {
  const terminated = await spawnCommand(NODE, {
    args: ['-e', "process.kill(process.pid, 'SIGTERM')"],
    stdout: 'inherit',
    stderr: 'inherit',
  });
  // POSIX reports a signal; Windows emulates process.kill(pid) with
  // TerminateProcess and the parent sees an ordinary nonzero exit.
  expect(terminated).toMatchObject({ success: false, ...selfTerminate });

  const killed = await spawnCommand(NODE, {
    args: ['-e', "process.kill(process.pid, 'SIGKILL')"],
  });
  expect(killed).toMatchObject({
    success: false,
    ...(isWindows ? { code: 1, signal: null } : { code: 137, signal: 'SIGKILL' }),
  });
});

test('the native abort exit status and coverage retry classification are preserved (#1278)', async () => {
  const args = ['-e', 'process.abort()'];
  const abort = await spawnCommand(NODE, { args });
  expect(abort.success).toBe(false);
  if (isWindows) {
    const native = spawnSync(NODE, args);
    expect(native.error).toBeUndefined();
    expect(native.status).not.toBeNull();
    expect(native.status).not.toBe(0);
    expect(native.signal).toBeNull();
    expect(abort).toMatchObject({ code: native.status, signal: null });
  } else {
    expect(abort).toMatchObject({ code: 134, signal: 'SIGABRT' });
    expect(describeNativeCrash(abort.code)).toContain('SIGABRT');
  }
  // The classifier separately accepts the conventional POSIX exit code even
  // when the Windows runner cannot generate a POSIX signal exit itself.
  expect(classifyTestExit(134)).toEqual('native-crash');
  expect(classifyTestExit(1)).toEqual('test-failure');
  expect(classifyTestExit(0)).toEqual('ok');
});

test('abort kills the child with SIGTERM and still resolves', async () => {
  // A caller-directed abort uses Node's child handle. Unlike process.kill on
  // a Windows PID, the ChildProcess records the requested signal for close.
  const controller = new AbortController();
  const pending = spawnCommand(NODE, {
    args: ['-e', 'setInterval(() => {}, 1000)'],
    signal: controller.signal,
  });
  setTimeout(() => controller.abort(), 200);
  const result = await pending;
  expect(result.success).toBe(false);
  expect(result.signal).toEqual('SIGTERM');
  expect(result.code).toEqual(143);

  // An abort that fires before the child spawns resolves the same way
  // (node emits an ABORT_ERR 'error' event plus a SIGTERM close; the helper
  // must not surface the error as a rejection).
  const preAborted = new AbortController();
  preAborted.abort();
  const early = await spawnCommand(NODE, {
    args: ['-e', 'setInterval(() => {}, 1000)'],
    signal: preAborted.signal,
  });
  expect(early.success).toBe(false);
  expect(early.signal).toEqual('SIGTERM');
  expect(early.code).toEqual(143);
});

test('spawn failure rejects with the underlying node error', async () => {
  await expect(spawnCommand('oe-n1-definitely-missing-binary', {})).rejects.toMatchObject({
    code: 'ENOENT',
  });
});

test('env: absent inherits the parent, a passed env merges over it and overrides', async () => {
  process.env.OE_N1_CONTRACT_MARK = 'parent';
  const script =
    'console.log(JSON.stringify({mark:process.env.OE_N1_CONTRACT_MARK??null,' +
    'path:typeof process.env.PATH==="string"&&process.env.PATH.length>0}))';

  const inherited = await spawnCommand(NODE, { args: ['-e', script] });
  expect(JSON.parse(decoder.decode(inherited.stdout))).toEqual({ mark: 'parent', path: true });

  const merged = await spawnCommand(NODE, {
    args: ['-e', script],
    env: { OE_N1_CONTRACT_MARK: 'merged' },
  });
  expect(JSON.parse(decoder.decode(merged.stdout))).toEqual({ mark: 'merged', path: true });

  const empty = await spawnCommand(NODE, { args: ['-e', script], env: {} });
  expect(JSON.parse(decoder.decode(empty.stdout))).toEqual({ mark: 'parent', path: true });
});

test('piped stdout/stderr are captured; ignored streams yield empty buffers', async () => {
  const script = "process.stdout.write('out');process.stderr.write('err')";
  const captured = await spawnCommand(NODE, { args: ['-e', script] });
  expect(decoder.decode(captured.stdout)).toEqual('out');
  expect(decoder.decode(captured.stderr)).toEqual('err');

  const ignored = await spawnCommand(NODE, {
    args: ['-e', script],
    stdout: 'null',
    stderr: 'null',
  });
  expect(ignored.stdout.length).toEqual(0);
  expect(ignored.stderr.length).toEqual(0);
  expect(ignored.success).toBe(true);
});

test('spawnCommandSync captures output and throws on a missing binary', () => {
  const result = spawnCommandSync(NODE, {
    args: ['-e', "process.stdout.write('sync-out')"],
  });
  expect(result.success).toBe(true);
  expect(decoder.decode(result.stdout)).toEqual('sync-out');

  const terminated = spawnCommandSync(NODE, {
    args: ['-e', "process.kill(process.pid, 'SIGTERM')"],
  });
  expect(terminated).toMatchObject({ success: false, ...selfTerminate });

  expect(() => spawnCommandSync('oe-n1-definitely-missing-binary', {})).toThrow();
});
