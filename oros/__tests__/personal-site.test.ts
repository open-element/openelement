import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, expect, test } from 'vitest';
import { buildOros } from '../scripts/build.js';

const orosRoot = join(import.meta.dirname, '..');

beforeAll(async () => {
  if (!existsSync(join(orosRoot, 'dist', 'generator.js'))) {
    await buildOros(orosRoot);
  }
}, 60_000);

test('personal-site primitives: drafts, post/list layouts, nav, RSS feed, and OG social meta', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oros-personal-'));
  try {
    const docsDir = join(root, 'docs');
    const postsDir = join(docsDir, 'posts');
    const outDir = join(root, 'dist');
    await mkdir(postsDir, { recursive: true });

    await writeFile(
      join(docsDir, 'index.md'),
      [
        '---',
        'title: Writing',
        'layout: list',
        'collection: /posts/',
        '---',
        '',
        '# Writing',
        '',
        'Notes on the web platform.',
      ].join('\n'),
    );

    await writeFile(
      join(postsDir, 'older.md'),
      [
        '---',
        'title: Older Note',
        'layout: post',
        'date: 2026-01-10',
        'tags:',
        '  - html',
        '---',
        '',
        '# Older Note',
        '',
        'First post body.',
      ].join('\n'),
    );

    await writeFile(
      join(postsDir, 'newer.md'),
      [
        '---',
        'title: Newer Note',
        'layout: post',
        'date: 2026-12-26',
        'image: /cover.png',
        'tags:',
        '  - web-components',
        '  - ssr',
        '---',
        '',
        '# Newer Note',
        '',
        'Second post body.',
      ].join('\n'),
    );

    await writeFile(
      join(postsDir, 'secret-draft.md'),
      [
        '---',
        'title: Secret Draft',
        'layout: post',
        'date: 2026-12-27',
        'draft: true',
        '---',
        '',
        '# Secret Draft',
        '',
        'Not published yet.',
      ].join('\n'),
    );

    const { buildSite } = await import('../dist/generator.js');
    await buildSite({
      input: [join(docsDir, '**/*.md')],
      output: outDir,
      title: 'Zhi',
      origin: 'https://example.dev',
      cleanCanonicalUrls: true,
      nav: [
        { label: 'Home', href: '/' },
        { label: 'Newer', href: '/posts/newer.html' },
      ],
      feed: true,
    });

    // Draft is excluded from site HTML, sitemap, and RSS feed.
    expect(existsSync(join(outDir, 'posts/secret-draft.html'))).toBe(false);

    const indexHtml = await readFile(join(outDir, 'index.html'), 'utf8');
    const newerHtml = await readFile(join(outDir, 'posts/newer.html'), 'utf8');
    const rss = await readFile(join(outDir, 'rss.xml'), 'utf8');

    // The built-in Basecoat default theme is compiled and linked on every site.
    expect(existsSync(join(outDir, 'oros.css'))).toBe(false);
    expect(existsSync(join(outDir, 'oros-theme.css'))).toBe(true);
    expect(indexHtml).toContain('<link rel="stylesheet" href="/oros-theme.css">');
    expect(newerHtml).toContain('<link rel="stylesheet" href="/oros-theme.css">');
    expect(indexHtml).toContain('<meta name="color-scheme" content="light dark">');

    // Top nav + RSS discovery link + reverse-chronological list layout.
    expect(indexHtml).toContain('class="oros-nav"');
    expect(indexHtml).toContain('type="application/rss+xml"');
    expect(indexHtml).toContain('class="oros-feed-list"');
    expect(indexHtml.indexOf('Newer Note')).toBeLessThan(indexHtml.indexOf('Older Note'));
    expect(indexHtml).not.toContain('Secret Draft');
    expect(indexHtml).not.toContain('class="oros-pages"');

    // Post layout renders date + tags + Open Graph & Twitter summary_large_image meta.
    expect(newerHtml).toContain('class="oros-post"');
    expect(newerHtml).toContain('<time datetime="2026-12-26">2026-12-26</time>');
    expect(newerHtml).toContain('<li>web-components</li>');
    expect(newerHtml).toContain('property="og:type" content="article"');
    expect(newerHtml).toContain('property="og:image" content="https://example.dev/cover.png"');
    expect(newerHtml).toContain('name="twitter:card" content="summary_large_image"');

    // RSS 2.0 feed lists published posts newest-first without drafts.
    expect(rss).toContain('<rss version="2.0"');
    expect(rss).toContain('<title>Newer Note</title>');
    expect(rss).toContain('<link>https://example.dev/posts/newer</link>');
    expect(rss).toContain('<category>web-components</category>');
    expect(rss.indexOf('Newer Note')).toBeLessThan(rss.indexOf('Older Note'));
    expect(rss).not.toContain('Secret Draft');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
