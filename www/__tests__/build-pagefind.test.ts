import { expect, test } from 'vitest';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { indexSite } from '@openelement/oros/generator';

test('Pagefind indexes light and shadow prose under the base, without chrome or UI suites', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oros-index-'));
  const output = join(root, 'pagefind');
  const entry = join(output, 'pagefind-entry.json');
  const fragments = join(output, 'fragment');
  try {
    await expect(indexSite(root)).rejects.toThrow('no HTML');
    await mkdir(output);
    await writeFile(join(output, 'custom.txt'), 'keep');
    for (const variant of ['ui', 'modular-ui', 'component-ui']) {
      for (const ext of ['js', 'css'])
        await writeFile(join(output, `pagefind-${variant}.${ext}`), '');
    }
    await writeFile(
      join(root, 'index.html'),
      '<html lang="en"><body><nav>IgnoreMe</nav><main data-pagefind-body><template shadowrootmode="open"><h2>Hydration</h2><p>when an island</p><span>IslandTransformOptions</span><span class="tags">interface</span><pre><code><span>camel</span><span>Case</span></code></pre></template></main></body></html>',
    );
    await writeFile(
      join(root, 'zh.html'),
      '<html lang="zh"><body><main data-pagefind-body><span>默认</span><span>服务端</span></main></body></html>',
    );
    const languages = await indexSite(root, '/docs/');
    expect(Object.keys(languages)).toEqual(['en', 'zh']);
    expect(languages.en.page_count).toBe(1);
    expect(languages.zh.page_count).toBe(1);
    const files = await readdir(output);
    expect(files.filter((file) => file.match(/-ui\.(js|css)$/))).toEqual([]);
    for (const name of [
      'custom.txt',
      'pagefind.js',
      'pagefind-worker.js',
      'pagefind-highlight.js',
      'wasm.en.pagefind',
      'pagefind.' + languages.en.hash + '.pf_meta',
    ]) {
      expect((await readFile(join(output, name))).length).toBeGreaterThan(0);
    }
    const original = await readFile(entry, 'utf8');
    expect(JSON.parse(original)).toMatchObject({
      languages,
      version: expect.any(String),
      include_characters: expect.any(Array),
    });
    const readFragments = async () =>
      Promise.all(
        (await readdir(fragments)).map(async (name) => {
          const raw = gunzipSync(await readFile(join(fragments, name))).toString();
          return JSON.parse(raw.slice(raw.indexOf('{'))) as { url: string; content: string };
        }),
      );
    const pages = await readFragments();
    const english = pages.find((p) => p.url === '/docs/')!.content;
    expect(english).toContain('Hydration. when an island');
    expect(english).toContain('IslandTransformOptions interface');
    expect(english).toContain('camelCase');
    expect(english).not.toContain('IgnoreMe');
    expect(
      pages.find((p) => p.url === '/docs/zh.html')!.content.replaceAll('\u200b', ''),
    ).toContain('默认服务端');
    await indexSite(root, '/docs/');
    expect(await readFile(entry, 'utf8')).toBe(original);
    await rm(join(root, 'zh.html'));
    expect(Object.keys(await indexSite(root, '/docs/'))).toEqual(['en']);
    expect((await readFragments()).map((p) => p.url)).toEqual(['/docs/']);
  } finally {
    await rm(root, { recursive: true });
  }
});
