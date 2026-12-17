/**
 * M07b static-sibling ranges — lifecycle and dispose (D/E/F).
 *
 * D–F plus repeated opens: retry/commit ownership, dispose modes, and cross-reentry pair identity.
 *
 * Split from `static-sibling-ranges.test.ts` (1598 lines) by the Alpha18 size
 * pass; the test bodies are verbatim (M07b contract fixtures for a declared
 * directory of static sibling ranges — DOM API fixtures, not SSR output, not
 * a packed-consumer run, and not TSX-18/TSX-30). See
 * `static-sibling-ranges-testlib.ts` for the shared Node DOM shim.
 */
import { beforeEach, expect, test } from 'vitest';
import { OpenElementError, RuntimeErrorCode } from '@openelement/protocol/errors';
import { signal } from '../../src/internal/signal/preact-engine.ts';
import { LifetimeScope } from '../../src/internal/compiled/lifetime-scope.ts';
import { bindSignalWrites } from '../../src/internal/compiled/runtime/bindings.ts';
import { runtimeProbe } from '../../src/internal/compiled/runtime/observability.ts';
import {
  claimStaticSiblingRange,
  openStaticSiblingDirectory,
} from '../../src/internal/compiled/runtime/static-sibling-ranges.ts';
import {
  LogComment,
  LogDocument,
  LogElement,
  asNode,
  asParent,
  buildRange,
  capture,
  openPair,
  paragraph,
} from './static-sibling-ranges-testlib.ts';

beforeEach(() => {
  runtimeProbe.reset();
});

test('D: a released failure can be retried by the caller, and a completed directory commit cannot', () => {
  const doc = new LogDocument();
  const parent = doc.element('div');
  buildRange(doc, parent, '01', 'same');
  expect(
    capture(() => openStaticSiblingDirectory(asParent(parent), [paragraph('same')])).code,
  ).toBe(RuntimeErrorCode.STATIC_RANGE_MISMATCH);
  (parent.childNodes[0] as LogComment).nodeValue = 'oe:r:0';
  (parent.childNodes[2] as LogComment).nodeValue = 'oe:/r:0';
  const directory = openStaticSiblingDirectory(
    asParent(parent),
    [paragraph('same')],
    'fixtures/Retry.tsx',
  );
  const host = new LifetimeScope();
  const claimed = claimStaticSiblingRange(directory, 0, host, () => undefined);
  expect(claimed.ordinal).toBe(0);
  expect(
    capture(() => claimStaticSiblingRange(directory, 0, host, () => undefined)).message,
  ).toContain('consumed:');

  const pairedDoc = new LogDocument();
  const pairedParent = pairedDoc.element('div');
  const keptRange = buildRange(pairedDoc, pairedParent, 0, 'keep');
  const brokenRange = buildRange(pairedDoc, pairedParent, 1, 'wrong');
  const paired = openStaticSiblingDirectory(
    asParent(pairedParent),
    [paragraph('keep'), paragraph('right')],
    'fixtures/RetrySeed.tsx',
  );
  const first = claimStaticSiblingRange(paired, 0, new LifetimeScope(), () => undefined);
  const seed = capture(() =>
    claimStaticSiblingRange(paired, 1, new LifetimeScope(), () => undefined),
  );
  expect(seed.message).toContain('static-seed');
  expect(first.owner.disposed).toBe(true);
  expect(keptRange.element.parentNode).toBe(pairedParent);
  expect(brokenRange.element.parentNode).toBe(pairedParent);
  brokenRange.text.nodeValue = 'right';
  const restarted = claimStaticSiblingRange(paired, 0, new LifetimeScope(), () => undefined);
  const fixed = claimStaticSiblingRange(paired, 1, new LifetimeScope(), () => undefined);
  expect(restarted.owner.disposed).toBe(false);
  expect(restarted.owner).not.toBe(first.owner);
  expect(fixed.interior[0]).toBe(brokenRange.element);
  expect(first.owner.disposed).toBe(true);

  const contender = openPair();
  const owned = claimStaticSiblingRange(
    contender.directory,
    0,
    new LifetimeScope(),
    () => undefined,
  );
  expect(() =>
    claimStaticSiblingRange(contender.directory, 1, new LifetimeScope(), () => {
      throw new Error('activation failed');
    }),
  ).toThrow(/activation failed/);
  expect(owned.owner.disposed).toBe(true);
  expect(contender.ranges[0].element.parentNode).toBe(contender.parent);
  const retried = claimStaticSiblingRange(
    contender.directory,
    0,
    new LifetimeScope(),
    () => undefined,
  );
  const retriedNext = claimStaticSiblingRange(
    contender.directory,
    1,
    new LifetimeScope(),
    () => undefined,
  );
  expect(retried.owner).not.toBe(owned.owner);
  expect(retriedNext.start).toBe(contender.ranges[1].start);
  expect(owned.owner.disposed).toBe(true);
});

test('E: activation and DOM getters reenter under the reservation; there is no separate dynamic-host suite', () => {
  const { directory, ranges } = openPair();
  const host = new LifetimeScope();
  let busy: OpenElementError | undefined;
  const claimed = claimStaticSiblingRange(directory, 0, host, () => {
    try {
      claimStaticSiblingRange(directory, 0, host, () => undefined);
    } catch (error) {
      if (error instanceof OpenElementError) busy = error;
      else throw error;
    }
  });
  expect(busy?.message).toContain('busy:');
  expect(claimed.owner.disposed).toBe(false);
  expect(
    capture(() => claimStaticSiblingRange(directory, 0, host, () => undefined)).message,
  ).toContain('consumed:');
  const next = claimStaticSiblingRange(
    directory,
    { start: asNode(ranges[1].start) },
    host,
    () => undefined,
  );
  expect(next.ordinal).toBe(1);

  const again = openPair();
  const text = again.ranges[0].text;
  const original = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(text), 'nodeValue');
  let tripped = false;
  Object.defineProperty(text, 'nodeValue', {
    configurable: true,
    get() {
      if (!tripped) {
        tripped = true;
        claimStaticSiblingRange(again.directory, 0, new LifetimeScope(), () => undefined);
      }
      return 'same';
    },
  });
  const reentered = capture(() =>
    claimStaticSiblingRange(again.directory, 0, new LifetimeScope(), () => undefined),
  );
  expect(reentered.message).toContain('busy:');
  if (original) Object.defineProperty(text, 'nodeValue', original);
  const recovered = claimStaticSiblingRange(
    again.directory,
    0,
    new LifetimeScope(),
    () => undefined,
  );
  expect(recovered.start).toBe(again.ranges[0].start);
});

test('F: dispose modes stay first-wins, and an activation write is not rolled back', () => {
  const host = new LifetimeScope();
  const { parent, ranges, directory } = openPair();
  const suspended = claimStaticSiblingRange(directory, 0, host, () => undefined);
  const live = claimStaticSiblingRange(directory, 1, host, () => undefined);
  suspended.dispose(false);
  expect(ranges[0].element.parentNode).toBe(parent);
  suspended.dispose(true);
  expect(ranges[0].element.parentNode).toBe(parent);
  expect(ranges[0].start.parentNode).toBe(parent);
  // The retained-DOM dispose released ordinal 0 but NOT the live owner's
  // ordinal 1: re-claiming 0 succeeds in order, a second 0 is still consumed.
  const reclaimed = claimStaticSiblingRange(directory, 0, host, () => undefined);
  expect(reclaimed.start).toBe(ranges[0].start);
  expect(reclaimed.owner).not.toBe(suspended.owner);
  expect(
    capture(() => claimStaticSiblingRange(directory, 0, host, () => undefined)).message,
  ).toContain('consumed:');
  // Release the re-claim plainly so the host's later detach cannot remove it.
  reclaimed.dispose(false);
  expect(ranges[0].element.parentNode).toBe(parent);

  host.dispose(true);
  expect(ranges[0].element.parentNode).toBe(parent);
  expect(ranges[1].element.parentNode).toBeNull();
  expect(ranges[1].end.parentNode).toBeNull();
  expect(live.owner.disposed).toBe(true);

  const direct = openPair();
  const removed = claimStaticSiblingRange(
    direct.directory,
    0,
    new LifetimeScope(),
    () => undefined,
  );
  removed.dispose(true);
  expect(direct.ranges[0].start.parentNode).toBeNull();
  expect(direct.ranges[0].element.parentNode).toBeNull();
  expect(direct.ranges[0].end.parentNode).toBeNull();
  expect(direct.ranges[1].element.parentNode).toBe(direct.parent);
  expect(
    capture(() =>
      claimStaticSiblingRange(direct.directory, 0, new LifetimeScope(), () => undefined),
    ).message,
  ).toContain('consumed:');

  const count = signal(4);
  const activation = openPair(new LogDocument(), ['server', 'other']);
  const seen: number[] = [];
  const mark = activation.doc.log.events.length;
  expect(() =>
    claimStaticSiblingRange(activation.directory, 0, new LifetimeScope(), (scope, interior) => {
      const element = interior[0] as unknown as LogElement;
      element.setAttribute('data-n', String(count.value));
      bindSignalWrites(scope, count, 'count', (value) => {
        seen.push(Number(value));
        element.setAttribute('data-n', String(value));
      });
      throw new Error('after write');
    }),
  ).toThrow(/after write/);
  expect(activation.ranges[0].element.attributes.entries).toEqual([{ name: 'data-n', value: '4' }]);
  expect(activation.doc.log.writesSince(mark)).toContain('write:attribute');
  expect(activation.ranges[0].element.parentNode).toBe(activation.parent);
  const probe = runtimeProbe.snapshot();
  expect(probe.subscriptions).toBe(1);
  expect(probe.unsubscribed).toBe(1);
  count.value = 9;
  expect(seen).toEqual([]);
  expect(activation.ranges[0].element.attributes.entries[0]?.value).toBe('4');
  expect(
    capture(() =>
      claimStaticSiblingRange(activation.directory, 1, new LifetimeScope(), () => undefined),
    ).message,
  ).toContain('order:');
  activation.ranges[0].element.attributes.entries.length = 0;
  const afterFailure = claimStaticSiblingRange(
    activation.directory,
    0,
    new LifetimeScope(),
    () => undefined,
  );
  expect(afterFailure.start).toBe(activation.ranges[0].start);
});

test('repeated opens share one pair identity across reentry, dispose, and retry', () => {
  const doc = new LogDocument();
  const parent = doc.element('div');
  const range0 = buildRange(doc, parent, 0, 'same');
  const range1 = buildRange(doc, parent, 1, 'same');
  const declaration = [paragraph('same'), paragraph('same')];
  const first = openStaticSiblingDirectory(asParent(parent), declaration, 'fixtures/Pair.tsx');
  const second = openStaticSiblingDirectory(asParent(parent), declaration, 'fixtures/Pair.tsx');
  expect(first).not.toBe(second);

  const contenderHost = new LifetimeScope();
  let contender: OpenElementError | undefined;
  const claimed = claimStaticSiblingRange(first, 0, new LifetimeScope(), () => {
    const owners = runtimeProbe.snapshot().owners;
    try {
      claimStaticSiblingRange(
        second,
        { start: asNode(range0.start) },
        contenderHost,
        () => undefined,
      );
    } catch (error) {
      if (error instanceof OpenElementError) contender = error;
      else throw error;
    }
    expect(runtimeProbe.snapshot().owners).toBe(owners);
    expect(contenderHost.disposed).toBe(false);
  });
  expect(contender?.code).toBe(RuntimeErrorCode.STATIC_RANGE_MISMATCH);
  expect(contender?.message).toContain('busy:');
  expect(claimed.start).toBe(range0.start);
  expect(claimed.end).toBe(range0.end);
  expect(claimed.owner.disposed).toBe(false);
  expect(runtimeProbe.snapshot().owners).toBe(1);
  expect(range0.element.parentNode).toBe(parent);

  const overlap = runtimeProbe.snapshot();
  const mark = doc.log.events.length;
  const duplicate = capture(() =>
    claimStaticSiblingRange(second, 0, new LifetimeScope(), () => undefined),
  );
  expect(duplicate.message).toContain('consumed:');
  expect(doc.log.writesSince(mark)).toEqual([]);
  expect(runtimeProbe.snapshot().owners).toBe(overlap.owners);
  expect(runtimeProbe.snapshot().regions).toBe(overlap.regions);
  expect(claimed.owner.disposed).toBe(false);
  expect(range0.element.parentNode).toBe(parent);

  claimed.dispose(true);
  expect(range0.start.parentNode).toBeNull();
  expect(range0.element.parentNode).toBeNull();
  expect(range0.end.parentNode).toBeNull();
  expect(range1.element.parentNode).toBe(parent);
  expect(claimed.owner.disposed).toBe(true);

  const reopened = openStaticSiblingDirectory(asParent(parent), declaration, 'fixtures/Pair.tsx');
  expect(
    capture(() => claimStaticSiblingRange(reopened, 0, new LifetimeScope(), () => undefined))
      .message,
  ).toContain('consumed:');
  expect(
    capture(() =>
      claimStaticSiblingRange(
        reopened,
        { start: asNode(range0.start) },
        new LifetimeScope(),
        () => undefined,
      ),
    ).message,
  ).toContain('consumed:');
  expect(
    capture(() =>
      claimStaticSiblingRange(
        second,
        { start: asNode(range0.end) },
        new LifetimeScope(),
        () => undefined,
      ),
    ).message,
  ).toContain('consumed:');
  expect(range1.element.parentNode).toBe(parent);
  const rest = claimStaticSiblingRange(second, 1, new LifetimeScope(), () => undefined);
  expect(rest.start).toBe(range1.start);
  expect(rest.owner.disposed).toBe(false);
  expect(rest.owner).not.toBe(claimed.owner);

  const retryDoc = new LogDocument();
  const retryParent = retryDoc.element('div');
  const retryRange = buildRange(retryDoc, retryParent, 0, 'same');
  const retryDeclaration = [paragraph('same')];
  const retryFirst = openStaticSiblingDirectory(asParent(retryParent), retryDeclaration);
  const retrySecond = openStaticSiblingDirectory(asParent(retryParent), retryDeclaration);
  expect(() =>
    claimStaticSiblingRange(retryFirst, 0, new LifetimeScope(), () => {
      claimStaticSiblingRange(retrySecond, 0, new LifetimeScope(), () => undefined);
    }),
  ).toThrow(/busy:/);
  expect(retryRange.element.parentNode).toBe(retryParent);
  expect(retryRange.start.parentNode).toBe(retryParent);
  const retried = claimStaticSiblingRange(retrySecond, 0, new LifetimeScope(), () => undefined);
  expect(retried.start).toBe(retryRange.start);
  expect(retried.owner.disposed).toBe(false);

  const duringDoc = new LogDocument();
  const duringParent = duringDoc.element('div');
  const duringRange = buildRange(duringDoc, duringParent, 0, 'same');
  const duringDeclaration = [paragraph('same')];
  const duringDirectory = openStaticSiblingDirectory(asParent(duringParent), duringDeclaration);
  let reopenedDuringClaim: OpenElementError | undefined;
  const held = claimStaticSiblingRange(duringDirectory, 0, new LifetimeScope(), () => {
    try {
      openStaticSiblingDirectory(asParent(duringParent), duringDeclaration);
    } catch (error) {
      if (error instanceof OpenElementError) reopenedDuringClaim = error;
      else throw error;
    }
  });
  expect(reopenedDuringClaim?.message).toContain('busy:');
  expect(held.owner.disposed).toBe(false);
  expect(held.start).toBe(duringRange.start);

  const left = openPair();
  const right = openPair();
  const leftClaim = claimStaticSiblingRange(
    left.directory,
    0,
    new LifetimeScope(),
    () => undefined,
  );
  const rightClaim = claimStaticSiblingRange(
    right.directory,
    0,
    new LifetimeScope(),
    () => undefined,
  );
  expect(leftClaim.start).not.toBe(rightClaim.start);
  leftClaim.dispose(true);
  expect(left.ranges[0].element.parentNode).toBeNull();
  expect(rightClaim.owner.disposed).toBe(false);
  expect(right.ranges[0].element.parentNode).toBe(right.parent);
  expect(
    capture(() => claimStaticSiblingRange(left.directory, 0, new LifetimeScope(), () => undefined))
      .message,
  ).toContain('consumed:');
  const rightNext = claimStaticSiblingRange(
    openStaticSiblingDirectory(asParent(right.parent), [paragraph('same'), paragraph('same')]),
    1,
    new LifetimeScope(),
    () => undefined,
  );
  expect(rightNext.start).toBe(right.ranges[1].start);
  expect(rightClaim.owner.disposed).toBe(false);
});
