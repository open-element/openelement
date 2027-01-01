import { expect, test } from 'vitest';
import { assertThrowsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import { OpenElementError } from '@openelement/element';
import {
  assertAllowlistedHeadFragment,
  assertTrustedHeadHtml,
} from '../src/internal/head-safety.ts';

const ROUTE_FRAGMENT_CONTEXT = 'head.dangerouslyHeadFragments';

test('assertTrustedHeadHtml: accepts complete safe style elements', () => {
  assertTrustedHeadHtml('<style>body { color: red; }</style>', 'test-input');
  assertTrustedHeadHtml('<style nonce="abc">body { color: red; }</style>', 'test-input');
  assertTrustedHeadHtml('<STYLE>body { color: red; }</STYLE>', 'test-input');
  assertTrustedHeadHtml('<style media="print" title="x">p { margin: 0 }</style>', 'test-input');
});

test('assertTrustedHeadHtml: rejects an unterminated style element', () => {
  // The unclosed element would otherwise escape the CSS blacklist entirely:
  // the old complete-tag regex never matched, so @import passed unchecked.
  for (const input of [
    '<style>@import url("https://evil.example/x.css");',
    '<style>body { color: red }',
    '<style>safe</style><style>unsafe',
    '<STYLE>body { color: red }',
  ]) {
    assertThrowsIncludes(() => assertTrustedHeadHtml(input, 'test-input'), Error, '', input);
  }
});

test('assertTrustedHeadHtml: rejects unterminated or malformed opening tags', () => {
  for (const input of [
    '<style',
    '<style nonce="',
    // A quoted '>' inside the opening tag still ends at the real close
    // bracket; without a closing tag the element is rejected.
    '<style nonce=">">body { color: red }',
  ]) {
    assertThrowsIncludes(() => assertTrustedHeadHtml(input, 'test-input'), Error, '', input);
  }
});

test('assertTrustedHeadHtml: still enforces the CSS blacklist on complete tags', () => {
  assertThrowsIncludes(
    () => assertTrustedHeadHtml('<style>@import url("x.css");</style>', 'test-input'),
    OpenElementError,
    'Unsafe CSS',
  );
  assertThrowsIncludes(
    () =>
      assertTrustedHeadHtml(
        '<style>body { background: url(javascript:alert(1)) }</style>',
        'test-input',
      ),
    OpenElementError,
    'Unsafe CSS',
  );
  assertThrowsIncludes(
    () => assertTrustedHeadHtml('<style onclick="x">body {}</style>', 'test-input'),
    OpenElementError,
    'Unsafe style attribute',
  );
});

test('assertTrustedHeadHtml: rejects self-closing style syntax', () => {
  // <style/> is not a void element in HTML: the raw-text element still
  // swallows the rest of the fragment, so accepting it would let the
  // payload below run past the CSS blacklist.
  for (const input of [
    '<style/>@import url("https://evil.example/x.css");',
    '<STYLE/>@import url("https://evil.example/x.css");',
    '<style />@import url("https://evil.example/x.css");',
    '<style/>safe',
    '<style />safe',
    '<style/><style>safe</style>',
    '<style>safe</style><style/>',
    '<style title="x"/>safe',
    '<style title="x" />safe',
  ]) {
    assertThrowsIncludes(() => assertTrustedHeadHtml(input, 'test-input'), Error, '', input);
  }
});

test('assertTrustedHeadHtml: quoted and unquoted slashes stay value bytes', () => {
  // Slashes inside quoted values are content, not self-closing markers.
  assertTrustedHeadHtml('<style title="x/y">body { color: red }</style>', 'test-input');
  assertTrustedHeadHtml('<style title=">">body { color: red }</style>', 'test-input');
  // An unquoted value ends at whitespace or '>': foo/bar is one value, so
  // the tag is not self-closing (the attribute policy rejects data-x later,
  // but the failure must not be a self-closing misclassification).
  assertThrowsIncludes(
    () => assertTrustedHeadHtml('<style data-x=foo/bar>body { color: red }</style>', 'test-input'),
    OpenElementError,
    'Unsafe style attribute',
  );
});

test('assertTrustedHeadHtml: unrelated tags around styles are untouched', () => {
  assertTrustedHeadHtml(
    '<meta charset="utf-8"><style>body { color: red }</style><link rel="icon" href="/i.png">',
    'test-input',
  );
  // A tag merely starting with the same letters is not a style element.
  assertTrustedHeadHtml('<stylesheet-import data-x="y">', 'test-input');
});

test('assertTrustedHeadHtml: escaped whitespace cannot split the CSS blacklist', () => {
  // `\9` and `\a` decode to whitespace; the URL validator strips the same
  // set, so the CSS fold must too or `java\9 script:` slips through.
  for (const input of [
    '<style>body { background: url("java\\9 script:alert(1)") }</style>',
    '<style>body { background: url("da\\9 ta:text/html,x") }</style>',
    '<style>body { background: url("java\\a script:alert(1)") }</style>',
    '<style>body { background: url("jav\\61 script:alert(1)") }</style>',
  ]) {
    assertThrowsIncludes(
      () => assertTrustedHeadHtml(input, 'test-input'),
      OpenElementError,
      'Unsafe CSS',
    );
  }
  // Legitimate inline CSS still passes.
  assertTrustedHeadHtml(
    '<style>@font-face { font-family: X; src: url("/assets/fonts/x.woff2") format("woff2") }</style>',
    'test-input',
  );
});

test('assertTrustedHeadHtml: rejects CSS bad-string and escaped-comment bypasses', () => {
  // An unescaped newline inside a CSS string ends a <bad-string-token> in the
  // browser; the scanner must fail closed instead of treating the rest of the
  // stylesheet as quoted data.
  assertThrowsIncludes(
    () =>
      assertTrustedHeadHtml(
        '<style>a{--a:"\n;--b:"/*";background:url(data:text/html,x);--c:"*/"}</style>',
        'test-input',
      ),
    OpenElementError,
    'Invalid CSS',
  );
  // `\/` is an escaped slash, not the opener of a comment that swallows the
  // real `@import` that follows it.
  assertThrowsIncludes(
    () =>
      assertTrustedHeadHtml(
        String.raw`<style>@layer \/*;@import "https://evil.example/x.css";/*x*/</style>`,
        'test-input',
      ),
    OpenElementError,
    'Unsafe CSS',
  );
  // Escaped CRLF line continuation stays legal CSS.
  assertTrustedHeadHtml('<style>a{--a:"x\\\r\ny"}</style>', 'test-input');
});

test('assertAllowlistedHeadFragment: accepts the meta/link/style allowlist', () => {
  const allowed = [
    '',
    '   \n\t ',
    '<meta charset="utf-8">',
    '<meta property="og:title" content="Notes">',
    '<link rel="preload" href="/font.woff2" as="font" crossorigin>',
    '<style media="print">body { color: black; }</style>',
    '  <meta name="a" content="<not markup>">\n<link rel="icon" href="/i.svg"> ',
    '<META NAME="x" CONTENT="y">',
  ];
  for (const fragment of allowed) {
    assertAllowlistedHeadFragment(fragment, ROUTE_FRAGMENT_CONTEXT);
  }
});

test('assertAllowlistedHeadFragment: rejects every way out of the head', () => {
  const rejected = [
    // closes the head / injects a body
    '</head><body><h1>pwned</h1>',
    // hijacks every relative URL on the page
    '<base href="https://evil.example/">',
    // comments can hide the rest of the head from later scanners
    '<!--',
    '<!-- <meta charset="utf-8">',
    // scripts in every spelling, including an EOF-terminated opener
    '<script',
    '<script>',
    '<script src="/x.js"></script>',
    '<script/>',
    // embedders and foreign content
    '<iframe src="/x"></iframe>',
    '<object data="/x"></object>',
    '<template><meta charset="utf-8"></template>',
    '<svg><g></g></svg>',
    '<math><mtext></mtext></math>',
    // any other tag and any text
    '<div>not a head element</div>',
    'plain text between tags',
    '<title>t</title>',
    // unterminated or ambiguous markup
    '<meta charset="utf-8"',
    '<style>body { color: black; }',
    '<style/>',
    '<meta name="x" content=<script>>',
    '<meta name="x" content="y"',
    '<',
  ];
  for (const fragment of rejected) {
    assertThrowsIncludes(
      () => assertAllowlistedHeadFragment(fragment, ROUTE_FRAGMENT_CONTEXT),
      OpenElementError,
      ROUTE_FRAGMENT_CONTEXT,
    );
  }
});

test('assertAllowlistedHeadFragment: the style element keeps the CSS blacklist', () => {
  assertThrowsIncludes(
    () =>
      assertAllowlistedHeadFragment(
        '<style>@import url("https://evil.example/x.css");</style>',
        ROUTE_FRAGMENT_CONTEXT,
      ),
    OpenElementError,
    'Unsafe CSS',
  );
  assertThrowsIncludes(
    () =>
      assertAllowlistedHeadFragment(
        '<style>body { background: url("javascript:alert(1)"); }</style>',
        ROUTE_FRAGMENT_CONTEXT,
      ),
    OpenElementError,
    'Unsafe CSS',
  );
});

test('assertAllowlistedHeadFragment: allowlisted tags cannot smuggle script via event handlers', () => {
  const rejected = [
    '<link rel="stylesheet" href="/x.css" onload="alert(1)">',
    '<link rel="stylesheet" href="/x.css" onerror="alert(1)">',
    '<link rel=stylesheet href=/x.css onload=alert(1)>',
    '<link rel="stylesheet" href="/x.css" ONLOAD="alert(1)">',
    '<link rel="stylesheet" href="/x.css" onload>',
    // The meta spelling of a redirect is the <base> hijack this gate refuses.
    '<meta http-equiv="refresh" content="0; url=https://evil.example/">',
    '<meta http-equiv=refresh content=0>',
    // Malformed attribute grammar fails closed rather than guessing the parse.
    '<meta charset="utf-8" / junk>',
    '<meta charset="utf-8" = "x">',
    '<meta charset="utf-8>',
  ];
  for (const fragment of rejected) {
    assertThrowsIncludes(
      () => assertAllowlistedHeadFragment(fragment, ROUTE_FRAGMENT_CONTEXT),
      OpenElementError,
      ROUTE_FRAGMENT_CONTEXT,
    );
  }
});

test('assertAllowlistedHeadFragment: ordinary meta/link attributes stay allowed', () => {
  const allowed = [
    '<link rel="stylesheet" href="/x.css" media="print" integrity="sha384-x" crossorigin>',
    '<link rel="preload" href="/font.woff2" as="font" type="font/woff2" crossorigin />',
    '<meta http-equiv="default&#x2d;style" content="Notes">',
    '<meta name="robots" content="noindex">',
    '<meta charset=utf-8>',
    '<meta name=viewport content="width=device-width, initial-scale=1">',
    '<meta property="og:image" content="https://cdn.example/i.png">',
  ];
  for (const fragment of allowed) {
    assertAllowlistedHeadFragment(fragment, ROUTE_FRAGMENT_CONTEXT);
  }
});

test('assertAllowlistedHeadFragment: rejects blocked http-equiv pragmas raw and entity-encoded', () => {
  const blocked = [
    '<meta http-equiv="refresh" content="0; url=https://evil.example/">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'">',
    '<meta http-equiv="set-cookie" content="session=1">',
    '<meta http-equiv="location" content="https://evil.example/">',
    '<meta HTTP-EQUIV="  Location  " content="/next">',
    '<meta http-equiv="ref&#114;esh" content="0">',
    '<meta http-equiv="&#114;efresh" content="0">',
    '<meta http-equiv="content-security-pol&#105;cy" content="default-src *">',
    '<meta http-equiv="set&#45;cookie" content="a=b">',
    '<meta http-equiv="loc&#97;tion" content="/next">',
  ];
  for (const fragment of blocked) {
    const error = assertThrowsIncludes(
      () => assertAllowlistedHeadFragment(fragment, ROUTE_FRAGMENT_CONTEXT),
      OpenElementError,
      'route-resolved head fragment',
      fragment,
    );
    expect(error.code, fragment).toBe('UNSAFE_HEAD_INJECTION');
  }
});

test('assertTrustedHeadHtml: CSS escapes fold to their decoded code point', () => {
  // `\0` (NUL) and an out-of-range hex escape decode to U+FFFD; an ordinary
  // escape decodes to its character. None of them can spell @import.
  assertTrustedHeadHtml('<style>.\\0 { color: red }</style>', 'test-input');
  assertTrustedHeadHtml('<style>.\\FFFFFF { color: red }</style>', 'test-input');
  assertTrustedHeadHtml('<style>.\\41 { color: red }</style>', 'test-input');
});

test('assertTrustedHeadHtml: style attributes normalize with and without values', () => {
  // A bare attribute (no value) keeps its name; a valued one is re-emitted
  // escaped. Both are allowed here because the names are on the safelist.
  assertTrustedHeadHtml('<style media>a { color: red }</style>', 'test-input');
  assertTrustedHeadHtml('<style media="print" nonce>a { color: red }</style>', 'test-input');
});

test('assertTrustedHeadHtml: a malformed style attribute fails closed', () => {
  assertThrowsIncludes(
    () => assertTrustedHeadHtml('<style =x>a { color: red }</style>', 'test-input'),
    OpenElementError,
    'Malformed style attribute',
  );
});

test('assertTrustedHeadHtml: a tag sharing the style prefix is not a style element', () => {
  assertTrustedHeadHtml(
    '<stylesheet-x></stylesheet-x><style>a { color: red }</style>',
    'test-input',
  );
});

test('assertTrustedHeadHtml: a lookalike closing tag is skipped before the real close', () => {
  assertTrustedHeadHtml('<style>a { color: red }</styles></style>', 'test-input');
});

test('assertAllowlistedHeadFragment: declarations and empty attribute values fail closed', () => {
  for (const fragment of ['<!doctype html>', '<?xml version="1.0"?>', '<meta content= >']) {
    assertThrowsIncludes(
      () => assertAllowlistedHeadFragment(fragment, ROUTE_FRAGMENT_CONTEXT),
      OpenElementError,
      ROUTE_FRAGMENT_CONTEXT,
    );
  }
});

test('assertAllowlistedHeadFragment: a lookalike closing tag inside style raw text is data', () => {
  assertAllowlistedHeadFragment('<style>a { color: red }</styles></style>', ROUTE_FRAGMENT_CONTEXT);
});
