import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { expect, test } from 'vitest';
import {
  MINIMUM_NODE_VERSION,
  NODE_FLOOR_DOCS_URL,
  OROS_MINIMUM_NODE_VERSION,
  nodeFloorProblem,
  templateNodeFloorProblem,
} from '../src/node-version.ts';
import { nodeFloorProblem as routerProblem } from '../../router/src/cli/node-version.ts';

const packageDir = join(import.meta.dirname!, '..');
const repoRoot = join(packageDir, '..', '..');
const createCli = join(packageDir, 'src', 'cli.ts');

const routerCliDir = join(repoRoot, 'packages', 'router', 'src', 'cli');
const routerEntries = ['dev.ts', 'build.ts', 'start.ts'] as const;
/** A real host below the floor: the silent-exit-0 case the guard exists for. */
const OLD_HOST = '22.11.0';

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

test('node floor: the version matrix fails closed below 22.12 and passes above', () => {
  expect(
    JSON.parse(readFileSync(join(repoRoot, 'packages/create/package.json'), 'utf8')).engines.node,
  ).toBe('>=' + MINIMUM_NODE_VERSION);
  const supported = [
    '22.12.0',
    '22.12.1',
    '22.17.0',
    '23.0.0',
    '24.2.0',
    '26.5.0',
    'v22.12.0',
    '22.12',
  ];
  const unsupported = ['18.20.4', '20.19.0', '21.7.0', '22.11.0', 'v22.11.0', 'not-a-version', ''];
  for (const version of supported) {
    expect(nodeFloorProblem(version), `${version} must be supported`).toBeNull();
    expect(routerProblem(version)).toBeNull();
  }
  for (const version of unsupported) {
    expect(nodeFloorProblem(version), `${version} must fail closed`).not.toBeNull();
    expect(routerProblem(version)).toEqual(nodeFloorProblem(version));
  }
  expect(nodeFloorProblem('22.12.0-rc.1')).toBeNull();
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

test('node floor: the Oros template requires 22.18 without raising the framework template floor', () => {
  expect(OROS_MINIMUM_NODE_VERSION).toBe('22.18.0');
  for (const version of ['22.18.0', 'v22.18.0', '22.23.4', '23.0.0', '24.18.0']) {
    expect(templateNodeFloorProblem('oros', version), version).toBeNull();
  }
  for (const version of ['22.12.0', '22.17.9', '22.11.0', '18.20.4', 'wat', '']) {
    const problem = templateNodeFloorProblem('oros', version);
    expect(problem, version).toContain(`Node.js ${OROS_MINIMUM_NODE_VERSION} or newer`);
    expect(problem, version).toContain(version);
    expect(problem, version).toContain(NODE_FLOOR_DOCS_URL);
  }
  // The framework templates keep Create's 22.12 floor.
  for (const template of ['showcase', 'http']) {
    expect(templateNodeFloorProblem(template, '22.12.0')).toBeNull();
  }
});

test('node floor: a simulated Node 22.11 host fails the Router bin closed', () => {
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
    expect(help.stdout).toContain('Usage:');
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

test('node floor: create refuses the Oros template on Node 22.12 and writes nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'oe-oros-floor-'));
  try {
    const seam = writeHostVersionSeam(dir, '22.12.0');
    const faked = spawnSync(
      process.execPath,
      ['--import', seam, createCli, 'my-docs', '--template', 'oros', '--no-install', '--no-git'],
      { cwd: dir, encoding: 'utf8' },
    );
    expect(faked.status, `${faked.stdout}${faked.stderr}`).toEqual(1);
    expect(faked.stderr).toContain(`Node.js ${OROS_MINIMUM_NODE_VERSION} or newer`);
    expect(faked.stderr).toContain('22.12.0');
    expect(faked.stderr).toContain('Install Node.js');
    expect(faked.stderr.includes('\n    at '), faked.stderr).toBeFalsy();
    expect(existsSync(join(dir, 'my-docs')), faked.stderr).toBeFalsy();

    // The same Oros scaffold succeeds on the real (supported) host, writes the
    // Oros floor's .node-version and declares the matching package engines.
    const real = spawnSync(
      process.execPath,
      [createCli, 'my-docs', '--template', 'oros', '--no-install', '--no-git'],
      { cwd: dir, encoding: 'utf8' },
    );
    expect(real.status, `${real.stdout}${real.stderr}`).toEqual(0);
    expect(readFileSync(join(dir, 'my-docs', '.node-version'), 'utf8').trim()).toBe(
      OROS_MINIMUM_NODE_VERSION,
    );
    const manifest = JSON.parse(readFileSync(join(dir, 'my-docs', 'package.json'), 'utf8')) as {
      engines?: { node?: string };
    };
    expect(manifest.engines?.node).toBe('>=22.18');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);
