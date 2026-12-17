/** Built-output link/fragment/SEO checker unit tests (#1159). */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { writePublishOutput } from '../../packages/router/src/vite/internal/publish-manifest.ts';
import { checkBuiltLinks } from './check-site-links.ts';
import { inspectPage, findCrossPageSeoFailures, resolveBuiltPath } from './check-site-links.ts';

test('inspectPage keeps internal targets including fragments and skips external URLs', () => {
  const { links } = inspectPage(
    [
      '<a href="/guide/getting-started">x</a>',
      '<a href="/guide/api#signals">y</a>',
      '<a href="#top">z</a>',
      '<a href="https://example.com">e</a>',
      '<a href="mailto:a@b.c">m</a>',
      '<a href="//cdn.example.com/x.js">p</a>',
      '<script src="/assets/app.js"></script>',
      '<img src="data:image/png;base64,xx">',
    ].join('\n'),
    'index.html',
  );
  expect(links.map((link) => link.line)).toEqual([1, 2, 3, 7]);
  expect(links.map((link) => [link.path, link.fragment])).toEqual([
    ['/guide/getting-started', ''],
    ['/guide/api', 'signals'],
    ['', 'top'],
    ['/assets/app.js', ''],
  ]);
});

test('resolveBuiltPath: routes, files and assets', () => {
  const files = new Set([
    'index.html',
    'guide/getting-started/index.html',
    'assets/app.js',
    '404.html',
  ]);
  const exists = (file: string) => files.has(file);
  expect(resolveBuiltPath('/', exists)).toEqual('index.html');
  expect(resolveBuiltPath('/guide/getting-started', exists)).toEqual(
    'guide/getting-started/index.html',
  );
  expect(resolveBuiltPath('/guide/getting-started/', exists)).toEqual(
    'guide/getting-started/index.html',
  );
  expect(resolveBuiltPath('/assets/app.js', exists)).toEqual('assets/app.js');
  expect(resolveBuiltPath('/404', exists)).toEqual('404.html');
  expect(resolveBuiltPath('/nope', exists)).toEqual(null);
  expect(resolveBuiltPath('/assets/missing.js', exists)).toEqual(null);
});

test('indexAnchors accepts ids, names, decoded fragments and literal malformed escapes', () => {
  const { hasAnchor } = inspectPage(
    '<section id="signals"></section><a name="legacy"></a><p id="中文"></p><p id="%ZZ"></p>',
    'index.html',
  );
  for (const fragment of ['signals', 'legacy', '中文', encodeURIComponent('中文'), '%ZZ']) {
    expect(hasAnchor(fragment)).toBe(true);
  }
  expect(hasAnchor('missing')).toBe(false);
  expect(hasAnchor('%XX')).toBe(false);
});

test('findSeoFailures: title/description/og:title/canonical/hreflang invariants (#1307)', () => {
  const findSeoFailures = (html: string, file: string) => inspectPage(html, file).failures;
  // Link attribute order matches the framework serializer (#1326): rel, href,
  // then hreflang. The checker is order-tolerant; the fixture tracks the
  // single writer's real output.
  const good =
    '<head><title>Home — openElement</title>' +
    '<meta name="description" content="A sufficiently long description."/>' +
    '<meta property="og:title" content="Home — openElement"/>' +
    '<link rel="canonical" href="https://openelement.org/">' +
    '<link rel="alternate" href="https://openelement.org/" hreflang="en">' +
    '<link rel="alternate" href="https://openelement.org/zh" hreflang="zh">' +
    '</head>';
  expect(findSeoFailures(good, 'index.html')).toEqual([]);
  // 404 documents carry no canonical/hreflang by design.
  const bare404 =
    '<head><title>404 — Page not found — openElement</title>' +
    '<meta name="description" content="A sufficiently long description."/>' +
    '<meta property="og:title" content="404"/></head>';
  expect(findSeoFailures(bare404, '404.html')).toEqual([]);
  expect(findSeoFailures(bare404, 'zh/404/index.html')).toEqual([]);
  const failures = findSeoFailures('<head></head>', 'index.html');
  expect(failures.length).toEqual(7);
  expect(
    findSeoFailures('<title>a</title><title>b</title>' + good, 'index.html')[0].message.includes(
      'exactly one <title>',
    ),
  ).toEqual(true);
  // The boilerplate bare-brand title is a failure even when present once.
  const boilerplate = good.replace(
    '<title>Home — openElement</title>',
    '<title>openElement</title>',
  );
  expect(
    findSeoFailures(boilerplate, 'index.html').some((f) => f.message.includes('boilerplate')),
  ).toEqual(true);
  // A non-404 page without canonical/hreflang fails.
  const noLinks =
    '<head><title>Home — openElement</title>' +
    '<meta name="description" content="A sufficiently long description."/>' +
    '<meta property="og:title" content="t"/></head>';
  expect(findSeoFailures(noLinks, 'reference/index.html').length).toEqual(3);
});

test('findCrossPageSeoFailures: per-locale title uniqueness', () => {
  const pages = [
    { file: 'index.html', title: 'Home — openElement', description: 'x'.repeat(24), locale: 'en' },
    { file: 'zh/index.html', title: '首页 — openElement', description: '中文描述。', locale: 'zh' },
    {
      file: 'reference/index.html',
      title: 'API — openElement',
      description: 'x'.repeat(24),
      locale: 'en',
    },
  ];
  expect(findCrossPageSeoFailures(pages)).toEqual([]);
  const duplicated = [
    ...pages,
    {
      file: 'other/index.html',
      title: 'Home — openElement',
      description: 'y'.repeat(24),
      locale: 'en',
    },
  ];
  expect(findCrossPageSeoFailures(duplicated).length).toEqual(1);
  // The same title across DIFFERENT locales is fine (original-language posts).
  const crossLocale = [
    ...pages,
    {
      file: 'zh/articles/post/index.html',
      title: 'API — openElement',
      description: 'Original-language excerpt.',
      locale: 'zh',
    },
  ];
  expect(findCrossPageSeoFailures(crossLocale)).toEqual([]);
});

test('pageSeo extracts title/description and resolves locale from path', () => {
  const html =
    '<head><title>T — openElement</title>' +
    '<meta name="description" content="D for the page, long enough."/></head>';
  expect(inspectPage(html, 'zh/reference/index.html', ['en', 'zh'], 'en').seo).toEqual({
    file: 'zh/reference/index.html',
    title: 'T — openElement',
    description: 'D for the page, long enough.',
    locale: 'zh',
  });
  expect(inspectPage(html, 'reference/index.html', ['en', 'zh'], 'en').seo.locale).toEqual('en');
});

test('pageSeo: locale detection follows the explicit default, not array order', () => {
  const seo = inspectPage('<title>x</title>', 'guide/install/index.html', ['zh', 'en'], 'en').seo;
  expect(seo.locale).toEqual('en');
  const zh = inspectPage('<title>x</title>', 'zh/guide/install/index.html', ['zh', 'en'], 'en').seo;
  expect(zh.locale).toEqual('zh');
});

test('resolveBuiltPath: dotted locale slugs are real directories, not assumed assets', () => {
  const files = new Set([
    'articles/post.zh/index.html',
    'zh/articles/post.zh/index.html',
    'assets/app.js',
    'legacy.html',
  ]);
  const exists = (file: string) => files.has(file);
  expect(resolveBuiltPath('/articles/post.zh/', exists)).toBe('articles/post.zh/index.html');
  expect(resolveBuiltPath('/zh/articles/post.zh/', exists)).toBe('zh/articles/post.zh/index.html');
  expect(resolveBuiltPath('/assets/app.js', exists)).toBe('assets/app.js');
  expect(resolveBuiltPath('/legacy', exists)).toBe('legacy.html');
  expect(resolveBuiltPath('/articles/missing.zh/', exists)).toBeNull();
  expect(resolveBuiltPath('/assets/missing.js', exists)).toBeNull();
});

test(
  'checkBuiltLinks verifies dist-public when publish-manifest.json is present',
  { timeout: 30_000 },
  async () => {
    const scratch = mkdtempSync(join(tmpdir(), 'site-links-publish-'));
    try {
      const dist = join(scratch, 'dist');
      mkdirSync(join(dist, 'assets'), { recursive: true });
      writeFileSync(
        join(dist, 'index.html'),
        '<head><title>Home — openElement</title>' +
          '<meta name="description" content="A sufficiently long description."/>' +
          '<meta property="og:title" content="Home — openElement"/>' +
          '<link rel="canonical" href="https://openelement.org/">' +
          '<link rel="alternate" href="https://openelement.org/" hreflang="en">' +
          '<link rel="alternate" href="https://openelement.org/zh" hreflang="zh">' +
          '<link rel="stylesheet" href="/assets/site-chrome.css"></head><a href="assets/site-chrome.css">CSS</a>',
      );
      writeFileSync(join(dist, 'assets/site-chrome.css'), ':root {}');
      // Seal only index.html (simulating an omitted Phase 1 CSS asset in dist-public).
      writePublishOutput(dist, ['index.html']);
      const missingCss = await checkBuiltLinks(dist);
      expect(
        missingCss.some((f) =>
          f.message.includes("broken internal link '/assets/site-chrome.css'"),
        ),
      ).toBe(true);

      // Once sealed in dist-public, the stylesheet link resolves cleanly.
      writePublishOutput(dist, ['index.html', 'assets/site-chrome.css']);
      const afterSeal = await checkBuiltLinks(dist);
      expect(
        afterSeal.some((f) => f.message.includes("broken internal link 'assets/site-chrome.css'")),
      ).toBe(false);
      expect(
        afterSeal.some((f) => f.message.includes("broken internal link '/assets/site-chrome.css'")),
      ).toBe(false);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  },
);
