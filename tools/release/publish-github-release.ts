/** Finish the per-package GitHub Releases for the verified npm candidate. */
import { RETAINED_PACKAGE_NAMES } from '../lib/release-roster.ts';
import { runCommand, runWithOutput } from '../lib/process.ts';
import type { EvidenceSource } from './evidence-bind-contract.ts';
import { createGhSource } from './evidence-bind-source.ts';
import { verifyPublishSelection } from './verify-publish-selection.ts';

interface GitHubPublishIo extends Pick<EvidenceSource, 'getTagSha' | 'getRelease'> {
  roundLog: (pkg: string, tag: string, sha: string) => Promise<string>;
  create: (tag: string, sha: string, title: string, notes: string) => Promise<void>;
}

function assertTagSha(tag: string, observed: string | null, expected: string): void {
  if (observed !== expected) {
    throw new Error(
      `GitHub tag ${tag} points to ${observed ?? 'no commit'}; expected candidate ${expected}`,
    );
  }
}

export async function publishGitHubReleases(
  selection: { sha: string; version: string; packages: readonly string[] },
  io: GitHubPublishIo,
): Promise<void> {
  const { sha, version, packages } = selection;
  const rows = await Promise.all(
    packages.map(async (pkg) => {
      const tag = `${pkg}-v${version}`;
      const [tagSha, release] = await Promise.all([io.getTagSha(tag), io.getRelease(tag)]);
      if (tagSha !== null || release) assertTagSha(tag, tagSha, sha);
      return { pkg, tag, release };
    }),
  );

  const unchanged = RETAINED_PACKAGE_NAMES.map((name) => name.replace('@openelement/', '')).filter(
    (name) => !packages.includes(name),
  );
  const unchangedLine = unchanged.length
    ? `Unchanged in this round: ${unchanged.join(',')}.`
    : 'Unchanged in this round: none.';

  for (const { pkg, tag, release } of rows) {
    if (release) continue;
    const roundLog = await io.roundLog(pkg, tag, sha);
    const title = `@openelement/${pkg}@${version}`;
    const notes = `## @openelement/${pkg} ${version}\n\n${roundLog}\n\n${unchangedLine}`;
    // Recheck immediately before creation, which may inherit an existing tag.
    const tagSha = await io.getTagSha(tag);
    if (tagSha !== null) assertTagSha(tag, tagSha, sha);
    await io.create(tag, sha, title, notes);
    assertTagSha(tag, await io.getTagSha(tag), sha);
  }
}

async function gitOutput(args: string[]): Promise<string> {
  const result = await runWithOutput('git', args);
  if (!result.success) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
  return result.stdout.trim();
}

async function packageRoundLog(pkg: string, tag: string, sha: string): Promise<string> {
  const tags = await gitOutput(['tag', '--list', `${pkg}-v*`, '--sort=-v:refname']);
  const previous =
    tags.split('\n').find((value) => value && value !== tag) ||
    (await gitOutput(['tag', '--list', 'v*', '--sort=-v:refname'])).split('\n')[0];
  if (!previous) return '(first per-package release; no prior tag)';
  return (
    (await gitOutput([
      'log',
      '--format=- %h %s',
      `${previous}..${sha}`,
      '--',
      `packages/${pkg}`,
    ])) || `(no package-path commits since ${previous})`
  );
}

if (import.meta.main) {
  const {
    CANDIDATE_SHA = '',
    CANDIDATE_VERSION = '',
    CANDIDATE_PACKAGES = '',
    GITHUB_REPOSITORY,
  } = process.env;
  if (
    !GITHUB_REPOSITORY ||
    !/^[\w.-]+\/[\w.-]+$/u.test(GITHUB_REPOSITORY) ||
    !CANDIDATE_VERSION ||
    !CANDIDATE_PACKAGES
  ) {
    throw new Error('GitHub Release requires repository and verified candidate identity');
  }
  const selection = await verifyPublishSelection(
    CANDIDATE_SHA,
    CANDIDATE_VERSION,
    CANDIDATE_PACKAGES,
  );
  await publishGitHubReleases(
    { ...selection, sha: CANDIDATE_SHA },
    {
      ...createGhSource(GITHUB_REPOSITORY),
      roundLog: packageRoundLog,
      create: (tag, sha, title, notes) =>
        runCommand('gh', [
          'release',
          'create',
          tag,
          '--repo',
          GITHUB_REPOSITORY,
          '--target',
          sha,
          '--prerelease',
          '--title',
          title,
          '--notes',
          notes,
        ]),
    },
  );
}
