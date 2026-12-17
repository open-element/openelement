import { expect, test } from 'vitest';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { syncModules } from '../src/application/modules.ts';

test('check is read-only and cleanup preserves authored files, including collisions', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oros-modules-'));
  try {
    const marker = '// generated\n';
    const files = new Map([
      ['routes/a.ts', marker + 'a'],
      ['routes/b.ts', marker + 'b'],
    ]);
    const plan = { files, marker, managed: new Map([['routes', Infinity]]) };
    await syncModules(root, plan, false);
    const legacy = '// earlier generator\n';
    await writeFile(join(root, 'routes/a.ts'), legacy + 'a');
    await expect(syncModules(root, plan, false)).rejects.toThrow('Unowned');
    await syncModules(root, { ...plan, marker: [marker, legacy] }, false);
    expect(await readFile(join(root, 'routes/a.ts'), 'utf8')).toEqual(marker + 'a');
    files.delete('routes/b.ts');
    const a = join(root, 'routes/a.ts');
    const b = join(root, 'routes/b.ts');
    await expect(syncModules(root, plan, true)).rejects.toThrow('b.ts');
    expect(await readFile(b, 'utf8')).toEqual(marker + 'b');
    await writeFile(a, 'authored');
    await expect(syncModules(root, plan, false)).rejects.toThrow('Unowned');
    expect(await readFile(a, 'utf8')).toEqual('authored');
    await rm(a);
    await syncModules(root, plan, false);
    await expect(readFile(b)).rejects.toMatchObject({ code: 'ENOENT' });
    await syncModules(root, plan, true);
    await symlink(join(root, 'routes'), join(root, 'alias'), 'junction');
    for (const name of ['../outside.ts', 'alias/a.ts']) {
      await expect(syncModules(root, { files: new Map([[name, 'bad']]) }, false)).rejects.toThrow();
    }
    expect(await readFile(a, 'utf8')).toEqual(marker + 'a');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
