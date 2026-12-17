import { expect, test } from 'vitest';
import { dirname, join } from 'node:path';
import { siteRoutes } from '../lib/route-path.ts';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';

test('the site catalog maps nested indexes and rejects unresolved and duplicate routes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'site-route-scan-'));
  try {
    for (const file of ['index.tsx', 'guide/configuration.tsx', 'articles/index.tsx']) {
      const target = join(dir, file);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, 'export default {};');
    }
    expect([...(await siteRoutes(dir)).keys()].sort()).toEqual([
      '/',
      '/articles',
      '/guide/configuration',
    ]);
    const dynamic = join(dir, 'articles/[slug].tsx');
    await writeFile(dynamic, '');
    await expect(siteRoutes(dir)).rejects.toThrow(/dynamic route/);
    await rm(dynamic);
    await writeFile(join(dir, 'articles.tsx'), '');
    await expect(siteRoutes(dir)).rejects.toThrow(/Duplicate route/);
  } finally {
    await rm(dir, { recursive: true });
  }
});
