/**
 * One-knob release version bump (#1415; full stamp-surface rewrite in alpha9
 * C5, #1508 — the transitional manual is deleted with this rewrite and its
 * procedure lives in the internal release procedure (not published); #1524 extends the
 * stamp to every pnpm-workspace member).
 *
 * A version bump is the TWELVE release-line text points, the workspace-member
 * version stamps, and the tracked generated outputs — not one file — and
 * hand-editing them burned two release rounds in alpha.2 and the alpha.8
 * stamp (#1515 missed the tracked generated manifest):
 *
 *   1-6.  packages/{protocol,element,compiler,router,create,ui}/package.json `version`
 *   7.    packages/create/src/version.ts `CREATE_VERSION`
 *   8.    docs/release/release-state.json `sourceVersion`, `maturity` and `activeTarget`
 *         (the activeTarget carries the `v` prefix)
 *   9.    tools/repo/check-release-state-machine.ts `ADMITTED_ACTIVE_TARGET`
 *         (the ONE admitted-train owner; the state-machine fixture imports it
 *         instead of re-spelling the value, so no twin stamp exists)
 *   10.   ABI matrix candidate pins, filenames and mismatch expectations
 *   11-12. the root README.md / README.zh.md source-tree lines
 *   +     every OTHER pnpm-workspace member whose `version` sits on the
 *         release line's shape (same major.minor.patch base, prerelease
 *         train) is stamped to the target from wherever it lags — the private
 *         members (www, tools/*) ride the same train as the
 *         published packages and must never fall behind (#1524). Members on
 *         a non-release-line version (the test fixtures' `0.0.0`) stay put.
 *         The workspace root's own manifest joins the same walk (#1534): no
 *         `packages:` glob names it, so the enumeration appends it
 *         explicitly — the root lagged three trains on alpha.10 before that.
 *   +     packages/ui/src/generated-manifest.json (a TRACKED generator output
 *         embedding the package version) and the www release-line module are
 *         refreshed by running the generate:all face after the text points.
 *
 * Usage:
 *   node tools/repo/version-bump.ts 1.0.0-alpha.9               # dry run (default)
 *   node tools/repo/version-bump.ts 1.0.0-alpha.9 --dry-run     # explicit dry run
 *   node tools/repo/version-bump.ts 1.0.0-alpha.9 --write       # apply
 *   node tools/repo/version-bump.ts 1.0.0-alpha.10 --packages router,ui --write
 *     # per-package mode (T7): stamp only the listed manifests from their own
 *     # versions; shared single-line points stay untouched and only the
 *     # selected packages are consistency-checked afterwards.
 *
 * The dry run prints the diff for every pending text point plus the
 * generated-output preview so the stamp can be reviewed before anything is
 * written; when the release line is already at the target but members lag,
 * it says so and previews exactly the member stamps. `--write` performs the
 * text edits, regenerates through generate:all, and fails when the stamp
 * points do not end up carrying one version.
 *
 * What stays OUT of the knob (release bookkeeping that must not move at bump
 * time, with the reasons):
 *   - the CHANGELOG entry — authored prose, written by the release train;
 *   - release-state.json `registry` dist-tags and `latestPrerelease` — they
 *     record what the REGISTRY serves, which lags the source version until
 *     the packages actually publish;
 *   - the root README npm examples — they describe versions available on npm;
 *   - pnpm-lock.yaml — workspace links are recorded as `workspace:*` with no
 *     version token, so a bump normally produces no lock diff.
 *
 * The existing gates stay the second line of defence: `check-package-graph`
 * cross-asserts CREATE_VERSION and every package version against
 * docs/release/release-state.json, and `release:state-machine:check` asserts
 * the admitted-train model. Advancing ADMITTED_ACTIVE_TARGET is still a
 * reviewed change to its ONE owner module (the stamp commit carries it); the
 * knob just makes that owner and the recorded release-state projection move
 * together instead of by memory. The state-machine fixture imports the owner
 * constant, so there is no twin copy to stamp or to fall stale.
 */

import { validateLock } from '../../tests/fixtures/abi-matrix/lock.ts';
import { PACKAGE_CONFIGS, readConfigVersion, resolvePackageSubset } from '../lib/release-roster.ts';
import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import process from 'node:process';
import { wwwReleaseAnchorDrift } from '../lib/www-release-anchor.ts';
import { spawnCommand } from '../lib/node-command.ts';
import {
  type GeneratedOutputPreview,
  type StampPoint,
  type VersionBumpPlan,
  type VersionEdit,
  historicalReleaseNameFindings,
  validateVersion,
} from './version-bump-shipped.ts';
import {
  ABI_LOCK,
  ADMITTED_TARGET_SOURCE,
  GENERATED_MANIFEST,
  README_SOURCE_LINES,
  RELEASE_STATE,
  VERSION_SOURCE,
  isReleaseLineShape,
  workspaceMemberConfigPaths,
  workspaceMemberStamps,
  readAdmittedTarget,
  rewriteAdmittedTarget,
  rewriteConfigVersion,
  rewriteCreateVersion,
  rewriteReadmeSourceLine,
  rewriteReleaseState,
} from './version-bump-targets.ts';

function candidateVersion(text: string): string {
  const lock: unknown = JSON.parse(text);
  validateLock(lock);
  return lock.candidate.targetVersion;
}

/** Build the stamp plan without touching the filesystem beyond reads. */
export async function planVersionBump(
  root: string,
  targetVersion: string,
  selectedConfigs: readonly string[] = PACKAGE_CONFIGS,
): Promise<VersionBumpPlan> {
  // The release-line anchor: PACKAGE_CONFIGS[0] (protocol) carries the line
  // version while the line is lockstep — any member would do, and the
  // publish selection verifies the same retained package manifests.
  const lineAnchorConfig = await readFile(join(root, PACKAGE_CONFIGS[0]), 'utf8');
  const currentVersion = readConfigVersion(lineAnchorConfig);
  if (currentVersion === null) {
    throw new Error(`${PACKAGE_CONFIGS[0]} declares no version`);
  }

  const edits: VersionEdit[] = [];
  const pushEdit = (path: string, point: StampPoint, before: string, after: string): void => {
    if (after !== before) edits.push({ path, point, before, after });
  };

  const subset = selectedConfigs.length !== PACKAGE_CONFIGS.length;
  // Per-package mode (T7): each selected manifest moves from its OWN version
  // to the target — after a split the selected packages need not share the
  // anchor's version. The shared single-line points (anchor, release-state,
  // admitted pair, READMEs, member walk) move only in full-line mode: they
  // cannot name two lines at once, so a subset stamp leaves them untouched.
  for (const path of selectedConfigs) {
    const before = await readFile(join(root, path), 'utf8');
    const own = readConfigVersion(before);
    if (own === null) {
      throw new Error(`${path} declares no version; cannot stamp a package subset`);
    }
    pushEdit(path, 'package-config', before, rewriteConfigVersion(before, own, targetVersion));
  }
  if (subset) {
    return { currentVersion, targetVersion, edits, members: [], generated: [] };
  }

  // Workspace members ride the same train: each laggard is rewritten from its
  // OWN current version to the target (the line moved ahead of it), while
  // non-release-line members (fixtures) are recorded as skipped, never edited.
  const members = await workspaceMemberStamps(root, currentVersion, targetVersion);
  for (const member of members) {
    if (member.status !== 'stamped' || member.version === null) continue;
    const before = await readFile(join(root, member.path), 'utf8');
    pushEdit(
      member.path,
      'workspace-member',
      before,
      rewriteConfigVersion(before, member.version, targetVersion),
    );
  }

  const anchorBefore = await readFile(join(root, VERSION_SOURCE), 'utf8');
  pushEdit(
    VERSION_SOURCE,
    'create-anchor',
    anchorBefore,
    rewriteCreateVersion(anchorBefore, currentVersion, targetVersion),
  );

  const stateBefore = await readFile(join(root, RELEASE_STATE), 'utf8');
  pushEdit(
    RELEASE_STATE,
    'release-state',
    stateBefore,
    rewriteReleaseState(stateBefore, currentVersion, targetVersion),
  );

  const lock = await readFile(join(root, ABI_LOCK), 'utf8');
  if (candidateVersion(lock) !== currentVersion) {
    throw new Error(`${ABI_LOCK} must match the source version ${currentVersion}`);
  }
  // The fixture component has its own version, even when it coincides with the runtime.
  const updated =
    JSON.stringify(
      JSON.parse(lock),
      function (key, value) {
        if (key === 'fileName' && this.role !== 'package') {
          return value.replace(`-${currentVersion}.tgz`, `-${targetVersion}.tgz`);
        }
        if (key === 'version' && this.kind === 'component-package') return value;
        return value === currentVersion ? targetVersion : value;
      },
      2,
    ) + '\n';
  if (candidateVersion(updated) !== targetVersion) throw new Error(`Cannot stamp ${ABI_LOCK}`);
  pushEdit(ABI_LOCK, 'abi-lock', lock, updated);

  const admittedBefore = await readFile(join(root, ADMITTED_TARGET_SOURCE), 'utf8');
  pushEdit(
    ADMITTED_TARGET_SOURCE,
    'admitted-target',
    admittedBefore,
    rewriteAdmittedTarget(admittedBefore, currentVersion, targetVersion),
  );

  for (const { path, anchor } of README_SOURCE_LINES) {
    const before = await readFile(join(root, path), 'utf8');
    pushEdit(
      path,
      'readme-line',
      before,
      rewriteReadmeSourceLine(before, currentVersion, targetVersion, anchor, path),
    );
  }

  const generated: GeneratedOutputPreview[] = [];
  try {
    const manifest = await readFile(join(root, GENERATED_MANIFEST), 'utf8');
    generated.push({ path: GENERATED_MANIFEST, version: readConfigVersion(manifest) });
  } catch {
    generated.push({ path: GENERATED_MANIFEST, version: null });
  }

  return { currentVersion, targetVersion, edits, members, generated };
}

/**
 * The stamp surface after a bump must all carry one version — the twelve
 * release-line points, every release-line-shaped workspace member, the
 * tracked generated manifest — and the www source-line anchor must stay
 * derived from release bookkeeping truth (the anchor audit rides the same
 * cross-assertion). Returns one message per point that does not (empty when
 * the tree is consistent).
 */
export async function inconsistencyFailures(root: string, expected: string): Promise<string[]> {
  const failures: string[] = [];
  for (const path of PACKAGE_CONFIGS) {
    const version = readConfigVersion(await readFile(join(root, path), 'utf8'));
    if (version !== expected) {
      failures.push(`${path}: version ${String(version)} != ${expected}`);
    }
  }
  // Members riding the tree's release train must be AT the expected version;
  // The shape anchor is the line anchor's own version (PACKAGE_CONFIGS[0]),
  // so the exemption is a property of the member, not of the expected value
  // being probed.
  const lineVersion = readConfigVersion(await readFile(join(root, PACKAGE_CONFIGS[0]), 'utf8'));
  for (const member of await workspaceMemberConfigPaths(root)) {
    const version = readConfigVersion(await readFile(join(root, member), 'utf8'));
    if (
      version !== null &&
      lineVersion !== null &&
      isReleaseLineShape(version, lineVersion) &&
      version !== expected
    ) {
      failures.push(`${member}: version ${version} != ${expected}`);
    }
  }
  const anchor = await readFile(join(root, VERSION_SOURCE), 'utf8');
  const match = anchor.match(/CREATE_VERSION = '([^']+)'/u);
  if (match?.[1] !== expected) {
    failures.push(`${VERSION_SOURCE}: CREATE_VERSION ${String(match?.[1])} != ${expected}`);
  }

  const candidate = candidateVersion(await readFile(join(root, ABI_LOCK), 'utf8'));
  if (candidate !== expected) failures.push(`${ABI_LOCK}: candidate ${candidate} != ${expected}`);

  const state = await readFile(join(root, RELEASE_STATE), 'utf8');
  let parsedState: { sourceVersion?: unknown; activeTarget?: unknown };
  try {
    parsedState = JSON.parse(state) as { sourceVersion?: unknown; activeTarget?: unknown };
  } catch {
    parsedState = {};
  }
  if (parsedState.sourceVersion !== expected) {
    failures.push(
      `${RELEASE_STATE}: sourceVersion ${String(parsedState.sourceVersion)} != ${expected}`,
    );
  }
  if (parsedState.activeTarget !== `v${expected}`) {
    failures.push(
      `${RELEASE_STATE}: activeTarget ${String(parsedState.activeTarget)} != v${expected}`,
    );
  }

  const admitted = await readFile(join(root, ADMITTED_TARGET_SOURCE), 'utf8');
  const admittedTarget = readAdmittedTarget(admitted);
  if (admittedTarget !== `v${expected}`) {
    failures.push(
      `${ADMITTED_TARGET_SOURCE}: ADMITTED_ACTIVE_TARGET ${admittedTarget} != v${expected}`,
    );
  }

  for (const { path, anchor } of README_SOURCE_LINES) {
    const text = await readFile(join(root, path), 'utf8');
    if (!text.includes(`${anchor}${expected}\``)) {
      failures.push(`${path}: source-tree line does not carry ${expected}`);
    }
  }

  const manifest = await readFile(join(root, GENERATED_MANIFEST), 'utf8');
  const manifestVersion = readConfigVersion(manifest);
  if (manifestVersion !== expected) {
    failures.push(
      `${GENERATED_MANIFEST}: version ${String(manifestVersion)} != ${expected} ` +
        '(regenerate with generate:all)',
    );
  }

  failures.push(...(await wwwReleaseAnchorDrift(root)));
  return failures;
}

/** Render a line diff (only the changed lines, plus a header). */
function renderDiff(edit: VersionEdit, limit = 12): string {
  const before = edit.before.split('\n');
  const after = edit.after.split('\n');
  const lines = [`--- ${edit.path} (${edit.point})`, `+++ ${edit.path}`];
  let shown = 0;
  for (let index = 0; index < Math.max(before.length, after.length); index++) {
    if (before[index] === after[index]) continue;
    if (shown >= limit) {
      lines.push('  … (more changes elided)');
      break;
    }
    lines.push(`- ${before[index] ?? ''}`);
    lines.push(`+ ${after[index] ?? ''}`);
    shown += 1;
  }
  return lines.join('\n');
}

/**
 * Refresh the tracked generated outputs through the generate:all face (the
 * ui generated-manifest.json embeds the package version; the www release-line
 * module mirrors release-state.json). Runs the canonical discovery-to-dispatch
 * script so the generator set is never duplicated here.
 */
async function regenerateTrackedOutputs(root: string): Promise<void> {
  const { code } = await spawnCommand(process.execPath, {
    args: [join(root, 'tools/repo/gate.ts'), 'generate:all'],
    cwd: root,
    stdin: 'null',
    stdout: 'inherit',
    stderr: 'inherit',
  });
  if (code !== 0) {
    throw new Error(`generate:all exited ${code}; the stamp is incomplete`);
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const args = argv.filter((arg) => !arg.startsWith('--'));
  const write = argv.includes('--write');
  const dryRun = argv.includes('--dry-run');
  if (write && dryRun) {
    console.error('version-bump: --write and --dry-run are mutually exclusive.');
    process.exit(2);
  }
  // Per-package mode (T7): --packages router,ui stamps only those manifests.
  // Shared single-line points stay untouched; a subset --write verifies only
  // the selected packages afterwards instead of the whole-line consistency.
  const packagesFlag = argv.find((arg) => arg.startsWith('--packages'));
  let selected: readonly string[] | undefined;
  if (packagesFlag !== undefined) {
    const value = packagesFlag.includes('=')
      ? packagesFlag.slice('--packages='.length)
      : argv[argv.indexOf(packagesFlag) + 1];
    if (!value || value.startsWith('--')) {
      console.error('version-bump: --packages needs a comma-separated package list.');
      process.exit(2);
    }
    try {
      selected = resolvePackageSubset(value.split(','));
    } catch (error) {
      console.error(`version-bump: ${error instanceof Error ? error.message : String(error)}`);
      process.exit(2);
    }
  }
  const root = process.cwd();
  const target = args[0];
  if (!target) {
    console.error(
      'usage: node tools/repo/version-bump.ts <version> [--write]\n' +
        '       node tools/repo/version-bump.ts <version> --packages router,ui [--write]\n' +
        '       (dry run by default; --write applies the release-line + workspace-member stamp + generate:all)',
    );
    process.exit(2);
  }
  const invalid = validateVersion(target);
  if (invalid) {
    console.error(`version-bump: ${invalid}`);
    process.exit(2);
  }

  const findings = await historicalReleaseNameFindings(root);
  if (findings.length > 0) {
    console.error(
      'version-bump: shipped source carries historical release names ' +
        '(runtime copy and generated banners must speak protocol versions, not release trains):',
    );
    for (const finding of findings) {
      console.error(`  ${finding.path}:${finding.line}: ${finding.text}`);
    }
    process.exit(1);
  }

  const plan = await planVersionBump(root, target, selected);
  const subset = selected !== undefined && selected.length !== PACKAGE_CONFIGS.length;
  const memberStamps = plan.members.filter((member) => member.status === 'stamped');
  if (plan.edits.length === 0) {
    console.log(`version-bump: tree already at ${target}; nothing to do.`);
    return;
  }
  // The release line may already be at the target while private members lag
  // it (the #1524 straggler state): a dry run against such a tree previews
  // exactly the member stamps a --write would apply.
  const lineLags = plan.currentVersion !== target;

  console.log(
    `version-bump: ${plan.currentVersion} -> ${target} (${write ? 'WRITE' : 'dry run'})` +
      (subset
        ? ` — per-package subset: ${selected!.join(', ')} (shared line points untouched)`
        : '') +
      (lineLags
        ? ''
        : ` — release line already at ${target}; ${memberStamps.length} workspace member stamp(s) pending`),
  );
  for (const edit of plan.edits) console.log(renderDiff(edit));
  for (const member of plan.members) {
    if (member.status === 'stamped') continue; // already rendered as a diff above
    console.log(
      `--- ${member.path} (workspace member, ${member.status})` +
        ` version ${member.version ?? '<none>'}${member.reason ? `: ${member.reason}` : ''}`,
    );
  }
  for (const output of plan.generated) {
    console.log(
      `--- ${output.path} (generated; refreshed via generate:all on --write)\n` +
        `+++ version ${output.version ?? '<unreadable>'} -> ${target}`,
    );
  }
  console.log(
    `\npoints: ${plan.edits.length} file(s) edited ` +
      `(${plan.edits.filter((edit) => edit.point !== 'workspace-member').length} release-line points, ` +
      `${memberStamps.length} workspace member stamps)`,
  );

  if (!write) {
    console.log('\ndry run: nothing written. Apply with `--write`.');
    return;
  }

  for (const edit of plan.edits) {
    await writeFile(join(root, edit.path), edit.after, 'utf8');
    console.log(`[version-bump] wrote ${edit.path}`);
  }

  await regenerateTrackedOutputs(root);

  if (subset) {
    // No whole-line consistency in subset mode by design (unselected packages
    // and shared points keep their versions) — verify exactly the selected
    // manifests instead.
    const failures: string[] = [];
    for (const path of selected!) {
      const version = readConfigVersion(await readFile(join(root, path), 'utf8'));
      if (version !== target) failures.push(`${path}: version ${String(version)} != ${target}`);
    }
    if (failures.length > 0) {
      console.error(`version-bump: subset stamp did not converge:\n  ${failures.join('\n  ')}`);
      process.exit(1);
    }
    console.log(`version-bump: subset ${selected!.join(', ')} stamped at ${target}.`);
    return;
  }

  const failures = await inconsistencyFailures(root, target);
  if (failures.length > 0) {
    console.error(
      `version-bump: stamp points are NOT consistent after the bump:\n  ${failures.join('\n  ')}`,
    );
    process.exit(1);
  }
  console.log(
    `version-bump: stamp points (release line + workspace members) + generated outputs ` +
      `consistent at ${target}. ` +
      'Still by hand (release bookkeeping, not this knob): the CHANGELOG entry. ' +
      'Registry dist-tags and latestPrerelease ' +
      'move only when the packages actually publish.',
  );
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(`version-bump: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
