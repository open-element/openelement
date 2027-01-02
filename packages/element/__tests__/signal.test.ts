import { describe, expect, test } from 'vitest';
import {
  batch,
  computed,
  createScope,
  disposeScope,
  effect,
  onCleanup,
  runWithScope,
  signal,
  untrack,
} from '../src/runtime/signal.ts';

describe('signal runtime', () => {
  test('diamond dependencies are glitch-free and coalesced', () => {
    const a = signal(1);
    const b = computed(() => a.value * 2);
    const c = computed(() => a.value * 3);
    const d = computed(() => b.value + c.value);
    const seen: number[] = [];
    effect(() => seen.push(d.value));
    expect(seen).toEqual([5]);
    a.value = 2;
    expect(seen).toEqual([5, 10]);
    a.value = 2;
    expect(seen).toEqual([5, 10]);
  });

  test('computed caches and skips unchanged downstream effects', () => {
    const n = signal(0);
    let computes = 0;
    const even = computed(() => {
      computes++;
      return n.value % 2 === 0;
    });
    expect(even.value).toBe(true);
    expect(even.value).toBe(true);
    expect(computes).toBe(1);
    const seen: boolean[] = [];
    effect(() => seen.push(even.value));
    n.value = 4;
    expect(computes).toBe(2);
    expect(seen).toEqual([true]);
    n.value = 5;
    expect(seen).toEqual([true, false]);
  });

  test('dynamic branch dependencies are released', () => {
    const flag = signal(true);
    const left = signal('L1');
    const right = signal('R1');
    const derived = computed(() => (flag.value ? left.value : right.value));
    const seen: string[] = [];
    effect(() => seen.push(derived.value));
    expect(seen).toEqual(['L1']);
    flag.value = false;
    expect(seen).toEqual(['L1', 'R1']);
    left.value = 'L2';
    expect(seen).toEqual(['L1', 'R1']);
    right.value = 'R2';
    expect(seen).toEqual(['L1', 'R1', 'R2']);
  });

  test('effects release dependencies when conditionals change', () => {
    const flag = signal(true);
    const left = signal(1);
    const right = signal(2);
    let runs = 0;
    effect(() => {
      runs++;
      void (flag.value ? left.value : right.value);
    });
    expect(runs).toBe(1);
    left.value = 3;
    expect(runs).toBe(2);
    flag.value = false;
    expect(runs).toBe(3);
    left.value = 4;
    expect(runs).toBe(3);
    right.value = 5;
    expect(runs).toBe(4);
  });

  test('nested batch defers effects and preserves return values', () => {
    const a = signal(0);
    const b = signal(0);
    const seen: string[] = [];
    effect(() => seen.push(`${a.value}:${b.value}`));
    const result = batch(() => {
      a.value = 1;
      batch(() => {
        b.value = 2;
        a.value = 3;
      });
      expect(seen).toEqual(['0:0']);
      return 'ok';
    });
    expect(result).toBe('ok');
    expect(seen).toEqual(['0:0', '3:2']);
  });

  test('untrack reads values without creating dependencies', () => {
    const tracked = signal(0);
    const hidden = signal(0);
    let runs = 0;
    effect(() => {
      runs++;
      void tracked.value;
      void untrack(() => hidden.value);
    });
    expect(runs).toBe(1);
    hidden.value = 1;
    expect(runs).toBe(1);
    tracked.value = 1;
    expect(runs).toBe(2);
  });

  test('subscribe delivers initial value synchronously and updates untracked', () => {
    const value = signal(1);
    const unrelated = signal(0);
    const seen: number[] = [];
    const unsubscribe = value.subscribe((next) => {
      seen.push(next);
      void unrelated.value;
    });
    expect(seen).toEqual([1]);
    unrelated.value = 10;
    expect(seen).toEqual([1]);
    value.value = 2;
    expect(seen).toEqual([1, 2]);
    unsubscribe();
    value.value = 3;
    expect(seen).toEqual([1, 2]);

    const source = signal(2);
    const doubled = computed(() => source.value * 2);
    const computedSeen: number[] = [];
    const stop = doubled.subscribe((v) => computedSeen.push(v));
    expect(computedSeen).toEqual([4]);
    source.value = 3;
    expect(computedSeen).toEqual([4, 6]);
    stop();
  });

  test('cleanup scopes dispose effects and callbacks', () => {
    const scope = createScope();
    const value = signal(0);
    let runs = 0;
    let cleaned = 0;
    runWithScope(scope, () => {
      effect(() => {
        runs++;
        void value.value;
      });
      onCleanup(() => cleaned++);
    });
    expect(runs).toBe(1);
    value.value = 1;
    expect(runs).toBe(2);
    disposeScope(scope);
    expect(cleaned).toBe(1);
    value.value = 2;
    expect(runs).toBe(2);
    disposeScope(scope);
    expect(cleaned).toBe(1);
  });

  test('runWithScope restores the previous active scope', () => {
    const outer = createScope();
    const inner = createScope();
    const events: string[] = [];
    runWithScope(outer, () => {
      onCleanup(() => events.push('outer'));
      runWithScope(inner, () => {
        onCleanup(() => events.push('inner'));
      });
      onCleanup(() => events.push('outer-2'));
    });
    disposeScope(inner);
    expect(events).toEqual(['inner']);
    disposeScope(outer);
    expect(events).toEqual(['inner', 'outer', 'outer-2']);
  });

  test('effect runs returned cleanup before re-execution and on disposal', () => {
    const step = signal(1);
    const log: string[] = [];
    const dispose = effect(() => {
      const current = step.value;
      log.push(`run:${current}`);
      return () => log.push(`clean:${current}`);
    });
    step.value = 2;
    dispose();
    dispose();
    expect(log).toEqual(['run:1', 'clean:1', 'run:2', 'clean:2']);
  });

  test('computed records its version after initial evaluation for subscribers', () => {
    const n = signal(0);
    let computes = 0;
    const even = computed(() => {
      computes++;
      return n.value % 2 === 0;
    });
    let runs = 0;
    effect(() => {
      runs++;
      void even.value;
    });
    expect(runs).toBe(1);
    n.value = 2;
    expect(computes).toBe(2);
    expect(runs).toBe(1);
  });

  test('a throwing effect does not freeze sibling effects', () => {
    const source = signal(0);
    let first = 0;
    let second = 0;
    effect(() => {
      first++;
      if (source.value === 1) throw new Error('boom');
    });
    effect(() => {
      second++;
      void source.value;
    });
    expect(() => {
      source.value = 1;
    }).toThrow('boom');
    expect(second).toBe(1);
    source.value = 2;
    expect(first).toBe(3);
    expect(second).toBe(2);
  });
});
