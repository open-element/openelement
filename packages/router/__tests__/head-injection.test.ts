/**
 * @openelement/router - head-injection.ts tests
 *
 * Tests for HTML head injection safety: script tag validation,
 * URL safety checks, and headExtras serialization.
 */

import { expect, test } from 'vitest';
import { assertThrowsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import { assertNoScriptTags } from '../src/internal/head-safety.ts';
import { buildHeadExtras, validateSafeUrl } from '../src/vite/head-injection.ts';

test('assertNoScriptTags: allows plain HTML without scripts', () => {
  // Should not throw for safe content
  assertNoScriptTags('<link rel="stylesheet" href="/app.css" />', 'test-input');
  assertNoScriptTags('<meta charset="utf-8">', 'test-input');
  assertNoScriptTags('<div>Hello</div>', 'test-input');
  assertNoScriptTags('', 'test-input');
});

test('assertNoScriptTags: rejects <script> tag in any form', () => {
  assertThrowsIncludes(
    () => assertNoScriptTags('<script src="/x.js"></script>', 'headExtras'),
    Error,
    'must not contain <script> tags',
  );

  assertThrowsIncludes(
    () => assertNoScriptTags('<script>alert(1)</script>', 'headExtras'),
    Error,
    'must not contain <script> tags',
  );

  // Case insensitive
  assertThrowsIncludes(
    () => assertNoScriptTags('<SCRIPT src="/x.js"></SCRIPT>', 'headExtras'),
    Error,
    'must not contain <script> tags',
  );
});

test('assertNoScriptTags: rejects self-closing script tag', () => {
  assertThrowsIncludes(
    () => assertNoScriptTags('<script src="/app.js" />', 'headExtras'),
    Error,
    'must not contain <script> tags',
  );
});

test('assertNoScriptTags: rejects script with attributes before src', () => {
  assertThrowsIncludes(
    () => assertNoScriptTags('<script defer src="/app.js"></script>', 'headExtras'),
    Error,
    'must not contain <script> tags',
  );
});

test('assertNoScriptTags: error message includes context name', () => {
  try {
    assertNoScriptTags('<script></script>', 'inject.headFragments');
    throw new Error('Should have thrown');
  } catch (e) {
    expect((e as Error).message).toContain('inject.headFragments');
    expect((e as Error).message).toContain('Use inject.scripts');
  }
});

test('validateSafeUrl: allows safe URLs', () => {
  expect(validateSafeUrl('https://cdn.example.com/app.css', 'stylesheets')).toEqual(
    'https://cdn.example.com/app.css',
  );
  expect(validateSafeUrl('http://localhost:3000/app.js', 'scripts')).toEqual(
    'http://localhost:3000/app.js',
  );
  expect(validateSafeUrl('https://example.com/path?q=1&v=2', 'stylesheets')).toEqual(
    'https://example.com/path?q=1&v=2',
  );
  expect(validateSafeUrl('//cdn.example.com/lib.js', 'scripts')).toEqual(
    '//cdn.example.com/lib.js',
  );
});

test('validateSafeUrl: rejects javascript: protocol', () => {
  assertThrowsIncludes(
    () => validateSafeUrl('javascript:alert(1)', 'stylesheets'),
    Error,
    'javascript: protocol is not allowed',
  );
});

test('validateSafeUrl: rejects data: protocol', () => {
  assertThrowsIncludes(
    () => validateSafeUrl('data:text/html,<script>alert(1)</script>', 'stylesheets'),
    Error,
    'data: protocol is not allowed',
  );
});

test('validateSafeUrl: rejects vbscript: protocol', () => {
  assertThrowsIncludes(
    () => validateSafeUrl('vbscript:msgbox(1)', 'scripts'),
    Error,
    'vbscript: protocol is not allowed',
  );
});

test('validateSafeUrl: rejects file: protocol', () => {
  assertThrowsIncludes(
    () => validateSafeUrl('file:///etc/passwd', 'scripts'),
    Error,
    'file: protocol is not allowed',
  );
});

test('validateSafeUrl: case-insensitive protocol check', () => {
  assertThrowsIncludes(
    () => validateSafeUrl('JAVASCRIPT:alert(1)', 'scripts'),
    Error,
    'javascript: protocol is not allowed',
  );

  assertThrowsIncludes(
    () => validateSafeUrl('JavaScript:alert(1)', 'scripts'),
    Error,
    'javascript: protocol is not allowed',
  );
});

test('validateSafeUrl: rejects malformed percent-encoding', () => {
  assertThrowsIncludes(
    () => validateSafeUrl('https://example.com/%ZZ', 'stylesheets'),
    Error,
    'malformed percent-encoding',
  );
});

test('validateSafeUrl: error message includes context name', () => {
  try {
    validateSafeUrl('javascript:void(0)', 'inject.scripts');
    throw new Error('Should have thrown');
  } catch (e) {
    expect((e as Error).message).toContain('inject.scripts');
  }
});

test('validateSafeUrl: trims whitespace', () => {
  expect(validateSafeUrl('  https://example.com/app.css  ', 'stylesheets')).toEqual(
    'https://example.com/app.css',
  );
});

test('validateSafeUrl: rejects protocols split by tab/newline', () => {
  assertThrowsIncludes(
    () => validateSafeUrl('java\tscript:alert(1)', 'scripts'),
    Error,
    'javascript: protocol is not allowed',
  );
  assertThrowsIncludes(
    () => validateSafeUrl('da\nta:text/html,<script>alert(1)</script>', 'scripts'),
    Error,
    'data: protocol is not allowed',
  );
  assertThrowsIncludes(
    () => validateSafeUrl('java\rscript:alert(1)', 'scripts'),
    Error,
    'javascript: protocol is not allowed',
  );
});

test('validateSafeUrl: strips embedded tab/newline from safe URLs', () => {
  expect(validateSafeUrl('https://example.com/a\tpp\n.js', 'scripts')).toEqual(
    'https://example.com/app.js',
  );
});

test('buildHeadExtras: emits normalized script src (tab/newline stripped)', () => {
  const result = buildHeadExtras({
    inject: { scripts: ['https://cdn.example.com/a\tpp\n.js'] },
  } as Parameters<typeof buildHeadExtras>[0]);
  expect(result.headExtras!).toContain('src="https://cdn.example.com/app.js"');
});

test('buildHeadExtras: rejects tab-split javascript: script src', () => {
  assertThrowsIncludes(
    () =>
      buildHeadExtras({
        inject: { scripts: ['java\tscript:alert(1)'] },
      } as Parameters<typeof buildHeadExtras>[0]),
    Error,
    'javascript: protocol is not allowed',
  );
});

test('buildHeadExtras: returns headExtras directly when provided', () => {
  const result = buildHeadExtras({ headExtras: '<link rel="stylesheet" href="/app.css" />' });
  expect(result.headExtras).toEqual('<link rel="stylesheet" href="/app.css" />');
  expect(result.allowHeadExtrasScripts).toEqual(false);
});

test('buildHeadExtras: passes trusted headExtras markup through verbatim', () => {
  // Raw head markup is developer-trusted input (trustedHtml trust level): the
  // framework does not sanitize it. Untrusted data must be sanitized at the
  // consumer system boundary before it reaches the framework.
  const result = buildHeadExtras({
    headExtras: '<meta name="x" content="ok"><link rel="stylesheet" href="/app.css">',
  });
  expect(result.headExtras).toEqual(
    '<meta name="x" content="ok"><link rel="stylesheet" href="/app.css">',
  );
});

test('buildHeadExtras: preserves style through restricted style path', () => {
  const result = buildHeadExtras({
    headExtras: '<style media="screen">:root { color: red; }</style>',
  });
  expect(result.headExtras).toEqual('<style media="screen">:root { color: red; }</style>');
});

test('buildHeadExtras: rejects dangerous style content and attributes', () => {
  assertThrowsIncludes(
    () =>
      buildHeadExtras({ headExtras: '<style>body{background:url(javascript:alert(1))}</style>' }),
    Error,
    'Unsafe CSS',
  );
  assertThrowsIncludes(
    () => buildHeadExtras({ headExtras: '<style onclick="evil()">body{color:red}</style>' }),
    Error,
    'Unsafe style attribute',
  );
});

test('buildHeadExtras: rejects script in headExtras', () => {
  assertThrowsIncludes(
    () => buildHeadExtras({ headExtras: '<script src="/x.js"></script>' }),
    Error,
    'headExtras must not contain <script> tags',
  );
});
