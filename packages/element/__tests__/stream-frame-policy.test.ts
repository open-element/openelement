/**
 * The public streamed-frame policy export: the deny lists and attribute
 * predicate the router's build manifest scan, the deferred executor
 * admission, and the generated browser installer all consume. These tests
 * pin the public surface's behavior directly (entity obfuscation forms, the
 * greedy-hex parser-faithful non-match, and the scheme-anchored boundary).
 */
import { expect, test } from 'vitest';
import { decodeUrlSchemeCharacterReferences } from '@openelement/protocol/stream-frame-policy';
import {
  STREAM_FRAME_FORBIDDEN_TAGS,
  STREAM_FRAME_UNSAFE_URL,
  STREAM_FRAME_URL_ATTRIBUTES,
  STREAM_FRAME_URL_CONTROL_MAX,
  unsafeStreamFrameAttribute,
} from '../src/index.ts';

test('streamed-frame policy: attribute predicate screens names and URL values', () => {
  const corpus: Array<[string, string, boolean]> = [
    // Names fail outright regardless of value.
    ['onclick', 'alert(1)', true],
    ['ONCLICK', 'x', true],
    ['onPointerDown', 'x', true],
    ['data-oe-frame', 'spoof', true],
    ['data-oe-seed', 'spoof', true],
    ['srcdoc', '<b>', true],
    ['SRCDOC', '<b>', true],
    // URL attributes with script schemes fail.
    ['href', 'javascript:alert(1)', true],
    ['href', 'java\tscript:alert(1)', true],
    ['src', 'data:text/html,<b>', true],
    ['formaction', 'javascript:x', true],
    ['xlink:href', 'data:x', true],
    ['action', 'vbscript:x', true],
    // Benign values pass.
    ['href', '/safe/path', false],
    ['src', 'https://example.test/x.png', false],
    ['title', 'anything', false],
    // Entity obfuscation: the compiler keeps static attribute strings
    // verbatim (no entity decoding into the AST), so the predicate decodes
    // the standard entity set before the URL check.
    ['href', 'javascript&#58;alert(1)', true],
    ['href', 'javascript&#x3a;alert(1)', true],
    ['href', 'javascript&#x3A;alert(1)', true],
    ['href', 'javascript&#X3A;alert(1)', true],
    ['href', 'javascript&#58alert(1)', true],
    ['href', 'javascript&#X3A(1)', true],
    ['href', 'javascript&colon;alert(1)', true],
    ['href', 'java&Tab;script:alert(1)', true],
    ['href', 'java&#9;script:alert(1)', true],
    // Parser-faithful non-match: &NewLine; here replaces the colon itself,
    // so the decoded, control-stripped value carries no scheme delimiter.
    ['href', 'javascript&NewLine;alert(1)', false],
    // Parser-faithful non-matches: a hex digit run greedily eats a following
    // 'a' ('&#X3Aalert' decodes to U+03AA + 'lert', not to ':' + 'lert'),
    // and named references without a semicolon are not decoded at all.
    ['href', 'javascript&#X3Aalert(1)', false],
    ['href', 'javascript&colonalert(1)', false],
    // V1-04 fixed case: a DECIMAL reference followed by a hex-letter character
    // used to swallow that character (a shared greedy character class parsed
    // `&#10a` as the number 10 and dropped the `a`), so this real browser
    // spelling of a javascript URL was admitted. The standard consumes only
    // decimal digits: `&#10` is a newline and the `a` stays literal, which
    // trims to `javascript:`.
    ['href', 'j&#10avascript:alert(1)', true],
    ['href', 'j&#10;avascript:alert(1)', true],
    // Decoded ampersands must not turn benign values into matches.
    ['href', '/path&#63;x=1', false],
    ['href', '/redirect?to=javascript&#58;void', false],
    // Entities outside URL attributes stay out of scope.
    ['title', 'javascript&#58;alert(1)', false],
  ];
  for (const [name, value, expected] of corpus) {
    expect(
      unsafeStreamFrameAttribute(name, value),
      `frame-attribute predicate mismatch for ${name}=${value}`,
    ).toEqual(expected);
  }
});

test('streamed-frame policy: exported deny lists match the documented contract', () => {
  expect([...STREAM_FRAME_FORBIDDEN_TAGS]).toEqual([
    'script',
    'style',
    'template',
    'iframe',
    'object',
    'embed',
    'base',
    'meta',
    'link',
  ]);
  expect([...STREAM_FRAME_URL_ATTRIBUTES]).toEqual([
    'href',
    'src',
    'action',
    'formaction',
    'xlink:href',
  ]);
  expect(STREAM_FRAME_URL_CONTROL_MAX).toEqual(32);
  expect(STREAM_FRAME_UNSAFE_URL.source).toEqual('^(javascript|vbscript|data):');
  expect(STREAM_FRAME_UNSAFE_URL.flags).toEqual('i');
});

/**
 * V1-04: the ONE decoded form both consumers read. The Router server-runtime's
 * document bootstrap imports this same function; a narrower copy there let the
 * two readers disagree about the same obfuscated URL.
 */
test('URL-scheme character-reference decoder is standard-faithful', () => {
  const decode = (value: string) => decodeUrlSchemeCharacterReferences(value);
  // Numeric references, decimal and hex, with and without the semicolon.
  expect(decode('javascript&#58;alert(1)')).toEqual('javascript:alert(1)');
  expect(decode('javascript&#58alert(1)')).toEqual('javascript:alert(1)');
  expect(decode('javascript&#x3A;alert(1)')).toEqual('javascript:alert(1)');
  expect(decode('javascript&#X3a;alert(1)')).toEqual('javascript:alert(1)');
  // Decimal runs are decimal-only: a trailing hex-letter stays literal.
  expect(decode('j&#10avascript:')).toEqual('j\na' + 'vascript:');
  // Named references that can spell a delimiter or trimming whitespace.
  expect(decode('java&Tab;script&colon;alert(1)')).toEqual('java\tscript:alert(1)');
  expect(decode('java&NewLine;script:alert(1)')).toEqual('java\nscript:alert(1)');
  // Named references are case-sensitive and need the semicolon.
  expect(decode('javascript&COLON;alert(1)')).toEqual('javascript&COLON;alert(1)');
  expect(decode('javascript&colonalert(1)')).toEqual('javascript&colonalert(1)');
  // The standard's numeric replacement rules: NUL, surrogate, out-of-range.
  expect(decode('&#0;')).toEqual('\uFFFD');
  expect(decode('&#xD800;')).toEqual('\uFFFD');
  expect(decode('&#x110000;')).toEqual('\uFFFD');
  // A `&` that does not open a reference is untouched.
  expect(decode('/article?lang=en&amp;page=2')).toEqual('/article?lang=en&amp;page=2');
});
