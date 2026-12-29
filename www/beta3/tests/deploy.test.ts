import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { inlineScriptTags, scriptTags } from '../../../oros/__tests__/html-script-tags.ts';

/**
 * Deployment-tree invariants. The site build mirrors the finalized
 * `dist-public` snapshot into `www/dist-public` and the legacy `www/dist`
 * upload root. Every deployment assertion reads that public root, never the
 * raw `beta3/dist` build workspace (which keeps private manifests and skips
 * the inline-DSD post-pass).
 */
const publicRoot = fileURLToPath(new URL('../../dist-public/', import.meta.url));
const legacyRoot = fileURLToPath(new URL('../../dist/', import.meta.url));
const read = (file: string) => readFileSync(join(publicRoot, file), 'utf8');

function walk(dir: string, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = prefix ? prefix + '/' + entry.name : entry.name;
    return entry.isDirectory() ? walk(join(dir, entry.name), path) : [path];
  });
}

test('both deployment roots contain the finalized public tree, never raw build artifacts', () => {
  expect(existsSync(publicRoot)).toBe(true);
  expect(existsSync(legacyRoot)).toBe(true);
  const publicHtml = read('index.html');
  expect(readFileSync(join(legacyRoot, 'index.html'), 'utf8')).toBe(publicHtml);
  expect(publicHtml).toContain('<style data-oe-static-styles');
  expect(publicHtml).not.toMatch(/<link[^>]*data-oe-static-styles/);
  for (const root of [publicRoot, legacyRoot]) {
    const files = walk(root);
    expect(files, root + ' private artifacts').not.toContain('publish-manifest.json');
    expect(files.some((file) => file.startsWith('client/.vite/'))).toBe(false);
    expect(files.some((file) => file.startsWith('.openElement/'))).toBe(false);
    expect(files).not.toContain('server/index.js');
  }
});

test('the published ledger describes the finalized documents', () => {
  const ledger = JSON.parse(read('oe-ledger.json')) as {
    pages: { path: string; htmlBytes: number; htmlGzipBytes: number }[];
    homepage: { javascriptBytes: number; gzipBytes: number };
  };
  const home = ledger.pages.find((page) => page.path === '/');
  expect(home).toBeTruthy();
  const html = read('index.html');
  expect(home!.htmlBytes).toBe(Buffer.byteLength(html));
  expect(home!.htmlGzipBytes).toBeGreaterThan(0);
  expect(home!.htmlBytes).toBeGreaterThan(28_000);
  expect(ledger.homepage.javascriptBytes).toBeGreaterThan(0);
  expect(ledger.homepage.javascriptBytes).not.toBe(16_753);
  const metrics = JSON.parse(read('oe-site-metrics.json')) as {
    homepage: { javascriptBytes: number; gzipBytes: number; pages: number };
  };
  expect(metrics.homepage.javascriptBytes).toBe(ledger.homepage.javascriptBytes);
  expect(metrics.homepage.gzipBytes).toBe(ledger.homepage.gzipBytes);
});

test('404, robots and _headers ship in the public tree', () => {
  const notFound = read('404.html');
  expect(notFound).toContain('<meta name="robots" content="noindex"');
  expect(notFound).not.toContain('rel="canonical"');
  expect(notFound).toContain('Page not found');
  expect(inlineScriptTags(notFound)).toEqual([]);
  expect(
    scriptTags(notFound).some(
      (script) => script.src === '/preference.js' && script.text.trim() === '',
    ),
  ).toBe(true);
  expect(notFound).toContain('<a class="skip-link" href="#main-content">Skip to content</a>');

  const robots = read('robots.txt');
  expect(robots).toContain('User-agent: *');
  expect(robots).toContain('Allow: /');
  expect(robots).toContain('Sitemap: https://openelement.org/sitemap.xml');
  expect(read('sitemap.xml')).toContain('<loc>https://openelement.org/');
  expect(read('sitemap.xml')).not.toContain('/404');

  const headers = read('_headers');
  for (const name of [
    'Content-Security-Policy',
    'X-Content-Type-Options: nosniff',
    'X-Frame-Options: DENY',
    'Referrer-Policy: strict-origin-when-cross-origin',
    'Permissions-Policy:',
    'Strict-Transport-Security:',
  ]) {
    expect(headers, name).toContain(name);
  }
  expect(headers).toMatch(/\/client\/\*\s*\n\s+Cache-Control: public, max-age=31536000, immutable/);
  expect(headers).not.toMatch(/^\/\*\s*\n\s+Cache-Control:/m);
  expect(headers).toMatch(/Content-Security-Policy:[\s\S]*frame-ancestors 'none'/);
  expect(headers).toContain("script-src 'self'");
  expect(headers).not.toContain("script-src 'self' 'unsafe-inline'");
  expect(headers).toContain("style-src 'self' 'unsafe-inline'");
});

test('legacy redirects target live pages and keep old reference and documentation URLs alive', () => {
  const source = read('_redirects');
  const rules = source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split(/\s+/));
  expect(rules.length).toBeGreaterThanOrEqual(100);
  for (const [from, to, status] of rules) {
    expect(from, 'redirect source').toMatch(/^\//);
    expect(status, `${from} status`).toBe('301');
    expect(to, `${from} target`).toMatch(/^\/.*\/$/);
    expect(existsSync(join(publicRoot, to!.slice(1), 'index.html')), `${from} -> ${to}`).toBe(true);
  }
  for (const [from, to] of [
    ['/reference/compiler/', '/reference/'],
    ['/reference/protocol', '/reference/'],
    ['/reference/ui/', '/reference/'],
    ['/reference/create/', '/reference/'],
    ['/zh/reference/compiler/', '/zh/reference/'],
    ['/guide/core-concepts/', '/core/components/'],
    ['/guide/routing-and-data/', '/core/routing/'],
    ['/guide/lit-and-interop/', '/guides/migration/beta2/guide/lit-and-interop/'],
    ['/guide/getting-started', '/start/getting-started/'],
    ['/zh/guide/styling/', '/zh/guides/styling/'],
    ['/architecture/', '/guides/migration/beta2/architecture/architecture/'],
    ['/zh/architecture/dsd/', '/zh/guides/migration/beta2/architecture/dsd/'],
  ] as const) {
    expect(rules).toContainEqual([from, to, '301']);
  }
});

test('social metadata, trailing-slash canonicals and hreflang are complete', () => {
  for (const relative of [
    'index.html',
    'core/components/index.html',
    'zh/core/components/index.html',
  ]) {
    const html = read(relative);
    expect(html, relative + ' og:title').toMatch(/<meta property="og:title" content="[^"]+"/);
    expect(html, relative + ' og:description').toMatch(
      /<meta property="og:description" content="[^"]+"/,
    );
    expect(html, relative + ' og:url').toMatch(
      /<meta property="og:url" content="https:\/\/openelement\.org[^"]+"/,
    );
    expect(html, relative + ' og:image').toContain(
      '<meta property="og:image" content="https://openelement.org/brand/og-default.png">',
    );
    expect(html, relative + ' twitter:card').toContain('name="twitter:card"');
    expect(html, relative + ' canonical').toMatch(
      /<link rel="canonical" href="https:\/\/openelement\.org\/(?:[^"]*\/)?"/,
    );
    expect(html, relative + ' self hreflang').toMatch(
      /<link rel="alternate" href="https:\/\/openelement\.org\/[^"]*" hreflang="(?:en|zh-CN)"/,
    );
    expect(html, relative + ' x-default').toContain('hreflang="x-default"');
    expect(html, relative + ' color-scheme').toContain('name="color-scheme"');
  }
  expect(read('index.html')).toContain(
    '<meta property="og:title" content="OpenElement — Build with the browser">',
  );
  expect(read('core/components/index.html')).toContain(
    '<meta property="og:title" content="Components — openElement">',
  );
});
