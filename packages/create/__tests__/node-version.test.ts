import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { expect, test } from 'vitest';
import {
  MINIMUM_NODE_VERSION,
  NODE_FLOOR_DOCS_URL,
  nodeFloorProblem,
} from '../src/node-version.ts';
import { nodeFloorProblem as routerProblem } from '../../router/src/cli/node-version.ts';
import root from '../../../package.json' with { type: 'json' };

const packageDir = join(import.meta.dirname!, '..');
const repoRoot = join(packageDir, '..', '..');
const createCli = join(packageDir, 'src', 'cli.ts');

const routerCliDir = join(repoRoot, 'packages', 'router', 'src', 'cli');
const routerEntries = ['dev.ts', 'build.ts', 'start.ts'] as const;
/** A real host below the floor: the silent-exit-0 case the guard exists for. */
const OLD_HOST = '22.17.0';

/**
 * Write the simulated-host seam: the CLIs read `process.versions.node`, and
 * `process.versions` is configurable, so the property is replaced before the
 * entry module evaluates. Nothing else about the host changes — this is a
 * version-string simulation, not a second Node.
 */
function writeHostVersionSeam(dir: string, version: string): string {
  const path = join(dir, 'simulate-host-version.mjs');
  writeFileSync(
    path,
    [
      '// Test seam: run the entry under a simulated Node version.',
      "Object.defineProperty(process, 'versions', {",
      `  value: { ...process.versions, node: ${JSON.stringify(version)} },`,
      '  configurable: true,',
      '  enumerable: true,',
      '});',
      '',
    ].join('\n'),
  );
  return pathToFileURL(path).href;
}

test('node floor: the version matrix fails closed below 24.2 and passes above', () => {
  expect(root.engines.node).toBe('>=' + MINIMUM_NODE_VERSION.replace(/\.0$/, ''));
  const supported = ['24.2.0', '24.2.1', '24.18.0', '25.0.0', '26.5.0', 'v24.2.0', '24.2'];
  // Every host line the audit named, plus the shapes a version string takes.
  const unsupported = [
    '18.20.4',
    '20.19.0',
    '22.17.0',
    '22.18.0',
    '23.11.1',
    '24.0.0',
    '24.1.0',
    'v22.17.0',
    'not-a-version',
    '',
  ];
  for (const version of supported) {
    expect(nodeFloorProblem(version), `${version} must be supported`).toBeNull();
    expect(routerProblem(version)).toBeNull();
  }
  for (const version of unsupported) {
    expect(nodeFloorProblem(version), `${version} must fail closed`).not.toBeNull();
    expect(routerProblem(version)).toEqual(nodeFloorProblem(version));
  }
  // A prerelease of the floor compares on the numeric triple (documented): it
  // is the same line, and `import.meta.main` is already there.
  expect(nodeFloorProblem('24.2.0-rc.1')).toBeNull();
  // 22.18 carries `import.meta.main` backported, but the supported floor is
  // the declared 24.2 contract — one answer everywhere, not a second window.
  expect(nodeFloorProblem('22.18.0')).not.toBeNull();
});

test('node floor: the failure is one actionable block, never a stack trace', () => {
  const problem = nodeFloorProblem(OLD_HOST)!;
  expect(problem).toContain(MINIMUM_NODE_VERSION);
  expect(problem).toContain(OLD_HOST);
  expect(problem).toContain(NODE_FLOOR_DOCS_URL);
  expect(problem).toContain('Install Node.js');
  expect(problem).toContain('https://nodejs.org/en/download');
  expect(problem.includes('    at '), problem).toBeFalsy();
  expect(
    problem.split('\n').every((line) => line.trim() !== ''),
    problem,
  ).toBeTruthy();
  // An unreadable host version still names what it saw, and still fails.
  expect(nodeFloorProblem('wat')).toContain('wat');
});

test('node floor: a simulated Node 22.17 host fails the Router bin closed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oe-node-floor-'));
  try {
    const seam = writeHostVersionSeam(dir, OLD_HOST);
    const faked = spawnSync(
      process.execPath,
      ['--import', seam, join(routerCliDir, 'cli.ts'), '--version'],
      { cwd: dir, encoding: 'utf8' },
    );
    const output = `${faked.stdout}${faked.stderr}`;
    // The silent-exit-0 case: `--version` is a path that normally answers 0.
    expect(faked.status, output).toEqual(1);
    expect(output).toContain(`Node.js ${MINIMUM_NODE_VERSION} or newer`);
    expect(output).toContain(OLD_HOST);
    expect(output).toContain(NODE_FLOOR_DOCS_URL);
    expect(faked.stdout.trim(), 'the version path must not have run').toEqual('');
    // Positive control: the same invocation on the real host answers the
    // version and exits 0, so the failure above is the guard, not the command.
    const real = spawnSync(process.execPath, [join(routerCliDir, 'cli.ts'), '--version'], {
      cwd: dir,
      encoding: 'utf8',
    });
    expect(real.status, real.stderr).toEqual(0);
    expect(real.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

test.each(routerEntries)(
  'node floor: Router %s fails closed on a simulated old host',
  (file) => {
    const dir = mkdtempSync(join(tmpdir(), 'oe-node-floor-'));
    try {
      const seam = writeHostVersionSeam(dir, OLD_HOST);
      const entry = join(routerCliDir, file);
      const faked = spawnSync(process.execPath, ['--import', seam, entry], {
        timeout: 10000,
        cwd: dir,
        encoding: 'utf8',
      });
      expect(faked.status, `${faked.stdout}${faked.stderr}`).toEqual(1);
      expect(faked.stderr).toContain(`Node.js ${MINIMUM_NODE_VERSION} or newer`);
      if (file !== 'start.ts') return;
      // The same entry on the real host fails its own way (no build output) and
      // never prints the floor message: the guard is not a blanket refusal.
      const real = spawnSync(process.execPath, [entry], { cwd: dir, encoding: 'utf8' });
      expect(`${real.stdout}${real.stderr}`).not.toContain(
        `Node.js ${MINIMUM_NODE_VERSION} or newer`,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  60_000,
);

test('node floor: create refuses a simulated old host and writes nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oe-node-floor-'));
  try {
    const seam = writeHostVersionSeam(dir, OLD_HOST);
    const faked = spawnSync(
      process.execPath,
      ['--import', seam, createCli, 'floored-app', '--no-install', '--no-git'],
      { cwd: dir, encoding: 'utf8' },
    );
    expect(faked.status, `${faked.stdout}${faked.stderr}`).toEqual(1);
    expect(faked.stderr).toContain(`Node.js ${MINIMUM_NODE_VERSION} or newer`);
    expect(faked.stderr).toContain(OLD_HOST);
    expect(faked.stderr).toContain('Install Node.js');
    expect(faked.stderr.includes('\n    at '), faked.stderr).toBeFalsy();
    // The negative proof that matters: the refusal happens before any write,
    // so an unsupported host cannot leave a half-scaffolded directory behind.
    expect(existsSync(join(dir, 'floored-app')), faked.stderr).toBeFalsy();

    // --help is host-agnostic, and -v must not report a floor failure either
    // (Create has no --version flag today; the skip keeps one addable).
    const help = spawnSync(process.execPath, ['--import', seam, createCli, '--help'], {
      cwd: dir,
      encoding: 'utf8',
    });
    expect(help.status, help.stderr).toEqual(0);
    expect(help.stdout).toContain('Usage (Alpha):');
    const shortVersion = spawnSync(process.execPath, ['--import', seam, createCli, '-v'], {
      cwd: dir,
      encoding: 'utf8',
    });
    expect(shortVersion.stderr).not.toContain(`Node.js ${MINIMUM_NODE_VERSION} or newer`);

    // Positive control: the same scaffold on the real host succeeds and lands
    // the project, so the refusal above is the floor and not a broken command.
    const real = spawnSync(process.execPath, [createCli, 'ok-app', '--no-install', '--no-git'], {
      cwd: dir,
      encoding: 'utf8',
    });
    expect(real.status, real.stderr).toEqual(0);
    expect(existsSync(join(dir, 'ok-app', 'package.json'))).toBeTruthy();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);
