/** Finish the GitHub Release for the verified npm candidate. */
import { releaseTag } from './release-tag.ts';
import { runCommand, runWithOutput } from '../lib/process.ts';
import type { EvidenceSource } from './evidence-bind-contract.ts';
import { createGhSource } from './evidence-bind-source.ts';
import { verifyPublishSelection } from './verify-publish-selection.ts';

interface GitHubPublishIo extends Pick<EvidenceSource, 'getTagSha' | 'getRelease'> {
  changelog: (sha: string) => Promise<string>;
  create: (tag: string, sha: string, title: string, notes: string) => Promise<void>;
}

function assertTagSha(tag: string, observed: string | null, expected: string): void {
  if (observed !== expected) {
    throw new Error(
      `GitHub tag ${tag} points to ${observed ?? 'no commit'}; expected candidate ${expected}`,
    );
  }
}

export async function publishGitHubRelease(
  selection: { sha: string; version: string; packages: readonly string[] },
  io: GitHubPublishIo,
): Promise<void> {
  const { sha, version } = selection;
  const tag = releaseTag(version);
  const [tagSha, release] = await Promise.all([io.getTagSha(tag), io.getRelease(tag)]);
  if (tagSha !== null || release) assertTagSha(tag, tagSha, sha);
  if (release) return;

  const sections = (await io.changelog(sha)).split(/^## +/mu).slice(1);
  const [heading, ...body] = (sections[0] ?? '').split('\n');
  const notes = body.join('\n').trim();
  if (heading?.trim() !== version || !notes)
    throw new Error(`Missing CHANGELOG entry for ${version}`);

  // An existing tag wins over --target. Recheck after reading the candidate.
  const current = await io.getTagSha(tag);
  if (current !== null) assertTagSha(tag, current, sha);
  await io.create(tag, sha, version, notes);
  assertTagSha(tag, await io.getTagSha(tag), sha);
}

async function gitOutput(args: string[]): Promise<string> {
  const result = await runWithOutput('git', args);
  if (!result.success) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
  return result.stdout.trim();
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
  await publishGitHubRelease(
    { ...selection, sha: CANDIDATE_SHA },
    {
      ...createGhSource(GITHUB_REPOSITORY),
      changelog: (sha) => gitOutput(['show', `${sha}:CHANGELOG.md`]),
      create: (tag, sha, title, notes) =>
        runCommand('gh', [
          'release',
          'create',
          tag,
          '--repo',
          GITHUB_REPOSITORY,
          '--target',
          sha,
          '--latest',
          '--title',
          title,
          '--notes',
          notes,
        ]),
    },
  );
}
