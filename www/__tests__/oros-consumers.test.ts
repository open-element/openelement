import { sep } from 'node:path';
import { createRequire } from 'node:module';
import { realpath } from 'node:fs/promises';
import { expect, test } from 'vitest';

test('both production sites resolve the same installed Oros release outside the source package', async () => {
  const workspace = await realpath(new URL('../../oros/', import.meta.url));
  const versions = new Set<string>();
  for (const site of ['../package.json', '../../oros-site/package.json']) {
    const load = createRequire(new URL(site, import.meta.url));
    expect(load('./package.json').devDependencies['@openelement/oros']).toMatch(/^>=\d/);
    expect(await realpath(load.resolve('@openelement/oros/generator'))).not.toContain(
      workspace + sep,
    );
    versions.add(load('@openelement/oros/agent-docs.json').version);
  }
  expect(versions.size).toBe(1);
});
