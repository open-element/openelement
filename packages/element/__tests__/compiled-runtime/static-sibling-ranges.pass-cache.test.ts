/**
 * S1-06 — a static-sibling directory is validated ONCE per open, not once per
 * claim.
 *
 * `openStaticSiblingDirectory` already parsed the whole marker skeleton and
 * discarded the result; every `claimStaticSiblingRange` then re-parsed all of
 * it (O(N) DOM reads per claim) before comparing its own interior. This guard
 * pins the pass-level memo: after the open, a claim must not read the OTHER
 * ranges' marker comments, while still validating its own pair and interior.
 * The O(N^2) unconsumed-suffix existence check is pinned by the reopen case:
 * the refusal must name the first missing ordinal.
 *
 * Claim-time LIVE re-validation is the other half of S1-06. Moving the skeleton
 * validation to the open must not silently move the trust boundary with it:
 * the open-time `ParsedRange` is an observation, so every claim still re-reads
 * its OWN range (marker texts, pair parent, live sibling chain) with O(k) work.
 * The four tamper classes below — in-place marker text, detached interior
 * element, inserted foreign node, moved end marker — were all refused by the
 * former per-claim parse and must stay refused by the O(k) live re-validation.
 */
import { beforeEach, expect, test } from 'vitest';
import { RuntimeErrorCode } from '@openelement/protocol/errors';
import { LifetimeScope } from '../../src/internal/compiled/lifetime-scope.ts';
import { runtimeProbe } from '../../src/internal/compiled/runtime/observability.ts';
import {
  claimStaticSiblingRange,
  openStaticSiblingDirectory,
  type DeclaredStaticNode,
} from '../../src/internal/compiled/runtime/static-sibling-ranges.ts';
import {
  LogDocument,
  asNode,
  asParent,
  buildRange,
  capture,
  openPair,
  paragraph,
  type LogComment,
  type LogElement,
} from './static-sibling-ranges-testlib.ts';

beforeEach(() => {
  runtimeProbe.reset();
});

function directory(
  doc: LogDocument,
  parent: LogElement,
  texts: readonly string[],
): ReturnType<typeof openStaticSiblingDirectory> {
  const declaration: DeclaredStaticNode[][] = texts.map((text) => paragraph(text));
  return openStaticSiblingDirectory(asParent(parent), declaration, 'fixtures/PassCache.tsx');
}

test('a claim does not re-read the other ranges markers after the open', () => {
  const doc = new LogDocument();
  const parent = doc.element('div');
  const ranges = ['a', 'b', 'c'].map((text, ordinal) => buildRange(doc, parent, ordinal, text));
  const opened = directory(doc, parent, ['a', 'b', 'c']);

  // The open's own parse is allowed to read every marker; the CLAIM must not.
  // Trap the other ranges' marker comments so a re-parse throws instead of
  // silently succeeding.
  const trap = (node: LogComment, label: string): (() => void) => {
    const prototype = Object.getPrototypeOf(node) as object;
    const original = Object.getOwnPropertyDescriptor(prototype, 'nodeValue');
    Object.defineProperty(node, 'nodeValue', {
      configurable: true,
      get() {
        throw new Error(`claim re-read ${label}`);
      },
    });
    return () => {
      if (original) Object.defineProperty(node, 'nodeValue', original);
      else delete (node as unknown as Record<string, unknown>).nodeValue;
    };
  };
  const restores = [
    trap(ranges[1].start, 'range-1 start'),
    trap(ranges[1].end, 'range-1 end'),
    trap(ranges[2].start, 'range-2 start'),
    trap(ranges[2].end, 'range-2 end'),
  ];
  const mark = doc.log.events.length;
  try {
    const claimed = claimStaticSiblingRange(opened, 0, new LifetimeScope(), () => undefined);
    expect(claimed.start).toBe(ranges[0].start);
    expect(claimed.owner.disposed).toBe(false);
    expect(runtimeProbe.snapshot().owners).toBe(1);
    // Claim-time DOM reads are the claimed range's own re-validation: its two
    // markers plus its interior text node. A per-claim directory parse would
    // read 6+ marker nodeValues (the traps above prove it does not).
    const reads = doc.log.events.slice(mark).filter((event) => event === 'read:nodeValue').length;
    expect(reads, 'only the own pair and the claimed interior are read').toBeLessThanOrEqual(4);
    claimed.dispose(false);
  } finally {
    for (const restore of restores) restore();
  }
});

test('a marker pair removed after the open is refused instead of being activated', () => {
  const doc = new LogDocument();
  const parent = doc.element('div');
  const ranges = [0, 1].map((ordinal) => buildRange(doc, parent, ordinal, 'same'));
  const opened = directory(doc, parent, ['same', 'same']);
  parent.removeChild(ranges[0].start);
  const error = capture(() =>
    claimStaticSiblingRange(opened, 0, new LifetimeScope(), () => undefined),
  );
  expect(error.code).toBe(RuntimeErrorCode.STATIC_RANGE_MISMATCH);
  expect(error.message).toContain('boundary:');
  expect(runtimeProbe.snapshot().owners).toBe(0);
});

test('a reopened directory still refuses the first missing unconsumed ordinal', () => {
  const doc = new LogDocument();
  const parent = doc.element('div');
  const ranges = [0, 1, 2].map((ordinal) => buildRange(doc, parent, ordinal, 'same'));
  const opened = directory(doc, parent, ['same', 'same', 'same']);
  const host = new LifetimeScope();
  claimStaticSiblingRange(opened, 0, host, () => undefined);
  claimStaticSiblingRange(opened, 1, host, () => undefined);
  // Tamper with the last unconsumed pair, then re-open (identity.next === 2):
  // the gapless-suffix check must name ordinal 2, not scan ranges per ordinal.
  for (const node of [ranges[2].start, ranges[2].element, ranges[2].end]) {
    parent.removeChild(node);
  }
  const error = capture(() => directory(doc, parent, ['same', 'same', 'same']));
  expect(error.code).toBe(RuntimeErrorCode.STATIC_RANGE_MISMATCH);
  expect(error.message).toContain('unconsumed ordinal 2 is missing');
  host.dispose(false);
});

test('a fresh open re-validates a skeleton a previous claim pass already accepted', () => {
  const doc = new LogDocument();
  const parent = doc.element('div');
  const ranges = [0, 1].map((ordinal) => buildRange(doc, parent, ordinal, 'same'));
  const first = directory(doc, parent, ['same', 'same']);
  const claimed = claimStaticSiblingRange(first, 0, new LifetimeScope(), () => undefined);
  claimed.dispose(false);
  // A later open is a fresh validation boundary: a skeleton tampered after the
  // first pass is refused there, not silently accepted from a stale cache.
  parent.removeChild(ranges[1].end);
  const error = capture(() => directory(doc, parent, ['same', 'same']));
  expect(error.code).toBe(RuntimeErrorCode.STATIC_RANGE_MISMATCH);
});

test('a handle lookup claims through the same index without a per-claim parse', () => {
  const doc = new LogDocument();
  const parent = doc.element('div');
  const ranges = [0, 1, 2].map((ordinal) => buildRange(doc, parent, ordinal, 'same'));
  const opened = directory(doc, parent, ['same', 'same', 'same']);
  claimStaticSiblingRange(opened, 0, new LifetimeScope(), () => undefined);
  const second = claimStaticSiblingRange(
    opened,
    { start: asNode(ranges[1].start) },
    new LifetimeScope(),
    () => undefined,
  );
  expect(second.ordinal).toBe(1);
  expect(second.start).toBe(ranges[1].start);
});

/**
 * The claim-time half of S1-06. The open's index is an open-time observation,
 * so a claim must still re-validate its range against the live DOM. Each case
 * tampers the claimed range after the open, then asserts the claim is refused
 * with a coded STATIC_RANGE_MISMATCH, no owner was created, and activation
 * never ran. History: the pristine per-claim-parse sources refused all four
 * (with the old error dialect), and an intermediate pass that moved the
 * skeleton validation to the open accepted all four — that regression is what
 * these cases pin.
 */
function expectClaimRefusedAfterTamper(
  tamper: (fixture: ReturnType<typeof openPair>) => void,
  detail: string,
): void {
  const fixture = openPair();
  tamper(fixture);
  let activated = false;
  const error = capture(() =>
    claimStaticSiblingRange(fixture.directory, 0, new LifetimeScope(), () => {
      activated = true;
    }),
  );
  expect(error.code).toBe(RuntimeErrorCode.STATIC_RANGE_MISMATCH);
  expect(error.message).toContain(detail);
  expect(activated).toBe(false);
  expect(runtimeProbe.snapshot().owners).toBe(0);
}

test('a claim refuses a start marker whose comment text was edited in place', () => {
  expectClaimRefusedAfterTamper((fixture) => {
    (fixture.ranges[0].start as LogComment).nodeValue = 'oe:r:7';
  }, 'start marker changed after the open');
});

test('a claim refuses an interior element detached after the open', () => {
  expectClaimRefusedAfterTamper((fixture) => {
    fixture.parent.removeChild(fixture.ranges[0].element);
  }, 'static-seed:');
});

test('a claim refuses a foreign node inserted inside its live range', () => {
  expectClaimRefusedAfterTamper((fixture) => {
    const { parent, doc, ranges } = fixture;
    const { start, element, end } = ranges[0];
    // Rebuild the same range with one foreign text node between the start
    // marker and the declared interior element: the sibling chain no longer
    // equals the open-time interior list.
    parent.removeChild(start);
    parent.removeChild(element);
    parent.removeChild(end);
    parent.appendChild(start);
    parent.appendChild(doc.text('foreign'));
    parent.appendChild(element);
    parent.appendChild(end);
  }, 'static-seed:');
});

test('a claim refuses an end marker reordered away from its interior', () => {
  expectClaimRefusedAfterTamper((fixture) => {
    // Move range 0's end marker to the directory end: both markers are still
    // children of the parent, but the live chain no longer closes the range.
    const { parent, ranges } = fixture;
    parent.removeChild(ranges[0].end);
    parent.appendChild(ranges[0].end);
  }, 'static-seed:');
});
