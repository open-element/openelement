/**
 * G2 probe (d) — the Alpha16a M04 exit evidence for per-read props evaluation
 * (JSX model §4.2a count table; TSX-28; execution plan §1 M04 "tracked props",
 * owner ruling: props getters evaluate per read).
 *
 * Every assertion below is a COUNT from the approved table:
 *
 * | # | Situation                   | This file pins                                         |
 * | 1 | recipe creation             | 0 factory runs, 0 getter runs                          |
 * | 2 | initial insertion           | factory once; getter once per read performed by setup  |
 * | 3 | tracked prop dependency     | getter once per read of each dependent binding         |
 * | 4 | keyed prop replacement      | backing swap only; getter runs per dependent read      |
 * | 5 | destructuring               | getter once during setup (a snapshot)                  |
 * | 6 | event dispatch              | getter per read inside the handler                     |
 * | 7 | SSR initialization          | NOT this slice (M07/M08 own SSR/claim counts)          |
 * | 8 | client initialization       | setup once per client instance                         |
 * | 9 | claim                       | NOT this slice (M07/M08)                               |
 *
 * No count here is dependent on a cache: any memoisation would change these
 * numbers and is a semantic change, not an optimisation (§4.2a).
 */

import { expect, test } from 'vitest';
import { effect, signal } from '../../src/internal/signal/preact-engine.ts';
import { runBatched } from '../../src/internal/signal/preact-engine.ts';
import { LifetimeScope } from '../../src/internal/compiled/lifetime-scope.ts';
import {
  bindPropWrites,
  createTrackedProps,
  propDependencyChannel,
} from '../../src/internal/compiled/runtime/props.ts';
import { createRecipe, insertRecipe } from '../../src/internal/compiled/runtime/recipe.ts';
import { removeNodes } from '../../src/internal/compiled/runtime/values.ts';
import { TestDocument, type TestElement } from './test-dom.ts';

const asNode = (node: TestElement): Node => node as unknown as Node;
const asElement = (node: unknown): TestElement => node as unknown as TestElement;

test('G2(d): creation evaluates nothing; insertion creates props once and reads per read', () => {
  const doc = new TestDocument();
  const parent = doc.createElement('div');
  const host = new LifetimeScope();
  const step = signal(1);
  const counts = { factoryRuns: 0, getterRuns: 0 };
  const snapshots: Array<{ setup: number; rendered: string }> = [];

  const recipe = createRecipe<{ readonly step: number }>({
    definitionOwner: host,
    source: 'fixtures/Counts.tsx',
    createProps: () => {
      counts.factoryRuns += 1;
      return {
        get step(): number {
          counts.getterRuns += 1;
          // The getter reads a signal per read, so it tracks; the count is the
          // authored evaluation count, not a cached value.
          return step.value;
        },
      };
    },
    mount(scope, props) {
      const element = doc.createElement('p');
      const text = doc.createTextNode('');
      element.appendChild(text);
      scope.addRangeCleanup(() => removeNodes([asNode(element)]));
      // Row 5: destructuring reads the getter exactly once during setup.
      const setupSnapshot = props.step;
      // One tracked binding: one read per evaluation (row 2/3).
      scope.add(
        effect(() => {
          text.data = String(props.step);
        }),
      );
      // A second binding reading the same getter TWICE per evaluation (row 3's
      // k-reads case: one update produces two evaluations).
      scope.add(
        effect(() => {
          void (props.step + props.step);
        }),
      );
      snapshots.push({ setup: setupSnapshot, rendered: text.data });
      return [asNode(element)];
    },
  });

  // Row 1: recipe creation allocates the closure only — no factory, no getter.
  expect(counts).toEqual({ factoryRuns: 0, getterRuns: 0 });

  const projection = insertRecipe(host, recipe, asNode(parent), null);
  // Row 2: the props factory runs once per insertion; getter runs are exactly
  // the reads the setup + bindings perform (1 setup + 1 + 2).
  expect(counts.factoryRuns).toBe(1);
  expect(counts.getterRuns).toBe(4);
  expect(snapshots[0].setup).toBe(1);
  expect(snapshots[0].rendered).toBe('1');

  // Row 3: one tracked dependency write re-runs the two bindings; the getter
  // runs once per read they perform (1 + 2 = 3), not once per update.
  step.value = 2;
  expect(counts.getterRuns).toBe(7);
  expect(
    ((projection.nodes[0] as unknown as TestElement).childNodes[0] as unknown as { data: string })
      .data,
  ).toBe('2');

  // Row 5 again: the destructured setup value is an ordinary snapshot.
  expect(snapshots[0].setup).toBe(1);
  // Row 8: client initialization ran setup exactly once for this instance.
  expect(counts.factoryRuns).toBe(1);
  projection.dispose(true);
});

test('G2(d): event dispatch evaluates the getter per read inside the handler', () => {
  const doc = new TestDocument();
  const parent = doc.createElement('div');
  const host = new LifetimeScope();
  const value = signal('live');
  const counts = { getterRuns: 0, handlerReads: [] as string[] };

  const recipe = createRecipe<{ readonly value: string }>({
    definitionOwner: host,
    source: 'fixtures/Handler.tsx',
    createProps: () => ({
      get value(): string {
        counts.getterRuns += 1;
        return value.value;
      },
    }),
    mount(scope, props) {
      const button = doc.createElement('button');
      scope.addRangeCleanup(() => removeNodes([asNode(button)]));
      button.addEventListener('click', () => {
        // Row 6: two reads inside the handler are two evaluations.
        counts.handlerReads.push(props.value, props.value);
      });
      // Setup itself performs no prop read in this fixture.
      return [asNode(button)];
    },
  });

  const projection = insertRecipe(host, recipe, asNode(parent), null);
  expect(counts.getterRuns).toBe(0);
  const button = asElement(projection.nodes[0]);
  button.dispatch('click');
  expect(counts.handlerReads).toEqual(['live', 'live']);
  expect(counts.getterRuns).toBe(2);
  value.value = 'next';
  button.dispatch('click');
  expect(counts.getterRuns).toBe(4);
  expect(counts.handlerReads).toEqual(['live', 'live', 'next', 'next']);
  projection.dispose(true);
});

test('G2(d): two insertions may observe different values (per-read, not per-creation snapshot)', () => {
  const doc = new TestDocument();
  const parent = doc.createElement('div');
  const host = new LifetimeScope();
  const observed: number[] = [];
  let expressionRuns = 0;

  const recipe = createRecipe<{ readonly step: number }>({
    definitionOwner: host,
    source: 'fixtures/PerInsertion.tsx',
    createProps: () => ({
      get step(): number {
        // The authored expression is side-effecting and evaluated per read:
        // two insertions therefore observe different values.
        expressionRuns += 1;
        return expressionRuns;
      },
    }),
    mount(scope, props) {
      const element = doc.createElement('span');
      scope.addRangeCleanup(() => removeNodes([asNode(element)]));
      observed.push(props.step);
      return [asNode(element)];
    },
  });

  expect(expressionRuns).toBe(0);
  insertRecipe(host, recipe, asNode(parent), null);
  insertRecipe(host, recipe, asNode(parent), null);
  expect(observed).toEqual([1, 2]);
  expect(expressionRuns).toBe(2);
});

test('G2(d): keyed replacement swaps the backing value, then getters run per dependent read', () => {
  const doc = new TestDocument();
  const parent = doc.createElement('div');
  const host = new LifetimeScope();
  const box = createTrackedProps<{ item: { name: string } }>({ item: { name: 'A' } });
  const counts = { getterRuns: 0, rendered: [] as string[], renders: 0 };

  const recipe = createRecipe<{ readonly item: { name: string } }>({
    definitionOwner: host,
    source: 'fixtures/Replace.tsx',
    createProps: () => ({
      get item(): { name: string } {
        counts.getterRuns += 1;
        return box.props.item;
      },
    }),
    mount(scope, props) {
      const element = doc.createElement('span');
      const text = doc.createTextNode('');
      element.appendChild(text);
      scope.addRangeCleanup(() => removeNodes([asNode(element)]));
      scope.add(
        effect(() => {
          counts.renders += 1;
          // Two reads of the same getter inside ONE evaluation: the §4.2a row
          // 3 count means a replacement produces two evaluations, not one.
          text.data = `${props.item.name}${props.item.name}`;
          counts.rendered.push(text.data);
        }),
      );
      return [asNode(element)];
    },
  });

  const projection = insertRecipe(host, recipe, asNode(parent), null);
  expect(counts.getterRuns).toBe(2);
  expect(counts.rendered).toEqual(['AA']);

  // Row 4: replacement itself does not evaluate the getter; the dependent
  // binding re-reads it twice, so the delta is exactly two.
  box.replace({ item: { name: 'B' } });
  expect(counts.getterRuns).toBe(4);
  expect(counts.rendered).toEqual(['AA', 'BB']);
  expect(counts.renders).toBe(2);

  // The props record identity is stable across replacement (only the backing
  // value changes), and the record is frozen.
  expect(box.props).toBe(box.props);
  expect(Object.isFrozen(box.props)).toBe(true);
  expect(Object.isFrozen(box)).toBe(true);

  // A plain read outside any tracked context still evaluates the getter.
  const directBefore = counts.getterRuns;
  expect(projection.props.item.name).toBe('B');
  expect(projection.props.item.name).toBe('B');
  expect(counts.getterRuns).toBe(directBefore + 2);
  projection.dispose(true);
});

/**
 * ADR-0183 D-5 — the props record is ONE record with ONE invalidation channel.
 *
 * These rows pin the contract the generated-element shell now depends on: the
 * per-key write path the shell needs, the getter read registering the version
 * signal (so an effect — and therefore a `computed` — is invalidated), the
 * untracked internal read, and the equal-write no-op.
 */
test('ADR-0183 D-5: a getter read registers the ONE version channel inside an effect', () => {
  const box = createTrackedProps({ title: 'a', count: 1 });
  const seen: string[] = [];
  const dispose = effect(() => {
    seen.push(`${box.props.title}:${box.props.count}`);
  });
  expect(seen).toEqual(['a:1']);
  box.set('title', 'b');
  expect(seen).toEqual(['a:1', 'b:1']);
  box.set('count', 2);
  expect(seen).toEqual(['a:1', 'b:1', 'b:2']);
  dispose();
});

test('ADR-0183 D-5: an equal per-key write notifies nobody and reports no change', () => {
  const box = createTrackedProps({ title: 'a' });
  let runs = 0;
  const dispose = effect(() => {
    box.props.title;
    runs += 1;
  });
  expect(runs).toBe(1);
  expect(box.set('title', 'a')).toBe(false);
  expect(runs).toBe(1);
  expect(box.set('title', 'b')).toBe(true);
  expect(runs).toBe(2);
  dispose();
});

test('ADR-0183 D-5: the internal read is untracked; the record getter is the tracked path', () => {
  const box = createTrackedProps({ title: 'a' });
  let runs = 0;
  const dispose = effect(() => {
    box.read('title');
    runs += 1;
  });
  expect(runs).toBe(1);
  box.set('title', 'b');
  expect(runs).toBe(1);
  expect(box.read('title')).toBe('b');
  dispose();
});

test('ADR-0183 D-5: replace() and set() share the one version channel and the record identity', () => {
  const box = createTrackedProps({ title: 'a', count: 1 });
  const identity = box.props;
  const versions: number[] = [];
  const dispose = effect(() => {
    versions.push(box.version.value);
    box.props.title;
  });
  const before = box.version.value;
  box.replace({ title: 'b', count: 1 });
  expect(box.version.value).toBe(before + 1);
  expect(box.props).toBe(identity);
  expect(box.props.title).toBe('b');
  dispose();
});

test('field selectors and tracked reads refresh once for a replacement without inspecting its backing', () => {
  const box = createTrackedProps(
    { heading: 'First', count: 1, unused: 'never read' },
    { independentFields: true },
  );
  const connection = new LifetimeScope();
  const effectReads: string[] = [];
  const bindingReads: string[] = [];
  const singleFieldReads: string[] = [];
  const backingReads: string[] = [];
  const disposePair = effect(() => {
    effectReads.push(`${box.props.heading}:${box.props.count}`);
  });
  const disposeHeading = effect(() => {
    singleFieldReads.push(box.props.heading);
  });
  bindPropWrites(
    connection,
    [...box.dependenciesFor(['heading', 'count']), ...box.dependenciesFor(['count'])],
    () => bindingReads.push(`${box.props.heading}:${box.props.count}`),
  );
  box.set('count', 2);
  box.set('count', 2);
  expect(effectReads).toEqual(['First:1', 'First:2']);
  expect(singleFieldReads).toEqual(['First']);
  expect(bindingReads).toEqual(['First:2']);

  const next = new Proxy(
    { heading: 'Next', count: 3, unused: '' },
    {
      get(record, key, receiver) {
        backingReads.push(String(key));
        if (key === 'unused') throw new Error('unused prop evaluated');
        return Reflect.get(record, key, receiver);
      },
      getOwnPropertyDescriptor() {
        throw new Error('replacement backing inspected');
      },
    },
  );
  box.replace(next);
  expect(effectReads).toEqual(['First:1', 'First:2', 'Next:3']);
  expect(singleFieldReads).toEqual(['First', 'Next']);
  expect(bindingReads).toEqual(['First:2', 'Next:3']);
  expect(backingReads).toEqual(['heading', 'count', 'heading', 'heading', 'count']);
  disposePair();
  disposeHeading();
  connection.dispose(false);
});

test('an accessor-backed record observes writes behind its JavaScript receiver', () => {
  const box = createTrackedProps({
    count: 1,
    get heading() {
      return String(this.count);
    },
  });
  const values: string[] = [];
  const dispose = effect(() => {
    values.push(box.props.heading);
  });
  box.set('count', 2);
  expect(values).toEqual(['1', '2']);
  dispose();
});

test('a shared binding observes forwarded parent and child signals once per batch', () => {
  const parent = signal(0);
  const child = signal(0);
  const scope = new LifetimeScope();
  const channel = propDependencyChannel(() => [parent]).child([['label', [], ['parentLabel']]]);
  const writes: Array<[number, number]> = [];
  channel.bind(scope, [...channel.select(['label']), child], () => {
    writes.push([parent.value, child.value]);
  });

  child.value = 1;
  parent.value = 1;
  runBatched(() => {
    child.value = 2;
    parent.value = 2;
  });
  expect(writes).toEqual([
    [0, 1],
    [1, 1],
    [2, 2],
  ]);

  scope.dispose(false);
  child.value = 3;
  parent.value = 3;
  expect(writes).toHaveLength(3);
});
