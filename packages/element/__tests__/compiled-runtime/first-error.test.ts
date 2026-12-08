/**
 * The shared first-error rule (S1-10): teardown/fan-out paths run EVERY action
 * and surface only the first failure. The rule used to be hand-rolled at four
 * sites; these are the unit-level pins for the one implementation plus the
 * LifetimeScope phase walk that consumes it.
 */
import { expect, test } from 'vitest';
import { assertThrowsIncludes } from '../../../../tests/lib/vitest-asserts.ts';
import {
  FirstErrorSink,
  runAllKeepingFirstError,
} from '../../src/internal/compiled/first-error.ts';
import { captureCleanupFailures } from '../../src/internal/compiled/cleanup.ts';
import { LifetimeScope } from '../../src/internal/compiled/lifetime-scope.ts';

test('first-error sink: every action runs and the FIRST failure is the one rethrown', () => {
  const ran: string[] = [];
  const sink = new FirstErrorSink();
  sink.run(() => {
    ran.push('a');
    throw new Error('first');
  });
  sink.run(() => ran.push('b'));
  sink.run(() => {
    ran.push('c');
    throw new Error('third');
  });
  expect(ran).toEqual(['a', 'b', 'c']);
  expect(sink.failed).toBe(true);
  assertThrowsIncludes(() => sink.throwIfFailed(), Error, 'first');
});

test('first-error sink: a clean run rethrows nothing and stays reusable', () => {
  const ran: string[] = [];
  const sink = new FirstErrorSink();
  sink.run(() => ran.push('a'));
  sink.throwIfFailed();
  expect(sink.failed).toBe(false);
  expect(ran).toEqual(['a']);
  sink.run(() => ran.push('b'));
  sink.throwIfFailed();
  expect(ran).toEqual(['a', 'b']);
});

test('cleanup-list spelling shares the one rule', () => {
  const ran: string[] = [];
  assertThrowsIncludes(
    () =>
      captureCleanupFailures([
        () => {
          ran.push('a');
          throw new Error('first');
        },
        () => ran.push('b'),
        () => {
          ran.push('c');
          throw new Error('later');
        },
      ]),
    Error,
    'first',
  );
  expect(ran).toEqual(['a', 'b', 'c']);
  expect(() => captureCleanupFailures([])).not.toThrow();
  expect(() => runAllKeepingFirstError([() => ran.push('d'), () => ran.push('e')])).not.toThrow();
  expect(ran).toEqual(['a', 'b', 'c', 'd', 'e']);
});

test('LifetimeScope.dispose: one sink spans children, cleanups and range cleanups', () => {
  const root = new LifetimeScope();
  const child = root.child();
  const ran: string[] = [];
  child.add(() => {
    ran.push('child');
    throw new Error('child-first');
  });
  root.add(() => {
    ran.push('cleanup');
    throw new Error('cleanup-later');
  });
  root.addRangeCleanup(() => ran.push('range'));
  root.connect();

  // The child phase runs first and fails first; the parent cleanup and range
  // phases still run, and the later cleanup error never replaces the first.
  assertThrowsIncludes(() => root.dispose(true), Error, 'child-first');
  expect(ran).toEqual(['child', 'cleanup', 'range']);
  expect(root.disposed).toBe(true);
  expect(child.disposed).toBe(true);
});
