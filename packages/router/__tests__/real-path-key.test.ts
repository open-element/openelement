/**
 * V1-01 — ONE filesystem-identity key rule (`realPathKey`).
 *
 * The dev style session used to carry a private copy of the set-key rule
 * (`realKey`) next to the shared `real-path-key.ts`, with a separator
 * difference and no consumer of the shared owner. This guard pins:
 *
 *   1. the shared rule's behavior: two spellings of the SAME file (the OS
 *      temp-root symlink shape: `/var/folders/…` vs `/private/var/folders/…`,
 *      plus an explicit directory symlink) key to one entry, for an existing
 *      file and for a not-yet-existing child whose parent exists;
 *   2. the fallback spelling stays the host's native one, so the key a
 *      registration stores matches the key a later file event computes;
 *   3. the dev style session CONSUMES the shared owner and defines no private
 *      realpath key rule (the second truth is gone, not just renamed).
 */
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { realPathKey } from '../src/vite/internal/real-path-key.ts';

let scratch: string;

beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'oe-v101-'));
});

afterEach(async () => {
  await rm(scratch, { recursive: true, force: true });
});

describe('V1-01 one filesystem-identity key rule', () => {
  test('existing files key to their realpath regardless of the reached spelling', async () => {
    const realDir = join(scratch, 'real');
    const linkDir = join(scratch, 'link');
    await mkdir(realDir);
    await symlink(realDir, linkDir, 'dir');
    await writeFile(join(realDir, 'config.ts'), 'export {};\n');

    const viaReal = realPathKey(join(realDir, 'config.ts'));
    const viaLink = realPathKey(join(linkDir, 'config.ts'));
    expect(viaLink).toEqual(viaReal);
    expect(viaLink).toEqual(realpathSync.native(join(realDir, 'config.ts')));
  });

  test('a not-yet-existing child keys stably across parent spellings', async () => {
    const realDir = join(scratch, 'real');
    const linkDir = join(scratch, 'link');
    await mkdir(realDir);
    await symlink(realDir, linkDir, 'dir');

    // The file does not exist yet (a configuration input watched from before
    // it was created): the key falls back to the real parent + entry name.
    const viaReal = realPathKey(join(realDir, 'later.config.ts'));
    const viaLink = realPathKey(join(linkDir, 'later.config.ts'));
    expect(viaLink).toEqual(viaReal);
    // Creating the file must not move the key: the fallback is the same
    // identity the successful realpath answers.
    await writeFile(join(realDir, 'later.config.ts'), 'export default {};\n');
    expect(realPathKey(join(linkDir, 'later.config.ts'))).toEqual(viaReal);
  });

  test('the OS temp-root symlink spelling and the kernel spelling reduce to one key', async () => {
    // On macOS os.tmpdir() answers `/var/folders/…` while the kernel reports
    // `/private/var/folders/…`; on hosts where the roots coincide this row is
    // the identity case and the symlink rows above still cover the rule.
    const file = join(scratch, 'input.ts');
    await writeFile(file, 'export {};\n');
    expect(realPathKey(file)).toEqual(realpathSync.native(file));
  });

  test('dev watch registration consumes the shared owner and defines no private key rule', async () => {
    const url = new URL('../src/vite/internal/dev-watch-registration.ts', import.meta.url);
    const source = await readFile(url, 'utf8');
    expect(source).toContain("import { realPathKey } from './real-path-key.ts';");
    expect(/const\s+realKey\b/.test(source)).toBe(false);
    expect(/realpathSync/.test(source)).toBe(false);

    const sessionUrl = new URL('../src/vite/internal/dev-style-session.ts', import.meta.url);
    const sessionSource = await readFile(sessionUrl, 'utf8');
    expect(/const\s+realKey\b/.test(sessionSource)).toBe(false);
    expect(/realpathSync/.test(sessionSource)).toBe(false);

    // File size guard: this test file must be reading the real module.
    expect(fileURLToPath(url)).toContain(
      'packages/router/src/vite/internal/dev-watch-registration.ts',
    );
  });
});
