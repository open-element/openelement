/**
 * View-transition opt-in and speculation rule checks.
 *
 * Split from `ssg-postprocess.test.ts` (Alpha18 wave 3b): the tests are moved
 * verbatim (their names are unchanged); shared fixtures live in
 * `ssg-postprocess-testlib.ts`.
 */

import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import {
  buildSpeculationRulesJson,
  finalizeHtmlDocuments,
  routeFromRelativePath,
} from '../src/vite/internal/ssg/index.ts';
import { join } from 'node:path';
import { cleanup, makeTempDir } from './ssg-postprocess-testlib.ts';

test('finalizeHtmlDocuments (view transitions) links a static stylesheet with the reduced-motion opt-out', () => {
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'index.html');
    writeFileSync(htmlPath, '<html><head></head><body><p>Hello</p></body></html>');

    const asset = finalizeHtmlDocuments(tmp, {
      viewTransition: { pages: [htmlPath], base: '/book/' },
    }).viewTransitionStyle;
    expect(asset).toMatch(/^assets\/open-view-transition-[a-f0-9]{12}\.css$/);

    const content = readFileSync(htmlPath, 'utf8');
    expect(content).toContain(`<head>\n  <link rel="stylesheet" href="/book/${asset}" />`);
    expect(content).not.toMatch(/<(?:script|style)\b|<meta name="view-transition"/);

    const css = readFileSync(join(tmp, asset!), 'utf8');
    expect(css).toMatch(
      /^@media \(scripting: enabled\) \{\s*@view-transition \{ navigation: auto; \}/,
    );
    expect(css).toMatch(
      /@media\s*\(prefers-reduced-motion: reduce\)\s*\{\s*@view-transition\s*\{\s*navigation: none;\s*\}\s*\}/,
    );
  } finally {
    cleanup(tmp);
  }
});

test('finalizeHtmlDocuments (view transitions) does not duplicate on repeated calls', () => {
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'index.html');
    writeFileSync(htmlPath, '<html><head></head><body></body></html>');

    const asset = finalizeHtmlDocuments(tmp, {
      viewTransition: { pages: [htmlPath], base: '/' },
    }).viewTransitionStyle;
    expect(
      finalizeHtmlDocuments(tmp, { viewTransition: { pages: [htmlPath], base: '/' } })
        .viewTransitionStyle,
    ).toBe(asset);

    const content = readFileSync(htmlPath, 'utf8');
    const count = (content.match(/<link rel="stylesheet"/g) || []).length;
    expect(count).toEqual(1);
  } finally {
    cleanup(tmp);
  }
});

test('finalizeHtmlDocuments (view transitions) refuses a conflicting file or a symlink to matching bytes', () => {
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'index.html');
    const html = '<html><head></head><body></body></html>';
    writeFileSync(htmlPath, html);
    const asset = finalizeHtmlDocuments(tmp, {
      viewTransition: { pages: [htmlPath], base: '/' },
    }).viewTransitionStyle;
    if (!asset) throw new Error('Expected a view-transition stylesheet');
    const file = join(tmp, asset);
    const css = readFileSync(file);

    writeFileSync(htmlPath, html);
    writeFileSync(file, '/* host stylesheet */');
    expect(
      () =>
        finalizeHtmlDocuments(tmp, { viewTransition: { pages: [htmlPath], base: '/' } })
          .viewTransitionStyle,
    ).toThrow('stylesheet conflicts');
    expect(readFileSync(file, 'utf8')).toBe('/* host stylesheet */');
    expect(readFileSync(htmlPath, 'utf8')).toBe(html);

    const target = join(tmp, 'host.css');
    writeFileSync(target, css);
    rmSync(file);
    symlinkSync(target, file, 'file');
    expect(
      () =>
        finalizeHtmlDocuments(tmp, { viewTransition: { pages: [htmlPath], base: '/' } })
          .viewTransitionStyle,
    ).toThrow('stylesheet conflicts');
    expect(readFileSync(target)).toEqual(css);
    expect(readFileSync(htmlPath, 'utf8')).toBe(html);
  } finally {
    cleanup(tmp);
  }
});

test('finalizeHtmlDocuments (view transitions) links the same asset from root and nested pages with relative base', () => {
  const tmp = makeTempDir();
  try {
    mkdirSync(join(tmp, 'guide'));
    const home = join(tmp, 'index.html');
    const nested = join(tmp, 'guide', 'page.html');
    writeFileSync(home, '<html><head></head><body></body></html>');
    writeFileSync(nested, '<html><head></head><body></body></html>');

    const asset = finalizeHtmlDocuments(tmp, {
      viewTransition: { pages: [home, nested], base: './' },
    }).viewTransitionStyle;

    expect(readFileSync(home, 'utf8')).toContain(`href="${asset}"`);
    expect(readFileSync(nested, 'utf8')).toContain(`href="../${asset}"`);
  } finally {
    cleanup(tmp);
  }
});

test('finalizeHtmlDocuments (view transitions) skips non-HTML files', () => {
  const tmp = makeTempDir();
  try {
    const txtPath = join(tmp, 'readme.txt');
    writeFileSync(txtPath, 'Not HTML');

    expect(
      finalizeHtmlDocuments(tmp, { viewTransition: { pages: [txtPath], base: '/' } })
        .viewTransitionStyle,
    ).toBeUndefined();

    const txtContent = readFileSync(txtPath, 'utf8');
    expect(txtContent).toEqual('Not HTML');
  } finally {
    cleanup(tmp);
  }
});

test('finalizeHtmlDocuments (view transitions) handles HTML without <head> tag', () => {
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'no-head.html');
    writeFileSync(htmlPath, '<html><body><p>No head</p></body></html>');

    finalizeHtmlDocuments(tmp, { viewTransition: { pages: [htmlPath], base: '/' } });

    const content = readFileSync(htmlPath, 'utf8');
    expect(content).toContain('view-transition');
  } finally {
    cleanup(tmp);
  }
});

test('finalizeHtmlDocuments (view transitions) still injects when body text mentions the at-rule', () => {
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'changelog.html');
    writeFileSync(
      htmlPath,
      '<html><head></head><body><p>@view-transition { navigation: auto; }</p></body></html>',
    );

    const asset = finalizeHtmlDocuments(tmp, {
      viewTransition: { pages: [htmlPath], base: 'https://cdn.example/book/' },
    }).viewTransitionStyle;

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
  expect(result).toBe(JSON.stringify(parsed));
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
    prefetch: ['/book/about?q=a  b', '/blog/*'],
  });

  const parsed = JSON.parse(result);
  expect(result).toBe(JSON.stringify(parsed));
  expect(parsed.prefetch).toEqual([
    { where: { href_matches: '/book/about?q=a  b' } },
    { where: { href_matches: '/blog/*' } },
  ]);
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

test('finalizeHtmlDocuments (speculation) adds script tag to HTML files', () => {
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'index.html');
    writeFileSync(htmlPath, '<html><head></head><body></body></html>');

    const rulesJson = JSON.stringify(
      { prefetch: [{ where: { href_matches: '/about/*' } }] },
      null,
      2,
    );
    finalizeHtmlDocuments(tmp, { speculationRulesJson: rulesJson });

    const content = readFileSync(htmlPath, 'utf8');
    expect(content).toContain('speculationrules');
    expect(content).toContain('/about/*');
  } finally {
    cleanup(tmp);
  }
});

test('finalizeHtmlDocuments (speculation) does nothing with empty rules', () => {
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'index.html');
    writeFileSync(htmlPath, '<html><head></head><body></body></html>');

    finalizeHtmlDocuments(tmp, { speculationRulesJson: '' });

    const content = readFileSync(htmlPath, 'utf8');
    expect(content.includes('speculationrules')).toBeFalsy();
  } finally {
    cleanup(tmp);
  }
});

test('finalizeHtmlDocuments (speculation) does not duplicate on repeated calls', () => {
  const tmp = makeTempDir();
  try {
    const htmlPath = join(tmp, 'index.html');
    writeFileSync(htmlPath, '<html><head></head><body></body></html>');

    const rulesJson = JSON.stringify({ prefetch: [{ where: { href_matches: '/' } }] }, null, 2);
    finalizeHtmlDocuments(tmp, { speculationRulesJson: rulesJson });
    finalizeHtmlDocuments(tmp, { speculationRulesJson: rulesJson });

    const content = readFileSync(htmlPath, 'utf8');
    const count = (content.match(/speculationrules/g) || []).length;
    expect(count).toEqual(1);
  } finally {
    cleanup(tmp);
  }
});

test('finalizeHtmlDocuments (speculation) recurses into subdirectories', () => {
  const tmp = makeTempDir();
  try {
    mkdirSync(join(tmp, 'blog'));
    writeFileSync(join(tmp, 'index.html'), '<html><body></body></html>');
    writeFileSync(join(tmp, 'blog', 'post.html'), '<html><body></body></html>');

    const rulesJson = JSON.stringify({ prefetch: [{ where: { href_matches: '/*' } }] }, null, 2);
    finalizeHtmlDocuments(tmp, { speculationRulesJson: rulesJson });

    expect(readFileSync(join(tmp, 'index.html'), 'utf8')).toContain('speculationrules');
    expect(readFileSync(join(tmp, 'blog', 'post.html'), 'utf8')).toContain('speculationrules');
  } finally {
    cleanup(tmp);
  }
});

test('finalizeHtmlDocuments (speculation) still injects when body text mentions speculationrules', () => {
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
    finalizeHtmlDocuments(tmp, { speculationRulesJson: rulesJson });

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
