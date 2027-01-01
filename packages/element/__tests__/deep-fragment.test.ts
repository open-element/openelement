import { afterEach, expect, test, vi } from 'vitest';
import { deepGetElementById } from '../src/internal/core/deep-fragment.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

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

function createFocusTarget(id: string, tabIndex: number, initialTabindex?: string) {
  const attributes = new Map<string, string>();
  if (initialTabindex !== undefined) attributes.set('tabindex', initialTabindex);
  const log: string[] = [];
  let blurListener: (() => void) | null = null;
  let blurOnce = false;
  return {
    id,
    tabIndex,
    attributes,
    log,
    get blurOnce() {
      return blurOnce;
    },
    hasAttribute: (name: string) => attributes.has(name),
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => {
      attributes.set(name, value);
      log.push(`set:${name}=${value}`);
    },
    removeAttribute: (name: string) => {
      attributes.delete(name);
      log.push(`remove:${name}`);
    },
    scrollIntoView: (options: ScrollIntoViewOptions) => {
      log.push(`scroll:${JSON.stringify(options)}`);
    },
    focus: (options?: FocusOptions) => {
      log.push(`focus:${JSON.stringify(options)}`);
    },
    addEventListener: (type: string, listener: () => void, options?: { once?: boolean }) => {
      if (type !== 'blur') return;
      blurListener = listener;
      blurOnce = options?.once === true;
    },
    dispatchBlur: () => {
      const listener = blurListener;
      blurListener = null;
      listener?.();
    },
  };
}

test('deep fragment navigation scrolls, focuses, and cleans temporary tabindex', async () => {
  vi.resetModules();
  const first = createFocusTarget('first', -1);
  const second = createFocusTarget('second', 0);
  const authored = createFocusTarget('authored', -1, '-1');
  const targets = new Map<string, ReturnType<typeof createFocusTarget>>([
    ['first', first],
    ['second', second],
    ['authored', authored],
  ]);
  const shadowRoot = {
    getElementById: (id: string) => targets.get(id) ?? null,
    querySelectorAll: () => [],
  };
  const documentListeners = new Map<string, Array<(event: unknown) => void>>();
  const fakeDocument = {
    readyState: 'complete',
    getElementById: () => null,
    querySelectorAll: () => [{ shadowRoot }],
    contains: () => false,
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      documentListeners.set(type, [...(documentListeners.get(type) ?? []), listener]);
    },
  };
  vi.stubGlobal('document', fakeDocument);
  vi.stubGlobal('location', {
    href: 'https://example.test/page',
    origin: 'https://example.test',
    pathname: '/page',
    search: '',
    hash: '',
  });
  vi.stubGlobal('history', { pushState: vi.fn() });
  vi.stubGlobal('addEventListener', vi.fn());
  vi.stubGlobal('matchMedia', () => ({ matches: false }));

  const { ensureDeepFragmentNavigation } = await import('../src/internal/core/deep-fragment.ts');
  ensureDeepFragmentNavigation();
  const click = documentListeners.get('click')?.[0];
  expect(click).toBeTypeOf('function');
  const clickHash = (hash: string) => {
    const anchor = {
      href: `https://example.test/page${hash}`,
      target: '',
      hasAttribute: () => false,
      closest: () => anchor,
    };
    click!({
      defaultPrevented: false,
      button: 0,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      composedPath: () => [anchor],
      preventDefault: vi.fn(),
    });
  };

  clickHash('#first');
  expect(first.log).toEqual([
    'set:data-open-target=',
    'scroll:{"behavior":"smooth","block":"start"}',
    'set:tabindex=-1',
    'focus:{"preventScroll":true}',
  ]);
  expect(first.attributes.get('tabindex')).toBe('-1');
  expect(first.blurOnce).toBe(true);
  first.dispatchBlur();
  expect(first.attributes.has('tabindex')).toBe(false);

  clickHash('#second');
  expect(second.log).toEqual([
    'set:data-open-target=',
    'scroll:{"behavior":"smooth","block":"start"}',
    'focus:{"preventScroll":true}',
  ]);
  expect(second.attributes.has('tabindex')).toBe(false);
  expect(second.blurOnce).toBe(false);

  clickHash('#authored');
  expect(authored.log).toEqual([
    'set:data-open-target=',
    'scroll:{"behavior":"smooth","block":"start"}',
    'focus:{"preventScroll":true}',
  ]);
  expect(authored.attributes.get('tabindex')).toBe('-1');
  authored.dispatchBlur();
  expect(authored.attributes.get('tabindex')).toBe('-1');
});
