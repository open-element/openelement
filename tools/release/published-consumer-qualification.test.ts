import { NON_NODE_HOST_PATTERNS } from './check-package-artifacts-policy.ts';
import { releaseTag } from './release-tag.ts';
import { expect, onTestFinished, test, vi } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { assertRejectsIncludes, assertThrowsIncludes } from '../../tests/lib/vitest-asserts.ts';
import {
  assertPublishedStarterInstall,
  preparePublishedStarter,
  runtimeOnlyStarterManifest,
} from './published-consumer-install.ts';
import { buildTemplates, resolveVersions } from '../../packages/create/src/template-builder.ts';
import {
  DEV_SERVER_DEPENDENCY_OVERRIDES,
  DEV_SERVER_STARTER_PIN,
  HONO_STARTER_PIN,
} from '../../packages/create/src/version.ts';
import { VITE_DEV_PIN } from '../repo/deps-vite-check.ts';
import {
  admitsRelease,
  assertPackageManagerNeutralManifest,
  assertStarterIsPackageManagerNeutral,
  cdnAvailabilityDecision,
  classifyRegistryResponse,
  fail,
  NODE_ELEMENT_SMOKE_SOURCE,
  NODE_RUNTIME_SMOKE_SOURCE,
  nodeConsumerManifest,
  npmAvailabilityDecision,
  parseQualificationOptions,
  pass,
  type RegistryFetcher,
  releaseGateExitCode,
  releaseLineStarterContract,
  type ReleaseLineStarterContract,
  skipAllowed,
  unknown,
  VITE_SMOKE_SOURCE,
} from './published-consumer-qualification.ts';

test('published-consumer qualification defaults to the current published package line', () => {
  expect(
    parseQualificationOptions([], { OPEN_ELEMENT_PUBLISHED_VERSION: '0.41.0-alpha.14' }),
  ).toEqual({
    mode: 'all',
    reportPath: 'published-consumer-report.json',
    version: '0.41.0-alpha.14',
  });
});

test('published-consumer qualification accepts an explicit version and isolated mode', () => {
  expect(
    parseQualificationOptions(
      ['--mode', 'starter', '--version', '0.41.0-alpha.15', '--report', 'artifacts/report.json'],
      {},
    ),
  ).toEqual({
    mode: 'starter',
    reportPath: 'artifacts/report.json',
    version: '0.41.0-alpha.15',
  });
});

test('published-consumer qualification rejects an unknown mode', () => {
  assertThrowsIncludes(
    () => parseQualificationOptions(['--mode', 'browser'], {}),
    Error,
    '--mode must be starter, runtime, or all',
  );
});

test('runtime-mode node-consumer manifest pins vite explicitly (router/vite needs it; an optional peer is never auto-installed)', () => {
  const manifest = nodeConsumerManifest('1.0.0-alpha.8', '8.0.16');
  expect(manifest.dependencies).toEqual({
    '@openelement/element': '1.0.0-alpha.8',
    '@openelement/router': '1.0.0-alpha.8',
  });
  // The `./vite` subpath top-level-imports vite; the published router declares
  // it only as an optional peer, so the manifest must carry the canonical pin.
  expect(manifest.devDependencies.vite).toEqual('8.0.16');
});

test('published-consumer qualification normalizes a version tag', () => {
  expect(parseQualificationOptions(['--version', 'v1.0.0-alpha.1'], {}).version).toEqual(
    '1.0.0-alpha.1',
  );
});

test('published-consumer qualification uses the configured version for an empty workflow input', () => {
  expect(
    parseQualificationOptions(['--version', ''], {
      OPEN_ELEMENT_PUBLISHED_VERSION: '1.0.0-alpha.18',
    }).version,
  ).toEqual('1.0.0-alpha.18');
});

test.each(['--smoke', '--local', '--jsdelivr', '--nitro'])(
  'published qualification rejects retired option %s',
  (flag) => {
    expect(() => parseQualificationOptions([flag], {})).toThrow(flag);
  },
);

// Canonical release-gate verdict contract tests (#1216, A10.8). Only PASS
// admits a release; UNKNOWN (infra uncertainty) and FAIL always fail closed;
// SKIP_ALLOWED admits only when release policy explicitly allows a skip.

test('gate-verdict: only PASS admits a release by default', () => {
  expect(admitsRelease(pass('confirmed'))).toEqual(true);
  expect(admitsRelease(fail('confirmed absence'))).toEqual(false);
  expect(admitsRelease(unknown('registry timeout'))).toEqual(false);
  expect(admitsRelease(skipAllowed('infra absent locally'))).toEqual(false);
});

test('gate-verdict: SKIP_ALLOWED admits only when release policy explicitly allows skips', () => {
  const skip = skipAllowed('policy-sanctioned skip');
  expect(admitsRelease(skip, { allowSkip: false })).toEqual(false);
  expect(admitsRelease(skip, { allowSkip: true })).toEqual(true);
  // Policy never rescues FAIL or UNKNOWN.
  expect(admitsRelease(fail('x'), { allowSkip: true })).toEqual(false);
  expect(admitsRelease(unknown('x'), { allowSkip: true })).toEqual(false);
});

test('gate-verdict: exit code is 0 only for admitted verdicts', () => {
  expect(releaseGateExitCode(pass('ok'))).toEqual(0);
  expect(releaseGateExitCode(fail('no'))).toEqual(1);
  expect(releaseGateExitCode(unknown('timeout'))).toEqual(1);
  expect(releaseGateExitCode(skipAllowed('skip'))).toEqual(1);
  expect(releaseGateExitCode(skipAllowed('skip'), { allowSkip: true })).toEqual(0);
});

test('gate-verdict: decisions carry a human-readable reason', () => {
  expect(pass('p').reason).toEqual('p');
  expect(fail('f').reason).toEqual('f');
  expect(unknown('u').reason).toEqual('u');
  expect(skipAllowed('s').reason).toEqual('s');
});

// Hostile decision-logic tests for the published consumer checks (#1216, A10.8 / H6).
// Only a CONFIRMED registry 200 whose
// body confirms the exact version may admit the release. Confirmed absence
// (404) is FAIL; every infra uncertainty — timeout, DNS/network exception,
// 5xx, redirect, malformed or inconsistent payload — is UNKNOWN and fails
// closed (non-zero exit). No path may turn infra uncertainty into PASS or
// SKIP.

const NAME = '@openelement/element';
const VERSION = '1.0.0-alpha.1';

function fetcherReturning(status: number, body: unknown): RegistryFetcher {
  return () => Promise.resolve({ status, body: String(body) });
}

function fetcherThrowing(error: Error): RegistryFetcher {
  return () => Promise.reject(error);
}

test('published qualification registry probe: confirmed 200 with matching version is the only PASS', async () => {
  const decision = await npmAvailabilityDecision(
    NAME,
    VERSION,
    fetcherReturning(200, JSON.stringify({ name: NAME, version: VERSION })),
  );
  expect(decision.verdict).toEqual('PASS');
  expect(admitsRelease(decision)).toEqual(true);
  expect(releaseGateExitCode(decision)).toEqual(0);
});

test('published qualification registry probe: confirmed 404 is FAIL (not a silent skip)', async () => {
  const decision = await npmAvailabilityDecision(NAME, VERSION, fetcherReturning(404, '{}'));
  expect(decision.verdict).toEqual('FAIL');
  expect(releaseGateExitCode(decision)).toEqual(1);
});

test('published qualification registry probe: 5xx is UNKNOWN and fails closed', async () => {
  for (const status of [500, 502, 503]) {
    const decision = await npmAvailabilityDecision(
      NAME,
      VERSION,
      fetcherReturning(status, 'upstream error'),
    );
    expect(decision.verdict, `status ${status}`).toEqual('UNKNOWN');
    expect(releaseGateExitCode(decision)).toEqual(1);
  }
});

test('published qualification registry probe: redirects and other statuses are UNKNOWN', async () => {
  for (const status of [301, 403, 418]) {
    const decision = await npmAvailabilityDecision(NAME, VERSION, fetcherReturning(status, ''));
    expect(decision.verdict, `status ${status}`).toEqual('UNKNOWN');
    expect(admitsRelease(decision)).toEqual(false);
  }
});

test('published qualification registry probe: DNS/network exception is UNKNOWN and fails closed', async () => {
  const decision = await npmAvailabilityDecision(
    NAME,
    VERSION,
    fetcherThrowing(new TypeError('getaddrinfo ENOTFOUND registry.npmjs.org')),
  );
  expect(decision.verdict).toEqual('UNKNOWN');
  expect(releaseGateExitCode(decision)).toEqual(1);
});

test('published qualification registry probe: timeout is UNKNOWN and fails closed', async () => {
  const decision = await npmAvailabilityDecision(
    NAME,
    VERSION,
    fetcherThrowing(new DOMException('The operation timed out', 'TimeoutError')),
  );
  expect(decision.verdict).toEqual('UNKNOWN');
  expect(releaseGateExitCode(decision)).toEqual(1);
});

test('published qualification registry probe: malformed JSON on 200 is UNKNOWN, never PASS', async () => {
  const decision = await npmAvailabilityDecision(
    NAME,
    VERSION,
    fetcherReturning(200, '<!DOCTYPE html><title>proxy error</title>'),
  );
  expect(decision.verdict).toEqual('UNKNOWN');
  expect(releaseGateExitCode(decision)).toEqual(1);
});

test('published qualification registry probe: 200 whose payload does not confirm the version is UNKNOWN', async () => {
  for (const body of ['{}', JSON.stringify({ version: '0.0.0-other' }), '[]', '"ok"', '42']) {
    const decision = await npmAvailabilityDecision(NAME, VERSION, fetcherReturning(200, body));
    expect(decision.verdict, `body ${body}`).toEqual('UNKNOWN');
    expect(admitsRelease(decision)).toEqual(false);
  }
});

test('published qualification registry classification: pure classifier mirrors the probe verdicts', () => {
  expect(
    classifyRegistryResponse(NAME, VERSION, 200, JSON.stringify({ version: VERSION })).verdict,
  ).toEqual('PASS');
  expect(classifyRegistryResponse(NAME, VERSION, 404, '{}').verdict).toEqual('FAIL');
  expect(classifyRegistryResponse(NAME, VERSION, 500, '').verdict).toEqual('UNKNOWN');
  expect(classifyRegistryResponse(NAME, VERSION, 200, 'not json').verdict).toEqual('UNKNOWN');
});

test('published qualification CDN probe: package published but CDN artifact missing is FAIL', async () => {
  const decision = await cdnAvailabilityDecision(VERSION, fetcherReturning(404, 'Not found'));
  expect(decision.verdict).toEqual('FAIL');
  expect(releaseGateExitCode(decision)).toEqual(1);
});

test('published qualification CDN probe: CDN 5xx / network failure is UNKNOWN and fails closed', async () => {
  const serverError = await cdnAvailabilityDecision(VERSION, fetcherReturning(503, ''));
  expect(serverError.verdict).toEqual('UNKNOWN');
  expect(releaseGateExitCode(serverError)).toEqual(1);

  const networkError = await cdnAvailabilityDecision(
    VERSION,
    fetcherThrowing(new TypeError('network unreachable')),
  );
  expect(networkError.verdict).toEqual('UNKNOWN');
  expect(releaseGateExitCode(networkError)).toEqual(1);
});

test('published qualification CDN probe: confirmed 200 with a non-empty export is PASS; empty body is FAIL', async () => {
  const body = 'export{/* 模块 */};';
  const ok = await cdnAvailabilityDecision(VERSION, (url) => {
    expect(url).toEqual(`https://cdn.jsdelivr.net/npm/@openelement/element@${VERSION}/+esm`);
    return Promise.resolve({ status: 200, body });
  });
  expect(ok.verdict).toEqual('PASS');
  expect(ok.reason).toContain(`(${Buffer.byteLength(body)} bytes)`);
  expect(releaseGateExitCode(ok)).toEqual(0);

  const empty = await cdnAvailabilityDecision(VERSION, fetcherReturning(200, '   \n '));
  expect(empty.verdict).toEqual('FAIL');
  expect(releaseGateExitCode(empty)).toEqual(1);
});

test('published qualification: no hostile registry input maps to PASS or SKIP — every uncertainty exits non-zero', async () => {
  const hostile: Array<[string, RegistryFetcher]> = [
    ['404', fetcherReturning(404, '{}')],
    ['500', fetcherReturning(500, '')],
    ['timeout', fetcherThrowing(new DOMException('timed out', 'TimeoutError'))],
    ['dns', fetcherThrowing(new TypeError('ENOTFOUND'))],
    ['malformed', fetcherReturning(200, '{')],
    ['version-mismatch', fetcherReturning(200, JSON.stringify({ version: '9.9.9' }))],
  ];
  for (const [label, fetcher] of hostile) {
    const registry = await npmAvailabilityDecision(NAME, VERSION, fetcher);
    expect(registry.verdict === 'PASS' || registry.verdict === 'SKIP_ALLOWED', label).toEqual(
      false,
    );
    expect(releaseGateExitCode(registry), label).toEqual(1);
  }
});

test('published qualification: no hostile CDN input maps to PASS or SKIP — every uncertainty exits non-zero', async () => {
  // The CDN serves JS text, not JSON: body shape is not evidence. Only status,
  // non-emptiness and probe success classify the verdict.
  const hostile: Array<[string, RegistryFetcher]> = [
    ['404-artifact-missing', fetcherReturning(404, 'Not found')],
    ['500', fetcherReturning(500, '')],
    ['timeout', fetcherThrowing(new DOMException('timed out', 'TimeoutError'))],
    ['dns', fetcherThrowing(new TypeError('ENOTFOUND'))],
    ['empty-200', fetcherReturning(200, '  ')],
  ];
  for (const [label, fetcher] of hostile) {
    const cdn = await cdnAvailabilityDecision(VERSION, fetcher);
    expect(cdn.verdict === 'PASS' || cdn.verdict === 'SKIP_ALLOWED', label).toEqual(false);
    expect(releaseGateExitCode(cdn), label).toEqual(1);
  }
});

test('published Node smoke sources use the cross-release public runtime surface', () => {
  // The plain-Node smoke covers the framework core only; the `router/vite`
  // build entry has its own smoke surface (vite-entry.mjs, run on the same
  // Node host). Keep the runtime consumer independent of build tooling.
  expect(
    !NODE_RUNTIME_SMOKE_SOURCE.includes('router/vite'),
    'node smoke imports router/vite',
  ).toBeTruthy();
  expect(NODE_ELEMENT_SMOKE_SOURCE).not.toMatch(/from ['"]@openelement\/router/);

  expect(
    NODE_RUNTIME_SMOKE_SOURCE.includes("from '@openelement/router'"),
    'node smoke covers the router core',
  ).toBeTruthy();
  for (const source of [NODE_ELEMENT_SMOKE_SOURCE, NODE_RUNTIME_SMOKE_SOURCE]) {
    for (const [pattern] of NON_NODE_HOST_PATTERNS) expect(source).not.toMatch(pattern);
    expect(
      source.includes("from '@openelement/element'"),
      'node smoke covers Element',
    ).toBeTruthy();
    expect(
      source.includes('@element/property'),
      'node smoke imports the retired property package',
    ).toBeFalsy();
    expect(
      source.includes('class extends OpenElement'),
      'node smoke imports retired class authoring',
    ).toBeFalsy();
    for (const assertion of [
      'doubled.value !== 42',
      "escapeHtml('<b>&</b>')",
      'HTML quote escaping failed',
      'escapeAttr(',
      'attribute escaping failed',
      "isValidTagName('my-counter')",
      "HYDRATION_STRATEGIES.includes('load')",
      "HYDRATION_STRATEGIES.includes('visible')",
    ]) {
      expect(source.includes(assertion), `node smoke is missing ${assertion}`).toBeTruthy();
    }
  }
  expect(
    NODE_RUNTIME_SMOKE_SOURCE.includes('renderToString'),
    'node smoke covers renderToString',
  ).toBeTruthy();
  expect(NODE_RUNTIME_SMOKE_SOURCE.includes('signal'), 'node smoke exercises signal').toBeTruthy();
  expect(
    VITE_SMOKE_SOURCE.includes("from '@openelement/router/vite'"),
    'vite smoke covers the vite entry',
  ).toBeTruthy();
});

test('Element-only Node ESM probe rejects a Router or Vite dependency in the install', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'pcq-element-only-'));
  try {
    const source = NODE_ELEMENT_SMOKE_SOURCE.replace(
      "'@openelement/element'",
      JSON.stringify(import.meta.resolve('@openelement/element')),
    );
    await writeFile(join(cwd, 'smoke.mjs'), source);
    const run = () => spawnSync(process.execPath, ['smoke.mjs'], { cwd, encoding: 'utf8' });
    const lockfile = join(cwd, 'package-lock.json');
    const element = 'node_modules/@openelement/element';
    await writeFile(lockfile, JSON.stringify({ packages: { [element]: {} } }));
    const valid = run();
    expect(valid.status, valid.stderr).toEqual(0);

    for (const name of ['@openelement/router', 'vite']) {
      const dependency = `${element}/node_modules/${name}`;
      await writeFile(lockfile, JSON.stringify({ packages: { [element]: {}, [dependency]: {} } }));
      const invalid = run();
      expect(invalid.status).toEqual(1);
      expect(invalid.stderr).toContain(`unexpected runtime dependency at ${dependency}`);
    }
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

const releaseLine = (pin: string): ReleaseLineStarterContract => ({
  pin,
  source: 'test release line',
  devServer: {
    range: DEV_SERVER_STARTER_PIN,
    honoRange: HONO_STARTER_PIN,
    pins: DEV_SERVER_DEPENDENCY_OVERRIDES,
  },
});

test('neutrality guard rejects a scaffold whose vite pin drifts from its release', () => {
  const err = assertThrowsIncludes(
    () =>
      assertPackageManagerNeutralManifest(
        JSON.stringify({ devDependencies: { vite: '8.0.17' } }),
        'drifted starter',
        releaseLine(VITE_DEV_PIN),
      ),
    Error,
    `expected the release's starter pin ${VITE_DEV_PIN}`,
  );
  expect(err.message).toContain('drifted starter');
  // A range is the same violation: the generated project must pin one version.
  assertThrowsIncludes(
    () =>
      assertPackageManagerNeutralManifest(
        JSON.stringify({ devDependencies: { vite: '^8.0.0' } }),
        'ranged starter',
        releaseLine(VITE_DEV_PIN),
      ),
    Error,
    `expected the release's starter pin ${VITE_DEV_PIN}`,
  );
});

test('neutrality guard rejects the retired Vite+ manifest forms', () => {
  // The alpha.14 form: the pnpm-only catalog protocol plus the vite-plus
  // toolchain dependency the catalog resolved.
  assertThrowsIncludes(
    () =>
      assertPackageManagerNeutralManifest(
        JSON.stringify({ devDependencies: { vite: VITE_DEV_PIN, 'vite-plus': 'catalog:' } }),
        'vite-plus starter',
        releaseLine(VITE_DEV_PIN),
      ),
    Error,
    'still declares the retired Vite+ dependency: vite-plus=catalog:',
  );
  // A manifest that keeps only the specifier is the same regression.
  assertThrowsIncludes(
    () =>
      assertPackageManagerNeutralManifest(
        JSON.stringify({ devDependencies: { vite: `catalog:vite` } }),
        'catalog starter',
        releaseLine(VITE_DEV_PIN),
      ),
    Error,
    `expected the release's starter pin ${VITE_DEV_PIN}`,
  );
});

test('neutrality guard rejects a packageManager pin on the scaffold', () => {
  // vp's selection order is packageManager → lockfile → default pnpm, so a
  // surviving field would pick the manager for the user again.
  assertThrowsIncludes(
    () =>
      assertPackageManagerNeutralManifest(
        JSON.stringify({ packageManager: 'pnpm@12.8.1', devDependencies: { vite: VITE_DEV_PIN } }),
        'pinned starter',
        releaseLine(VITE_DEV_PIN),
      ),
    Error,
    'pins a package manager (packageManager=pnpm@12.8.1)',
  );
});

// Tag the real source inputs in isolation so shallow checkouts exercise the
// same contract as a published starter without relying on fetched tags.
async function scratchReleaseRepo() {
  // Git hooks can override -C and cwd for both fixture writes and the tag
  // reader's subprocesses. Restore the worker environment even if setup fails.
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('GIT_')) vi.stubEnv(key, undefined);
  }
  const repo = await mkdtemp(join(tmpdir(), 'pcq-release-line-'));
  const git = (...args: string[]) => {
    execFileSync(
      'git',
      ['-C', repo, '-c', 'user.name=pcq', '-c', 'user.email=pcq@test.invalid', ...args],
      { stdio: 'pipe' },
    );
  };
  git('init', '-q');
  for (const file of [
    'templates/package.json.tmpl',
    'templates/pnpm-workspace.yaml.tmpl',
    'src/version.ts',
  ]) {
    const path = join('packages/create', file);
    await mkdir(dirname(join(repo, path)), { recursive: true });
    await writeFile(join(repo, path), await readFile(join(import.meta.dirname, '../..', path)));
  }
  git('add', '.');
  git('commit', '-qm', 'the release');
  return { repo, git };
}

test('a tagged create template qualifies its rendered starter independently of the working tree', async () => {
  const { repo, git } = await scratchReleaseRepo();
  try {
    const version = resolveVersions().element;
    git('tag', releaseTag(version));
    const create = join(repo, 'packages/create');
    await writeFile(join(create, 'src/version.ts'), '');
    await writeFile(join(create, 'templates/package.json.tmpl'), '{}');
    const release = await releaseLineStarterContract('v' + version, repo);
    expect(release).toEqual({
      ...releaseLine(VITE_DEV_PIN),
      frameworkRange: '>=',
      source: `${releaseTag(version)}:packages/create/templates/package.json.tmpl`,
    });
    const starter = await buildTemplates(resolveVersions(), 'test-app');
    for (const file of ['package.json', 'pnpm-workspace.yaml']) {
      await writeFile(join(repo, file), starter[file]!);
    }
    await assertStarterIsPackageManagerNeutral(repo, 'Starter', release);
    const manifest = JSON.parse(starter['package.json']!);
    for (const key of ['hono', '@hono/vite-dev-server']) {
      const devDependencies = { ...manifest.devDependencies, [key]: '^99.0.0' };
      expect(() =>
        assertPackageManagerNeutralManifest(
          JSON.stringify({ ...manifest, devDependencies }),
          'Starter',
          release,
        ),
      ).toThrow('dev-server or Hono ranges');
    }
    expect(() =>
      assertPackageManagerNeutralManifest(
        JSON.stringify({ ...manifest, resolutions: {} }),
        'Starter',
        release,
      ),
    ).toThrow('Yarn dev-server resolutions');
    for (const setting of ['catalog: {}', 'packages: []']) {
      await writeFile(join(repo, 'pnpm-workspace.yaml'), setting);
      await expect(assertStarterIsPackageManagerNeutral(repo, 'Starter', release)).rejects.toThrow(
        'settings beyond overrides',
      );
    }
    await expect(releaseLineStarterContract('0.0.2', repo)).rejects.toThrow(
      'git fetch --tags origin',
    );
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test('tagged starters require a workspace and literal dev-server pins', async () => {
  const { repo, git } = await scratchReleaseRepo();
  try {
    await writeFile(join(repo, 'packages/create/src/version.ts'), '');
    git('commit', '-qam', 'missing pins');
    git('tag', '0.0.6');
    await expect(releaseLineStarterContract('0.0.6', repo)).rejects.toThrow(
      'literal dev-server overrides',
    );
    await rm(join(repo, 'packages/create/templates/pnpm-workspace.yaml.tmpl'));
    git('commit', '-qam', 'missing workspace');
    git('tag', '0.0.7');
    await expect(releaseLineStarterContract('0.0.7', repo)).rejects.toThrow(
      'no pnpm workspace template',
    );
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test('release line fails closed on a tag whose template pins no exact vite', async () => {
  const { repo, git } = await scratchReleaseRepo();
  try {
    await writeFile(
      join(repo, 'packages/create/templates/package.json.tmpl'),
      JSON.stringify({ devDependencies: { vite: '^8.0.0' } }),
    );
    git('commit', '-qam', 'a range is not a pin');
    git('tag', '0.0.4');
    const err = await assertRejectsIncludes(
      () => releaseLineStarterContract('0.0.4', repo),
      Error,
      'does not pin an exact vite version (devDependencies.vite=^8.0.0)',
    );
    expect(err.message).toContain('0.0.4');
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test('a tagged starter with overrides requires its own pins in the scaffold and install', async () => {
  const version = '0.0.5';
  const { repo, git } = await scratchReleaseRepo();
  const create = join(repo, 'packages/create');
  const workspaceFile = 'pnpm-workspace.yaml';
  const versionSource = join(create, 'src/version.ts');
  const taggedPin = '11.4.9';
  const selector = '@hono/vite-dev-server>minimatch';
  const workspaceText = `overrides:\n  "${selector}": ${taggedPin}\n`;
  const scaffold = await mkdtemp(join(tmpdir(), 'pcq-release-starter-'));
  const manifest = {
    dependencies: { '@openelement/element': `^${version}`, '@openelement/router': `^${version}` },
    devDependencies: { vite: '9.0.4', '@hono/vite-dev-server': '^0.26.0', hono: '^4.14.0' },
    overrides: { '@hono/vite-dev-server': { minimatch: taggedPin } },
    resolutions: { '@hono/vite-dev-server/minimatch': taggedPin },
  };
  try {
    await mkdir(dirname(versionSource), { recursive: true });
    await writeFile(
      versionSource,
      `export const DEV_SERVER_STARTER_PIN = '^0.26.0';
export const HONO_STARTER_PIN = '^4.14.0';
export const DEV_SERVER_DEPENDENCY_OVERRIDES = { minimatch: '${taggedPin}' } as const;\n`,
    );
    await writeFile(join(create, 'templates/package.json.tmpl'), JSON.stringify(manifest));
    await writeFile(join(create, 'templates', workspaceFile + '.tmpl'), workspaceText);
    git('add', '.');
    git('commit', '-qm', 'enable the override');
    git('tag', releaseTag(version));
    await writeFile(versionSource, 'export const DEV_SERVER_DEPENDENCY_OVERRIDES = {} as const;');

    const release = await releaseLineStarterContract(version, repo);
    expect(release.devServer.pins).toEqual({ minimatch: taggedPin });
    const appManifest = join(scaffold, 'package.json');
    await writeFile(appManifest, JSON.stringify(manifest));
    await expect(
      assertStarterIsPackageManagerNeutral(scaffold, 'Starter', release),
    ).rejects.toThrow('pnpm-workspace.yaml');
    const workspace = join(scaffold, workspaceFile);
    await writeFile(workspace, workspaceText.replace(taggedPin, '11.0.7'));
    await expect(
      assertStarterIsPackageManagerNeutral(scaffold, 'Starter', release),
    ).rejects.toThrow(`requires pnpm override ${selector}: ${taggedPin}`);
    await writeFile(workspace, workspaceText + 'catalog: {}\n');
    await expect(
      assertStarterIsPackageManagerNeutral(scaffold, 'Starter', release),
    ).rejects.toThrow('settings beyond overrides');
    await writeFile(workspace, workspaceText);
    await writeFile(appManifest, JSON.stringify({ ...manifest, overrides: {} }));
    await expect(
      assertStarterIsPackageManagerNeutral(scaffold, 'Starter', release),
    ).rejects.toThrow('npm dev-server overrides different');
    await writeFile(appManifest, JSON.stringify(manifest));
    const prepared = JSON.parse(
      await preparePublishedStarter(scaffold, 'Starter', version, release),
    );
    expect(prepared.dependencies).toEqual({
      '@openelement/element': version,
      '@openelement/router': version,
    });

    const packages: Record<string, unknown> = {};
    const install = async (path: string, name: string, installed: string) => {
      const dir = join(scaffold, path);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'package.json'), JSON.stringify({ name, version: installed }));
      packages[path] = { version: installed };
    };
    for (const name of ['@openelement/router', '@openelement/element']) {
      await install(`node_modules/${name}`, name, version);
    }
    await install('node_modules/vite', 'vite', manifest.devDependencies.vite);
    const devServer = 'node_modules/@hono/vite-dev-server';
    await install(devServer, '@hono/vite-dev-server', '0.26.1');
    const nested = `${devServer}/node_modules/minimatch`;
    await install(nested, 'minimatch', '11.0.7');
    await expect(
      assertPublishedStarterInstall(scaffold, version, release, 'development'),
    ).rejects.toThrow(`expected ${taggedPin}`);
    await writeFile(join(scaffold, 'package-lock.json'), JSON.stringify({ packages }));
    await expect(
      assertPublishedStarterInstall(scaffold, version, release, 'production'),
    ).rejects.toThrow(`expected ${taggedPin}`);
    await install(nested, 'minimatch', taggedPin);
    await assertPublishedStarterInstall(scaffold, version, release, 'development');
    await assertPublishedStarterInstall(scaffold, version, release, 'production');
    await expect(
      assertPublishedStarterInstall(scaffold, version, release, 'runtime-only'),
    ).rejects.toThrow('Runtime-only starter installed the dev-server dependency');
    await rm(join(scaffold, devServer), { recursive: true });
    await assertPublishedStarterInstall(scaffold, version, release, 'runtime-only');
    expect(JSON.parse(runtimeOnlyStarterManifest(JSON.stringify(manifest)))).not.toHaveProperty(
      'devDependencies',
    );
  } finally {
    await Promise.all([repo, scaffold].map((dir) => rm(dir, { recursive: true, force: true })));
  }
});
