import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { spawnCommandSync, type CommandResult } from '../lib/node-command.ts';

const repoRoot = resolve(import.meta.dirname, '../..');
const hook = await readFile(join(repoRoot, '.githooks/pre-push'), 'utf8');
const preCommitHook = await readFile(join(repoRoot, '.githooks/pre-commit'), 'utf8');

test('git hooks contract: tarballs are rebuilt before the facade check reads them', () => {
  // A stale tarball makes the package surface check green on inputs that were never
  // scanned. The rebuild must be a real vp invocation, not just a comment, and
  // it must precede the check (#1708 CI run 42087248453).
  const rebuild = hook.search(/^node_modules\/\.bin\/vp run .* pack:dry-run$/m);
  const check = hook.search(/^node tools\/release\/check-package-artifacts\.ts --surface-only$/m);
  expect(rebuild, 'pre-push must dispatch pack:dry-run').toBeGreaterThanOrEqual(0);
  expect(check, 'pre-push must dispatch the package surface check').toBeGreaterThanOrEqual(0);
  expect(check, 'the facade check must read tarballs rebuilt by this hook').toBeGreaterThan(
    rebuild,
  );
});

test('prepare enables the tracked hooks', async () => {
  const root = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8'));
  expect(root.scripts.prepare).toContain('git config core.hooksPath .githooks');
});

// ---------------------------------------------------------------------------
// The pre-commit identity guard, run for real in a throwaway repository
// ---------------------------------------------------------------------------

const EXPECTED_IDENTITY = 'Zhi <146103794+SisyphusZheng@users.noreply.github.com>';
const WRONG_IDENTITY = { name: 'ab-evidence', email: 'ab-evidence@localhost' };

/** `git commit --allow-empty` in a scratch repo carrying the real hook text. */
function commitInScratchRepo(identity: { name: string; email: string }): {
  ok: boolean;
  output: string;
} {
  const root = mkdtempSync(join(tmpdir(), 'oe-hook-identity-'));
  try {
    // A scratch repository must use its own index and object store.
    for (const key of Object.keys(process.env))
      if (key.startsWith('GIT_')) vi.stubEnv(key, undefined);
    // node-command merges these overrides onto the current environment; pass
    // only the two git config values instead of threading process.env by hand.
    const env = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
    // The repository's own process helper (single owner for spawning), with
    // stdin closed exactly like the gate dispatch does.
    const git = (args: string[]): CommandResult =>
      spawnCommandSync('git', { args, cwd: root, env, stdin: 'null' });
    const decoder = new TextDecoder();
    const init = git(['init', '-q']);
    expect(init.success, decoder.decode(init.stderr)).toBeTruthy();
    // The hook's own bytes, executed by git from the scratch repo's hooks dir.
    const hooksDir = join(root, '.git', 'hooks');
    const installed = join(hooksDir, 'pre-commit');
    writeFileSync(installed, preCommitHook, 'utf8');
    chmodSync(installed, 0o755);
    // The gate lines after the identity check need a task runner; identity is
    // the subject here, so a no-op shim stands in for it. A missing shim would
    // fail the hook for an unrelated reason and make the GREEN case a lie.
    const binDir = join(root, 'node_modules', '.bin');
    mkdirSync(binDir, { recursive: true });
    const shim = join(binDir, 'vp');
    writeFileSync(shim, '#!/bin/sh\nexit 0\n', 'utf8');
    chmodSync(shim, 0o755);

    const commit = git([
      '-c',
      `user.name=${identity.name}`,
      '-c',
      `user.email=${identity.email}`,
      '-c',
      'commit.gpgsign=false',
      'commit',
      '--allow-empty',
      '-m',
      'hook identity probe',
    ]);
    return {
      ok: commit.success,
      output: `${decoder.decode(commit.stdout)}${decoder.decode(commit.stderr)}`,
    };
  } finally {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
}

test('git hooks contract: pre-commit refuses a commit whose identity is not the expected one', () => {
  expect(
    preCommitHook.includes(`expected_identity='${EXPECTED_IDENTITY}'`),
    'the hook must carry the expected identity this test exercises',
  ).toBeTruthy();

  const red = commitInScratchRepo(WRONG_IDENTITY);
  expect(red.ok, red.output).toBe(false);
  expect(red.output).toContain('refusing this commit');
  expect(red.output).toContain('ab-evidence <ab-evidence@localhost>');
  expect(red.output).toContain(EXPECTED_IDENTITY);
  expect(red.output).toContain('git config user.email');

  const green = commitInScratchRepo({
    name: 'Zhi',
    email: '146103794+SisyphusZheng@users.noreply.github.com',
  });
  expect(green.ok, green.output).toBe(true);
});
