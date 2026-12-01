/**
 * M07b static-sibling ranges — claim contract (A/B/C).
 *
 * A–C: identical-range claim, marker/static mismatch refusal, and non-canonical ordinal refusal.
 *
 * Split from `static-sibling-ranges.test.ts` (1598 lines) by the Alpha18 size
 * pass; the test bodies are verbatim (M07b contract fixtures for a declared
 * directory of static sibling ranges — DOM API fixtures, not SSR output, not
 * a packed-consumer run, and not TSX-18/TSX-30). See
 * `static-sibling-ranges-testlib.ts` for the shared Node DOM shim.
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

test('A: identical ranges keep preheld refs, two owners, and zero static subscriptions', () => {
  const { parent, ranges, directory } = openPair();
  const host = new LifetimeScope();
  const before = runtimeProbe.snapshot();
  const first = claimStaticSiblingRange(directory, 0, host, () => undefined);
  const second = claimStaticSiblingRange(
    directory,
    { start: asNode(ranges[1].start) },
    host,
    () => undefined,
  );
  const after = runtimeProbe.snapshot();

  expect(first.start).toBe(ranges[0].start);
  expect(first.end).toBe(ranges[0].end);
  expect(first.interior).toEqual([ranges[0].element]);
  expect(second.start).toBe(ranges[1].start);
  expect(second.interior[0]).toBe(ranges[1].element);
  expect(first.owner).not.toBe(second.owner);
  expect(after.owners - before.owners).toBe(2);
  expect(after.subscriptions - before.subscriptions).toBe(0);
  expect(after.unsubscribed - before.unsubscribed).toBe(0);

  first.dispose(true);
  expect(ranges[0].element.parentNode).toBeNull();
  expect(ranges[0].start.parentNode).toBeNull();
  expect(ranges[1].element.parentNode).toBe(parent);
  expect(second.owner.disposed).toBe(false);
  second.dispose(false);
  expect(ranges[1].element.parentNode).toBe(parent);
});

test('B: marker and static mismatches write nothing and keep borrowed nodes', () => {
  const cases: {
    name: string;
    build: (doc: LogDocument, parent: LogElement) => void;
    declaration: readonly (readonly DeclaredStaticNode[])[];
  }[] = [
    {
      name: 'missing end',
      declaration: [paragraph('same')],
      build(doc, parent) {
        parent.appendChild(doc.comment('oe:r:0'));
        parent.appendChild(doc.element('p'));
      },
    },
    {
      name: 'mismatched end',
      declaration: [paragraph('same')],
      build(doc, parent) {
        parent.appendChild(doc.comment('oe:r:0'));
        parent.appendChild(doc.element('p'));
        parent.appendChild(doc.comment('oe:/r:1'));
      },
    },
    {
      // A start marker is `oe:r:<n>`; `oe:/r:<n>` is the close spelling. An
      // end marker in the start slot used to be read as that range's start and
      // then matched against the next identical end marker, so the directory
      // opened on a malformed skeleton. The start slot must reject end=true.
      name: 'end marker where a start is required',
      declaration: [paragraph('same')],
      build(doc, parent) {
        parent.appendChild(doc.comment('oe:/r:0'));
        parent.appendChild(doc.comment('oe:/r:0'));
      },
    },
    {
      name: 'crossed markers',
      declaration: [paragraph('a'), paragraph('b')],
      build(doc, parent) {
        parent.appendChild(doc.comment('oe:r:0'));
        parent.appendChild(doc.comment('oe:r:1'));
        parent.appendChild(doc.comment('oe:/r:1'));
        parent.appendChild(doc.comment('oe:/r:0'));
      },
    },
    {
      name: 'nested marker',
      declaration: [paragraph('same')],
      build(doc, parent) {
        const element = doc.element('p');
        element.appendChild(doc.comment('oe:r:4'));
        parent.appendChild(doc.comment('oe:r:0'));
        parent.appendChild(element);
        parent.appendChild(doc.comment('oe:/r:0'));
      },
    },
    {
      name: 'outside node',
      declaration: [paragraph('same')],
      build(doc, parent) {
        parent.appendChild(doc.text('nope'));
        buildRange(doc, parent, 0, 'same');
      },
    },
    {
      name: 'out of bounds marker',
      declaration: [paragraph('same')],
      build(doc, parent) {
        buildRange(doc, parent, 2, 'same');
      },
    },
  ];

  for (const entry of cases) {
    const doc = new LogDocument();
    const parent = doc.element('div');
    entry.build(doc, parent);
    const held = [...parent.childNodes];
    const mark = doc.log.events.length;
    const error = capture(() =>
      openStaticSiblingDirectory(asParent(parent), entry.declaration, `fixtures/${entry.name}`),
    );
    expect(error.code, entry.name).toBe(RuntimeErrorCode.STATIC_RANGE_MISMATCH);
    expect(error.code, entry.name).not.toBe(RuntimeErrorCode.LEAF_CLAIM_UNAVAILABLE);
    expect(doc.log.writesSince(mark), entry.name).toEqual([]);
    expect(
      doc.log.events.slice(mark).some((event) => event.startsWith('read:')),
      entry.name,
    ).toBe(true);
    expect(parent.childNodes, entry.name).toHaveLength(held.length);
    for (let index = 0; index < held.length; index += 1) {
      expect(parent.childNodes[index], entry.name).toBe(held[index]);
    }
    expect(runtimeProbe.snapshot().owners, entry.name).toBe(0);
  }

  const doc = new LogDocument();
  const parent = doc.element('table');
  buildRange(doc, parent, 0, 'same');
  const tableError = capture(() =>
    openStaticSiblingDirectory(asParent(parent), [paragraph('same')]),
  );
  expect(tableError.message).toContain('parent:');

  const nested = new LogDocument();
  const host = nested.element('div');
  const start = nested.comment('oe:r:0');
  const svg = nested.element('svg');
  const end = nested.comment('oe:/r:0');
  host.appendChild(start);
  host.appendChild(svg);
  host.appendChild(end);
  expect(
    capture(() => openStaticSiblingDirectory(asParent(host), [paragraph('same')])).message,
  ).toContain('unsupported element');

  const live = new LogDocument();
  const liveParent = live.element('div');
  const first = buildRange(live, liveParent, 0, 'same');
  const second = buildRange(live, liveParent, 1, 'actual');
  const directory = openStaticSiblingDirectory(
    asParent(liveParent),
    [paragraph('same'), paragraph('expected')],
    'fixtures/static-seed',
  );
  const kept = claimStaticSiblingRange(directory, 0, new LifetimeScope(), () => undefined);
  const mark = live.log.events.length;
  const seed = capture(() =>
    claimStaticSiblingRange(directory, 1, new LifetimeScope(), () => undefined),
  );
  expect(seed.code).toBe(RuntimeErrorCode.STATIC_RANGE_MISMATCH);
  expect(seed.message).toContain('static-seed');
  expect(live.log.writesSince(mark)).toEqual([]);
  expect(live.log.events.slice(mark).some((event) => event === 'read:nodeValue')).toBe(true);
  expect(first.element.parentNode).not.toBeNull();
  expect(second.element.parentNode).toBe(liveParent);
  // The failed range writes nothing. Recovery releases the earlier range's
  // owner; the borrowed nodes stay. Retry is covered by the M07-4 describe.
  expect(kept.owner.disposed).toBe(true);
  expect(runtimeProbe.snapshot().subscriptions).toBe(0);
});

test('C: non-canonical ordinals are rejected without parseInt truncation', () => {
  const bad = ['-1', '01', '1a', '+1', '1.0', '1e2', '9007199254740993'];
  for (const token of bad) {
    const doc = new LogDocument();
    const parent = doc.element('div');
    buildRange(doc, parent, 0, 'same');
    parent.childNodes[0] = doc.comment(`oe:r:${token}`);
    (parent.childNodes[0] as LogComment).parentNode = parent;
    const mark = doc.log.events.length;
    const error = capture(() => openStaticSiblingDirectory(asParent(parent), [paragraph('same')]));
    expect(error.message, token).toContain(`oe:r:${token}`);
    expect(error.message, token).not.toContain('ordinal 1 is not');
    expect(doc.log.writesSince(mark), token).toEqual([]);
  }

  const doc = new LogDocument();
  const parent = doc.element('div');
  buildRange(doc, parent, 0, 'a');
  buildRange(doc, parent, '01', 'b');
  const leadingZero = capture(() =>
    openStaticSiblingDirectory(asParent(parent), [paragraph('a'), paragraph('b')]),
  );
  expect(leadingZero.message).toContain('oe:r:01');

  const duplicate = new LogDocument();
  const duplicateParent = duplicate.element('div');
  buildRange(duplicate, duplicateParent, 0, 'a');
  buildRange(duplicate, duplicateParent, 0, 'b');
  expect(
    capture(() =>
      openStaticSiblingDirectory(asParent(duplicateParent), [paragraph('a'), paragraph('b')]),
    ).message,
  ).toContain('order:');

  const gap = new LogDocument();
  const gapParent = gap.element('div');
  buildRange(gap, gapParent, 0, 'a');
  buildRange(gap, gapParent, 2, 'b');
  expect(
    capture(() =>
      openStaticSiblingDirectory(asParent(gapParent), [
        paragraph('a'),
        paragraph('b'),
        paragraph('c'),
      ]),
    ).message,
  ).toContain('order:');

  const { directory } = openPair();
  expect(
    capture(() => claimStaticSiblingRange(directory, -1, new LifetimeScope(), () => undefined))
      .message,
  ).toContain('ordinal:');
  expect(
    capture(() => claimStaticSiblingRange(directory, 1.5, new LifetimeScope(), () => undefined))
      .message,
  ).toContain('ordinal:');
  expect(
    capture(() =>
      claimStaticSiblingRange(directory, Number.NaN, new LifetimeScope(), () => undefined),
    ).message,
  ).toContain('ordinal:');
});
