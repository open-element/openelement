import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const hookPath = fileURLToPath(new URL('../../.githooks/pre-commit', import.meta.url));

function runHook(cwd: string, env: NodeJS.ProcessEnv): ReturnType<typeof spawnSync> {
  return spawnSync('sh', [hookPath], { cwd, env, encoding: 'utf8' });
}

describe.skipIf(process.platform === 'win32')('pre-commit identity guard', () => {
  test('is opt-in, configurable and gives the environment variable precedence', async () => {
    const root = await mkdtemp(join(tmpdir(), 'oe-pre-commit-'));
    const emptyGitConfig = join(root, '.gitconfig-empty');
    const gitEnv: NodeJS.ProcessEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: emptyGitConfig,
      GIT_CONFIG_NOSYSTEM: '1',
    };
    try {
      await writeFile(emptyGitConfig, '');
      execFileSync('git', ['init', '-q'], { cwd: root, env: gitEnv });
      execFileSync('git', ['config', 'user.name', 'External Contributor'], {
        cwd: root,
        env: gitEnv,
      });
      execFileSync('git', ['config', 'user.email', 'external@example.com'], {
        cwd: root,
        env: gitEnv,
      });
      await mkdir(join(root, 'node_modules', '.bin'), { recursive: true });
      await writeFile(join(root, 'node_modules', '.bin', 'vp'), '#!/bin/sh\nexit 0\n', {
        mode: 0o755,
      });
      const env: NodeJS.ProcessEnv = { ...gitEnv, OE_EXPECTED_GIT_IDENTITY: '' };

      // No configured identity: ordinary contributors are not blocked.
      expect(runHook(root, env).status).toBe(0);

      const actual = 'External Contributor <external@example.com>';
      execFileSync('git', ['config', 'openelement.expectedIdentity', actual], {
        cwd: root,
        env: gitEnv,
      });
      expect(runHook(root, env).status).toBe(0);

      execFileSync(
        'git',
        ['config', 'openelement.expectedIdentity', 'Someone Else <other@example.com>'],
        {
          cwd: root,
          env: gitEnv,
        },
      );
      const configFailure = runHook(root, env);
      expect(configFailure.status).toBe(1);
      expect(configFailure.stderr).toContain('pre-commit: refusing this commit');

      // The environment variable wins over git config.
      const envOverride = { ...env, OE_EXPECTED_GIT_IDENTITY: actual };
      expect(runHook(root, envOverride).status).toBe(0);

      execFileSync('git', ['config', 'openelement.expectedIdentity', actual], {
        cwd: root,
        env: gitEnv,
      });
      const envFailure = runHook(root, {
        ...env,
        OE_EXPECTED_GIT_IDENTITY: 'Someone Else <other@example.com>',
      });
      expect(envFailure.status).toBe(1);
      expect(envFailure.stderr).toContain('pre-commit: refusing this commit');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
