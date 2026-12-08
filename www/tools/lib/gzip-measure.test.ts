/**
 * S5-M03 guard: one documented gzip measurement rule for the Site figures.
 *
 * The architecture-doc figures are measured with `gzip -9 -c <file>` (the file
 * name rides in the gzip header). `node:zlib` over the same bytes produces a
 * DIFFERENT, though equally real, count. The doc-figure gate and the
 * site-budget reporter must both use the documented rule; a second in-process
 * implementation would silently put a report row on a different measurement.
 */
import { expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { gzip9FileBytes } from './gzip-measure.ts';

test('gzip rule: measures exactly the documented `gzip -9 -c <file>` bytes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-gzip-measure-'));
  try {
    const file = join(dir, 'page.html');
    await writeFile(file, `<h1>${'open element '.repeat(200)}</h1>`);
    const expected = spawnSync('gzip', ['-9', '-c', file], { encoding: 'buffer' });
    expect(expected.status).toBe(0);
    expect(await gzip9FileBytes(file)).toBe(expected.stdout.length);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('gzip rule: the documented file measurement is not the in-process byte count', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-gzip-measure-'));
  try {
    const file = join(dir, 'figure.html');
    await writeFile(file, `<p>${'measured '.repeat(300)}</p>`);
    const bytes = await readFile(file);
    const documented = await gzip9FileBytes(file);
    const inProcess = gzipSync(bytes, { level: 9 }).length;
    // Same deflate payload, but the documented rule adds the original filename
    // (plus its NUL terminator) to the gzip header. Pinned here so nobody
    // "simplifies" the checker back onto the in-process count.
    expect(documented - inProcess).toBe(Buffer.byteLength(basename(file)) + 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('S5-M03 structural guard: both Site checkers use the shared gzip rule', async () => {
  const shared = await readFile(new URL('./gzip-measure.ts', import.meta.url), 'utf8');
  expect(shared).toContain('export async function gzip9FileBytes');
  for (const [label, relative] of [
    ['doc figures', '../check-doc-figures.ts'],
    ['site budget', '../check-site-budget.ts'],
  ] as const) {
    const source = await readFile(new URL(relative, import.meta.url), 'utf8');
    expect(source, `${label} must use the shared gzip rule`).toContain(
      "from './lib/gzip-measure.ts'",
    );
    expect(source, `${label} must not own a second gzip implementation`).not.toMatch(
      /gzipSync\(|spawnCommand\('gzip'/,
    );
  }
});
