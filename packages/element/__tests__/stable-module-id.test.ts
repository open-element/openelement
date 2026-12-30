import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { expect, test } from 'vitest';
import { join } from 'node:path';
import { stableModuleId } from '../../../packages/compiler/src/internal/compiler/plugin.ts';

/** A temp checkout-shaped tree; anchors are passed explicitly, never read. */
async function fixtureRepo(
  files: Record<string, string>,
  fn: (root: string) => void,
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'stable-module-id-'));
  try {
    for (const [relative, content] of Object.entries(files)) {
      const path = join(root, relative);
      await mkdir(path.slice(0, path.lastIndexOf('/')), { recursive: true });
      await writeFile(path, content);
    }
    fn(root);
  } finally {
    await rm(root, { recursive: true });
  }
}

test('stableModuleId: anchors on the workspace root, not path substrings', async () => {
  await fixtureRepo(
    {
      'www/app/components/open-layout.tsx': '// island\n',
      'packages/element/src/x.ts': '// module\n',
    },
    (root) => {
      expect(stableModuleId(`${root}/www/app/components/open-layout.tsx`, undefined, root)).toEqual(
        'www/app/components/open-layout.tsx',
      );
      expect(stableModuleId(`${root}/packages/element/src/x.ts`, undefined, root)).toEqual(
        'packages/element/src/x.ts',
      );
    },
  );
});

test('stableModuleId: an unrelated path segment never becomes the anchor', async () => {
  // A checkout living under a directory called www must not get identity
  // relative to that directory; only the explicit root may cut the path.
  await fixtureRepo(
    {
      'packages/element/src/x.ts': '// module\n',
    },
    (root) => {
      const nested = join(root, 'srv', 'www', 'openelement');
      const file = join(nested, 'packages/element/src/x.ts');
      expect(stableModuleId(file, undefined, nested)).toEqual('packages/element/src/x.ts');
    },
  );
});

test('stableModuleId: the explicit root wins; linked files fall back to the workspace', async () => {
  await fixtureRepo(
    {
      'www/app/components/open-layout.tsx': '// island\n',
      'packages/example/src/open-button.tsx': '// linked package\n',
    },
    (root) => {
      const wwwRoot = `${root}/www`;
      expect(stableModuleId(`${root}/www/app/components/open-layout.tsx`, wwwRoot, root)).toEqual(
        'app/components/open-layout.tsx',
      );
      expect(stableModuleId(`${root}/packages/example/src/open-button.tsx`, wwwRoot, root)).toEqual(
        'packages/example/src/open-button.tsx',
      );
    },
  );
});

test('stableModuleId: paths outside any known root pass through unchanged', () => {
  // Frozen compiler fixtures and standalone projects can have no
  // anchor; returning the id verbatim is the documented contract.
  const orphan = '/tmp/no-workspace-here-' + crypto.randomUUID() + '/src/x.ts';
  expect(stableModuleId(orphan, undefined)).toEqual(orphan);
  expect(stableModuleId('/project/app/components/counter.tsx', undefined)).toEqual(
    '/project/app/components/counter.tsx',
  );
});

test('stableModuleId: win32 Vite ids anchor to the same project-relative POSIX id', () => {
  // Vite normalizes module ids to forward slashes but keeps the drive letter
  // (`C:/...`), while a caller-supplied anchor may still be the native `\`
  // spelling. Before this, the `/`-only absolute check returned every Windows
  // id absolute, hosts keyed by the project-relative identity never admitted
  // the module, and the Windows ABI gate's island never reached the compiler
  // lane (authored component import survived to Rolldown as MISSING_EXPORT).
  const root = 'C:\\Users\\runneradmin\\AppData\\Local\\Temp\\oe-abi-c2\\app';
  const rootPosix = 'C:/Users/runneradmin/AppData/Local/Temp/oe-abi-c2/app';
  expect(
    stableModuleId('C:/Users/runneradmin/AppData/Local/Temp/oe-abi-c2/app/island.tsx', rootPosix),
  ).toEqual('island.tsx');
  expect(
    stableModuleId(
      'C:/Users/runneradmin/AppData/Local/Temp/oe-abi-c2/app/island.tsx',
      undefined,
      root,
    ),
  ).toEqual('island.tsx');
  // A native-separator id and root are the same module.
  expect(stableModuleId(`${root}\\island.tsx`, root)).toEqual('island.tsx');
  // Drive-letter casing is not significant on win32.
  expect(
    stableModuleId('c:/Users/runneradmin/AppData/Local/Temp/oe-abi-c2/app/island.tsx', root),
  ).toEqual('island.tsx');
});

test('stableModuleId: win32 paths outside every known root pass through unchanged', () => {
  // No correct relative form exists: the id is returned as handed in.
  expect(stableModuleId('D:/checkouts/other/app/island.tsx', 'C:/project')).toEqual(
    'D:/checkouts/other/app/island.tsx',
  );
});

test('stableModuleId: POSIX anchoring stays case-sensitive (the win32 fold is win32 only)', () => {
  // On a case-sensitive filesystem two casings are two files; folding them
  // would make identity lie about which module was compiled.
  expect(stableModuleId('/srv/App/island.tsx', '/srv/app')).toEqual('/srv/App/island.tsx');
});

test('stableModuleId: non-path ids pass through unchanged', () => {
  expect(stableModuleId('virtual:island', undefined)).toEqual('virtual:island');
  expect(stableModuleId('virtual:island?x=1', undefined)).toEqual('virtual:island');
});
