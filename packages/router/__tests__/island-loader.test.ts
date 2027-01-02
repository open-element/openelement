import { afterEach, expect, test, vi } from 'vitest';
import { activateIslands, autoBootstrap } from '../src/client/island-loader.ts';

interface FakeHost {
  readonly tagName: string;
  readonly attrs: Record<string, string>;
  getAttribute(name: string): string | null;
  addEventListener(): void;
  removeEventListener(): void;
  isConnected: boolean;
}

function fakeHost(tag: string, activate: string): FakeHost {
  const attrs: Record<string, string> = { 'data-oe-activate': activate };
  return {
    tagName: tag.toUpperCase(),
    attrs,
    getAttribute: (name: string) => attrs[name] ?? null,
    addEventListener: () => {},
    removeEventListener: () => {},
    isConnected: true,
  };
}

function stubDocument(hosts: readonly FakeHost[], scriptRegistry?: string): void {
  vi.stubGlobal('document', {
    readyState: 'complete',
    querySelectorAll: () => hosts,
    querySelector: (selector: string) =>
      selector === 'script[data-oe-islands]' && scriptRegistry !== undefined
        ? { getAttribute: () => scriptRegistry }
        : null,
    addEventListener: () => {},
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('island-loader ignores prototype keys and refuses cross-origin and data URLs', async () => {
  const errors: string[] = [];
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    errors.push(args.map(String).join(' '));
  });
  vi.stubGlobal('location', new URL('http://localhost/app/'));
  const hosts = [
    fakeHost('constructor', 'load'),
    fakeHost('my-remote', 'load'),
    fakeHost('my-data', 'load'),
  ];
  stubDocument(hosts);
  let constructorCalls = 0;
  const registry = Object.assign(Object.create(null) as Record<string, unknown>, {
    constructor: () => {
      constructorCalls++;
    },
    'my-remote': 'https://evil.example/island.js',
    'my-data': 'data:text/javascript,export default 1',
  });
  activateIslands(registry as never);
  expect(constructorCalls).toBe(0);
  expect(errors.filter((line) => line.includes('refused island module'))).toHaveLength(2);
  expect(errors.some((line) => line.includes('failed to load'))).toBe(false);

  errors.length = 0;
  const constructorHost = fakeHost('constructor', 'load');
  stubDocument([constructorHost], '{"constructor":"http://localhost/evil.js"}');
  autoBootstrap();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(errors).toEqual([]);
});
