import { expect, test } from 'vitest';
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
  // node host) and must not be pulled in here — and no node-side smoke may
  // reference the Deno global.
  expect(
    !NODE_RUNTIME_SMOKE_SOURCE.includes('router/vite'),
    'node smoke imports router/vite',
  ).toBeTruthy();
  expect(NODE_ELEMENT_SMOKE_SOURCE).not.toMatch(/from ['"]@openelement\/router/);
  expect(!NODE_RUNTIME_SMOKE_SOURCE.includes('Deno'), 'node smoke references Deno').toBeTruthy();
  expect(
    NODE_RUNTIME_SMOKE_SOURCE.includes("from '@openelement/router'"),
    'node smoke covers the router core',
  ).toBeTruthy();
  for (const source of [NODE_ELEMENT_SMOKE_SOURCE, NODE_RUNTIME_SMOKE_SOURCE]) {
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

// Scaffold package-manager-neutrality guard (alpha15+): the harness checks
// the shipped form before installing the scaffold under pnpm and npm. The Vite+ catalog form is retired —
// the scaffold pins `vite` itself (at its own release's version), declares no
// `packageManager`, carries no pnpm-only `catalog:`/`vite-plus` specifier, and
// keeps workspace settings limited to overrides. A create-side regression makes
// the generated project installable only under pnpm; the guard must name it
// before the install runs.

const repoRoot = join(import.meta.dirname!, '..', '..');
const scaffoldManifestTemplate = () =>
  readFile(join(repoRoot, 'packages', 'create', 'templates', 'package.json.tmpl'), 'utf8');

/** A release-line record, as {@link releaseLineStarterContract} returns one. */
const releaseLine = (pin: string, source = 'test release line'): ReleaseLineStarterContract => ({
  pin,
  source,
});

test('neutrality guard accepts the create template shipped manifest', async () => {
  // The real template payload (placeholders included — the `${...}` tokens sit
  // in string values, so it parses as JSON) must satisfy the guard, so a
  // create-side drift in the vite pin, the packageManager field, or a
  // reintroduced catalog specifier fails here, on the repo surface. The
  // working tree is the "release line" only because this file is not released:
  // the guard is driven by the pin it is handed, and the working tree's pin is
  // the one `deps:vite-check` holds the template to.
  const template = await scaffoldManifestTemplate();
  expect(() =>
    assertPackageManagerNeutralManifest(
      template,
      'template starter',
      releaseLine(VITE_DEV_PIN, 'packages/create/templates/package.json.tmpl (working tree)'),
    ),
  ).not.toThrow();
});

test('neutrality guard judges a published starter against its own release line (#1717)', () => {
  // alpha.15 shipped vite 8.0.16; `main` moved to 8.1.6 afterwards (#1683).
  // The published starter IS the alpha.15 artifact, so alpha.15's record is
  // what judges it — anchoring the check to the working tree made every
  // qualification run of an older release fail by construction.
  const alpha15 = releaseLine(
    '8.0.16',
    'v1.0.0-alpha.15:packages/create/templates/package.json.tmpl',
  );
  expect(() =>
    assertPackageManagerNeutralManifest(
      JSON.stringify({ devDependencies: { vite: '8.0.16' } }),
      'Published starter',
      alpha15,
    ),
  ).not.toThrow();
  // Still exact, in both directions: the release line is a record, not a floor.
  assertThrowsIncludes(
    () =>
      assertPackageManagerNeutralManifest(
        JSON.stringify({ devDependencies: { vite: VITE_DEV_PIN } }),
        'Published starter',
        alpha15,
      ),
    Error,
    "expected the release's starter pin 8.0.16 (v1.0.0-alpha.15:",
  );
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

test('neutrality guard fails closed when the scaffold ships a pnpm catalog', async () => {
  const scaffold = await mkdtemp(join(tmpdir(), 'pcq-neutral-guard-file-'));
  await writeFile(
    join(scaffold, 'package.json'),
    JSON.stringify({ devDependencies: { vite: VITE_DEV_PIN } }),
  );
  await writeFile(
    join(scaffold, 'pnpm-workspace.yaml'),
    'catalog:\n  vite-plus: 1.1.0\noverrides:\n',
  );
  const err = await assertRejectsIncludes(
    () =>
      assertStarterIsPackageManagerNeutral(
        scaffold,
        'regressed starter',
        releaseLine(VITE_DEV_PIN),
      ),
    Error,
    'ships a pnpm-workspace.yaml',
  );
  expect(err.message).toContain('regressed starter');
});

test('neutrality guard passes the neutral scaffold in place', async () => {
  const scaffold = await mkdtemp(join(tmpdir(), 'pcq-neutral-guard-ok-'));
  await writeFile(
    join(scaffold, 'package.json'),
    JSON.stringify({ devDependencies: { vite: VITE_DEV_PIN } }),
  );
  await assertStarterIsPackageManagerNeutral(
    scaffold,
    'neutral starter',
    releaseLine(VITE_DEV_PIN),
  );
  // Workspace membership would introduce pnpm-specific installation behavior.
  await writeFile(join(scaffold, 'pnpm-workspace.yaml'), 'packages: []\n');
  await assertRejectsIncludes(
    () =>
      assertStarterIsPackageManagerNeutral(scaffold, 'neutral starter', releaseLine(VITE_DEV_PIN)),
    Error,
    'ships a pnpm-workspace.yaml absent from test release line',
  );
});

// The release line itself: the qualification's expected pin is a fact about a
// release tag, so it is read from git and never from a tracked copy (#1717).
// A scratch repository proves all three paths hermetically — the T7 tag, the
// absence of a compatibility candidate, and the fail-closed miss — without
// depending on which tags this checkout happens to have fetched.

async function scratchReleaseRepo(): Promise<{
  repo: string;
  repin: (pin: string) => Promise<void>;
  git: (...args: string[]) => void;
}> {
  const repo = await mkdtemp(join(tmpdir(), 'pcq-release-line-'));
  const templatePath = join(repo, 'packages', 'create', 'templates', 'package.json.tmpl');
  await mkdir(dirname(templatePath), { recursive: true });
  const git = (...args: string[]) => {
    execFileSync(
      'git',
      ['-C', repo, '-c', 'user.name=pcq', '-c', 'user.email=pcq@test.invalid', ...args],
      { stdio: 'pipe' },
    );
  };
  git('init', '-q');
  const repin = async (pin: string) => {
    await writeFile(templatePath, JSON.stringify({ devDependencies: { vite: pin } }, null, 2));
  };
  await repin('8.0.16');
  git('add', '.');
  git('commit', '-qm', 'the release');
  return { repo, repin, git };
}

test('release line is read from the release tag, not the working tree', async () => {
  const { repo, repin, git } = await scratchReleaseRepo();
  // T7 form: one tag per shipped package; `create` carries the template.
  git('tag', 'create-v0.0.1');
  // The working tree moves on after the release, exactly as `main` did after
  // alpha.15 shipped.
  await repin('9.9.9');

  const template = 'packages/create/templates/package.json.tmpl';
  expect(await releaseLineStarterContract('0.0.1', repo)).toEqual({
    pin: '8.0.16',
    source: `create-v0.0.1:${template}`,
  });
  expect(await releaseLineStarterContract('v0.0.1', repo)).toEqual({
    pin: '8.0.16',
    source: `create-v0.0.1:${template}`,
  });
  // The retired umbrella tag is NOT a candidate: alpha.1–alpha.14 predate the
  // neutral form, so their starter has no pin to compare and a fallback would
  // be a compatibility path with no reachable use.
  git('tag', 'v0.0.2');
  const err = await assertRejectsIncludes(
    () => releaseLineStarterContract('0.0.2', repo),
    Error,
    'no release-line record for 0.0.2',
  );
  expect(err.message).toContain('git fetch --tags origin');
});

test('release line fails closed on a tag whose template pins no exact vite', async () => {
  const { repo, repin, git } = await scratchReleaseRepo();
  await repin('^8.0.0');
  git('commit', '-qam', 'a range is not a pin');
  git('tag', 'create-v0.0.4');
  const err = await assertRejectsIncludes(
    () => releaseLineStarterContract('0.0.4', repo),
    Error,
    'does not pin an exact vite version (devDependencies.vite=^8.0.0)',
  );
  expect(err.message).toContain('0.0.4');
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
      `export const DEV_SERVER_DEPENDENCY_OVERRIDES = { minimatch: '${taggedPin}' } as const;\n`,
    );
    await writeFile(join(create, 'templates/package.json.tmpl'), JSON.stringify(manifest));
    await writeFile(join(create, 'templates', workspaceFile + '.tmpl'), workspaceText);
    git('add', '.');
    git('commit', '-qm', 'enable the override');
    git('tag', `create-v${version}`);
    await writeFile(versionSource, 'export const DEV_SERVER_DEPENDENCY_OVERRIDES = {} as const;');

    const release = await releaseLineStarterContract(version, repo);
    expect(release.devServer?.pins).toEqual({ minimatch: taggedPin });
    const appManifest = join(scaffold, 'package.json');
    await writeFile(appManifest, JSON.stringify(manifest));
    await expect(
      assertStarterIsPackageManagerNeutral(scaffold, 'Starter', release),
    ).rejects.toThrow(`requires pnpm override ${selector}: ${taggedPin}`);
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
