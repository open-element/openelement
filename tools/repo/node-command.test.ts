import process from 'node:process';
import { vpExecutable } from './vp-run-form.ts';
import {
  planWin32Spawn as planSpawn,
  spawnCommand,
  spawnCommandSync,
  type Win32SpawnEnv,
} from '../lib/node-command.ts';
import { expect, test, afterEach } from 'vitest';
import { resolve, win32 } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { classifyTestExit, describeNativeCrash } from './check-coverage.ts';
import { spawnSync } from 'node:child_process';

/**
 * planWin32Spawn unit coverage (defect: `spawn npm ENOENT` on win32 — npm/pnpm
 * are `.cmd` shims that CreateProcess cannot execute without a shell).
 *
 * The planner is pure and injectable (platform, env, file probe), so the whole
 * win32 surface is exercised here on POSIX hosts; the POSIX path itself is
 * asserted to be a no-op.
 */

const DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD';
const systemRoot = 'C:\\Windows';
const systemCmd = win32.join(systemRoot, 'System32', 'cmd.exe');
const batchFlags = ['/d', '/s', '/v:off', '/c'];
const { join } = win32;

function planWin32Spawn(
  command: string,
  args: readonly string[],
  platform: string,
  env: Win32SpawnEnv,
  isFile: (path: string) => boolean,
) {
  return planSpawn(command, args, platform, env, isFile, { systemRoot });
}

/** File probe over an explicit candidate set (exact strings, case-sensitive). */
function files(...candidates: string[]): (path: string) => boolean {
  return (path) => candidates.includes(path);
}

test('planWin32Spawn is a no-op on POSIX platforms', () => {
  const everything = () => true;
  expect(
    planWin32Spawn(
      'npm',
      ['install'],
      'linux',
      { PATH: 'C:\\tools', PATHEXT: DEFAULT_PATHEXT },
      everything,
    ),
  ).toEqual(null);
  expect(planWin32Spawn('npm', ['install'], 'darwin', { PATH: 'C:\\tools' }, everything)).toEqual(
    null,
  );
});

test('planWin32Spawn leaves explicit native paths untouched', () => {
  const everything = () => true;
  const env = { PATH: 'C:\\tools', PATHEXT: DEFAULT_PATHEXT };
  expect(planWin32Spawn('node.exe', ['--version'], 'win32', env, everything)).toEqual(null);
  expect(planWin32Spawn('node_modules/.bin/vite', ['build'], 'win32', env, everything)).toEqual(
    null,
  );
  expect(planWin32Spawn('C:\\tools\\tool', [], 'win32', env, everything)).toEqual(null);
  expect(planWin32Spawn('C:tool', [], 'win32', env, everything)).toEqual(null);
});

test('planWin32Spawn wraps an explicitly selected absolute batch shim', () => {
  const shim = 'C:\\repo with spaces\\node_modules\\.bin\\vp.cmd';
  const env = { PATH: 'C:\\other-tools', PATHEXT: DEFAULT_PATHEXT };
  expect(planWin32Spawn(shim, ['run', 'site:build'], 'win32', env, files())).toEqual({
    file: systemCmd,
    args: [...batchFlags, `""${shim}" run site:build"`],
    verbatim: true,
  });
});

test.runIf(process.platform === 'win32')('executes the workspace vp.cmd shim', async () => {
  const cwd = resolve(import.meta.dirname, '../..');
  const result = await spawnCommand(vpExecutable(cwd), { cwd, args: ['--version'] });
  expect(result.success, Buffer.from(result.stderr).toString()).toBe(true);
  expect(Buffer.from(result.stdout).toString()).toMatch(/\d+\.\d+/);
});

test('planWin32Spawn spawns a resolved .exe directly with verbatim args (no shell)', () => {
  const git = join('C:\\tools', 'git.EXE');
  expect(
    planWin32Spawn(
      'git',
      ['status', '--porcelain'],
      'win32',
      { PATH: 'C:\\tools', PATHEXT: DEFAULT_PATHEXT },
      files(git),
    ),
  ).toEqual({ file: git, args: ['status', '--porcelain'], verbatim: false });
});

test('planWin32Spawn routes a resolved .cmd shim through system cmd.exe with expansion disabled', () => {
  const npm = join('C:\\tools', 'npm.CMD');
  expect(
    planWin32Spawn(
      'npm',
      ['install', '--no-audit'],
      'win32',
      { PATH: 'C:\\tools', PATHEXT: DEFAULT_PATHEXT },
      files(npm),
    ),
  ).toEqual({
    file: systemCmd,
    args: [...batchFlags, `"${npm} install --no-audit"`],
    verbatim: true,
  });
});

test('planWin32Spawn reads a PascalCase Path block case-insensitively (Windows env semantics)', () => {
  // Windows environment blocks spell the variable `Path` as often as `PATH`;
  // a plain object merge from process.env keeps that case. Reading a literal
  // env.PATH made the win32 planner find no candidates and raw-spawn `npm`
  // ENOENT in the packed-starter consumer (Windows gate run 46440860409).
  const npm = join('C:\\tools', 'npm.CMD');
  const env = { Path: 'C:\\tools', PATHEXT: DEFAULT_PATHEXT } as unknown as {
    PATH?: string;
    PATHEXT?: string;
  };
  expect(planWin32Spawn('npm', ['install'], 'win32', env, files(npm))).toEqual({
    file: systemCmd,
    args: [...batchFlags, `"${npm} install"`],
    verbatim: true,
  });
});

test('planWin32Spawn ignores a per-child shell override', () => {
  const npm = join('C:\\tools', 'npm.CMD');
  const env = { PATH: 'C:\\tools', comspec: 'C:\\tools\\shell.exe' };
  expect(planWin32Spawn('npm', [], 'win32', env, files(npm))?.file).toEqual(systemCmd);
});

test('planWin32Spawn requires an absolute system root only for a resolved batch shim', () => {
  const env = { PATH: 'C:\\tools' };
  const probe = files(join(env.PATH, 'npm.CMD'));
  expect(() => planSpawn('npm', [], 'win32', env, probe, {})).toThrow(
    /absolute Windows SystemRoot/,
  );
  expect(() => planSpawn('npm', [], 'win32', env, probe, { systemRoot: 'Windows' })).toThrow(
    /absolute Windows SystemRoot/,
  );
  const native = join(env.PATH, 'node.EXE');
  expect(planSpawn('node', [], 'win32', env, files(native), {})?.file).toEqual(native);
});

test('planWin32Spawn prefers the PATHEXT order: .exe wins over .cmd', () => {
  const exe = join('C:\\a', 'tool.EXE');
  const cmd = join('C:\\a', 'tool.CMD');
  expect(
    planWin32Spawn(
      'tool',
      [],
      'win32',
      { PATH: 'C:\\a', PATHEXT: DEFAULT_PATHEXT },
      files(exe, cmd),
    ),
  ).toEqual({ file: exe, args: [], verbatim: false });
});

test('planWin32Spawn skips PATHEXT file associations', () => {
  const js = join('C:\\a', 'tool.JS');
  const exe = join('C:\\a', 'tool.EXE');
  expect(
    planWin32Spawn('tool', [], 'win32', { PATH: 'C:\\a', PATHEXT: '.JS;.EXE' }, files(js, exe)),
  ).toEqual({ file: exe, args: [], verbatim: false });
});

test('planWin32Spawn falls back to the default PATHEXT when unset', () => {
  const npm = join('C:\\npm-dir', 'npm.CMD');
  expect(planWin32Spawn('npm', [], 'win32', { PATH: 'C:\\npm-dir' }, files(npm))?.verbatim).toEqual(
    true,
  );
});

test('planWin32Spawn returns null when nothing resolves (CreateProcess keeps its own PATH+.exe search)', () => {
  expect(
    planWin32Spawn(
      'definitely-missing',
      [],
      'win32',
      { PATH: 'C:\\a;C:\\b', PATHEXT: DEFAULT_PATHEXT },
      () => false,
    ),
  ).toEqual(null);
});

test('planWin32Spawn skips empty PATH segments and unwraps quoted legacy entries', () => {
  const git = join('C:\\a b', 'git.EXE');
  expect(
    planWin32Spawn(
      'git',
      [],
      'win32',
      { PATH: `;"C:\\a b"`, PATHEXT: DEFAULT_PATHEXT },
      files(git),
    ),
  ).toEqual({ file: git, args: [], verbatim: false });
});

test('planWin32Spawn cmd-quotes arguments with spaces and the resolved shim path when it has one', () => {
  const spacedDir = 'C:\\Program Files\\nodejs';
  const npm = join(spacedDir, 'npm.CMD');
  expect(
    planWin32Spawn(
      'npm',
      ['install', 'file:C:\\my dir\\x.tgz'],
      'win32',
      { PATH: spacedDir, PATHEXT: DEFAULT_PATHEXT },
      files(npm),
    ),
  ).toEqual({
    file: systemCmd,
    // The spaced shim path is quoted inside the line; /s then strips only the
    // outer pair, leaving `"<npm>" install "<arg>"` for cmd to parse.
    args: [...batchFlags, `""${npm}" install "file:C:\\my dir\\x.tgz""`],
    verbatim: true,
  });
});

test('planWin32Spawn preserves empty arguments through the cmd route', () => {
  const npm = join('C:\\tools', 'npm.CMD');
  expect(
    planWin32Spawn(
      'npm',
      ['exec', ''],
      'win32',
      { PATH: 'C:\\tools', PATHEXT: DEFAULT_PATHEXT },
      files(npm),
    ),
  ).toEqual({
    file: systemCmd,
    args: [...batchFlags, `"${npm} exec """`],
    verbatim: true,
  });
});

test.each(['100%', 'say "hi"', 'line\nspace', 'line\rspace', 'prefix\0suffix'])(
  'planWin32Spawn rejects batch argument %j without changing native argv',
  (arg) => {
    const npm = join('C:\\tools', 'npm.CMD');
    const node = join('C:\\tools', 'node.EXE');
    expect(() =>
      planWin32Spawn(
        'npm',
        ['install', arg],
        'win32',
        { PATH: 'C:\\tools', PATHEXT: DEFAULT_PATHEXT },
        files(npm),
      ),
    ).toThrow(/cannot pass .* through cmd\.exe/);
    expect(
      planWin32Spawn('node', [arg], 'win32', { PATH: 'C:\\tools' }, files(node))?.args,
    ).toEqual([arg]);
  },
);

test('planWin32Spawn pins a relative PATH hit to the child working directory', () => {
  const shim = 'C:\\project\\tools\\shim.CMD';
  const plan = planSpawn('shim', [], 'win32', { PATH: 'tools' }, files(shim), {
    cwd: 'C:\\project',
    systemRoot,
  });
  expect(plan?.args.at(-1)).toEqual(`"${shim}"`);
});

test.runIf(process.platform === 'win32')(
  'batch shim forwards supported argv in both launch modes',
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'oe-node-command-test-'));
    try {
      const tools = 'tool shims!';
      const bin = join(dir, tools);
      await mkdir(bin);
      await writeFile(
        join(bin, 'echo-argv.mjs'),
        'console.log(JSON.stringify(process.argv.slice(2)));',
      );
      await writeFile(join(bin, 'shim.cmd'), `@"${process.execPath}" "%~dp0echo-argv.mjs" %*\r\n`);
      const args = ['file:C:\\package dir\\archive.tgz', 'A & B!', ''];
      const options = { args, cwd: dir, env: { PATH: tools, comspec: 'missing-cmd.exe' } };

      for (const result of [
        await spawnCommand('shim', options),
        spawnCommandSync('shim', options),
      ]) {
        expect(result.success, Buffer.from(result.stderr).toString()).toBe(true);
        expect(JSON.parse(Buffer.from(result.stdout).toString())).toEqual(args);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);

test('spawnCommand timeoutMs kills the child and resolves with the SIGTERM status', async () => {
  const started = Date.now();
  const result = await spawnCommand(process.execPath, {
    args: ['-e', 'setTimeout(() => {}, 60_000)'],
    timeoutMs: 150,
    stdin: 'null',
  });
  expect(result.success).toBe(false);
  expect(result.signal).toBe('SIGTERM');
  expect(result.code).toBe(143);
  expect(Date.now() - started).toBeLessThan(5_000);
});

test('spawnCommandSync timeoutMs returns the killed status instead of throwing', () => {
  const started = Date.now();
  const result = spawnCommandSync(process.execPath, {
    args: ['-e', 'setTimeout(() => {}, 60_000)'],
    timeoutMs: 150,
    stdin: 'null',
  });
  expect(result.success).toBe(false);
  expect(result.signal).toBe('SIGTERM');
  expect(result.code).toBe(143);
  expect(Date.now() - started).toBeLessThan(5_000);
});

/**
 * Contract tests for `tools/lib/node-command.ts` — the shapes importers
 * actually rely on.
 *
 * The win32 spawn-planner unit suite lives in node-command.test.ts. This file
 * pins the process semantics instead: exit codes, signal termination, abort
 * propagation, env inheritance/merge, stdout/stderr capture and spawn-failure
 * handling. Every assertion here was written against the call sites that
 * depend on the behaviour (check-coverage's native-crash retry, the
 * packed-consumer timeout harness, gate exit-code pass-through) so a
 * future reshuffle of the module cannot silently change the observable
 * contract.
 */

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
