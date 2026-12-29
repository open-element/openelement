/**
 * Lifecycle intrinsics live only on the package root.
 *
 * The compiler-erased intrinsics are exposed by the root entry, which is
 * side-effect-free, so the authored import keeps its tree-shaking behavior.
 * The former narrow entry was retired with the other transitional subpaths:
 * this suite pins that no separate lifecycle module remains exported and that
 * every intrinsic still fails closed with the root identity outside the
 * compiler pipeline.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { FacadeErrorCode, OpenElementError } from '../../protocol/src/errors.ts';
import * as rootEntry from '../src/index.ts';

const PKG_MANIFEST = new URL('../package.json', import.meta.url);

const ELEMENT_EXPORT_SUBPATHS = [
  '.',
  './css-modules',
  './html',
  './internal/build-utils',
  './internal/compiled/generated-element/shell',
  './internal/compiled/leaf-runtime',
  './internal/document-services',
  './internal/logger',
  './internal/security',
  './internal/server',
  './internal/style-sheet',
  './jsx-dev-runtime',
  './jsx-runtime',
  './package',
  './vite',
];

const ROOT_INTRINSICS = [
  'onConnect',
  'onDispose',
  'onPropertyChange',
  'onError',
  'provideContext',
  'ref',
  'useContext',
  'useHost',
] as const;

test('the public manifest exports no separate lifecycle subpath', () => {
  const manifest = JSON.parse(readFileSync(PKG_MANIFEST, 'utf8')) as {
    exports?: Record<string, string>;
  };
  expect(Object.keys(manifest.exports ?? {}).sort()).toEqual(ELEMENT_EXPORT_SUBPATHS);
});

test('the root entry exports all compiler-erased intrinsics', () => {
  for (const name of ROOT_INTRINSICS) {
    expect(typeof rootEntry[name], name).toBe('function');
  }
  expect(Object.keys(rootEntry)).toContain('attachContextProvider');
});

test('calling any root intrinsic fails closed with the root identity', () => {
  for (const [intrinsic, call] of [
    ['onConnect', () => rootEntry.onConnect(() => undefined)],
    ['onDispose', () => rootEntry.onDispose(() => undefined)],
    ['onPropertyChange', () => rootEntry.onPropertyChange(() => undefined)],
    ['onError', () => rootEntry.onError(() => undefined)],
    ['ref', () => rootEntry.ref(() => undefined)],
    ['useContext', () => rootEntry.useContext({ key: Symbol('t'), defaultValue: 0 })],
    ['useHost', () => rootEntry.useHost()],
    [
      'provideContext',
      () => rootEntry.provideContext({ key: Symbol('t'), defaultValue: 0 }, () => 0),
    ],
  ] as const) {
    let thrown: unknown;
    try {
      call();
    } catch (error) {
      thrown = error;
    }
    expect(thrown, intrinsic).toBeInstanceOf(OpenElementError);
    expect((thrown as OpenElementError).code, intrinsic).toBe(FacadeErrorCode.JSX_OUTSIDE_COMPILER);
    expect((thrown as OpenElementError).phase, intrinsic).toBe('build');
    expect((thrown as OpenElementError).message, intrinsic).toContain(intrinsic);
  }
});

test('development and production JSX factories reject uncompiled calls with the same diagnostic', async () => {
  const prod = await import('../src/jsx-runtime.ts');
  const dev = await import('../src/jsx-dev-runtime.ts');
  for (const factory of [prod.jsx, prod.jsxs, prod.Fragment, dev.jsxDEV, dev.Fragment]) {
    expect(() => Reflect.apply(factory, undefined, [])).toThrow(
      expect.objectContaining({
        code: FacadeErrorCode.JSX_OUTSIDE_COMPILER,
        phase: 'build',
        message: expect.stringContaining('Compile this module with the OpenElement Vite plugin.'),
      }),
    );
  }
});
