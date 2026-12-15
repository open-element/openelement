import { expect, test } from 'vitest';
import { publishGitHubRelease } from './publish-github-release.ts';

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
    changelog: () =>
      Promise.resolve('# Changes\n## 1.0.0-alpha.19\n### SSR\nFaster\n## 1.0.0-alpha.18\nOld'),
    create: (tag: string, target: string, title: string, body: string) => {
      tags.set(tag, target);
      releases.add(tag);
      created.push(tag);
      expect(title).toBe(version);
      notes.push(body);
      return Promise.resolve();
    },
  };
}

test('existing framework tags and Releases must belong to the exact candidate before any GitHub write', async () => {
  const io = fakeGitHub();
  io.tags.set('alpha.19', 'b'.repeat(40));
  io.releases.add('alpha.19');
  await expect(publishGitHubRelease({ sha, version, packages }, io)).rejects.toThrow('points to');
  expect(io.created).toEqual([]);
  io.releases.clear();
  await expect(publishGitHubRelease({ sha, version, packages }, io)).rejects.toThrow('points to');
  expect(io.created).toEqual([]);
});

test('a multi-package train creates one Release using only the current changelog section', async () => {
  const io = fakeGitHub();
  const candidate = { sha, version, packages };
  await publishGitHubRelease(candidate, io);
  await publishGitHubRelease(candidate, io);
  expect(io.created).toEqual(['alpha.19']);
  expect(io.notes).toEqual(['### SSR\nFaster']);
});

test('a CRLF release preserves the body and stops at the next version', async () => {
  const io = fakeGitHub();
  io.changelog = () => Promise.resolve(`## ${version}\r\n### SSR\r\nFaster\r\n## Previous\r\nOld`);
  await publishGitHubRelease({ sha, version, packages }, io);
  expect(io.notes).toEqual(['### SSR\r\nFaster']);
});

test('wrong or empty release notes cannot ship', async () => {
  const io = fakeGitHub();
  for (const text of ['## 1.0.0-alpha.18\nOld', '## 1.0.0-alpha.19\n## Previous\nOld']) {
    io.changelog = () => Promise.resolve(text);
    await expect(publishGitHubRelease({ sha, version, packages }, io)).rejects.toThrow(
      'Missing CHANGELOG',
    );
  }
  expect(io.created).toEqual([]);
});
