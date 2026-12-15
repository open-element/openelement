import { afterEach, expect, test, vi } from 'vitest';
import { resolveGeneratedOpenRoot } from '../../src/internal/compiled/generated-element/root.ts';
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

const foreign = { get: () => class ForeignHost {} } as unknown as TestRegistry;
const generated = {
  get: () =>
    class GeneratedHost {
      static readonly __oeTag = 'oe-deferred-child';
    },
} as unknown as TestRegistry;

test.each([
  ['unregistered', { get: () => undefined }],
  [
    'throwing',
    {
      get: () => {
        throw new Error('registry unavailable');
      },
    },
  ],
  ['generated without a light marker', generated],
  ['unavailable', undefined],
] as const)('a %s registry keeps the strict SSR attribute seed check', (_, registry) => {
  vi.stubGlobal('customElements', undefined);
  expect(() => assertSeed(nestedHost(registry))).toThrow(
    'static attribute seed count is 2, declared 1 at /0/nested',
  );
});

test('the host registry determines which nested hosts may add their own attributes', () => {
  expect(() => assertSeed(nestedHost(foreign))).not.toThrow();
  const local = Object.assign(nestedHost(generated), { customElementRegistry: foreign });
  expect(() => assertSeed(local)).not.toThrow();
  for (const customElementRegistry of [generated, null]) {
    const host = Object.assign(nestedHost(foreign), { customElementRegistry });
    expect(() => assertSeed(host)).toThrow('static attribute seed count is 2, declared 1');
  }
});

test('a newly attached root retains the scoped host registry', () => {
  const host = {
    firstElementChild: null,
    shadowRoot: null,
    customElementRegistry: generated,
    attachShadow: vi.fn(),
  };
  resolveGeneratedOpenRoot(host as unknown as HTMLElement, false);
  expect(host.attachShadow).toHaveBeenCalledWith({
    mode: 'open',
    delegatesFocus: false,
    customElementRegistry: generated,
  });
});
