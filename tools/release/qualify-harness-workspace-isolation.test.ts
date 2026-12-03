import { expect, test } from 'vitest';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertRejectsIncludes } from '../../tests/lib/vitest-asserts.ts';
import {
  declaresWorkspaceMembers,
  ensureOwnWorkspaceRoot,
} from '../../tests/lib/qualify-harness/workspace-isolation.ts';

// Current scaffolds keep their override settings. Older scaffolds get the
// minimal workspace marker, and existing files are kept byte-for-byte.
test('the shipped scaffold has an overrides-only pnpm file', async () => {
  const template = await readFile(
    new URL('../../packages/create/templates/pnpm-workspace.yaml.tmpl', import.meta.url),
    'utf8',
  );
  expect(declaresWorkspaceMembers(template)).toBe(false);
  expect(template).toMatch(/^overrides:\n/);
});

test('declaresWorkspaceMembers: empty and member-less spellings declare none', () => {
  expect(declaresWorkspaceMembers('packages: []\n')).toBe(false);
  expect(declaresWorkspaceMembers('packages:\n')).toBe(false);
  expect(declaresWorkspaceMembers('catalog:\n  vite-plus: 1.1.0\noverrides:\n')).toBe(false);
});

test('declaresWorkspaceMembers: inline and block member listings declare members', () => {
  expect(declaresWorkspaceMembers("packages: ['web/*']\n")).toBe(true);
  expect(declaresWorkspaceMembers("packages:\n  - 'web/*'\n")).toBe(true);
});

test('declaresWorkspaceMembers: list items under later keys never count', () => {
  expect(declaresWorkspaceMembers("packages:\npublicHoistPattern:\n  - '*eslint*'\n")).toBe(false);
});

test('ensureOwnWorkspaceRoot keeps a shipped catalog-bearing file byte-intact', async () => {
  const appDir = await mkdtemp(join(tmpdir(), 'workspace-isolation-shipped-'));
  // A catalog-bearing workspace file (the retired Vite+ shape) must never be
  // rewritten: the app still needs to be its own workspace root, and the file
  // already declares no members.
  const shipped = 'catalog:\n  vite-plus: 1.1.0\noverrides:\n  vite@*: "catalog:"\n';
  await writeFile(join(appDir, 'pnpm-workspace.yaml'), shipped);
  await ensureOwnWorkspaceRoot(appDir);
  expect(await readFile(join(appDir, 'pnpm-workspace.yaml'), 'utf8')).toBe(shipped);
});

test('ensureOwnWorkspaceRoot writes the minimal marker only when the scaffold shipped none', async () => {
  const appDir = await mkdtemp(join(tmpdir(), 'workspace-isolation-absent-'));
  await ensureOwnWorkspaceRoot(appDir);
  expect(await readFile(join(appDir, 'pnpm-workspace.yaml'), 'utf8')).toBe('packages: []\n');
});

test('ensureOwnWorkspaceRoot refuses a shipped file that declares workspace members', async () => {
  const appDir = await mkdtemp(join(tmpdir(), 'workspace-isolation-members-'));
  await writeFile(join(appDir, 'pnpm-workspace.yaml'), "packages:\n  - 'web/*'\n");
  await assertRejectsIncludes(
    () => ensureOwnWorkspaceRoot(appDir),
    Error,
    'must stay its own workspace root',
  );
});
