/**
 * The tree-shakeable lifecycle subpath (A16-LANE-M, M10-P1/P4).
 *
 * `@openelement/element/lifecycle` exists for ONE reason: the lifecycle
 * intrinsics are COMPILER-ERASED, so the authored import survives into the
 * browser graph only to satisfy the compiler's binding-provenance check. The
 * package root entry is flagged in `sideEffects` (it carries the hydration and
 * when/each Block install edges), so an author module importing an intrinsic
 * from the root kept the generic Part Program executor in the client graph for
 * a binding the emitted module never references — the measured M10-P1
 * violation.
 *
 * What is pinned here, all fail-closed:
 *
 * 1. The subpath is a PURE re-export: the module is not in `sideEffects`, has
 *    no module-scope call, and its import list reaches neither
 *    `public-surface.ts` nor any executor entry. A bundler may therefore drop
 *    it entirely once compilation removes the calls.
 * 2. The subpath exports EXACTLY the intrinsics the compiler admits — no
 *    extra name, and nothing else from the public surface.
 * 3. The exported functions are the SAME function objects the root entry
 *    exports (`===`), so the runtime stand-in identity cannot fork: calling an
 *    intrinsic outside the compiler fails closed with the same error class,
 *    code, phase and message from either entry.
 * 4. A module that does NOT use the intrinsics is unaffected: the subpath is
 *    not referenced from any entry's surface re-export, so the root's export
 *    list is byte-identical to the pre-slice tree.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { FacadeErrorCode, OpenElementError } from '../../protocol/src/errors.ts';
import * as rootEntry from '../src/index.ts';
import * as lifecycleEntry from '../src/lifecycle.ts';

const PKG_MANIFEST = new URL('../package.json', import.meta.url);
const LIFECYCLE_SOURCE = new URL('../src/lifecycle.ts', import.meta.url);

/** Every module-scope name the subpath exports, sorted. */
const LIFECYCLE_EXPORTS = Object.keys(lifecycleEntry).sort();

test('the subpath exports exactly the compiler-erased intrinsics', () => {
  expect(LIFECYCLE_EXPORTS).toEqual([
    'onConnect',
    'onDispose',
    'onPropertyChange',
    'provideContext',
    'ref',
    'useContext',
    // `16b-REF`: the owning element as a value, next to the node-handle factory.
    'useHost',
  ]);
});

test('the subpath re-exports the SAME function objects as the root entry', () => {
  // Identity, not shape: a second implementation would fork the fail-closed
  // stand-in contract the compiler's erasure depends on documenting.
  expect(lifecycleEntry.onConnect).toBe(rootEntry.onConnect);
  expect(lifecycleEntry.onDispose).toBe(rootEntry.onDispose);
  expect(lifecycleEntry.onPropertyChange).toBe(rootEntry.onPropertyChange);
  expect(lifecycleEntry.ref).toBe(rootEntry.ref);
  // `16b-CTX`: the scope-tree pair. `provideContext` is the PROVIDER intrinsic on
  // this subpath while the root entry keeps the class lane's host-side
  // `provideContext(host, context, value)` primitive under that name — two
  // different functions with the same exported name, which is exactly why the
  // identity assertion below is scoped to the names whose meaning is shared.
  expect(lifecycleEntry.useContext).toBe(rootEntry.useContext);
  expect(lifecycleEntry.useHost).toBe(rootEntry.useHost);
});

test('calling an intrinsic from the subpath fails closed with the root identity', () => {
  for (const [intrinsic, call] of [
    ['onConnect', () => lifecycleEntry.onConnect(() => undefined)],
    ['onDispose', () => lifecycleEntry.onDispose(() => undefined)],
    ['onPropertyChange', () => lifecycleEntry.onPropertyChange(() => undefined)],
    // `16b-REF`: the handle factory fails closed with the SAME identity; a
    // silent no-op here would hand the author an object whose `current` never
    // moves and whose callback never runs.
    ['ref', () => lifecycleEntry.ref(() => undefined)],
    // `16b-CTX`: the consumer fails closed too — a silent no-op would hand the
    // author a signal that never receives a provider value.
    ['useContext', () => lifecycleEntry.useContext({ key: Symbol('t'), defaultValue: 0 })],
    // The PROVIDER intrinsic fails closed the same way. It is asserted against
    // the subpath only: the root entry exports the class lane's different
    // `provideContext(host, context, value)` under that name.
    [
      'provideContext',
      () => lifecycleEntry.provideContext({ key: Symbol('t'), defaultValue: 0 }, () => 0),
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
    // The message is IDENTICAL to the root spelling's, so an error report
    // cannot tell which entry the author imported.
    if (intrinsic === 'provideContext') continue;
    const fromRoot = (() => {
      try {
        rootEntry[intrinsic](() => undefined);
      } catch (error) {
        return error as OpenElementError;
      }
      return null;
    })();
    expect(fromRoot?.message, intrinsic).toBe((thrown as OpenElementError).message);
  }
});

test('the subpath is side-effect free and absent from the declared sideEffects list', () => {
  const manifest = JSON.parse(readFileSync(PKG_MANIFEST, 'utf8')) as {
    sideEffects?: string[];
    exports?: Record<string, string>;
  };
  // Registered as a public subpath...
  expect(manifest.exports?.['./lifecycle']).toBe('./src/lifecycle.ts');
  // ...and deliberately NOT a side-effect path: adding one would defeat the
  // whole point (a flagged module is never dropped, so the executor clause
  // would ride into the client graph again). This is a negative pin.
  expect(manifest.sideEffects ?? []).not.toContain('./src/lifecycle.ts');
});

test('the subpath module has no module-scope side effect and no executor path', () => {
  const text = readFileSync(LIFECYCLE_SOURCE, 'utf8');
  // Strip comments so the doc prose cannot satisfy or trip the assertions.
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const statements = code
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  // One re-export statement, nothing else executable at module scope.
  expect(statements).toEqual([
    'export {',
    'onConnect,',
    'onDispose,',
    'onPropertyChange,',
    'provideContext,',
    'ref,',
    'useContext,',
    'useHost,',
    "} from './internal/core/compile-lifecycle.ts';",
  ]);
  // The dependency is the leaf stand-in module, never the public surface (which
  // pulls OpenElement → the class lane → the executor) and never an
  // artifact-resolution subpath.
  expect(code).not.toContain('public-surface');
  expect(code).not.toContain('open-element');
  expect(code).not.toContain('compiled/runtime');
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
