/**
 * `www/dist/_headers` contract (T10 R1, S5-02).
 *
 * The deployed host read `max-age=14400, must-revalidate` for content-hashed
 * assets before this file existed, so every returning reader revalidated the
 * stylesheet, the island sheets and every woff2 — while the framework's own
 * static-serve contract already calls those paths immutable.
 *
 * S5-02 removed the second owner: the file is no longer hand-written under
 * `www/public/`. The cache policy comes from `oros/src/application/index.js` from the
 * verified publish manifest (`dist/publish-manifest.json`), whose cache policy
 * is the framework owner's `cacheControlFor(...)`. Router appends the two
 * speculation rules when sealing the public output. This test is the
 * consumer-form guard that the edge and the framework agree:
 *
 *   - the emitted bytes equal the translation of the current manifest, so a
 *     hand edit or a stale build reds here;
 *   - enumerating every public file, a manifest record of `immutable` has an
 *     `immutable` edge rule, and the framework-owned `client/` tree is mirrored
 *     exactly (the drift this finding fixed: hashed island chunks and the SSG
 *     view-transition stylesheet had no edge rule);
 *   - stable URLs never get an immutable or year-long rule; site-owned stable
 *     URLs either keep the host default or a declared site rule;
 *   - no cache catch-all and no rule conflict: Cloudflare joins two matching
 *     Cache-Control values with a comma instead of replacing one;
 *   - the file stays inside Cloudflare's 100-rule budget.
 *
 * The site cannot test Cloudflare's edge from a unit test, so what this pins is
 * the part that CAN be checked deterministically. Runs after `site:build` with
 * the rest of the built-site assertions.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { SPECULATION_HEADERS } from '../../packages/router/src/vite/internal/paths.ts';
import { checkPublishOutput } from '../../packages/router/src/vite/internal/publish-manifest.ts';
import {
  cacheControlFor,
  IMMUTABLE_CACHE_CONTROL,
  REVALIDATE_CACHE_CONTROL,
} from '../../packages/router/src/vite/internal/static-cache.ts';
import {
  DEFAULT_SECURITY_HEADERS,
  HEADERS_RULE_LIMIT,
  cacheHeaderRules as translate,
  type CachePolicyFiles,
  edgeCacheControlFor,
  renderCacheHeaders as render,
  ruleMatchesPath,
} from '../../oros/src/application/headers.ts';
import config from '../oros.config.js';
const policy = { IMMUTABLE_CACHE_CONTROL, REVALIDATE_CACHE_CONTROL };
const cacheHeaderRules = (files: CachePolicyFiles) =>
  translate(files, policy, config.application.headers);
const renderCacheHeaders = (files: CachePolicyFiles) =>
  render(files, policy, config.application.headers);

const DIST = join(import.meta.dirname ?? '.', '..', 'dist');
const { root, files } = checkPublishOutput(DIST);
const text = readFileSync(join(root, '_headers'), 'utf8');
const parsed = parseHeaderRules(text);
const rules = cacheHeaderRules(files);

test('_headers: the emitted file is the manifest translation, byte for byte', () => {
  expect(text).toContain('# GENERATED FILE — do not edit.');
  expect(text).toBe(renderCacheHeaders(files) + SPECULATION_HEADERS);
});

test('_headers: the file is the documented shape', () => {
  expect(parsed.length).toBeGreaterThan(0);
  expect(parsed.length).toBeLessThanOrEqual(HEADERS_RULE_LIMIT);
  for (const rule of parsed) {
    expect(rule.path.startsWith('/'), `path must be site-absolute: ${rule.path}`).toBe(true);
    expect(
      Object.keys(rule.headers).length,
      `rule '${rule.path}' declares no headers`,
    ).toBeGreaterThan(0);
    for (const [name, value] of Object.entries(rule.headers)) {
      expect(name, 'header names are lower-cased by the parser').toBe(name.toLowerCase());
      expect(value.length).toBeGreaterThan(0);
    }
  }
});

test('_headers: every immutable manifest record has an immutable edge rule', () => {
  // The single-source direction that matters: the edge can only be weaker if a
  // file the framework calls content-addressed silently loses its rule.
  for (const [path, file] of files) {
    const edge = edgeCacheControlFor(rules, path);
    if (file.cacheControl === IMMUTABLE_CACHE_CONTROL) {
      expect(edge, `${path} is immutable in the manifest`).toBe(IMMUTABLE_CACHE_CONTROL);
    }
  }
});

test('_headers: the edge mirrors the framework policy for the client tree', () => {
  const clientFiles = [...files.entries()].filter(([path]) => path.startsWith('client/'));
  expect(clientFiles.length, 'the built site must ship client assets').toBeGreaterThan(0);
  for (const [path, file] of clientFiles) {
    expect(edgeCacheControlFor(rules, path), path).toBe(file.cacheControl);
  }
  const entries = [...files.keys()].filter((path) =>
    /^client\/islands\/client-[\w-]{8}\.js$/.test(path),
  );
  expect(entries).toHaveLength(1);
  expect(files.has('client/islands/client.js')).toBe(false);
  expect(edgeCacheControlFor(rules, entries[0]!)).toBe(IMMUTABLE_CACHE_CONTROL);
});

test('_headers: the SSG view-transition stylesheet keeps the framework policy', () => {
  const viewTransition = [...files.keys()].find((path) =>
    /^assets\/open-view-transition-[a-f0-9]{12}\.css$/u.test(path),
  );
  // The site enables view transitions, but keep the pin tolerant of a future
  // configuration that disables them: no stylesheet means no rule to check.
  if (viewTransition !== undefined) {
    expect(edgeCacheControlFor(rules, viewTransition)).toBe(IMMUTABLE_CACHE_CONTROL);
  }
});

test('_headers: stable URLs never get an immutable or year-long policy', () => {
  // The hash is what makes a URL safe to cache forever: an immutable rule may
  // only cover files the manifest itself recorded as immutable.
  for (const rule of rules) {
    if (!rule.cacheControl.includes('immutable')) {
      expect(rule.cacheControl, rule.path).not.toContain('max-age=31536000');
      continue;
    }
    const matched = [...files.keys()].filter((path) => ruleMatchesPath(rule, path));
    expect(matched.length, `${rule.path} matches no public file`).toBeGreaterThan(0);
    for (const path of matched) {
      expect(files.get(path)!.cacheControl, `${rule.path} covers mutable ${path}`).toBe(
        IMMUTABLE_CACHE_CONTROL,
      );
    }
  }
  // Documents keep the host's revalidation policy: no rule may target HTML.
  for (const rule of rules) {
    expect(rule.path.endsWith('*.html'), `${rule.path} must not target HTML`).toBe(false);
    expect(rule.path, 'a catch-all would corrupt every per-path rule').not.toBe('/*');
  }
  for (const path of files.keys()) {
    if (path.endsWith('.html')) expect(edgeCacheControlFor(rules, path), path).toBeUndefined();
  }
});

test('_headers: site-owned stable rules keep their declared values', () => {
  const pagefind = rules.find((rule) => rule.path === '/pagefind/*');
  expect(pagefind, 'the pagefind index rule is missing').toBeTruthy();
  expect(pagefind!.cacheControl).toContain('must-revalidate');
  expect(edgeCacheControlFor(rules, 'pagefind/pagefind.js')).toContain('must-revalidate');
  expect(edgeCacheControlFor(rules, 'assets/site-chrome.css')).toBe(
    'public, max-age=0, must-revalidate',
  );
  expect(edgeCacheControlFor(rules, 'brand/og-default.png')).toBe('public, max-age=604800');
});

test('_headers: no rule is stale and no file matches conflicting values', () => {
  for (const rule of rules) {
    const matched = [...files.keys()].filter((path) => ruleMatchesPath(rule, path));
    expect(matched.length, `${rule.path} matches no public file`).toBeGreaterThan(0);
  }
  // edgeCacheControlFor throws when two rules would join contradictory values.
  for (const path of files.keys()) edgeCacheControlFor(rules, path);
});

/** One parsed `_headers` rule (the documented file shape: path + indented headers). */
interface ParsedHeaderRule {
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
}

/** Parse a `_headers` file, failing closed on shapes the host would not accept. */
function parseHeaderRules(text: string): ParsedHeaderRule[] {
  const rules: ParsedHeaderRule[] = [];
  let current: { path: string; headers: Record<string, string> } | null = null;
  for (const [index, rawLine] of text.split('\n').entries()) {
    const line = rawLine.replace(/\s+$/u, '');
    if (line === '' || line.trimStart().startsWith('#')) continue;
    if (!/^\s/u.test(line)) {
      current = { path: line.trim(), headers: {} };
      if (!current.path.startsWith('/')) {
        throw new Error(`_headers: line ${index + 1} is not a site-absolute rule: '${line}'`);
      }
      rules.push(current);
      continue;
    }
    if (current === null) {
      throw new Error(`_headers: header line before any path: '${line}'`);
    }
    const match = /^\s+([A-Za-z-]+):\s*(.+)$/u.exec(line);
    if (!match) throw new Error(`_headers: unparsable line: '${line}'`);
    current.headers[match[1]!.toLowerCase()] = match[2]!.trim();
  }
  return rules;
}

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
  expect(() => cacheHeaderRules(files)).toThrow(/Cloudflare Pages limit/u);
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

test('the built rules have one quoted URL and the required MIME type', () => {
  expect(files.has('speculation-rules.json')).toBe(true);
  expect(parsed.filter((rule) => rule.path === '/*').map((rule) => rule.headers)).toEqual([
    {
      'speculation-rules': '"/speculation-rules.json"',
    },
  ]);
  expect(
    parsed.filter((rule) => rule.path === '/speculation-rules.json').map((rule) => rule.headers),
  ).toEqual([
    {
      'content-type': 'application/speculationrules+json',
    },
  ]);
});

test('renderCacheHeaders emits security headers under /* and rejects CRLF injection', () => {
  const rendered = render(manifest(SAMPLE_PATHS), policy, config.application.headers, {
    ...DEFAULT_SECURITY_HEADERS,
    'Content-Security-Policy': "default-src 'self'; script-src 'self'",
  });
  const rules = parseHeaderRules(rendered);
  expect(rules[0]?.path).toBe('/*');
  expect(rules[0]?.headers).toEqual({
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'content-security-policy': "default-src 'self'; script-src 'self'",
  });
  expect(() =>
    render(manifest(SAMPLE_PATHS), policy, config.application.headers, {
      'X-Test': 'ok\r\nInjected: 1',
    }),
  ).toThrow(/Invalid security header/);
});
