import { expect, test } from 'vitest';
import { escapeAttr } from '../src/internal/core/html-escape.ts';
import { escapeText } from '../src/internal/compiled/escape-text.ts';

test('escape parity: canonical contract escapes & < > " and \'', () => {
  expect(escapeAttr(`a&b"c<d>e'f`)).toEqual('a&amp;b&quot;c&lt;d&gt;e&#39;f');
});

test('escape parity: text contract escapes & < > and passes quotes and non-ASCII through', () => {
  expect(escapeText(`a&b"c<d>e'f`)).toEqual('a&amp;b"c&lt;d&gt;e\'f');
  expect(escapeText(`unicode é ‹› „ “`)).toEqual(`unicode é ‹› „ “`);
});

test('text escaping preserves long prefixes and handles consecutive matches at either edge', () => {
  const prefix = '🙂"'.repeat(256);
  expect(escapeText('')).toBe('');
  expect(escapeText(prefix)).toBe(prefix);
  expect(escapeText(prefix + '<>&')).toBe(prefix + '&lt;&gt;&amp;');
  expect(escapeText('&<>' + prefix)).toBe('&amp;&lt;&gt;' + prefix);
});
