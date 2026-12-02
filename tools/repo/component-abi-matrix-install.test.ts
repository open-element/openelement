/**
 * A18-05 ABI compatibility matrix — installed toolchain, npm closure and process tests.
 * These tests use local fixtures only; the four end-to-end cells remain a matrix task.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { afterEach, describe, expect, test } from 'vitest';
import {
  OfflineInstallIncompleteError,
  installMatrixApp,
  matchesStockBuildRefusal,
  runStockBuild,
  type SpawnRunner,
} from '../../tests/fixtures/abi-matrix/matrix-install.ts';
import {
  runIndependentValidation,
  type InstalledFacts,
} from '../../tests/fixtures/abi-matrix/matrix-support.ts';
import { classifyMatrixFailure } from '../../tests/fixtures/abi-matrix/run-matrix.ts';

const scratchDirs: string[] = [];

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'oe-abi-matrix-test-'));
  scratchDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// ─── installed compiler/protocol, npm closure and process state ───────────

function processResult(
  status: number | null,
  options: {
    stdout?: string;
    stderr?: string;
    signal?: NodeJS.Signals | null;
    error?: Error;
  } = {},
): ReturnType<SpawnRunner> {
  return {
    pid: 123,
    output: [null, options.stdout ?? '', options.stderr ?? ''],
    stdout: options.stdout ?? '',
    stderr: options.stderr ?? '',
    status,
    signal: options.signal ?? null,
    ...(options.error === undefined ? {} : { error: options.error }),
  } as ReturnType<SpawnRunner>;
}

function writeFakeNpmLock(root: string): void {
  writeFileSync(
    join(root, 'package-lock.json'),
    `${JSON.stringify({ name: 'matrix-install-test', lockfileVersion: 3, packages: { '': {} } })}\n`,
  );
}

function writeInstallApp(root: string, dependencies: Record<string, string> = {}): void {
  mkdirSync(root, { recursive: true });
  writeFileSync(
    join(root, 'package.json'),
    `${JSON.stringify({ name: 'matrix-install-test', version: '1.0.0', private: true, dependencies })}\n`,
  );
}

function registryHitCount(worker: Worker): Promise<number> {
  return new Promise((resolve) => {
    const onMessage = (message: { type?: string; hits?: number }): void => {
      if (message.type !== 'hits') return;
      worker.off('message', onMessage);
      resolve(message.hits!);
    };
    worker.on('message', onMessage);
    worker.postMessage({ type: 'read-hits' });
  });
}

describe('installed shipped toolchain', () => {
  test('tampering the installed compiler and protocol changes the independent verdict', async () => {
    const root = scratch();
    const compilerRoot = join(root, 'node_modules/@openelement/compiler');
    const protocolRoot = join(root, 'node_modules/@openelement/protocol');
    const compilerFile = join(
      compilerRoot,
      'src/internal/compiler/semantic-ir/generated-element/component-package.js',
    );
    const protocolFile = join(protocolRoot, 'src/manifest.js');
    mkdirSync(dirname(compilerFile), { recursive: true });
    mkdirSync(dirname(protocolFile), { recursive: true });
    writeFileSync(
      compilerFile,
      `export function witnessComponentEntry() {}\n` +
        `export function validateComponentPackage(input) { return [input.manifest.components[0]]; }\n`,
    );
    writeFileSync(
      protocolFile,
      'export const COMPONENT_MANIFEST_SCHEMA_VERSION = 1;\n' +
        'export const COMPONENT_ABI_VERSION = 1;\n',
    );
    const declaredRow = {
      module: '@acme/leaf-kit/leaf',
      export: 'Leaf',
      entry: 'LeafEntry',
      phases: ['mount', 'claim', 'ssr'],
    };
    const facts: InstalledFacts = {
      packageRoot: join(root, 'node_modules/@acme/leaf-kit'),
      packageName: '@acme/leaf-kit',
      packageVersion: '1.0.0',
      runtimeVersion: '1.0.0-alpha.18',
      runtimeRoot: join(root, 'node_modules/@openelement/element'),
      compilerRoot,
      protocolRoot,
      manifest: {
        schemaVersion: 1,
        abiVersion: 1,
        packageName: '@acme/leaf-kit',
        packageVersion: '1.0.0',
        runtime: { package: '@openelement/element', version: '1.0.0-alpha.18' },
        components: [declaredRow],
      },
      declaredRow,
      moduleSpecifier: '@acme/leaf-kit/leaf',
      moduleText: 'installed module text',
    };
    const before = await runIndependentValidation(facts);
    expect(before.validator).toMatchObject({ accepted: true, rows: 1 });
    expect(before.versions.schema.supported).toBe(1);

    writeFileSync(
      compilerFile,
      `export function witnessComponentEntry() {}\n` +
        `export function validateComponentPackage() {\n` +
        `  const error = new Error('tampered installed validator');\n` +
        `  error.diagnostics = [{ code: 'OEIR_INSTALLED_TAMPER', message: error.message }];\n` +
        `  throw error;\n` +
        `}\n`,
    );
    writeFileSync(
      protocolFile,
      'export const COMPONENT_MANIFEST_SCHEMA_VERSION = 99;\n' +
        'export const COMPONENT_ABI_VERSION = 1;\n',
    );
    const after = await runIndependentValidation(facts);
    expect(after.validator).toMatchObject({ accepted: false, code: 'OEIR_INSTALLED_TAMPER' });
    expect(after.versions.schema).toMatchObject({ supported: 99, match: false });
  });
});

describe('npm install and process completion', () => {
  test.each(['ERESOLVE', 'ETARGET'] as const)(
    'a matching cell with %s fails instead of taking the legacy fallback',
    (plainCode) => {
      const root = scratch();
      const cacheDir = scratch();
      writeInstallApp(root);
      const calls: string[][] = [];
      const runner: SpawnRunner = (_command, args, options) => {
        calls.push([...args]);
        if (args[0] === 'install') {
          writeFakeNpmLock(String(options.cwd));
          return processResult(0);
        }
        return processResult(1, { stderr: `npm error code ${plainCode}\nnpm error refusal\n` });
      };
      expect(() =>
        installMatrixApp(root, {
          cellId: 'a18-package__a18-element',
          cacheDir,
          allowLegacyFallback: false,
          runner,
        }),
      ).toThrow(/must install plainly, without --legacy-peer-deps/);
      expect(calls.some((args) => args.includes('--legacy-peer-deps') && args[0] === 'ci')).toBe(
        false,
      );
    },
  );

  test.each(['ERESOLVE', 'ETARGET'] as const)(
    'a cross cell may reach the product validator only after a real %s',
    (plainCode) => {
      const root = scratch();
      const cacheDir = scratch();
      writeInstallApp(root);
      const calls: string[][] = [];
      const runner: SpawnRunner = (_command, args, options) => {
        calls.push([...args]);
        if (args[0] === 'install') {
          writeFakeNpmLock(String(options.cwd));
          return processResult(0);
        }
        if (args.includes('--legacy-peer-deps')) return processResult(0);
        return processResult(1, { stderr: `npm error code ${plainCode}\n` });
      };
      const report = installMatrixApp(root, {
        cellId: 'a17-package__a18-element',
        cacheDir,
        allowLegacyFallback: true,
        runner,
      });
      expect(report).toMatchObject({
        mode: 'legacy-peer-deps',
        plainRefused: true,
        plainCode,
        plain: { status: 1 },
        installed: { status: 0 },
      });
      expect(calls.filter((args) => args[0] === 'ci')).toHaveLength(2);
    },
  );

  test('a cross cell with a non-peer npm error fails without the legacy fallback', () => {
    const root = scratch();
    const cacheDir = scratch();
    writeInstallApp(root);
    const calls: string[][] = [];
    const runner: SpawnRunner = (_command, args, options) => {
      calls.push([...args]);
      if (args[0] === 'install') {
        writeFakeNpmLock(String(options.cwd));
        return processResult(0);
      }
      if (args.includes('--legacy-peer-deps')) return processResult(0);
      return processResult(1, { stderr: 'npm error code EACCES\n' });
    };
    expect(() =>
      installMatrixApp(root, {
        cellId: 'a17-package__a18-element',
        cacheDir,
        allowLegacyFallback: true,
        runner,
      }),
    ).toThrow(/allowed ERESOLVE or ETARGET/);
    expect(calls.some((args) => args.includes('--legacy-peer-deps') && args[0] === 'ci')).toBe(
      false,
    );
  });

  test('a real timeout with an expected diagnostic in its output is never a coded refusal', () => {
    const root = scratch();
    const buildFile = join(root, 'node_modules/@openelement/router/src/cli/build.js');
    mkdirSync(dirname(buildFile), { recursive: true });
    writeFileSync(
      buildFile,
      `console.log('OEIR_COMPONENT_PACKAGE_RUNTIME_MISMATCH');\n` +
        `setTimeout(() => {}, 10_000);\n`,
    );
    const build = runStockBuild(root, { timeoutMs: 250 });
    expect(build.output).toContain('OEIR_COMPONENT_PACKAGE_RUNTIME_MISMATCH');
    expect(build).toMatchObject({
      ok: false,
      completed: false,
      exitCode: null,
      signal: 'SIGTERM',
      timedOut: true,
    });
    expect(matchesStockBuildRefusal(build, 'OEIR_COMPONENT_PACKAGE_RUNTIME_MISMATCH')).toBe(false);
  });

  test('spawn errors, signals and null status are all incomplete processes', () => {
    const cases = [
      processResult(null, { error: Object.assign(new Error('missing'), { code: 'ENOENT' }) }),
      processResult(null, { signal: 'SIGKILL' }),
      processResult(null),
    ];
    for (const [index, result] of cases.entries()) {
      const build = runStockBuild(scratch(), { runner: () => result });
      expect(build.completed, `case ${String(index)}`).toBe(false);
      expect(build.ok, `case ${String(index)}`).toBe(false);
      expect(matchesStockBuildRefusal(build, 'OEIR_COMPONENT_PACKAGE_RUNTIME_MISMATCH')).toBe(
        false,
      );
    }
  });

  test('offline npm preserves the caller registry and keeps offline network guards', () => {
    const root = scratch();
    const cacheDir = scratch();
    const cellId = 'offline-env';
    const lockDir = join(cacheDir, 'install-locks', cellId);
    mkdirSync(join(cacheDir, 'npm-cache'), { recursive: true });
    mkdirSync(lockDir, { recursive: true });
    writeInstallApp(root);
    writeFakeNpmLock(lockDir);

    const previousRegistry = process.env.npm_config_registry;
    const callerRegistry = 'https://caller.registry.example/';
    process.env.npm_config_registry = callerRegistry;
    try {
      const calls: Array<{ args: string[]; env: NodeJS.ProcessEnv | undefined }> = [];
      const runner: SpawnRunner = (_command, args, options) => {
        calls.push({ args: [...args], env: options.env });
        return processResult(0);
      };
      const report = installMatrixApp(root, {
        cellId,
        cacheDir,
        offline: true,
        allowLegacyFallback: false,
        runner,
      });

      expect(report.mode).toBe('plain');
      expect(calls).toHaveLength(1);
      expect(calls[0]!.args).toContain('--offline');
      expect(calls[0]!.env).toMatchObject({
        npm_config_registry: callerRegistry,
        npm_config_offline: 'true',
        npm_config_proxy: 'http://127.0.0.1:9',
        npm_config_https_proxy: 'http://127.0.0.1:9',
        HTTP_PROXY: 'http://127.0.0.1:9',
        HTTPS_PROXY: 'http://127.0.0.1:9',
        NO_PROXY: '',
        no_proxy: '',
      });
    } finally {
      if (previousRegistry === undefined) delete process.env.npm_config_registry;
      else process.env.npm_config_registry = previousRegistry;
    }
  });

  test('offline npm uses the prefilled closure without registry requests and missing cache is UNRUN', async () => {
    const fixture = scratch();
    const packageDir = join(fixture, 'registry-fixture');
    mkdirSync(packageDir, { recursive: true });
    writeFileSync(
      join(packageDir, 'package.json'),
      `${JSON.stringify({ name: 'registry-fixture', version: '1.0.0', main: 'index.js' })}\n`,
    );
    writeFileSync(join(packageDir, 'index.js'), 'module.exports = 1;\n');
    const packed = spawnSync('npm', ['pack', '--ignore-scripts'], {
      cwd: packageDir,
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(packed.status).toBe(0);
    expect(packed.error).toBeUndefined();
    const tarName = packed.stdout.trim().split('\n').at(-1)!;
    const tarBytes = readFileSync(join(packageDir, tarName));
    const integrity = `sha512-${createHash('sha512').update(tarBytes).digest('base64')}`;
    const worker = new Worker(
      `
        const { createServer } = require('node:http');
        const { parentPort, workerData } = require('node:worker_threads');
        let hits = 0;
        let origin = '';
        const server = createServer((request, response) => {
          hits += 1;
          if (request.url === '/registry-fixture') {
            response.setHeader('content-type', 'application/json');
            response.end(JSON.stringify({
              name: 'registry-fixture',
              'dist-tags': { latest: '1.0.0' },
              versions: {
                '1.0.0': {
                  name: 'registry-fixture',
                  version: '1.0.0',
                  dist: {
                    tarball: origin + '/registry-fixture-1.0.0.tgz',
                    integrity: workerData.integrity,
                  },
                },
              },
            }));
          } else if (request.url === '/registry-fixture-1.0.0.tgz') {
            response.setHeader('content-type', 'application/octet-stream');
            response.end(Buffer.from(workerData.tarBytes));
          } else {
            response.statusCode = 404;
            response.end('not found');
          }
        });
        parentPort.on('message', (message) => {
          if (message.type === 'read-hits') parentPort.postMessage({ type: 'hits', hits });
        });
        server.listen(0, '127.0.0.1', () => {
          origin = 'http://127.0.0.1:' + String(server.address().port);
          parentPort.postMessage({ type: 'listening', origin });
        });
      `,
      { eval: true, workerData: { tarBytes, integrity } },
    );
    const origin = await new Promise<string>((resolve) => {
      const onMessage = (message: { type?: string; origin?: string }): void => {
        if (message.type !== 'listening') return;
        worker.off('message', onMessage);
        resolve(message.origin!);
      };
      worker.on('message', onMessage);
    });
    const previousRegistry = process.env.npm_config_registry;
    process.env.npm_config_registry = origin;
    const cacheDir = join(fixture, 'cache');
    const onlineRoot = join(fixture, 'online');
    const dependencies = { 'registry-fixture': '1.0.0' };
    try {
      writeInstallApp(onlineRoot, dependencies);
      const online = installMatrixApp(onlineRoot, {
        cellId: 'offline-green',
        cacheDir,
        allowLegacyFallback: false,
        timeoutMs: 60_000,
      });
      expect(online.mode).toBe('plain');
      expect(await registryHitCount(worker)).toBeGreaterThan(0);

      const hitsBeforeOffline = await registryHitCount(worker);
      const offlineRoot = join(fixture, 'offline');
      writeInstallApp(offlineRoot, dependencies);
      const offline = installMatrixApp(offlineRoot, {
        cellId: 'offline-green',
        cacheDir,
        offline: true,
        allowLegacyFallback: false,
        timeoutMs: 60_000,
      });
      expect(offline.mode).toBe('plain');
      expect(await registryHitCount(worker)).toBe(hitsBeforeOffline);
      expect(
        readFileSync(join(offlineRoot, 'node_modules/registry-fixture/index.js'), 'utf8'),
      ).toContain('module.exports');

      const incompleteCache = join(fixture, 'incomplete-cache');
      const lockDir = join(incompleteCache, 'install-locks/offline-green');
      mkdirSync(join(incompleteCache, 'npm-cache'), { recursive: true });
      mkdirSync(lockDir, { recursive: true });
      writeFileSync(
        join(lockDir, 'package-lock.json'),
        readFileSync(join(cacheDir, 'install-locks/offline-green/package-lock.json')),
      );
      const incompleteRoot = join(fixture, 'incomplete');
      writeInstallApp(incompleteRoot, dependencies);
      let refusal: unknown;
      try {
        installMatrixApp(incompleteRoot, {
          cellId: 'offline-green',
          cacheDir: incompleteCache,
          offline: true,
          allowLegacyFallback: false,
          timeoutMs: 60_000,
        });
      } catch (error) {
        refusal = error;
      }
      expect(refusal).toBeInstanceOf(OfflineInstallIncompleteError);
      expect(classifyMatrixFailure(refusal)).toMatchObject({ status: 'UNRUN', exitCode: 3 });
      expect(await registryHitCount(worker)).toBe(hitsBeforeOffline);
    } finally {
      if (previousRegistry === undefined) delete process.env.npm_config_registry;
      else process.env.npm_config_registry = previousRegistry;
      await worker.terminate();
    }
  }, 120_000);
});
