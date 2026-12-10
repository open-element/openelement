import { expect, test } from 'vitest';
import { publishGitHubReleases } from './publish-github-release.ts';

const sha = 'a'.repeat(40);
const version = '1.0.0-alpha.19';
const packages = ['protocol', 'router'];

function fakeGitHub() {
  const tags = new Map<string, string>();
  const releases = new Set<string>();
  const created: string[] = [];
  const notes: string[] = [];
  return {
    tags,
    releases,
    created,
    notes,
    getTagSha: (tag: string) => Promise.resolve(tags.get(tag) ?? null),
    getRelease: (tag: string) =>
      Promise.resolve(releases.has(tag) ? { createdAt: '', htmlUrl: '' } : null),
    roundLog: () => Promise.resolve('- package commit'),
    create: (tag: string, target: string, _title: string, body: string) => {
      tags.set(tag, target);
      releases.add(tag);
      created.push(tag);
      notes.push(body);
      return Promise.resolve();
    },
  };
}

test('existing package tags and Releases must belong to the exact candidate before any GitHub write', async () => {
  const io = fakeGitHub();
  io.tags.set(`router-v${version}`, 'b'.repeat(40));
  io.releases.add(`router-v${version}`);
  await expect(publishGitHubReleases({ sha, version, packages }, io)).rejects.toThrow('points to');
  expect(io.created).toEqual([]);
  io.releases.clear();
  await expect(publishGitHubReleases({ sha, version, packages }, io)).rejects.toThrow('points to');
  expect(io.created).toEqual([]);
});

test('finishing the same candidate skips its existing Release and fills in a missing Release', async () => {
  const io = fakeGitHub();
  const protocol = `protocol-v${version}`;
  const router = `router-v${version}`;
  io.tags.set(protocol, sha);
  io.tags.set(router, sha);
  io.releases.add(protocol);
  await publishGitHubReleases({ sha, version, packages }, io);
  await publishGitHubReleases({ sha, version, packages }, io);
  expect(io.created).toEqual([router]);
  expect(io.notes[0]).toContain('Unchanged in this round: element,compiler,create,ui.');
});
