/**
 * Workspace/script discovery failure semantics (governance fail-closed).
 *
 * The discovery feeds generate-all and the generator gate; a silently
 * skipped workspace would let both miss the same generators. Every malformed
 * shape must therefore throw with the offending path, never degrade to an
 * empty or partial workspace list. The discovery source is the
 * pnpm-workspace.yaml globs + per-member package.json scripts.
 */
import { expect, test } from 'vitest';
import { assertRejectsIncludes } from '../../tests/lib/vitest-asserts.ts';
import { dirname, join } from 'node:path';
import {
  discoverScriptFiles,
  emitterEntries,
  generatorEntries,
  readWorkspaces,
} from './workspace-tasks.ts';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';

async function fixture(files: Record<string, string>): Promise<string> {
  // Canonicalize the root so the tests exercise the duplicate logic itself,
  // not a platform accident (macOS /var is a symlink to /private/var; Linux
  // /tmp is canonical — the symlink test passed for the wrong reason there).
  const root = await realpath(await mkdtemp(join(tmpdir(), 'workspace-tasks-fixture-')));
  for (const [relative, content] of Object.entries(files)) {
    const path = join(root, relative);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }
  return root;
}

async function withFixture(
  files: Record<string, string>,
  fn: (root: string) => Promise<void>,
): Promise<void> {
  const root = await fixture(files);
  try {
    await fn(root);
  } finally {
    await rm(root, { recursive: true });
  }
}

const workspaceManifest = (scripts: unknown) => JSON.stringify({ scripts }, null, 2);

test('readWorkspaces: reads every member with its script graph', async () => {
  await withFixture(
    {
      'pnpm-workspace.yaml': 'packages:\n  - packages/*\n',
      'packages/alpha/package.json': workspaceManifest({
        'generate:x': 'node tools/generate-x.ts',
      }),
      'packages/beta/package.json': JSON.stringify({ name: 'beta' }),
    },
    async (root) => {
      const workspaces = await readWorkspaces(root);
      expect(workspaces.map((ws) => ws.workspace)).toEqual(['packages/alpha', 'packages/beta']);
      expect(workspaces[0].tasks['generate:x']).toEqual('node tools/generate-x.ts');
      expect(workspaces[1].tasks).toEqual({});
    },
  );
});

test('readWorkspaces: containment uses path segments rather than a string prefix', async () => {
  await withFixture(
    {
      'pnpm-workspace.yaml': 'packages:\n  - ..local/nested\n',
      '..local/nested/package.json': workspaceManifest({}),
    },
    async (root) => {
      expect((await readWorkspaces(root)).map((ws) => ws.workspace)).toEqual(['..local/nested']);
      for (const member of ['..', '../sibling/workspace']) {
        await writeFile(join(root, 'pnpm-workspace.yaml'), `packages:\n  - ${member}\n`);
        await expect(readWorkspaces(root)).rejects.toThrow(
          `workspace '${member}' escapes the repository root`,
        );
      }
    },
  );
});

test('readWorkspaces: malformed pnpm-workspace.yaml fails closed', async () => {
  const cases: Array<[string, string]> = [
    ['packages list missing', 'foo: bar\n'],
    ['packages list empty', 'packages: []\n'],
    ['empty packages entry', 'packages:\n  - packages/*\n  -\n'],
  ];
  for (const [label, config] of cases) {
    await withFixture({ 'pnpm-workspace.yaml': config }, async (root) => {
      await assertRejectsIncludes(
        () => readWorkspaces(root),
        Error,
        label === 'packages list missing' ? 'packages' : undefined,
      );
    });
  }
});

test('readWorkspaces: broken workspaces fail closed with their path', async () => {
  const cases: Array<[Record<string, string>]> = [
    [
      {
        'pnpm-workspace.yaml': 'packages:\n  - packages/alpha\n',
      },
    ],
    [
      {
        'pnpm-workspace.yaml': 'packages:\n  - packages/alpha\n',
        'packages/alpha/.keep': '',
      },
    ],
    [
      {
        'pnpm-workspace.yaml': 'packages:\n  - packages/alpha\n',
        'packages/alpha/package.json': '{ not json',
      },
    ],
    [
      {
        'pnpm-workspace.yaml': 'packages:\n  - packages/alpha\n',
        'packages/alpha/package.json': '[]',
      },
    ],
    [
      {
        'pnpm-workspace.yaml': 'packages:\n  - packages/alpha\n',
        'packages/alpha/package.json': JSON.stringify({ scripts: [] }),
      },
    ],
    [
      {
        'pnpm-workspace.yaml': 'packages:\n  - packages/alpha\n',
        'packages/alpha/package.json': JSON.stringify({ scripts: { '': 'node x.ts' } }),
      },
    ],
    [
      {
        'pnpm-workspace.yaml': 'packages:\n  - packages/alpha\n',
        'packages/alpha/package.json': JSON.stringify({ scripts: { 'generate:x': 1 } }),
      },
    ],
  ];
  for (const [files] of cases) {
    await withFixture(files, async (root) => {
      await assertRejectsIncludes(() => readWorkspaces(root), Error, 'alpha');
    });
  }
});

test('readWorkspaces: duplicate detection uses canonical workspace identity', async () => {
  const duplicateCases: string[][] = [
    ['alpha', 'alpha'],
    ['./alpha', 'alpha'],
    ['alpha', 'foo/../alpha'],
  ];
  for (const members of duplicateCases) {
    await withFixture(
      {
        'pnpm-workspace.yaml': `packages:\n  - ${members[0]}\n  - ${members[1]}\n`,
        'alpha/package.json': workspaceManifest({}),
      },
      async (root) => {
        await assertRejectsIncludes(
          () => readWorkspaces(root),
          Error,
          'duplicate workspace identity',
          JSON.stringify(members),
        );
      },
    );
  }
  // Distinct identities still read normally, and the returned label is the
  // canonical repository-relative form.
  await withFixture(
    {
      'pnpm-workspace.yaml': 'packages:\n  - alpha\n  - beta\n',
      'alpha/package.json': workspaceManifest({}),
      'beta/package.json': workspaceManifest({}),
    },
    async (root) => {
      const workspaces = await readWorkspaces(root);
      expect(workspaces.map((ws) => ws.workspace)).toEqual(['alpha', 'beta']);
    },
  );
});

test('readWorkspaces: failure never degrades into a partial list', async () => {
  await withFixture(
    {
      'pnpm-workspace.yaml': 'packages:\n  - good\n  - broken\n',
      'good/package.json': workspaceManifest({ 'generate:x': 'node tools/generate-x.ts' }),
      'broken/package.json': '{ nope',
    },
    async (root) => {
      await assertRejectsIncludes(
        () => readWorkspaces(root),
        Error,
        'broken',
        'a broken member must reject the whole read, not return [good]',
      );
    },
  );
});

test('generator and emitter discovery derive from the script graph', async () => {
  await withFixture(
    {
      'pnpm-workspace.yaml': 'packages:\n  - pkg\n',
      'pkg/package.json': workspaceManifest({
        'generate:foo': 'node tools/generate-foo.ts',
        'check:foo': 'node tools/generate-foo.ts --check',
        'emit:bar': 'node tools/emit-bar.ts',
        build: 'node build.ts',
      }),
      'pkg/tools/nested/generate-owned.ts': '',
      'pkg/sources/nested/generate-ignored.ts': '',
    },
    async (root) => {
      const workspaces = await readWorkspaces(root);
      expect(await discoverScriptFiles(workspaces)).toEqual([
        {
          workspace: 'pkg',
          script: 'tools/nested/generate-owned.ts',
          abs: join(root, 'pkg', 'tools', 'nested', 'generate-owned.ts'),
        },
      ]);
      expect(generatorEntries(workspaces)).toEqual([
        { workspace: 'pkg', taskKey: 'generate:foo', script: 'tools/generate-foo.ts' },
      ]);
      expect(emitterEntries(workspaces)).toEqual([
        { workspace: 'pkg', taskKey: 'emit:bar', script: 'tools/emit-bar.ts' },
      ]);
    },
  );
});

test('generate-all and generator-gates share the canonical discovery', async () => {
  for (const name of ['generate-all.ts', 'check-generator-gates.ts']) {
    const source = await readFile(new URL(name, import.meta.url), 'utf8');
    if (!source.includes("from './workspace-tasks.ts'")) {
      throw new Error(`${name} must consume ./workspace-tasks.ts, not a private workspace list`);
    }
  }
  const { planGeneratorWaves } = await import('./generate-all.ts');
  const realEntries = generatorEntries(
    await readWorkspaces(new URL('../../', import.meta.url).pathname),
  );
  const waves = planGeneratorWaves(realEntries);
  const idOf = (e: { workspace: string; taskKey: string }) => `${e.workspace}#${e.taskKey}`;
  const waveOf = (task: string): number => {
    const wave = waves.findIndex((entries) => entries.some((entry) => idOf(entry) === task));
    expect(wave, `${task} must be planned`).toBeGreaterThanOrEqual(0);
    return wave;
  };
  // S4-12 round 2: the graph is deeper than the old two-wave shape. The ui
  // manifest provider runs strictly before the Site readers that resolve a
  // content placeholder from it (through www/lib/content.ts), and nav runs
  // strictly after the article-route modules it scans.
  for (const reader of [
    'packages/ui#generate:ui-cem',
    'www#generate:api-reference',
    'www#generate:content',
    'www#generate:article-routes',
    'www#generate:nav',
  ]) {
    expect(waveOf(reader), `${reader} must run after the ui manifest`).toBeGreaterThan(
      waveOf('packages/ui#generate:ui-manifest'),
    );
  }
  expect(waveOf('www#generate:nav')).toBeGreaterThan(waveOf('www#generate:article-routes'));
});

test('readWorkspaces: symlinked members resolving to one directory are duplicates', async () => {
  await withFixture(
    {
      'pnpm-workspace.yaml': 'packages:\n  - alpha\n  - alias\n',
      'alpha/package.json': workspaceManifest({}),
    },
    async (root) => {
      await symlink(join(root, 'alpha'), join(root, 'alias'), 'junction');
      await assertRejectsIncludes(
        () => readWorkspaces(root),
        Error,
        'duplicate workspace identity',
      );
    },
  );
});

test('readWorkspaces: diagnostics use repository-relative paths', async () => {
  await withFixture(
    {
      'pnpm-workspace.yaml': 'packages:\n  - alpha\n',
    },
    async (root) => {
      const error = await assertRejectsIncludes(() => readWorkspaces(root), Error);
      const message = (error as Error).message;
      expect(message.includes(root), `message leaks the checkout path: ${message}`).toEqual(false);
      expect(message.includes('alpha'), `message lacks the member path: ${message}`).toBeTruthy();
    },
  );
});
