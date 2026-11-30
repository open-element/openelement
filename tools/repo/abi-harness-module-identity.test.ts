/**
 * The independent ABI harness (`tests/fixtures/abi-package/run-consumer.ts`)
 * compares Vite module ids against its own filesystem paths. Vite/Rollup ids
 * are POSIX on every platform, while the harness's `join()`/`realpath()` paths
 * are native on win32 (and a win32 temp path may be spelled short or long), so
 * the harness canonicalizes both sides through `moduleIdentity`. These rows
 * simulate the win32 path forms on a POSIX host — the same discipline the
 * compiler's `isVirtualCssShimPath` unit row uses for TS-echoed file names.
 *
 * Without the canonical identity a Windows run reads "the client build did not
 * transform the app island" (the captured module is keyed by the Vite id, the
 * lookup uses the native path) immediately after the build succeeds.
 */

import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import {
  moduleIdentity,
  toPosixPath,
} from '../../tests/fixtures/abi-package/harness/module-identity.ts';

const WIN_ROOT = 'C:/Users/RUNNER~1/AppData/Local/Temp/oe-abi-c2/app';
const WIN_ROOT_NATIVE = 'C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\oe-abi-c2\\app';

test('a win32 module id and its native path spelling are one identity', () => {
  // The transform id is the Vite POSIX spelling; the harness lookup uses the
  // `join()` native spelling. One module must answer both.
  expect(moduleIdentity(`${WIN_ROOT}/island.tsx`, 'win32')).toEqual(
    moduleIdentity(`${WIN_ROOT_NATIVE}\\island.tsx`, 'win32'),
  );
  // Drive-letter case is not significant on win32.
  expect(
    moduleIdentity('c:/users/runner~1/appdata/local/temp/oe-abi-c2/app/island.tsx', 'win32'),
  ).toEqual(moduleIdentity(`${WIN_ROOT}/island.tsx`, 'win32'));
  // A query suffix is not part of the identity.
  expect(moduleIdentity(`${WIN_ROOT}/island.tsx?t=1`, 'win32')).toEqual(
    moduleIdentity(`${WIN_ROOT}/island.tsx`, 'win32'),
  );
  // It is a POSIX identity: the module-id form a host fact compares against.
  expect(moduleIdentity(`${WIN_ROOT_NATIVE}\\island.tsx`, 'win32')).toEqual(
    'c:/users/runner~1/appdata/local/temp/oe-abi-c2/app/island.tsx',
  );
});

test('POSIX identity stays exact (no case fold, separators kept)', () => {
  expect(moduleIdentity('/srv/App/island.tsx', 'linux')).toEqual('/srv/App/island.tsx');
  expect(moduleIdentity('/srv/App/island.tsx', 'linux')).not.toEqual(
    moduleIdentity('/srv/app/island.tsx', 'linux'),
  );
  expect(toPosixPath('/srv/App/island.tsx')).toEqual('/srv/App/island.tsx');
});

test('an existing path canonicalizes to its realpath form', () => {
  const root = mkdtempSync(join(tmpdir(), 'oe-abi-identity-'));
  try {
    const moduleFile = join(root, 'island.tsx');
    writeFileSync(moduleFile, '// island\n', 'utf8');
    // The harness spelling and the resolved spelling of one file are one id
    // (win32 `realpathSync` canonicalizes the short temp form to the long one).
    expect(moduleIdentity(moduleFile)).toEqual(moduleIdentity(realpathSync(moduleFile)));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
