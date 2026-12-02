import { afterEach, expect, test, vi } from 'vitest';
import { assertNestedHostStaticAttributeSeed } from '../../src/internal/compiled/runtime/nested-host-claims.ts';

const DECLARED = [{ name: 'id', value: 'nested' }] as const;
const SSR_ATTRIBUTES = [...DECLARED, { name: 'data-ssr-extra', value: 'authoritative' }] as const;

type TestRegistry = Pick<CustomElementRegistry, 'get'>;

function nestedHost(registry?: TestRegistry): Element {
  return {
    localName: 'oe-deferred-child',
    ownerDocument: {
      defaultView: registry === undefined ? undefined : { customElements: registry },
    },
    hasAttribute(name: string) {
      return SSR_ATTRIBUTES.some((attribute) => attribute.name === name);
    },
    attributes: {
      length: SSR_ATTRIBUTES.length,
      item(index: number) {
        return SSR_ATTRIBUTES[index] ?? null;
      },
    },
  } as unknown as Element;
}

function assertSeed(element: Element): void {
  assertNestedHostStaticAttributeSeed(element, DECLARED, '/0/nested');
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test('an unregistered deferred framework or unknown host rejects extra SSR attributes', () => {
  const registry = { get: () => undefined } as unknown as TestRegistry;
  expect(() => assertSeed(nestedHost(registry))).toThrow(
    'static attribute seed count is 2, declared 1 at /0/nested',
  );
});

test('an unavailable registry keeps the strict SSR attribute seed check', () => {
  vi.stubGlobal('customElements', undefined);
  expect(() => assertSeed(nestedHost())).toThrow(
    'static attribute seed count is 2, declared 1 at /0/nested',
  );
});

test('a registry failure keeps the strict SSR attribute seed check', () => {
  const registry = {
    get: () => {
      throw new Error('registry unavailable');
    },
  } as unknown as TestRegistry;
  expect(() => assertSeed(nestedHost(registry))).toThrow(
    'static attribute seed count is 2, declared 1 at /0/nested',
  );
});

test('a registered foreign host still tolerates its own extra attributes', () => {
  const registry = { get: () => class ForeignHost {} } as unknown as TestRegistry;
  expect(() => assertSeed(nestedHost(registry))).not.toThrow();
});

test('a registered generated host without a light marker keeps the strict attribute seed check', () => {
  const registry = {
    get: () =>
      class GeneratedHost {
        static readonly __oeTag = 'oe-deferred-child';
      },
  } as unknown as TestRegistry;
  expect(() => assertSeed(nestedHost(registry))).toThrow(
    'static attribute seed count is 2, declared 1 at /0/nested',
  );
});
