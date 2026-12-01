/**
 * View-transition opt-in, speculation rule and SSR artifact hygiene rows.
 *
 * Split from `ssg-postprocess.test.ts` (Alpha18 wave 3b): the tests are moved
 * verbatim (their names are unchanged); shared fixtures live in
 * `ssg-postprocess-testlib.ts`.
 */

import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { expect, test } from 'vitest';
import {
  buildSpeculationRulesJson,
  injectSpeculationRules,
  injectViewTransitionOptIn,
  routeFromRelativePath,
} from '../src/vite/internal/ssg/index.ts';
import { cleanSsrArtifacts } from '../src/vite/internal/ssg/build-postprocess.ts';
import { join } from 'node:path';
import { captureWarn, cleanup, makeTempDir, postprocessCtx } from './ssg-postprocess-testlib.ts';

test('injectViewTransitionOptIn links a static stylesheet with the reduced-motion opt-out', () => {
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'index.html');
    writeFileSync(htmlPath, '<html><head></head><body><p>Hello</p></body></html>');

    const asset = injectViewTransitionOptIn(tmp, [htmlPath], '/book/');
    expect(asset).toMatch(/^assets\/open-view-transition-[a-f0-9]{12}\.css$/);

    const content = readFileSync(htmlPath, 'utf8');
    expect(content).toContain(`<head>\n  <link rel="stylesheet" href="/book/${asset}" />`);
    expect(content).not.toMatch(/<(?:script|style)\b|<meta name="view-transition"/);

    const css = readFileSync(join(tmp, asset!), 'utf8');
    expect(css).toContain('@view-transition { navigation: auto; }');
    expect(css).toMatch(
      /@media\s*\(prefers-reduced-motion: reduce\)\s*\{\s*@view-transition\s*\{\s*navigation: none;\s*\}\s*\}/,
    );
  } finally {
    cleanup(tmp);
  }
});

test('injectViewTransitionOptIn does not duplicate on repeated calls', () => {
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'index.html');
    writeFileSync(htmlPath, '<html><head></head><body></body></html>');

    const asset = injectViewTransitionOptIn(tmp, [htmlPath], '/');
    expect(injectViewTransitionOptIn(tmp, [htmlPath], '/')).toBe(asset);

    const content = readFileSync(htmlPath, 'utf8');
    const count = (content.match(/<link rel="stylesheet"/g) || []).length;
    expect(count).toEqual(1);
  } finally {
    cleanup(tmp);
  }
});

test('injectViewTransitionOptIn refuses a conflicting file or a symlink to matching bytes', () => {
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'index.html');
    const html = '<html><head></head><body></body></html>';
    writeFileSync(htmlPath, html);
    const asset = injectViewTransitionOptIn(tmp, [htmlPath], '/');
    if (!asset) throw new Error('Expected a view-transition stylesheet');
    const file = join(tmp, asset);
    const css = readFileSync(file);

    writeFileSync(htmlPath, html);
    writeFileSync(file, '/* host stylesheet */');
    expect(() => injectViewTransitionOptIn(tmp, [htmlPath], '/')).toThrow('stylesheet conflicts');
    expect(readFileSync(file, 'utf8')).toBe('/* host stylesheet */');
    expect(readFileSync(htmlPath, 'utf8')).toBe(html);

    const target = join(tmp, 'host.css');
    writeFileSync(target, css);
    rmSync(file);
    symlinkSync(target, file, 'file');
    expect(() => injectViewTransitionOptIn(tmp, [htmlPath], '/')).toThrow('stylesheet conflicts');
    expect(readFileSync(target)).toEqual(css);
    expect(readFileSync(htmlPath, 'utf8')).toBe(html);
  } finally {
    cleanup(tmp);
  }
});

test('injectViewTransitionOptIn links the same asset from root and nested pages with relative base', () => {
  const tmp = makeTempDir();
  try {
    mkdirSync(join(tmp, 'guide'));
    const home = join(tmp, 'index.html');
    const nested = join(tmp, 'guide', 'page.html');
    writeFileSync(home, '<html><head></head><body></body></html>');
    writeFileSync(nested, '<html><head></head><body></body></html>');

    const asset = injectViewTransitionOptIn(tmp, [home, nested], './');

    expect(readFileSync(home, 'utf8')).toContain(`href="${asset}"`);
    expect(readFileSync(nested, 'utf8')).toContain(`href="../${asset}"`);
  } finally {
    cleanup(tmp);
  }
});

test('injectViewTransitionOptIn skips non-HTML files', () => {
  const tmp = makeTempDir();
  try {
    const txtPath = join(tmp, 'readme.txt');
    writeFileSync(txtPath, 'Not HTML');

    expect(injectViewTransitionOptIn(tmp, [txtPath], '/')).toBeUndefined();

    const txtContent = readFileSync(txtPath, 'utf8');
    expect(txtContent).toEqual('Not HTML');
  } finally {
    cleanup(tmp);
  }
});

test('injectViewTransitionOptIn handles HTML without <head> tag', () => {
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'no-head.html');
    writeFileSync(htmlPath, '<html><body><p>No head</p></body></html>');

    injectViewTransitionOptIn(tmp, [htmlPath], '/');

    const content = readFileSync(htmlPath, 'utf8');
    expect(content).toContain('view-transition');
  } finally {
    cleanup(tmp);
  }
});

test('injectViewTransitionOptIn still injects when body text mentions the at-rule', () => {
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'changelog.html');
    writeFileSync(
      htmlPath,
      '<html><head></head><body><p>@view-transition { navigation: auto; }</p></body></html>',
    );

    const asset = injectViewTransitionOptIn(tmp, [htmlPath], 'https://cdn.example/book/');

    const content = readFileSync(htmlPath, 'utf8');
    expect(content).toContain(`href="/book/${asset}"`);
  } finally {
    cleanup(tmp);
  }
});

test('buildSpeculationRulesJson returns empty string for no options and no routes', () => {
  const result = buildSpeculationRulesJson({});
  expect(result).toEqual('');
});

test('buildSpeculationRulesJson generates heuristic prerender rules from routes', () => {
  const result = buildSpeculationRulesJson({}, [
    { path: '/', type: 'page' },
    { path: '/about', type: 'page' },
    { path: '/api/data', type: 'api' },
    { path: '/blog/:slug', type: 'page' },
  ]);

  const parsed = JSON.parse(result);
  // Heuristic mode generates prerender rules (not prefetch)
  expect(parsed.prerender).toEqual(expect.anything());
  // Home page is a list rule (source + urls, no where)
  expect(
    parsed.prerender.some(
      (r: { source?: string; urls?: string[] }) => r.source === 'list' && r.urls?.includes('/'),
    ),
    'Home page should be a list rule with / in urls',
  ).toBeTruthy();
  // Top-level page produces a document rule (where.href_matches)
  expect(
    parsed.prerender.some(
      (r: { where?: { href_matches: string } }) => r.where?.href_matches === '/about',
    ),
    'Top-level page should produce an /about document rule',
  ).toBeTruthy();
  // API routes are excluded from the document rules
  expect(
    parsed.prerender.some((r: { where?: { not?: unknown } }) => r.where?.not != null),
    'API routes should be excluded via where.not',
  ).toBeTruthy();
  // Dynamic routes (with :) should be excluded
  expect(result.includes('/blog/:slug')).toBeFalsy();
});

test('buildSpeculationRulesJson generates user-provided prerender rules', () => {
  const result = buildSpeculationRulesJson({
    prerender: ['/guide/*'],
  });

  const parsed = JSON.parse(result);
  expect(parsed.prerender).toEqual(expect.anything());
  expect(parsed.prerender[0].where.href_matches).toEqual('/guide/*');
});

test('buildSpeculationRulesJson escapes raw-text terminators in config patterns', () => {
  // The JSON is inlined into a <script type="speculationrules"> raw-text
  // element; a config/plugin pattern containing </script> must not terminate
  // it. Angle brackets in patterns are emitted as unicode escapes, which
  // are legal inside JSON strings, so the parsed value is unchanged.
  const payload = '/x</script><script>alert(1)</script>';
  const result = buildSpeculationRulesJson({ prerender: [payload] });

  expect(result.includes('</script>')).toEqual(false);
  expect(result.includes('<')).toEqual(false);
  const parsed = JSON.parse(result);
  expect(parsed.prerender[0].where.href_matches).toEqual(payload);
});

test('buildSpeculationRulesJson generates user-provided prefetch rules', () => {
  const result = buildSpeculationRulesJson({
    prefetch: ['/about', '/blog/*'],
  });

  const parsed = JSON.parse(result);
  expect(parsed.prefetch).toEqual(expect.anything());
  expect(parsed.prefetch.length).toEqual(2);
});

test('buildSpeculationRulesJson applies exclusion to user rules', () => {
  const result = buildSpeculationRulesJson({
    prerender: ['/guide/*'],
    exclude: ['/api/*'],
  });

  const parsed = JSON.parse(result);
  expect(parsed.prerender[0].where.not).toEqual(expect.anything());
});

test('buildSpeculationRulesJson sets eagerness when not moderate', () => {
  const result = buildSpeculationRulesJson({
    prerender: ['/guide/*'],
    eagerness: 'immediate',
  });

  const parsed = JSON.parse(result);
  expect(parsed.prerender[0].eagerness).toEqual('immediate');
});

test('buildSpeculationRulesJson omits eagerness when moderate (default)', () => {
  const result = buildSpeculationRulesJson({
    prerender: ['/guide/*'],
    eagerness: 'moderate',
  });

  const parsed = JSON.parse(result);
  expect(parsed.prerender[0].eagerness).toEqual(undefined);
});

test('buildSpeculationRulesJson excludes API routes in heuristic mode', () => {
  const result = buildSpeculationRulesJson({}, [
    { path: '/', type: 'page' },
    { path: '/api/data', type: 'api' },
  ]);

  const parsed = JSON.parse(result);
  // Heuristic mode generates prerender, not prefetch
  expect(parsed.prerender).toEqual(expect.anything());
  // Only one static page (/) -> no exclusions needed
  expect(parsed.prerender.length).toEqual(1);
});

test('buildSpeculationRulesJson returns empty string when no static pages', () => {
  const result = buildSpeculationRulesJson({}, [
    { path: '/api/data', type: 'api' },
    { path: '/blog/:slug', type: 'page' },
  ]);

  expect(result).toEqual('');
});

test('buildSpeculationRulesJson nested pages prefetch the page itself and sub-paths (#798)', () => {
  const result = buildSpeculationRulesJson({}, [
    { path: '/', type: 'page' },
    { path: '/blog/post', type: 'page' },
  ]);

  const parsed = JSON.parse(result);
  expect(parsed.prefetch).toEqual(expect.anything());
  const matches = parsed.prefetch.map(
    (r: { where?: { href_matches: string } }) => r.where?.href_matches,
  );
  expect(matches.includes('/blog/post'), 'prefetch should match the page itself').toBeTruthy();
  expect(matches.includes('/blog/post/*'), 'prefetch should match sub-paths').toBeTruthy();
});

test('injectSpeculationRules adds script tag to HTML files', () => {
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'index.html');
    writeFileSync(htmlPath, '<html><head></head><body></body></html>');

    const rulesJson = JSON.stringify(
      { prefetch: [{ where: { href_matches: '/about/*' } }] },
      null,
      2,
    );
    injectSpeculationRules(tmp, rulesJson);

    const content = readFileSync(htmlPath, 'utf8');
    expect(content).toContain('speculationrules');
    expect(content).toContain('/about/*');
  } finally {
    cleanup(tmp);
  }
});

test('injectSpeculationRules does nothing with empty rules', () => {
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'index.html');
    writeFileSync(htmlPath, '<html><head></head><body></body></html>');

    injectSpeculationRules(tmp, '');

    const content = readFileSync(htmlPath, 'utf8');
    expect(content.includes('speculationrules')).toBeFalsy();
  } finally {
    cleanup(tmp);
  }
});

test('injectSpeculationRules does not duplicate on repeated calls', () => {
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'index.html');
    writeFileSync(htmlPath, '<html><head></head><body></body></html>');

    const rulesJson = JSON.stringify({ prefetch: [{ where: { href_matches: '/' } }] }, null, 2);
    injectSpeculationRules(tmp, rulesJson);
    injectSpeculationRules(tmp, rulesJson);

    const content = readFileSync(htmlPath, 'utf8');
    const count = (content.match(/speculationrules/g) || []).length;
    expect(count).toEqual(1);
  } finally {
    cleanup(tmp);
  }
});

test('injectSpeculationRules recurses into subdirectories', () => {
  const tmp = makeTempDir();
  try {
    mkdirSync(join(tmp, 'blog'));
    writeFileSync(join(tmp, 'index.html'), '<html><body></body></html>');
    writeFileSync(join(tmp, 'blog', 'post.html'), '<html><body></body></html>');

    const rulesJson = JSON.stringify({ prefetch: [{ where: { href_matches: '/*' } }] }, null, 2);
    injectSpeculationRules(tmp, rulesJson);

    expect(readFileSync(join(tmp, 'index.html'), 'utf8')).toContain('speculationrules');
    expect(readFileSync(join(tmp, 'blog', 'post.html'), 'utf8')).toContain('speculationrules');
  } finally {
    cleanup(tmp);
  }
});

test('injectSpeculationRules still injects when body text mentions speculationrules', () => {
  // Regression: changelog page content contains "speculationrules" as text,
  // which previously caused the injection to be skipped.
  // Fix: check for '<script type="speculationrules"' instead of 'speculationrules'.
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'changelog.html');
    writeFileSync(
      htmlPath,
      '<html><head></head><body><p>We added speculationrules support in v0.9.2</p></body></html>',
    );

    const rulesJson = JSON.stringify({ prefetch: [{ where: { href_matches: '/*' } }] }, null, 2);
    injectSpeculationRules(tmp, rulesJson);

    const content = readFileSync(htmlPath, 'utf8');
    // Should have the script tag injected (not skipped because of body text)
    const matchCount = (content.match(/<script type="speculationrules"/g) || []).length;
    expect(matchCount).toEqual(1);
  } finally {
    cleanup(tmp);
  }
});

test('routeFromRelativePath is the single output-path → route derivation', () => {
  expect(routeFromRelativePath('index.html')).toEqual('/');
  expect(routeFromRelativePath('about.html')).toEqual('/about');
  expect(routeFromRelativePath(join('guide', 'intro', 'index.html'))).toEqual('/guide/intro');
});

test('SSR artifact hygiene reports an unlistable assets dir with its coded warn', async () => {
  // Make the assets dir unreadable (EACCES, not ENOENT): safeReadDir's "not
  // found means legal silence" branch must not swallow a real I/O failure, so
  // the pass names the code and the consequence instead.
  const tmp = mkdtempSync(join(tmpdir(), 'oe-postprocess-'));
  const assets = join(tmp, 'dist', 'assets');
  try {
    mkdirSync(assets, { recursive: true });
    chmodSync(assets, 0o000);
    const lines = await captureWarn(() => cleanSsrArtifacts(postprocessCtx(tmp)));
    expect(lines.some((line) => line.includes('[OE_SSG_HYGIENE_ASSETS_LIST_FAILED]'))).toBe(true);
    expect(lines.some((line) => line.includes('stale SSR artifacts'))).toBe(true);
  } finally {
    chmodSync(assets, 0o755);
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('SSR artifact hygiene reports a failed removal with its coded warn and keeps going', async () => {
  // A directory named like a stale artifact cannot be unlinked: rm throws
  // EISDIR. The pass reports the code for that path and continues with the
  // remaining entries instead of aborting the whole cleanup.
  const tmp = mkdtempSync(join(tmpdir(), 'oe-postprocess-'));
  try {
    const assets = join(tmp, 'dist', 'assets');
    mkdirSync(assets, { recursive: true });
    mkdirSync(join(assets, '_virtual_open-hono-entry'));
    writeFileSync(join(assets, '_virtual_open-build-trigger'), 'x');
    const lines = await captureWarn(() => cleanSsrArtifacts(postprocessCtx(tmp)));
    expect(lines.some((line) => line.includes('[OE_SSG_HYGIENE_ARTIFACT_REMOVE_FAILED]'))).toBe(
      true,
    );
    // The second matching entry was removable and is gone: the pass continued.
    expect(() => statSync(join(assets, '_virtual_open-build-trigger'))).toThrow();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
