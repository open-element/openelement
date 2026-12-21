/**
 * tools/repo/version-bump.test.ts — stamp contract (#1415, #1508, #1524).
 *
 * The dry run is the acceptance surface: it must report exactly the six
 * package manifests, the CREATE_VERSION anchor, the release-state bookkeeping
 * pair, the ABI lock, the admitted-train owner constant, and the two README source-tree
 * lines — plus every release-line-shaped workspace member that
 * lags the train (#1524), and the generated-output preview. `--write` is
 * exercised against copies of the tree pieces the knob owns (never the live
 * repo).
 */

import { expect, test } from 'vitest';
import { join } from 'node:path';
import { prereleaseParts } from '../lib/version.ts';
import {
  RETAINED_PACKAGE_NAMES,
  PACKAGE_CONFIGS,
  readConfigVersion,
  resolvePackageSubset,
} from '../lib/release-roster.ts';
import {
  ABI_LOCK,
  ADMITTED_TARGET_SOURCE,
  GENERATED_MANIFEST,
  isReleaseLineShape,
  RELEASE_STATE,
  README_SOURCE_LINES,
  VERSION_SOURCE,
  WORKSPACE_ROOT_CONFIG,
  workspaceMemberConfigPaths,
  readAdmittedTarget,
  rewriteAdmittedTarget,
  rewriteConfigVersion,
  rewriteCreateVersion,
  rewriteReadmeSourceLine,
  rewriteReleaseState,
} from './version-bump-targets.ts';
import {
  historicalReleaseNameFindings,
  validateVersion,
  SHIPPED_SCAN_ALLOWLIST,
  shippedScanAllowlisted,
} from './version-bump-shipped.ts';
import { ADMITTED_ACTIVE_TARGET } from './check-release-state-machine.ts';
import { inconsistencyFailures, planVersionBump } from './version-bump.ts';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';

const repoRoot = join(import.meta.dirname!, '..', '..');

test('version-bump: the named stamp sites derive from the ONE release roster', async () => {
  // PACKAGE_CONFIGS is a projection of the retained roster, never a second
  // hand list (audit S4-07): a package added to release-state.json reaches
  // its manifest through this mapping with no stamp-target edit.
  expect(PACKAGE_CONFIGS).toEqual(
    RETAINED_PACKAGE_NAMES.map(
      (name) => `packages/${name.replace(/^@openelement\//, '')}/package.json`,
    ),
  );
  // Every derived path is a real manifest carrying a release-line version.
  for (const path of PACKAGE_CONFIGS) {
    expect(readConfigVersion(await readFile(join(repoRoot, path), 'utf8'))).not.toBeNull();
  }
  expect(VERSION_SOURCE).toEqual('packages/create/src/version.ts');
  expect(RELEASE_STATE).toEqual('docs/release/release-state.json');
  expect(ADMITTED_TARGET_SOURCE).toEqual('tools/repo/check-release-state-machine.ts');
  // The admitted train's ONE owner is the module above; the state-machine
  // fixture imports the constant, so no twin stamp point exists any more.
  expect(
    (await readFile(join(repoRoot, ADMITTED_TARGET_SOURCE), 'utf8')).includes(
      `export const ADMITTED_ACTIVE_TARGET = '${ADMITTED_ACTIVE_TARGET}';`,
    ),
  ).toEqual(true);
  expect(GENERATED_MANIFEST).toEqual('packages/ui/src/generated-manifest.json');
  expect(WORKSPACE_ROOT_CONFIG).toEqual('package.json');
  expect(README_SOURCE_LINES).toEqual([
    { path: 'README.md', anchor: 'This checkout previews `' },
    { path: 'README.zh.md', anchor: '当前源码预览的是 `' },
  ]);
});

test('version-bump: version input is validated', () => {
  expect(validateVersion('1.0.0-alpha.4')).toEqual(null);
  expect(validateVersion('1.0.0')).toEqual(null);
  for (const bad of ['alpha', 'v1.0.0-alpha.4', '^1.0.0', '', '1.0']) {
    expect(validateVersion(bad), `"${bad}" must be rejected`).toBeTruthy();
  }
});

test('version-bump: rewriters move only the version token', () => {
  const config = `{\n  "name": "@openelement/element",\n  "version": "1.0.0-alpha.2",\n  "description": "1.0.0-alpha.2 stays"\n}`;
  expect(rewriteConfigVersion(config, '1.0.0-alpha.2', '1.0.0-alpha.3')).toEqual(
    `{\n  "name": "@openelement/element",\n  "version": "1.0.0-alpha.3",\n  "description": "1.0.0-alpha.2 stays"\n}`,
  );
  const anchor =
    "/** The published CLI version. */\nexport const CREATE_VERSION = '1.0.0-alpha.2';\n\nexport const TAILWIND_STARTER_PIN = '4.3.3';\n";
  const rewritten = rewriteCreateVersion(anchor, '1.0.0-alpha.2', '1.0.0-alpha.3');
  expect(rewritten.includes("CREATE_VERSION = '1.0.0-alpha.3'"), rewritten).toBeTruthy();
  expect(rewritten.includes("TAILWIND_STARTER_PIN = '4.3.3'"), rewritten).toBeTruthy();
});

test('version-bump: only the root version changes at every field position', () => {
  const siblings = ['"a":{"version":"1.0.0"}', '"b":[{"version":"1.0.0"}]', '"c":"1.0.0"'];
  for (const key of ['"version"', '"vers\\u0069on"']) {
    for (const gap of ['', ' ', '\r\n  ', '\r', '\t']) {
      for (let at = 0; at <= siblings.length; at += 1) {
        const config = (version: string) => {
          const fields = siblings.toSpliced(at, 0, `${key}:${gap}"${version}"`);
          return `{${gap}${fields.join(',' + gap)}${gap}}\n`;
        };
        expect(rewriteConfigVersion(config('1.0.0'), '1.0.0', '2.0.0')).toBe(config('2.0.0'));
        expect(() => rewriteConfigVersion(config('2.0.0'), '1.0.0', '3.0.0')).toThrow();
      }
    }
  }
  expect(rewriteConfigVersion('{"version":"a","version":"a"}', 'a', 'b')).toBe(
    '{"version":"a","version":"b"}',
  );
  expect(() => rewriteConfigVersion('{"a":{"version":"1.0.0"}}', '1.0.0', '2.0.0')).toThrow();
});

test('version-bump: the release-state rewriter moves bookkeeping, never registry truth', () => {
  const state = `{
  "sourceVersion": "1.0.0-alpha.2",
  "activeTarget": "v1.0.0-alpha.2",
  "maturity": "alpha",
  "registry": { "latest": "0.43.3", "alpha": "1.0.0-alpha.2" },
  "latestPrerelease": { "version": "1.0.0-alpha.2", "state": "complete" }
}`;
  const rewritten = rewriteReleaseState(state, '1.0.0-alpha.2', '1.0.0-alpha.3');
  expect(rewritten).toContain('"sourceVersion": "1.0.0-alpha.3"');
  expect(rewritten).toContain('"activeTarget": "v1.0.0-alpha.3"');
  const beta = rewriteReleaseState(state, '1.0.0-alpha.2', '1.0.0-beta.1');
  expect(JSON.parse(beta).maturity).toBe('beta');
  expect(JSON.parse(beta).registry).toEqual(JSON.parse(state).registry);
  expect(JSON.parse(rewriteReleaseState(beta, '1.0.0-beta.1', '1.0.0')).maturity).toBe('stable');
  // The registry-facing fields stay at the published version by design.
  expect(rewritten).toContain('"alpha": "1.0.0-alpha.2"');
  expect(rewritten).toContain('"version": "1.0.0-alpha.2"');
});

test('version-bump: the admitted-target owner is read and rewritten through the AST', () => {
  const source = `/** Owner. */\nexport const ADMITTED_ACTIVE_TARGET = 'v1.0.0-alpha.2';\nexport const OTHER = 'v1.0.0-alpha.2';\n`;
  expect(readAdmittedTarget(source)).toEqual('v1.0.0-alpha.2');
  const rewritten = rewriteAdmittedTarget(source, '1.0.0-alpha.2', '1.0.0-alpha.3');
  expect(rewritten).toContain("export const ADMITTED_ACTIVE_TARGET = 'v1.0.0-alpha.3';");
  expect(rewritten).toContain("export const OTHER = 'v1.0.0-alpha.2';");
  expect(readAdmittedTarget(rewritten)).toEqual('v1.0.0-alpha.3');
  // Fail closed: a stale value, an absent binding and a non-literal
  // declaration are refused instead of silently stamping a second copy.
  expect(() => rewriteAdmittedTarget(source, '1.0.0-alpha.9', '1.0.0-alpha.10')).toThrow(
    'not "v1.0.0-alpha.9"',
  );
  expect(() => readAdmittedTarget("const OTHER = 'v1.0.0-alpha.2';\n")).toThrow(
    'ADMITTED_ACTIVE_TARGET declaration not found',
  );
  expect(() => readAdmittedTarget('const ADMITTED_ACTIVE_TARGET = getTarget();\n')).toThrow(
    'must be a string-literal declaration',
  );
});

test('version-bump: README source versions change while npm examples keep the published version', () => {
  const published = '1.0.0-alpha.15';
  const next = '1.0.0-alpha.16';
  const npmExample = `[Alpha 15](https://github.com/open-element/openelement/tree/v${published})`;
  const registryLines = [`The npm latest line is ${published}.`, `npm 的 latest 是 ${published}。`];

  for (const [index, { path, anchor }] of README_SOURCE_LINES.entries()) {
    const registryLine = registryLines[index];
    const before = `${registryLine}\n${anchor}${published}\`\n${npmExample}\n`;
    const after = `${registryLine}\n${anchor}${next}\`\n${npmExample}\n`;
    expect(rewriteReadmeSourceLine(before, published, next, anchor, path)).toBe(after);
  }
});

test('version-bump: generated manifest versions are read defensively', () => {
  expect(readConfigVersion('{"version": "1.0.0-alpha.2"}')).toEqual('1.0.0-alpha.2');
  expect(readConfigVersion('{"schemaVersion": "1.0.0"}')).toEqual(null);
  expect(readConfigVersion('not json')).toEqual(null);
});

test('version-bump: the release-line shape keys on base plus prerelease train', () => {
  // Same base on a prerelease train — the stampable form.
  expect(isReleaseLineShape('1.0.0-alpha.1', '1.0.0-alpha.9')).toEqual(true);
  expect(isReleaseLineShape('1.0.0-alpha.9', '1.0.0-alpha.9')).toEqual(true);
  // Not the line's shape: a different base, a stable version, or garbage.
  expect(isReleaseLineShape('0.0.0', '1.0.0-alpha.9')).toEqual(false);
  expect(isReleaseLineShape('1.0.0', '1.0.0-alpha.9')).toEqual(false);
  expect(isReleaseLineShape('2.0.0-alpha.1', '1.0.0-alpha.9')).toEqual(false);
  expect(isReleaseLineShape('workspace:*', '1.0.0-alpha.9')).toEqual(false);
});

test('version-bump: dry run reports every point against the live tree', async () => {
  // The dry-run target is derived from the live tree, not hardcoded: this test
  // once pinned `1.0.0-alpha.4` as the "next" version, which is exactly the
  // version the tree reaches after the alpha.4 bump — at which point the dry run
  // correctly reports "nothing to do" and the assertions below fail on a
  // legitimate tree. Advancing the trailing prerelease identifier keeps the
  // test about the knob's reporting contract instead of about which train is
  // being cut.
  const current = readConfigVersion(await readFile(join(repoRoot, PACKAGE_CONFIGS[0]), 'utf8'));
  const parts = prereleaseParts(current ?? '');
  if (!parts) {
    throw new Error(`the live tree must declare a prerelease line version, got ${current}`);
  }
  const target = `${parts.base}-${parts.name}.${parts.num + 1}`;
  const plan = await planVersionBump(repoRoot, target);
  expect(plan.currentVersion).toEqual(
    readConfigVersion(await readFile(join(repoRoot, PACKAGE_CONFIGS[0]), 'utf8')),
  );
  expect(plan.currentVersion !== target).toBeTruthy();
  // The twelve release-line points: six configs + anchor + release-state + ABI lock +
  // the admitted-train owner constant + two README lines. The state-machine
  // fixture imports the owner constant, so no twin stamp point exists.
  expect(
    plan.edits.filter((edit) => edit.point !== 'workspace-member').map((edit) => edit.path),
  ).toEqual([
    ...PACKAGE_CONFIGS,
    VERSION_SOURCE,
    RELEASE_STATE,
    ABI_LOCK,
    ADMITTED_TARGET_SOURCE,
    ...README_SOURCE_LINES.map((line) => line.path),
  ]);
  expect(plan.edits.filter((edit) => edit.point === 'package-config').length).toEqual(6);
  expect(plan.edits.filter((edit) => edit.point === 'create-anchor').length).toEqual(1);
  expect(plan.edits.filter((edit) => edit.point === 'release-state').length).toEqual(1);
  expect(plan.edits.filter((edit) => edit.point === 'admitted-target').length).toEqual(1);
  const stamp = plan.edits.find((edit) => edit.point === 'admitted-target')!;
  expect(stamp.path).toBe(ADMITTED_TARGET_SOURCE);
  expect(plan.edits.some((edit) => edit.path.endsWith('.test.ts'))).toBe(false);
  expect(plan.edits.filter((edit) => edit.point === 'readme-line').length).toEqual(2);
  // #1524: every release-line-shaped member lags the advanced target, so each
  // one gets an edit; the member audit lists the skipped fixtures too.
  const memberPaths = plan.members.map((member) => member.path);
  expect(memberPaths.length).toEqual((await workspaceMemberConfigPaths(repoRoot)).length);
  // #1534: the workspace root's own manifest is enumerated too — no
  // `packages:` glob names it, so its presence here is the explicit append
  // working on the live tree.
  expect(memberPaths).toContain(WORKSPACE_ROOT_CONFIG);
  for (const member of plan.members) {
    expect(member.status === 'stamped' || member.status === 'skipped', member.path).toBeTruthy();
  }
  const stampedPaths = plan.members
    .filter((member) => member.status === 'stamped')
    .map((member) => member.path);
  expect(
    plan.edits.filter((edit) => edit.point === 'workspace-member').map((edit) => edit.path),
  ).toEqual(stampedPaths);
  // The published roster must never reappear in the member walk (point 1-4
  // owns those files).
  for (const config of PACKAGE_CONFIGS) {
    expect(memberPaths.includes(config), config).toBeFalsy();
  }
  // The generated preview names the tracked manifest.
  expect(plan.generated).toEqual([{ path: GENERATED_MANIFEST, version: current }]);
});

test('version-bump: a plan against the current version carries member stamps only', async () => {
  const current = readConfigVersion(await readFile(join(repoRoot, PACKAGE_CONFIGS[0]), 'utf8'))!;
  const plan = await planVersionBump(repoRoot, current);
  // The release line is converged by construction (it defines the current
  // version); what may lag it is exactly the release-line-shaped member set.
  expect(plan.edits.filter((edit) => edit.point !== 'workspace-member')).toEqual([]);
  const lagging = plan.members.filter((member) => member.status === 'stamped');
  expect(plan.edits.map((edit) => edit.path)).toEqual(lagging.map((member) => member.path));
  for (const member of lagging) {
    // A stamp edit moves the member's own current version to the target.
    const edit = plan.edits.find((candidate) => candidate.path === member.path)!;
    expect(edit.before).toContain(`"version": "${member.version}"`);
    expect(edit.after).toContain(`"version": "${current}"`);
  }
});

test('version-bump: consistency check reports the points that lag', async () => {
  // The live tree's release line is consistent with its own version; what may
  // lag it is exactly the release-line-shaped member set (the #1524 straggler
  // state, reported until a --write converges it).
  const current = readConfigVersion(await readFile(join(repoRoot, PACKAGE_CONFIGS[0]), 'utf8'))!;
  const memberPaths = await workspaceMemberConfigPaths(repoRoot);
  const atCurrent = await inconsistencyFailures(repoRoot, current);
  expect(atCurrent.filter((line) => !memberPaths.some((path) => line.startsWith(path)))).toEqual(
    [],
  );
  const laggingNow = (await planVersionBump(repoRoot, current)).members.filter(
    (member) => member.status === 'stamped',
  ).length;
  expect(
    atCurrent.filter((line) => memberPaths.some((path) => line.startsWith(path))).length,
  ).toEqual(laggingNow);
  // A different expected version reports every stamp point: 6 configs + anchor
  // + state sourceVersion/activeTarget + admitted owner + two READMEs +
  // ABI lock + generated manifest = 14, plus every member riding the tree's train (the
  // #1524 stamps — none can carry a 9.9.9 target); the www anchor audit is
  // expected-version-independent, so it adds nothing here on a healthy tree.
  const allMembers = await planVersionBump(repoRoot, '9.9.9');
  const trainMembers = allMembers.members.filter((member) => member.status !== 'skipped').length;
  const failures = await inconsistencyFailures(repoRoot, '9.9.9');
  expect(failures.length).toEqual(14 + trainMembers);
  // The skipped (non-release-line) fixtures stay exempt from the stamp check.
  expect(allMembers.members.some((member) => member.status === 'skipped')).toBeTruthy();
  expect(
    failures.some((line) => line.startsWith(VERSION_SOURCE)),
    failures.join('\n'),
  ).toBeTruthy();
  expect(
    failures.some((line) => line.startsWith(RELEASE_STATE)),
    failures.join('\n'),
  ).toBeTruthy();
  expect(
    failures.some((line) => line.startsWith(ADMITTED_TARGET_SOURCE)),
    failures.join('\n'),
  ).toBeTruthy();
  expect(
    failures.some((line) => line.startsWith(GENERATED_MANIFEST)),
    failures.join('\n'),
  ).toBeTruthy();
  // #1524: an expected version ON the tree's train also reports the members
  // that do not carry it, in proportion to the live lagging set.
  const parts = prereleaseParts(current);
  if (parts === undefined) throw new Error(`fixture version is not a prerelease: ${current}`);
  const next = `${parts.base}-${parts.name}.${parts.num + 1}`;
  const atNext = await inconsistencyFailures(repoRoot, next);
  const laggingAtNext = (await planVersionBump(repoRoot, next)).members.filter(
    (member) => member.status === 'stamped',
  ).length;
  expect(atNext.filter((line) => memberPaths.some((path) => line.startsWith(path))).length).toEqual(
    laggingAtNext,
  );
});

async function writePackageConfigs(root: string, version: string) {
  for (const path of PACKAGE_CONFIGS) {
    await mkdir(join(root, path, '..'), { recursive: true });
    await writeFile(join(root, path), `{\n  "name": "x",\n  "version": "${version}"\n}`);
  }
}
async function writeReleaseFixture(root: string, version: string) {
  await writePackageConfigs(root, version);
  const lock = await readFile(join(repoRoot, ABI_LOCK), 'utf8');
  await mkdir(join(root, ABI_LOCK, '..'), { recursive: true });
  await writeFile(
    join(root, ABI_LOCK),
    lock.replaceAll(JSON.parse(lock).candidate.targetVersion, version),
  );
  await mkdir(join(root, 'packages/create/src'), { recursive: true });
  await writeFile(join(root, VERSION_SOURCE), `export const CREATE_VERSION = '${version}';\n`);
  await mkdir(join(root, 'docs/release'), { recursive: true });
  await writeFile(
    join(root, RELEASE_STATE),
    `{\n  "sourceVersion": "${version}",\n  "activeTarget": "v${version}"\n}`,
  );
  await mkdir(join(root, 'tools/repo'), { recursive: true });
  await writeFile(
    join(root, ADMITTED_TARGET_SOURCE),
    `export const ADMITTED_ACTIVE_TARGET = 'v${version}';\n`,
  );
  await writeFile(join(root, 'README.md'), `This checkout previews \`${version}\`.\n`);
  await writeFile(join(root, 'README.zh.md'), `当前源码预览的是 \`${version}\`。\n`);
  await mkdir(join(root, 'packages/ui/src'), { recursive: true });
  await writeFile(join(root, GENERATED_MANIFEST), `{\n  "version": "${version}"\n}`);
}

test('version-bump: a matching component version stays independent of the candidate runtime', async () => {
  const root = await mkdtemp(join(tmpdir(), 'opx-test-'));
  try {
    await writeReleaseFixture(root, '1.0.0');
    const plan = await planVersionBump(root, '1.0.1');
    const edit = plan.edits.find((item) => item.point === 'abi-lock')!;
    const { artifacts } = JSON.parse(edit.after);
    expect(artifacts['component-package-a20']).toMatchObject({
      version: '1.0.0',
      runtimePin: '1.0.1',
      outputs: [{ fileName: 'acme-leaf-kit-1.0.0.tgz' }],
    });
    expect(artifacts['element-a20'].outputs[0].fileName).toBe('openelement-element-1.0.1.tgz');
    for (const [id, artifact] of Object.entries(JSON.parse(edit.before).artifacts)) {
      if (id.endsWith('-a18')) expect(artifacts[id]).toEqual(artifact);
    }
  } finally {
    await rm(root, { recursive: true });
  }
});

test('version-bump: per-package subset stamps only the selected manifests (T7)', async () => {
  expect(resolvePackageSubset([' router ', '@openelement/ui', 'router'])).toEqual([
    'packages/router/package.json',
    'packages/ui/package.json',
  ]);
  expect(() => resolvePackageSubset(['nope'])).toThrow('unknown package "nope"');
  expect(() => resolvePackageSubset([])).toThrow('at least one package name');

  const root = await mkdtemp(join(tmpdir(), 'opx-test-'));
  try {
    const version = '1.0.0-alpha.2';
    const next = '1.0.0-alpha.3';
    await writePackageConfigs(root, version);
    const selected = resolvePackageSubset(['router', 'ui']);
    const plan = await planVersionBump(root, next, selected);
    // Only the two selected manifests move, from their own versions; the
    // shared single-line points and the member walk stay out of a subset.
    expect(plan.edits.map((edit) => edit.path)).toEqual([
      'packages/router/package.json',
      'packages/ui/package.json',
    ]);
    expect(plan.edits.every((edit) => edit.point === 'package-config')).toBe(true);
    expect(plan.members).toEqual([]);
    for (const edit of plan.edits) {
      expect(edit.before).toContain(`"version": "${version}"`);
      expect(edit.after).toContain(`"version": "${next}"`);
      await writeFile(join(root, edit.path), edit.after, 'utf8');
    }
    // Unselected manifests keep their version; selected carry the target.
    expect(
      readConfigVersion(await readFile(join(root, 'packages/element/package.json'), 'utf8')),
    ).toEqual(version);
    expect(
      readConfigVersion(await readFile(join(root, 'packages/router/package.json'), 'utf8')),
    ).toEqual(next);
    // A subset plan against the converged subset is empty.
    expect((await planVersionBump(root, next, selected)).edits).toEqual([]);
  } finally {
    await rm(root, { recursive: true });
  }
});

test('version-bump: the allowlist matcher scopes the shipped-source scan', () => {
  const cases: readonly [string, string, boolean][] = [
    ['docs/', 'docs/release/notes.md', true],
    ['docs/', 'packages/element/src/docs.md', false],
    ['CHANGELOG.md', 'CHANGELOG.md', true],
    ['www/content/', 'www/content/docs/x.md', true],
    ['**/__fixtures__/**', 'packages/element/src/__fixtures__/old.ts', true],
    ['**/__fixtures__/**', 'packages/element/src/internal/old.ts', false],
    ['pnpm-lock.yaml', 'pnpm-lock.yaml', true],
    ['pnpm-lock.yaml', 'tests/fixtures/x/pnpm-lock.yaml', false],
  ];
  for (const [pattern, path, expected] of cases) {
    expect(shippedScanAllowlisted(pattern, path), `${pattern} vs ${path}`).toEqual(expected);
  }
  // The ask's allowlist is registered verbatim.
  expect(SHIPPED_SCAN_ALLOWLIST).toEqual([
    'docs/',
    'CHANGELOG.md',
    'www/content/',
    '**/__fixtures__/**',
    'pnpm-lock.yaml',
  ]);
});

test('version-bump: the live shipped source carries no historical release names', async () => {
  expect(await historicalReleaseNameFindings(repoRoot)).toEqual([]);
});

test('version-bump: the scan finds a leaked release name and honors the allowlist', async () => {
  const root = await mkdtemp(join(tmpdir(), 'opx-test-'));
  try {
    const src = join(root, 'packages/element/src');
    await mkdir(join(src, '__fixtures__'), { recursive: true });
    await writeFile(
      join(src, 'banner.ts'),
      '// <auto-generated by open:compiled-element; v0.44.0-alpha.1 - do not edit>\n',
    );
    await writeFile(
      join(src, '__fixtures__/history.ts'),
      '// v0.42.0-alpha.5 hardened the form enhancement.\n',
    );
    await mkdir(join(root, 'packages/router/src'), { recursive: true });
    await writeFile(
      join(root, 'packages/router/src/clean.ts'),
      '// part-program format 1 / module ABI 1\n',
    );

    const findings = await historicalReleaseNameFindings(root);
    expect(findings).toEqual([
      {
        path: 'packages/element/src/banner.ts',
        line: 1,
        text: '// <auto-generated by open:compiled-element; v0.44.0-alpha.1 - do not edit>',
      },
    ]);
  } finally {
    await rm(root, { recursive: true });
  }
});

test('version-bump: a write against a fixture tree moves every release-line point and regenerates', async () => {
  const root = await mkdtemp(join(tmpdir(), 'opx-test-'));
  try {
    const version = '1.0.0-alpha.2';
    const next = '1.0.0-alpha.3';
    await writeReleaseFixture(root, version);

    const plan = await planVersionBump(root, next);
    expect(plan.edits.length).toEqual(12);
    for (const edit of plan.edits) {
      await writeFile(join(root, edit.path), edit.after, 'utf8');
    }
    // generate:all cannot run in the fixture (no workspace); the manifest is
    // regenerated by hand here to stand in for it, then the consistency face
    // must be clean.
    await writeFile(join(root, GENERATED_MANIFEST), `{\n  "version": "${next}"\n}`);
    const failures = await inconsistencyFailures(root, next);
    // The www anchor audit reports the missing www modules on a fixture tree;
    // every other point must be consistent.
    expect(
      failures.filter((line) => !line.includes('www/')),
      failures.join('\n'),
    ).toEqual([]);
  } finally {
    await rm(root, { recursive: true });
  }
});

test('version-bump: workspace members ride the stamp on a fixture tree (#1524)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'opx-test-'));
  try {
    const version = '1.0.0-alpha.2';
    const next = '1.0.0-alpha.3';
    await writeReleaseFixture(root, version);
    // The workspace: one member lagging on the train, one already at the
    // target, one fixture on a non-release-line version, and one excluded
    // path. The published roster is absent entirely — the member walk must
    // not invent it.
    await writeFile(
      join(root, 'pnpm-workspace.yaml'),
      'packages:\n  - www\n  - oros\n  - apps/*\n  - tests/fixtures/*\n  - "!apps/secret"\n',
    );
    // An identical version never enrolls the independent product.
    await mkdir(join(root, 'oros'));
    await writeFile(
      join(root, 'oros/package.json'),
      JSON.stringify({ name: '@openelement/oros', version }),
    );
    // The workspace root itself, lagging the same train (#1534): no glob
    // names it, so only the explicit append can pick it up.
    await writeFile(
      join(root, 'package.json'),
      `{\n  "name": "openelement",\n  "private": true,\n  "version": "${version}"\n}`,
    );
    await mkdir(join(root, 'www'), { recursive: true });
    await writeFile(
      join(root, 'www/package.json'),
      `{\n  "name": "@x/www",\n  "private": true,\n  "version": "${version}"\n}`,
    );
    await mkdir(join(root, 'tests/fixtures/thing'), { recursive: true });
    await writeFile(
      join(root, 'tests/fixtures/thing/package.json'),
      '{\n  "name": "@x/fixture-thing",\n  "private": true,\n  "version": "0.0.0"\n}',
    );
    await mkdir(join(root, 'apps/secret'), { recursive: true });
    await writeFile(
      join(root, 'apps/secret/package.json'),
      `{\n  "name": "@x/secret",\n  "private": true,\n  "version": "${version}"\n}`,
    );

    const plan = await planVersionBump(root, next);
    // Twelve release-line points + the lagging workspace root (#1534) + the
    // one lagging member. The admitted train is stamped in its ONE owner
    // module; the state-machine fixture imports it and is never edited.
    expect(plan.edits.map((edit) => edit.path)).toEqual([
      ...PACKAGE_CONFIGS,
      WORKSPACE_ROOT_CONFIG,
      'www/package.json',
      VERSION_SOURCE,
      RELEASE_STATE,
      ABI_LOCK,
      ADMITTED_TARGET_SOURCE,
      ...README_SOURCE_LINES.map((line) => line.path),
    ]);
    const wwwEdit = plan.edits.find((edit) => edit.path === 'www/package.json')!;
    expect(wwwEdit.point).toEqual('workspace-member');
    expect(wwwEdit.before).toContain(`"version": "${version}"`);
    expect(wwwEdit.after).toContain(`"version": "${next}"`);
    const rootEdit = plan.edits.find((edit) => edit.path === WORKSPACE_ROOT_CONFIG)!;
    expect(rootEdit.point).toEqual('workspace-member');
    expect(rootEdit.before).toContain(`"version": "${version}"`);
    expect(rootEdit.after).toContain(`"version": "${next}"`);
    const rootStamp = plan.members.find((member) => member.path === WORKSPACE_ROOT_CONFIG)!;
    expect(rootStamp.status).toEqual('stamped');
    // The full member audit: stamped, skipped (fixture), excluded.
    const wwwStamp = plan.members.find((member) => member.path === 'www/package.json')!;
    expect(wwwStamp.status).toEqual('stamped');
    const fixtureStamp = plan.members.find(
      (member) => member.path === 'tests/fixtures/thing/package.json',
    )!;
    expect(fixtureStamp.status).toEqual('skipped');
    expect(fixtureStamp.reason).toContain('not on the release line');
    expect(plan.members.some((member) => member.path === 'apps/secret/package.json')).toBeFalsy();

    // Applying the plan converges the tree: consistency is clean for the
    // stamp points the fixture carries (the manifest is regenerated by hand
    // to stand in for generate:all, and the www anchor audit is filtered —
    // the fixture carries no www modules), and a plan against the NEW version
    // is empty — the already-at state.
    await writeFile(join(root, GENERATED_MANIFEST), `{\n  "version": "${next}"\n}`);
    for (const edit of plan.edits) {
      await writeFile(join(root, edit.path), edit.after, 'utf8');
    }
    const failures = await inconsistencyFailures(root, next);
    expect(
      failures.filter((line) => !line.includes('www/app/data/')),
      failures.join('\n'),
    ).toEqual([]);
    const converged = await planVersionBump(root, next);
    expect(converged.edits).toEqual([]);
    // Sorted member paths: the root (#1534, now current), the skipped
    // fixture, and the stamped-then-converged www member.
    expect(converged.members.map((member) => member.path)).toEqual([
      WORKSPACE_ROOT_CONFIG,
      'tests/fixtures/thing/package.json',
      'www/package.json',
    ]);
    expect(converged.members.map((member) => member.status)).toEqual([
      'current',
      'skipped',
      'current',
    ]);
  } finally {
    await rm(root, { recursive: true });
  }
});
