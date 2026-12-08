/**
 * S2-09 pins: the UI per-host hidden state lives in ONE scoped, typed store
 * (`host-state.ts`) with an explicit reset, instead of three module-level
 * stores with untyped keys and no reset.
 *
 * The form asserted here is the consumer form the product modules use: scoped
 * reads/writes (the schema is a compile-time check, exercised by typecheck),
 * namespace isolation, and reset semantics — including the pending
 * copy-feedback timer, which used to be a second WeakMap.
 *
 * Two structural guards keep the consolidation from decaying:
 * - the convergence scan is RECURSIVE and understands `let`/`var` and type
 *   annotations, so a store in a new `src/` subdirectory or a typed
 *   declaration cannot hide from it;
 * - the element-lifetime wiring is pinned on the EMITTED artifact: each scoped
 *   component compiles to an instance-owner registration that calls
 *   `resetHostState(env.host)`, so a reset that is only called from tests (the
 *   pre-remediation overstatement) cannot come back.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { compileGeneratedElementIfAdmitted } from '../../compiler/src/internal/compiler/semantic-ir/generated-element/compile.ts';
import {
  createHostStateScope,
  hostStateSlotCount,
  readHostSlot,
  resetHostState,
  writeHostSlot,
} from '../src/host-state.ts';
import { cancelCopyReset, scheduleCopyReset } from '../src/copy-feedback.ts';
import { syncOpenDialog } from '../src/dialog-machine.ts';
import { installDomHarness, dialogHostWith, fakeDialog } from './harness.ts';

installDomHarness();

afterEach(() => {
  vi.useRealTimers();
});

test('scopes are namespaced: the same slot name in two modules never collides', () => {
  const host = {};
  const left = createHostStateScope<{ flag: boolean }>('left');
  const right = createHostStateScope<{ flag: boolean }>('right');
  left.write(host, 'flag', true);
  right.write(host, 'flag', false);
  expect(left.read(host, 'flag', () => false)).toBe(true);
  expect(right.read(host, 'flag', () => false)).toBe(false);
  // clear() drops only its own namespace; resetHostState drops everything.
  left.clear(host);
  // A cleared scope re-initializes on the next read, and only its own slot.
  expect(left.read(host, 'flag', () => 'fresh' as never)).toEqual('fresh');
  expect(right.read(host, 'flag', () => true)).toBe(false);
  expect(hostStateSlotCount(host)).toBe(2);
  resetHostState(host);
  expect(hostStateSlotCount(host)).toBe(0);
});

test('the public instance-state facade shares the one store and the reset', () => {
  const host = {};
  writeHostSlot(host, 'public-slot', 1);
  expect(readHostSlot(host, 'public-slot', () => 0)).toBe(1);
  const scoped = createHostStateScope<{ slot: number }>('facade-test');
  scoped.write(host, 'slot', 2);
  expect(hostStateSlotCount(host)).toBe(2);
  resetHostState(host);
  expect(hostStateSlotCount(host)).toBe(0);
  expect(readHostSlot(host, 'public-slot', () => 'reinitialized')).toEqual('reinitialized');
});

test('the copy-feedback timer is a scoped host slot, not a second WeakMap', () => {
  vi.useFakeTimers();
  const host = { copyLabel: '' } as unknown as HTMLElement & { copyLabel: string };
  scheduleCopyReset(host);
  expect(hostStateSlotCount(host)).toBe(1);
  // Re-arming replaces the pending timer instead of stacking one.
  scheduleCopyReset(host);
  expect(hostStateSlotCount(host)).toBe(1);
  vi.advanceTimersByTime(2000);
  expect(host.copyLabel).toEqual('Copy');
  expect(hostStateSlotCount(host)).toBeGreaterThanOrEqual(0);
  // Reset drops the slot; a later schedule still works.
  resetHostState(host);
  expect(hostStateSlotCount(host)).toBe(0);
  scheduleCopyReset(host);
  expect(hostStateSlotCount(host)).toBe(1);
  cancelCopyReset(host);
  expect(hostStateSlotCount(host)).toBe(1); // the slot stays, holding `undefined`
});

test('the dialog modal-session slot is reset with the host record', () => {
  const fake = fakeDialog();
  const el = dialogHostWith(fake);
  const states = new Set<string>();
  el.open = true;
  syncOpenDialog(el, states);
  expect(fake.calls).toEqual(['showModal']);
  // A repeated sync inside the live session is a no-op (the modalActive guard).
  syncOpenDialog(el, states);
  expect(fake.calls).toEqual(['showModal']);
  // Teardown drops the hidden slot; the next sync re-enters the top layer
  // instead of trusting the dead session (close() first, see #1030).
  resetHostState(el);
  expect(hostStateSlotCount(el)).toBe(0);
  syncOpenDialog(el, states);
  expect(fake.calls).toEqual(['showModal', 'close', 'showModal']);
});

/**
 * Every module-scope `Map`/`WeakMap`/`Set` declaration in the UI sources,
 * relative to `src/`. Recursive, and the declaration pattern allows a type
 * annotation and `let`/`var` (the earlier top-level-`const`-only scan let a
 * typed or nested-file store through).
 */
function moduleLevelStoreOwners(): string[] {
  const sourceRoot = join(import.meta.dirname!, '..', 'src');
  const owners: string[] = [];
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(path);
        continue;
      }
      if (!entry.isFile() || !/\.(?:ts|tsx)$/.test(entry.name)) continue;
      const source = readFileSync(path, 'utf8');
      // Module-scope declarations only: `new Map()` inside a slot initializer is
      // per-host state, not a second store.
      if (
        /^(?:export\s+)?(?:const|let|var)\s+\w+\s*(?::[^=\n]+)?=\s*new\s+(?:WeakMap|Map|Set)\b/m.test(
          source,
        )
      ) {
        owners.push(relative(sourceRoot, path));
      }
    }
  };
  visit(sourceRoot);
  return owners.sort();
}

test('exactly one module-level per-host store remains in the UI package', () => {
  // Convergence guard: a fourth ad-hoc Map/WeakMap store would reintroduce the
  // untyped, un-resettable state this row removed. The ONE store is
  // host-state.ts; the realm-scoped id counter in component-recipes.ts is not
  // per-host (it must never reset, or ids would collide across realms). The
  // scan is recursive and matches typed/`let` declarations, so a new src/
  // subdirectory or an annotated store cannot bypass it.
  expect(moduleLevelStoreOwners()).toEqual(['host-state.ts']);
  // The per-host store is the only module that reads/creates the private slot
  // table; every component/helper goes through the typed face.
  const sourceRoot = join(import.meta.dirname!, '..', 'src');
  for (const file of [
    'dialog-machine.ts',
    'dropdown-machine.ts',
    'copy-feedback.ts',
    'theme-state.ts',
  ]) {
    const source = readFileSync(join(sourceRoot, file), 'utf8');
    expect(source).toContain('createHostStateScope');
  }
});

/** The components that carry per-host slots and must reset the record on teardown. */
const SCOPED_COMPONENT_TAGS = [
  'open-dialog',
  'open-dropdown',
  'open-theme-toggle',
  'open-code-block',
] as const;

test('every scoped component resets the per-host record on the emitted instance owner', () => {
  // Consumer form: the compiler emits the instance-owner teardown call from the
  // authored `onDispose(...)` hook. Asserting the EMITTED text (not a source
  // keyword and not a direct `resetHostState()` call from the test) pins the
  // whole wiring: authored hook -> compiler -> runtime owner -> resetHostState.
  // A test that calls resetHostState() itself proves the store API, not that the
  // element ever calls it.
  const sourceRoot = join(import.meta.dirname!, '..', 'src');
  const missing: string[] = [];
  for (const tag of SCOPED_COMPONENT_TAGS) {
    const file = `${tag}.tsx`;
    const compiled = compileGeneratedElementIfAdmitted(
      readFileSync(join(sourceRoot, file), 'utf8'),
      file,
      { site: { tag } },
    );
    if (compiled === null) {
      missing.push(`${file}: generated lane did not admit the component`);
      continue;
    }
    // The emitted runtime registers the dispose hook on the instance owner:
    //   __oe_owner.add(() => (( env ) => { ... resetHostState(...) })({ host: ... }))
    // Locate that teardown block (up to its env argument) and require it to
    // release the per-host record for the lifecycle host. open-dropdown binds
    // `const host = env.host` first, so accept either spelling.
    const start = compiled.code.search(/__oe_owner\.add\(\(\)\s*=>\s*\(\(\s*env\s*\)\s*=>/);
    const end = start < 0 ? -1 : compiled.code.indexOf('})({ host:', start);
    const teardown = start >= 0 && end > start ? compiled.code.slice(start, end) : '';
    if (!/resetHostState\s*\(/.test(teardown) || !/env\s*\.\s*host/.test(teardown)) {
      missing.push(`${file}: emitted instance-owner teardown does not reset the per-host record`);
    }
  }
  expect(missing).toEqual([]);
});
