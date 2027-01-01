import process from 'node:process';
import { expect, test } from 'vitest';
import { runWithOutput, spawnCommand } from './node-command.ts';

const SLEEP_ARGS = ['-e', 'setTimeout(() => {}, 10_000)'];

test('spawnCommand kills the child on timeout and resolves with the signal status', async () => {
  const result = await spawnCommand(process.execPath, { args: SLEEP_ARGS, timeoutMs: 100 });
  expect(result.success).toBe(false);
  expect(result.signal).toBe('SIGTERM');
  expect(result.code).toBe(143);
});

test('spawnCommand combines an external abort signal with the timeout signal', async () => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30);
  try {
    const result = await spawnCommand(process.execPath, {
      args: SLEEP_ARGS,
      signal: controller.signal,
      timeoutMs: 5_000,
    });
    expect(result.success).toBe(false);
    expect(result.signal).toBe('SIGTERM');
    expect(result.code).toBe(143);
  } finally {
    clearTimeout(timer);
  }
});

test('runWithOutput captures stdout and reports the exit status', async () => {
  const result = await runWithOutput(process.execPath, ['-e', 'console.log("ok")']);
  expect(result).toEqual({ success: true, code: 0, stdout: 'ok\n', stderr: '' });
});
