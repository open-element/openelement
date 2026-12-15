import { expect, test } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { slugifyHeadingId } from '../app/site-ui/article-body.ts';
import { renderSiteArticles } from '../lib/markdown.ts';

test.each([
  [['foo-2'], ['Foo', 'Foo'], ['foo', 'foo-3']],
  [['foo', 'foo-2', 'foo-3'], ['Foo'], ['foo-4']],
  [['section-2'], ['', ''], ['section', 'section-3']],
  [[], ['Foo', 'Foo', 'Foo'], ['foo', 'foo-2', 'foo-3']],
  [
    ['start'],
    ['Start', '开始', 'app/routes/api/hello.ts'],
    ['start-2', '开始', 'app-routes-api-hello-ts'],
  ],
])('preserve occupied IDs %j and published fragments', (reserved, labels, expected) => {
  const used = new Set(reserved);
  expect(labels.map((label) => slugifyHeadingId(label, used))).toEqual(expected);
});

test('Oros derives the outline from Markdown before highlighting and serialization', async () => {
  const root = await mkdtemp('article-');
  try {
    const literals = [
      '<script>const tpl = "<h2 id=foo>Fake</h2>";</script>',
      '<style>.a { content: "<p id=foo></p>" }</style>',
      '<SCRIPT>example()</SCRIPT><StYlE>body { color: red }</StYlE>',
      '<pre><h2>Fake</h2></pre>',
      '<p id=foo id="foo" id=\'foo\'>',
      '<p data-note="x id=foo">',
      '<h2' + '""'.repeat(5000),
      '<h2' + "''".repeat(5000),
    ];
    await writeFile(
      join(root, 'guide.md'),
      [
        '## Getting *{{ACTION}}* now',
        '## Start',
        '## Foo',
        '## Foo',
        '~~~text\n' + literals.join('\n') + '\n~~~',
        '| A | B |\n|---|---|\n| a | b |',
      ].join('\n\n'),
    );
    await writeFile(join(root, 'guide.zh.md'), '## 开始');
    const articles = await renderSiteArticles([root + '/*.md'], (text) =>
      text.replaceAll('{{ACTION}}', 'started'),
    );
    const { outline, html } = articles.get('/guide')!;
    expect(outline.map((item) => item.id)).toEqual([
      'getting-started-now',
      'start-2',
      'foo',
      'foo-2',
    ]);
    expect(outline[0].label).toBe('Getting started now');
    expect(html).toContain('Getting <em>started</em> now');
    expect(html).toContain('href="#getting-started-now"');
    expect(html).toContain('<open-code-block><pre tabindex="0">');
    expect(html).toContain('<table tabindex="0">');
    expect(html).not.toMatch(/<script|<style|<h2[^>]*id=[^>]*id=/i);
    expect(articles.get('/guide.zh')!.html).toContain('href="#开始"');
  } finally {
    await rm(root, { recursive: true });
  }
});
