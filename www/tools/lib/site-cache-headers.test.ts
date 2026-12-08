/**
 * Site cache-header translator (S5-02): the Cloudflare Pages `_headers` file is
 * generated from the verified publish manifest, so the edge policy cannot drift
 * from the framework owner `packages/router/src/vite/internal/static-cache.ts`.
 *
 * These are the pure unit tests of the translation rules; the built-site form
 * (the real manifest and the real emitted file) lives in
 * `www/__tests__/headers-file.test.ts`.
 */
import { expect, test } from 'vitest';
import {
  IMMUTABLE_CACHE_CONTROL,
  REVALIDATE_CACHE_CONTROL,
  cacheControlFor,
} from '../../../packages/router/src/vite/internal/static-cache.ts';
import {
  HEADERS_RULE_LIMIT,
  buildCacheHeaderSections,
  cacheHeaderRules,
  edgeCacheControlFor,
  parseHeaderRules,
  renderCacheHeaders,
  ruleMatchesPath,
} from './site-cache-headers.ts';

/** A manifest-shaped map classified by the framework owner itself. */
function manifest(paths: readonly string[]): Map<string, { cacheControl: string }> {
  return new Map(paths.map((path) => [path, { cacheControl: cacheControlFor(path) }]));
}

const SAMPLE_PATHS = [
  'client/assets/app-ABCD1234.js',
  'client/assets/style-ABCD1234.css',
  'client/islands/island-open-menu-ABCD1234.js',
  'client/islands/client.js',
  'assets/open-view-transition-abcdef123456.css',
  'assets/site-chrome.css',
  'brand/og-default.png',
  'pagefind/pagefind.js',
  '_redirects',
  '_headers',
  'index.html',
  'llms.txt',
] as const;

test('the directives are the framework owner’s literals, not a second copy', () => {
  const text = renderCacheHeaders(manifest(SAMPLE_PATHS));
  expect(text).toContain(`Cache-Control: ${IMMUTABLE_CACHE_CONTROL}`);
  expect(text).toContain(`Cache-Control: ${REVALIDATE_CACHE_CONTROL}`);
  // A retyped literal would still pass the line above only if it is identical,
  // which is the point: the translation imports the owner's constant.
  expect(IMMUTABLE_CACHE_CONTROL).toBe('public, max-age=31536000, immutable');
  expect(REVALIDATE_CACHE_CONTROL).toBe('no-cache');
});

test('immutable rules come only from manifest records that are immutable', () => {
  const files = manifest(SAMPLE_PATHS);
  const rules = cacheHeaderRules(files);
  for (const rule of rules) {
    if (!rule.cacheControl.includes('immutable')) continue;
    const exact = rule.path.slice(1);
    if (rule.path.endsWith('/*')) {
      const prefix = rule.path.slice(1, -1);
      const matched = [...files.keys()].filter((path) => path.startsWith(prefix));
      expect(matched.length).toBeGreaterThan(0);
      for (const path of matched) {
        expect(files.get(path)!.cacheControl, path).toBe(IMMUTABLE_CACHE_CONTROL);
      }
    } else {
      expect(files.get(exact)?.cacheControl, rule.path).toBe(IMMUTABLE_CACHE_CONTROL);
    }
  }
});

test('a fully content-addressed tree compresses to one wildcard rule', () => {
  const files = manifest(SAMPLE_PATHS);
  const rules = cacheHeaderRules(files);
  expect(rules.some((rule) => rule.path === '/client/assets/*')).toBe(true);
  // The mixed tree keeps per-file rules because it also carries a stable file.
  expect(rules.some((rule) => rule.path === '/client/islands/island-open-menu-ABCD1234.js')).toBe(
    true,
  );
  expect(rules.some((rule) => rule.path === '/client/islands/*')).toBe(false);
});

test('the edge mirrors the framework policy for every file in the client tree', () => {
  const files = manifest(SAMPLE_PATHS);
  const rules = cacheHeaderRules(files);
  expect(edgeCacheControlFor(rules, 'client/assets/app-ABCD1234.js')).toBe(IMMUTABLE_CACHE_CONTROL);
  expect(edgeCacheControlFor(rules, 'client/islands/island-open-menu-ABCD1234.js')).toBe(
    IMMUTABLE_CACHE_CONTROL,
  );
  // The previously unruled stable entry: the framework serves it no-cache and
  // the generated edge file must say the same.
  expect(edgeCacheControlFor(rules, 'client/islands/client.js')).toBe(REVALIDATE_CACHE_CONTROL);
  // The SSG view-transition stylesheet is framework-immutable even though it is
  // not under `client/`.
  expect(edgeCacheControlFor(rules, 'assets/open-view-transition-abcdef123456.css')).toBe(
    IMMUTABLE_CACHE_CONTROL,
  );
});

test('site-owned stable URLs keep the host default instead of a catch-all rule', () => {
  const files = manifest(SAMPLE_PATHS);
  const rules = cacheHeaderRules(files);
  for (const path of ['index.html', 'llms.txt', 'robots.txt']) {
    expect(edgeCacheControlFor(rules, path), path).toBeUndefined();
  }
  expect(rules.some((rule) => rule.path === '/*')).toBe(false);
});

test('the site-owned rules keep their declared values', () => {
  const files = manifest(SAMPLE_PATHS);
  const rules = cacheHeaderRules(files);
  expect(edgeCacheControlFor(rules, 'pagefind/pagefind.js')).toBe(
    'public, max-age=0, must-revalidate',
  );
  expect(edgeCacheControlFor(rules, '_redirects')).toBe('no-store');
  expect(edgeCacheControlFor(rules, 'assets/site-chrome.css')).toBe(
    'public, max-age=0, must-revalidate',
  );
  expect(edgeCacheControlFor(rules, 'brand/og-default.png')).toBe('public, max-age=604800');
});

test('a rule conflict is refused instead of shipping joined Cache-Control values', () => {
  expect(() =>
    edgeCacheControlFor(
      [
        { path: '/client/assets/*', cacheControl: IMMUTABLE_CACHE_CONTROL },
        { path: '/client/assets/special.js', cacheControl: REVALIDATE_CACHE_CONTROL },
      ],
      'client/assets/special.js',
    ),
  ).toThrow(/conflict/u);
});

test('a rule set above the Cloudflare Pages limit fails the build closed', () => {
  const paths = ['client/islands/client.js'];
  // The mixed tree keeps per-file immutable rules, so the rule count tracks the
  // number of content-addressed chunks.
  for (let index = 0; index <= HEADERS_RULE_LIMIT; index += 1) {
    paths.push(`client/islands/island-${index}-ABCD1234.js`);
  }
  const files = manifest(paths);
  expect(() => buildCacheHeaderSections(files)).toThrow(/Cloudflare Pages limit/u);
});

test('the generated file parses back to the same rules', () => {
  const files = manifest(SAMPLE_PATHS);
  const rules = cacheHeaderRules(files);
  const parsed = parseHeaderRules(renderCacheHeaders(files));
  expect(parsed.map((rule) => rule.path)).toEqual(rules.map((rule) => rule.path));
  for (const rule of parsed) {
    expect(rule.headers['cache-control']).toBeDefined();
  }
  for (const rule of rules) {
    const relativePath = rule.path.slice(1);
    const probe = rule.path.endsWith('/*')
      ? relativePath.replace(/\*$/u, 'probe-ABCD1234.js')
      : relativePath;
    expect(ruleMatchesPath(rule, probe), rule.path).toBe(true);
  }
});

test('the parser fails closed on shapes the host would not accept', () => {
  expect(() => parseHeaderRules('  Cache-Control: no-cache\n')).toThrow(/before any path/u);
  expect(() => parseHeaderRules('relative/path\n  Cache-Control: no-cache\n')).toThrow(
    /site-absolute/u,
  );
  expect(() => parseHeaderRules('/index.html\n  not a header line\n')).toThrow(/unparsable/u);
});
