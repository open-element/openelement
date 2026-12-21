import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { reservePort, runProcess } from './consumer-packaged-process.ts';
import { startConsumerProcess, waitForConsumerServer } from './consumer-process-tree.ts';

test('a scratch consumer cannot resolve packages through the runner NODE_PATH', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-consumer-path-'));
  try {
    await writeFile(join(dir, 'oe-parent-only.cjs'), 'module.exports = 1');
    const result = await runProcess(
      process.execPath,
      [
        '-e',
        "require('node:assert').throws(() => require.resolve('oe-parent-only.cjs'), { code: 'MODULE_NOT_FOUND' })",
      ],
      dir,
      { env: { NODE_PATH: dir } },
    );
    expect(result.success, result.output).toBe(true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a package script forwards arguments and releases its grandchild server port on disposal', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'oe consumer process '));
  try {
    await writeFile(
      join(cwd, 'package.json'),
      JSON.stringify({
        private: true,
        scripts: { serve: 'node serve.mjs' },
      }),
    );
    await writeFile(
      join(cwd, 'serve.mjs'),
      `import { spawn } from 'node:child_process';
const [port, marker] = process.argv.slice(2);
const script = \`import { createServer } from 'node:http';
const [port, marker] = process.argv.slice(1);
process.on('SIGTERM', () => {});
const server = createServer((request, response) => response.end(marker));
server.listen(Number(port), '127.0.0.1');
setTimeout(() => process.exit(0), 20_000);
\`;
const child = spawn(process.execPath, ['--input-type=module', '-e', script, port, marker], { stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 1));`,
    );
    const port = await reservePort();
    const url = `http://127.0.0.1:${port}`;
    {
      await using app = await startConsumerProcess(
        'pnpm',
        ['run', 'serve', String(port), 'expected marker'],
        { cwd, serverPort: port },
      );
      await waitForConsumerServer(app, url, 'packed fixture server', 10_000);
      expect(await (await fetch(url, { signal: AbortSignal.timeout(5_000) })).text()).toBe(
        'expected marker',
      );
    }
    const socket = createConnection({ host: '127.0.0.1', port });
    socket.setTimeout(5_000, () => socket.destroy(new Error('TCP connection timed out')));
    try {
      await expect(once(socket, 'connect')).rejects.toMatchObject({ code: 'ECONNREFUSED' });
    } finally {
      socket.destroy();
    }
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}, 30_000);

test('an exited launcher with a surviving listener fails its teardown check', async () => {
  const port = await reservePort();
  const url = `http://127.0.0.1:${port}`;
  const listener = `import { createServer } from 'node:http';
const server = createServer((request, response) => {
  response.end('orphan fixture');
  if (request.url === '/stop') server.close(() => process.exit(0));
});
server.listen(${port}, '127.0.0.1');
setTimeout(() => process.exit(0), 15_000);`;
  const launcher = `import { spawn } from 'node:child_process';
spawn(process.execPath, ['--input-type=module', '-e', ${JSON.stringify(listener)}], {
  detached: true,
  stdio: 'ignore',
}).unref();`;
  const app = await startConsumerProcess(
    process.execPath,
    ['--input-type=module', '-e', launcher],
    {
      cwd: tmpdir(),
      serverPort: port,
    },
  );
  try {
    expect(await app.closed).toEqual({ code: 0, signal: null });
    await expect
      .poll(
        async () => {
          try {
            return await (await fetch(url, { signal: AbortSignal.timeout(1_000) })).text();
          } catch {
            return undefined;
          }
        },
        { timeout: 5_000 },
      )
      .toBe('orphan fixture');
    await expect(app[Symbol.asyncDispose]()).rejects.toThrow(
      'did not refuse connections after teardown',
    );
  } finally {
    // The intentionally detached fixture is outside the owned foreground
    // process tree. Ask it to stop over its test-only HTTP endpoint.
    await fetch(url + '/stop', { signal: AbortSignal.timeout(1_000) }).catch(() => {});
  }
}, 15_000);

test('a missing executable fails with its spawn error', async () => {
  await expect(
    startConsumerProcess(join(tmpdir(), 'oe nonexistent process executable'), [], {
      cwd: tmpdir(),
    }),
  ).rejects.toMatchObject({ cause: { code: 'ENOENT' } });
});

test('bounded command waits report a timeout and preserve ordinary exit output', async () => {
  const result = await runProcess(
    process.execPath,
    ['-e', 'setInterval(() => {}, 1000)'],
    tmpdir(),
    {
      timeoutMs: 150,
    },
  );
  expect(result).toMatchObject({ success: false, timedOut: true });
  expect(result.output).toContain('Timed out after 150ms');

  const failed = await runProcess(
    process.execPath,
    ['-e', "console.log('captured stdout'); console.error('captured stderr'); process.exit(2)"],
    tmpdir(),
  );
  expect(failed).toMatchObject({ success: false, timedOut: false });
  expect(failed.output).toContain('captured stdout');
  expect(failed.output).toContain('captured stderr');
});
