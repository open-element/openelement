import { expect, test } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { preloadFonts } from '../src/application/preload-fonts.ts';
const sources = ['inter', 'jetbrains-mono'];

async function fixture() {
  const dist = await mkdtemp(join(tmpdir(), 'reading-preload-'));
  await mkdir(join(dist, 'client/.vite'), { recursive: true });
  await mkdir(join(dist, 'client/assets'), { recursive: true });
  const manifest: Record<string, { src: string; file: string }> = {};
  for (const family of sources) {
    const src = `../node_modules/@fontsource-variable/${family}/files/${family}-latin-wght-normal.woff2`;
    const file = `assets/${family}-latin-wght-normal-abc.woff2`;
    manifest[src] = { src, file };
    await writeFile(join(dist, 'client', file), 'font');
  }
  await writeFile(join(dist, 'client/.vite/manifest.json'), JSON.stringify(manifest));
  await writeFile(
    join(dist, 'client/assets/site.css'),
    sources.map((f) => `url(/client/assets/${f}-latin-wght-normal-abc.woff2)`).join(''),
  );
  await writeFile(
    join(dist, 'index.html'),
    '<head><link rel="stylesheet" href="/client/assets/site.css"></head><open-reading-shell></open-reading-shell>',
  );
  await writeFile(
    join(dist, 'unrelated.html'),
    '<head></head><open-reading-shell-extra></open-reading-shell-extra>',
  );
  return { dist, manifest };
}
function run(dist: string) {
  return preloadFonts(dist, {
    sources: sources.map((f) => `@fontsource-variable/${f}/files/${f}-latin-wght-normal.woff2`),
    matches: (html) => html.includes('<open-reading-shell>'),
  });
}

test('preload emission is repeatable and fails closed on missing or stale assets', async () => {
  const { dist, manifest } = await fixture();
  try {
    await run(dist);
    const html = await readFile(join(dist, 'index.html'), 'utf8');
    expect(html.match(/rel="preload"/g)).toHaveLength(2);
    expect(await readFile(join(dist, 'unrelated.html'), 'utf8')).not.toContain('rel="preload"');
    await run(dist);
    expect(await readFile(join(dist, 'index.html'), 'utf8')).toBe(html);
    await rm(join(dist, 'client/assets/inter-latin-wght-normal-abc.woff2'));
    await expect(run(dist)).rejects.toThrow();
    await writeFile(join(dist, 'client/assets/inter-latin-wght-normal-abc.woff2'), 'font');
    manifest.duplicate = { ...Object.values(manifest)[0]! };
    await writeFile(join(dist, 'client/.vite/manifest.json'), JSON.stringify(manifest));
    await expect(run(dist)).rejects.toThrow();
    delete manifest.duplicate;
    await writeFile(join(dist, 'client/.vite/manifest.json'), JSON.stringify(manifest));
    await writeFile(
      join(dist, 'index.html'),
      html.replace('inter-latin-wght-normal-abc', 'inter-latin-wght-normal-old'),
    );
    await expect(run(dist)).rejects.toThrow();
    await writeFile(join(dist, 'index.html'), html);
    await writeFile(join(dist, 'client/assets/site.css'), 'body { color: red }');
    await expect(run(dist)).rejects.toThrow();
  } finally {
    await rm(dist, { recursive: true, force: true });
  }
});
