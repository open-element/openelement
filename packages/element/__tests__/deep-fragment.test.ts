import { expect, test } from 'vitest';
import { deepGetElementById } from '../src/internal/core/deep-fragment.ts';

test('deepGetElementById finds direct and nested shadow targets (#1090)', () => {
  const target = { id: 'build' } as HTMLElement;
  const nestedRoot = {
    getElementById: (id: string) => (id === 'build' ? target : null),
    querySelectorAll: () => [],
  } as unknown as ShadowRoot;
  const root = {
    getElementById: (id: string) => (id === 'light' ? target : null),
    querySelectorAll: () => [{ shadowRoot: nestedRoot }],
  } as unknown as Document;
  expect(deepGetElementById('light', root)).toEqual(target);
  expect(deepGetElementById('#build', root)).toEqual(target);
  expect(deepGetElementById('missing', root)).toEqual(null);
  expect(deepGetElementById('#%ZZ', root)).toEqual(null);
});

test.each([
  ['#a%252Fb', 'a%2Fb', 'a/b'],
  ['#%23heading', '#heading', 'heading'],
  ['#100%25', '100%', '100'],
])('decodes %s once through nested shadow roots', (hash, id, other) => {
  const target = { id };
  const inner = {
    getElementById: (key: string) => (key === id ? target : null),
    querySelectorAll: () => [],
  };
  const outer = {
    getElementById: (key: string) => (key === other ? { id: other } : null),
    querySelectorAll: () => [{ shadowRoot: inner }],
  };
  const root = {
    getElementById: () => null,
    querySelectorAll: () => [{ shadowRoot: outer }],
  } as unknown as Document;
  expect(deepGetElementById(hash, root)).toBe(target);
});
