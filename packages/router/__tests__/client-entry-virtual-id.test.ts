/**
 * Client entry virtual-id ownership (S3-08).
 *
 * The build plugin, the dev plugin, the watcher and the client asset manifest
 * all name the virtual client entry module. Two hand-written definitions and a
 * substring-based manifest lookup used to exist; this guard pins the ONE owner
 * module and the exact identity rule.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const ROUTER_SRC = new URL('../src/', import.meta.url);

function read(path: string): string {
  return readFileSync(new URL(path, ROUTER_SRC), 'utf8');
}

test('the client entry virtual id has exactly ONE owner (S3-08)', () => {
  const canonical = read('vite/internal/ssg/client-entry-virtual-id.ts');
  expect(canonical).toContain(
    "export const VIRTUAL_CLIENT_ENTRY_ID = 'virtual:open-client-entry';",
  );
  expect(canonical).toContain(
    "export const RESOLVED_CLIENT_ENTRY_ID: string = '\\0' + VIRTUAL_CLIENT_ENTRY_ID;",
  );
  for (const consumer of [
    'cli/build-client-plugins.ts',
    'vite/dev-island-client.ts',
    'vite/plugin-watch.ts',
    'vite/client-asset-manifest.ts',
  ]) {
    const source = read(consumer);
    expect(
      /(?:const|let|var)\s+(?:VIRTUAL|RESOLVED)_CLIENT_ENTRY_ID\s*=/.test(source),
      `${consumer} defines a second client-entry virtual id`,
    ).toBe(false);
    expect(
      source.includes('client-entry-virtual-id.ts'),
      `${consumer} imports the ONE client-entry virtual id`,
    ).toBe(true);
  }
});
