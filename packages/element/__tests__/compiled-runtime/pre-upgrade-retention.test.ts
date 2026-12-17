/**
 * pre-upgrade-retention.test.ts — the facade capture registry's per-root
 * ownership model (the M1 data model).
 *
 * Records pend in one bounded shared pool until their claim root adopts them
 * into its own WeakMap-keyed bucket; replay and release then touch only that
 * bucket, and release empties it deterministically. These are STRUCTURAL
 * assertions: JS cannot observe GC, so the WeakMap keying itself is the
 * memory guarantee and the tests pin observable state (bucket counts, replay
 * behavior) — never collection behavior. Covered behavior:
 *   - a pending record sits in the pool: no bucket exists before adoption
 *   - release empties the root's bucket deterministically (and idempotently)
 *   - replay after release is a no-op, even for never-consumed records
 *   - an adopted record stays retained until its own root releases it
 *   - a root's release never touches another pending root's share
 */

import { expect, test } from 'vitest';
import {
  releasePreUpgradeCapturesFor as releaseAtActivation,
  replayPreUpgradeCaptures as replayAtActivation,
} from '../../src/internal/compiled/runtime/pre-upgrade-replay-hook.ts';
import { type FacadeDom, FacadeElement, installFacadeDom } from './facade-dom.ts';
import { cleanup, click, pendingHost } from './pre-upgrade-helpers.ts';

// The facade captures its HTMLElement base at module evaluation time.
const dom: FacadeDom = installFacadeDom();

const {
  ensurePreHydrationClickCapture,
  preUpgradeRetainedRecordCount,
  releasePreUpgradeCapturesFor,
  replayPreUpgradeCaptures,
} = await import('../../src/internal/compiled/runtime/pre-upgrade-capture.ts');

function asNode(host: FacadeElement): Node {
  return host as unknown as Node;
}

test('retention: release empties the root bucket and replay is a no-op', () => {
  ensurePreHydrationClickCapture(undefined, ['oe-retention-claimed']);
  const { host, button } = pendingHost(dom, 'oe-retention-claimed');
  button.dispatchEvent(click());
  expect(
    preUpgradeRetainedRecordCount(asNode(host)),
    'a pending record sits in the shared pool; the root has no bucket yet',
  ).toEqual(0);

  const fired: string[] = [];
  button.addEventListener('click', () => fired.push('button'));
  replayPreUpgradeCaptures(asNode(host));
  expect(fired, 'the pending click replays into its claim root').toEqual(['button']);

  releasePreUpgradeCapturesFor(asNode(host));
  expect(
    preUpgradeRetainedRecordCount(asNode(host)),
    'release empties the root bucket deterministically',
  ).toEqual(0);
  releasePreUpgradeCapturesFor(asNode(host));
  expect(preUpgradeRetainedRecordCount(asNode(host)), 'release is idempotent').toEqual(0);

  replayPreUpgradeCaptures(asNode(host));
  expect(fired, 'replay after release never re-fires').toEqual(['button']);
  expect(preUpgradeRetainedRecordCount(asNode(host))).toEqual(0);

  cleanup(host);
});

test('retention: reentrant replay and reconnect keep the adopted order without double replay', () => {
  ensurePreHydrationClickCapture(undefined, ['oe-retention-reentrant']);
  const { host, button } = pendingHost(dom, 'oe-retention-reentrant');
  const second = new FacadeElement('button', dom.document);
  host.appendChild(second);
  button.dispatchEvent(click());
  second.dispatchEvent(click());

  const fired: string[] = [];
  button.addEventListener('click', () => {
    fired.push('first');
    replayPreUpgradeCaptures(asNode(host));
  });
  second.addEventListener('click', () => fired.push('second'));
  try {
    replayAtActivation(asNode(host));
    releaseAtActivation(asNode(host));
    replayPreUpgradeCaptures(asNode(host));
    expect(fired).toEqual(['first', 'second']);
    expect(preUpgradeRetainedRecordCount(asNode(host))).toBe(0);
  } finally {
    cleanup(host);
  }
});

test('retention: a failed activation drops its record and leaves room for a pending sibling', () => {
  ensurePreHydrationClickCapture(undefined, [
    'oe-retention-cancelled',
    'oe-retention-after-failure',
  ]);
  const { host, button } = pendingHost(dom, 'oe-retention-cancelled');
  button.dispatchEvent(click());

  // A failed connect releases the root's records without replay.
  releaseAtActivation(asNode(host));
  expect(
    preUpgradeRetainedRecordCount(asNode(host)),
    'the root bucket is empty after an unreplayed release',
  ).toEqual(0);

  const fired: string[] = [];
  button.addEventListener('click', () => fired.push('button'));
  replayPreUpgradeCaptures(asNode(host));
  expect(fired, 'the unconsumed record is gone: replay is a no-op').toEqual([]);
  expect(preUpgradeRetainedRecordCount(asNode(host))).toEqual(0);

  const pending = pendingHost(dom, 'oe-retention-after-failure');
  for (let index = 0; index < 64; index++) {
    const target = new FacadeElement('button', dom.document);
    host.appendChild(target);
    target.dispatchEvent(click());
  }
  pending.button.dispatchEvent(click());
  pending.button.addEventListener('click', () => fired.push('pending'));
  replayAtActivation(asNode(pending.host));
  releaseAtActivation(asNode(pending.host));
  expect(fired).toEqual(['pending']);
  cleanup(host, pending.host);
});

test('retention: a root release never touches another pending root share', () => {
  ensurePreHydrationClickCapture(undefined, ['oe-retention-a', 'oe-retention-b']);
  const a = pendingHost(dom, 'oe-retention-a');
  const b = pendingHost(dom, 'oe-retention-b');
  a.button.dispatchEvent(click());
  b.button.dispatchEvent(click());

  releasePreUpgradeCapturesFor(asNode(a.host));
  expect(
    preUpgradeRetainedRecordCount(asNode(a.host)),
    'the released root retains nothing',
  ).toEqual(0);

  const fired: string[] = [];
  b.button.addEventListener('click', () => fired.push('b'));
  replayPreUpgradeCaptures(asNode(b.host));
  expect(fired, 'the sibling root still replays its own share').toEqual(['b']);
  expect(
    preUpgradeRetainedRecordCount(asNode(b.host)),
    'the adopted record is retained until its own root releases it',
  ).toEqual(1);
  releasePreUpgradeCapturesFor(asNode(b.host));
  expect(preUpgradeRetainedRecordCount(asNode(b.host))).toEqual(0);

  cleanup(a.host, b.host);
});

// ---- the generated shell's neutral replay hook (2026-11-21) ----------------

test('the shell hook is published by the capture install and chains the ONE registry', async () => {
  const hook = await import('../../src/internal/compiled/runtime/pre-upgrade-replay-hook.ts');
  // Before any capture install in THIS realm the hook is a no-op: a generated
  // page whose entry never installs the capture has nothing to replay, and the
  // shell's call must not throw.
  expect(() =>
    hook.replayPreUpgradeCaptures(asNode(pendingHost(dom, 'oe-hook-none').host)),
  ).not.toThrow();

  ensurePreHydrationClickCapture(undefined, ['oe-hook-claimed']);
  expect(hook.preUpgradeReplayHookInstalled()).toBe(true);

  // The hook's implementation IS the registry's pair: a record captured before a
  // root's first activation is adopted out of the shared pool by the hook's call
  // (the bucket count is the structural fact), and the hook's release empties it.
  const { host, button } = pendingHost(dom, 'oe-hook-claimed');
  button.dispatchEvent(click());
  expect(
    preUpgradeRetainedRecordCount(asNode(host)),
    'the record sits in the shared pool before any adoption',
  ).toBe(0);
  hook.replayPreUpgradeCaptures(asNode(host));
  expect(
    preUpgradeRetainedRecordCount(asNode(host)),
    "the hook adopted this root's share into its own bucket",
  ).toBe(1);
  hook.releasePreUpgradeCapturesFor(asNode(host));
  expect(preUpgradeRetainedRecordCount(asNode(host)), 'the hook released it').toBe(0);
});

test('retention: outer shadow claim leaves a nested declared island pending', () => {
  ensurePreHydrationClickCapture(undefined, ['oe-adopt-outer', 'oe-adopt-inner']);
  const outer = pendingHost(dom, 'oe-adopt-outer');
  const inner = pendingHost(dom, 'oe-adopt-inner');
  const shadow = outer.host.attachShadow({ mode: 'open' });
  shadow.appendChild(outer.button);
  shadow.appendChild(inner.host);
  outer.button.dispatchEvent(click());
  inner.button.dispatchEvent(click());

  const fired: string[] = [];
  outer.button.addEventListener('click', () => fired.push('outer'));
  inner.button.addEventListener('click', () => fired.push('inner'));
  try {
    replayAtActivation(asNode(outer.host));
    releaseAtActivation(asNode(outer.host));
    expect(fired).toEqual(['outer']);

    replayAtActivation(asNode(inner.host));
    releaseAtActivation(asNode(inner.host));
    expect(fired).toEqual(['outer', 'inner']);
  } finally {
    cleanup(outer.host, inner.host);
  }
});

// ---- the single-slot replay hook contract --------------------------------
test('the replay hook slot replaces its pair, last-install-wins, and settles before delegating', async () => {
  const hook = await import('../../src/internal/compiled/runtime/pre-upgrade-replay-hook.ts');
  const a = pendingHost(dom, 'oe-hook-slot');
  const b = pendingHost(dom, 'oe-hook-slot-other');
  const host = asNode(a.host);
  const other = asNode(b.host);
  const calls: string[] = [];
  try {
    hook.installPreUpgradeReplayHook({
      replay: (root) => calls.push(`first:replay:settled=${hook.isPreUpgradeIslandSettled(root)}`),
      release: (root) =>
        calls.push(`first:release:settled=${hook.isPreUpgradeIslandSettled(root)}`),
    });
    hook.replayPreUpgradeCaptures(host);
    hook.releasePreUpgradeCapturesFor(host);
    expect(calls).toEqual(['first:replay:settled=true', 'first:release:settled=true']);

    // One slot: a later capture install REPLACES the live pair instead of
    // stacking a second implementation, and the replacement sees the host as
    // settled because the decision is recorded before delegation.
    hook.installPreUpgradeReplayHook({
      replay: (root) => calls.push(`second:replay:settled=${hook.isPreUpgradeIslandSettled(root)}`),
      release: (root) =>
        calls.push(`second:release:settled=${hook.isPreUpgradeIslandSettled(root)}`),
    });
    hook.replayPreUpgradeCaptures(host);
    hook.releasePreUpgradeCapturesFor(host);
    expect(calls).toEqual([
      'first:replay:settled=true',
      'first:release:settled=true',
      'second:replay:settled=true',
      'second:release:settled=true',
    ]);

    // Clearing the slot is the capture-uninstalled state: replay/release stop
    // delegating, but the activation decision is still recorded so a later
    // install filters this host's live traffic instead of capturing it.
    hook.installPreUpgradeReplayHook(null);
    expect(hook.preUpgradeReplayHookInstalled()).toBe(false);
    hook.replayPreUpgradeCaptures(other);
    hook.releasePreUpgradeCapturesFor(host);
    expect(calls).toHaveLength(4);
    expect(hook.isPreUpgradeIslandSettled(other), 'a null slot still settles').toBe(true);
  } finally {
    // Re-publish the capture's real pair for any later test in this file: the
    // per-target install is idempotent, so use a target the ledger has not seen.
    ensurePreHydrationClickCapture(
      new FacadeElement('oe-hook-slot-restore', dom.document) as unknown as EventTarget,
      ['oe-hook-slot-restore'],
    );
    cleanup(a.host, b.host);
  }
  expect(hook.preUpgradeReplayHookInstalled(), 'the capture install re-publishes').toBe(true);
});
