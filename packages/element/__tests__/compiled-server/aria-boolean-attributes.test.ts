import { describe, expect, test } from 'vitest';
import { __h } from '../../src/server.ts';
import { normalizeHostAttributePairs } from '../../src/internal/compiled/server/host-attributes.ts';

describe('aria-* boolean attribute serialization', () => {
  test.each([
    ['aria-pressed', true, 'true'],
    ['aria-pressed', false, 'false'],
    ['aria-expanded', false, 'false'],
    ['aria-hidden', true, 'true'],
  ])('__h serializes %s=%s as %s', (name, value, expected) => {
    expect(__h('button', { [name]: value })).toBe(`<button ${name}="${expected}"></button>`);
  });

  test.each([
    ['aria-pressed', true, 'true'],
    ['aria-pressed', false, 'false'],
    ['aria-expanded', false, 'false'],
    ['aria-hidden', true, 'true'],
  ])('normalizeHostAttributePairs serializes %s=%s as %s', (name, value, expected) => {
    expect(normalizeHostAttributePairs([[name, value]])).toEqual([[name, expected]]);
  });

  test('non-aria boolean attributes keep their HTML boolean semantics', () => {
    expect(__h('button', { disabled: true })).toBe('<button disabled></button>');
    expect(__h('button', { disabled: false })).toBe('<button></button>');
    expect(normalizeHostAttributePairs([['disabled', true]])).toEqual([['disabled', '']]);
    expect(normalizeHostAttributePairs([['disabled', false]])).toEqual([]);
  });

  test('null and undefined aria-* values are omitted', () => {
    expect(__h('button', { 'aria-pressed': undefined })).toBe('<button></button>');
    expect(__h('button', { 'aria-pressed': null })).toBe('<button></button>');
    expect(normalizeHostAttributePairs([['aria-pressed', undefined]])).toEqual([]);
    expect(normalizeHostAttributePairs([['aria-pressed', null]])).toEqual([]);
  });
});
