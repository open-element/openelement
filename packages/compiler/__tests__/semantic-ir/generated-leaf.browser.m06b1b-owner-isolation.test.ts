/**
 * M06b1b S2b — owner isolation evidence in a real engine (LOCAL).
 *
 * Split from `generated-leaf.browser.test.ts` (Alpha18 wave 3b): the owned
 * scenario driver and authored sources move verbatim with the per-engine
 * describe area, so the registered test ids are unchanged. The engine matrix
 * and bundle builders live in `generated-leaf.browser-testlib.ts`.
 */

import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type Browser, type Page } from 'playwright';
import {
  buildRuntimeBundle,
  engines,
  generatedModule,
  harnessModule,
} from './generated-leaf.browser-testlib.ts';

const CHILD_PARENT_SOURCE = `import { signal } from '@openelement/element';
function Child(props) {
  return <li data-kind="child" data-label={props.label}>{props.text}</li>;
}
function Parent(props) {
  const label = signal('a');
  return <ul>
    <Child text={label.value} label="static" />
    <Child text="literal" label="second" />
  </ul>;
}
`;

const CHIP_SOURCE = `import { signal } from '@openelement/element';
function Chip(props) {
  const tone = signal('blue');
  const chip = <i class="chip" title={tone.value}>{tone.value}</i>;
  return <div><b>a</b>{chip}<span>{chip}</span></div>;
}
`;

const LEAF_SOURCE = `import { signal } from '@openelement/element';
function Leaf(props) {
  const label = signal('x');
  return <p class="leaf">{label.value}</p>;
}
`;

const CHILDREN_SOURCE = `import { signal } from '@openelement/element';
function Counter(props) {
  return <p class="counter">{props.n}</p>;
}
function Frame(props) {
  return <div class="frame">{props.children}{props.children}</div>;
}
function App(props) {
  const total = signal(1);
  return <Frame><Counter n={total.value} /></Frame>;
}
`;

const MISSING_CHILDREN_SOURCE = `function Frame(props) {
  return <div class="frame">{props.children}</div>;
}
function App(props) { return <Frame><b>x</b></Frame>; }
`;

const UNKEYED_SOURCE = `import { signal } from '@openelement/element';
function List(props) {
  const items = signal([]);
  return <ul>{items.value.map((item) => <li>{item}</li>)}</ul>;
}
`;

const KEYED_SOURCE = `import { signal } from '@openelement/element';
function Keyed(props) {
  const items = signal([]);
  return <ul>{items.value.map((item) => <li key={item.id}>{item.label}</li>)}</ul>;
}
`;

interface S2bSnapshot {
  readonly html: string;
  readonly text: string;
  readonly tags: string[];
  readonly childCount: number;
  readonly elements: readonly {
    readonly tag: string;
    readonly text: string;
    readonly title: string | null;
    readonly label: string | null;
    readonly className: string | null;
  }[];
}

interface S2bProbe {
  readonly projections: number;
  readonly regions: number;
  readonly owners: number;
  readonly nodes: number;
  readonly rangeCleanups: number;
  readonly subscriptions: number;
  readonly unsubscribed: number;
  readonly lineageAccepted: number;
  readonly lineageRejected: number;
  readonly disposed: number;
}

interface S2bResult {
  /** Host snapshots, recorded one per {@linkcode record} call. */
  readonly steps: readonly S2bSnapshot[];
  /** `runtimeProbe.snapshot()` after each step (aligned 1:1 with `steps`). */
  readonly probes: readonly S2bProbe[];
  /** Scenario-specific DOM identity observations. */
  readonly identities: readonly boolean[];
  /** Scenario-specific boolean observations. */
  readonly flags: readonly boolean[];
  /** Caught lineage failure codes (`null` when the thrown error carries none). */
  readonly codes: readonly (string | null)[];
  /** Caught failure messages (the compiled runtime's coded-Error text). */
  readonly messages: readonly string[];
}

async function runS2bScenario(
  page: Page,
  moduleCode: string,
  scenario: string,
  options: HarnessOptions = {},
): Promise<S2bResult> {
  await page.addScriptTag({ content: harnessModule(moduleCode, options) });
  return page.evaluate(
    ({ scenario }) => {
      interface SignalLike<T> {
        readonly value: T;
        subscribe(fn: (value: T) => void): () => void;
      }
      interface Scope {
        child(): Scope;
        dispose(detach?: boolean): void;
      }
      interface ProjectionHandle {
        readonly region: number;
        readonly owner: Scope;
        readonly nodes: readonly Node[];
        dispose(detach?: boolean): void;
      }
      interface Runtime {
        insertRecipe: (
          owner: Scope,
          recipe: unknown,
          parent: Node,
          before?: Node | null,
        ) => ProjectionHandle;
        LifetimeScope: new () => Scope;
        signal: <T>(value: T) => SignalLike<T> & { value: T };
        runtimeProbe: { snapshot(): S2bProbe; reset(): void };
      }
      const runtime = (window as unknown as { __oeRuntime: Runtime }).__oeRuntime;
      const factories = (
        window as unknown as {
          __oeModule: Record<string, (owner: unknown, host: unknown) => unknown>;
        }
      ).__oeModule;
      const host = document.getElementById('host') as HTMLElement;
      host.replaceChildren();
      const scope = new runtime.LifetimeScope();
      const probe = runtime.runtimeProbe;
      probe.reset();
      const snapshot = (): S2bSnapshot => ({
        html: host.innerHTML,
        text: host.textContent ?? '',
        tags: [...host.querySelectorAll('*')].map((element) => element.tagName.toLowerCase()),
        childCount: host.childNodes.length,
        elements: [...host.querySelectorAll('*')].map((element) => ({
          tag: element.tagName.toLowerCase(),
          text: element.textContent ?? '',
          title: element.getAttribute('title'),
          label: element.getAttribute('data-label'),
          className: element.getAttribute('class'),
        })),
      });
      const result: S2bResult = {
        steps: [],
        probes: [],
        identities: [],
        flags: [],
        codes: [],
        messages: [],
      };
      const record = (): void => {
        result.steps.push(snapshot());
        result.probes.push(probe.snapshot());
      };
      record();

      // 1. Module-level child mount + per-read props. Two `<Child>` instances in
      // one parent: the dynamic prop is a per-read getter over the defining
      // (parent) scope and refreshes through `host.propDeps`; the static prop is
      // literal data. The parent keeps the two child instances' DOM distinct.
      if (scenario === 'component-refs') {
        const label = runtime.signal('a');
        const recipe = factories.createParentRecipe!(scope, {
          props: {},
          bindings: { label },
          propsChanged: runtime.signal(0),
        });
        const projection = runtime.insertRecipe(scope, recipe, host);
        record();
        const mountedChildren = [...host.querySelectorAll('li')];
        result.identities.push(
          mountedChildren.length === 2,
          mountedChildren[0] !== mountedChildren[1],
          mountedChildren[0]?.getAttribute('data-label') === 'static',
          mountedChildren[1]?.getAttribute('data-label') === 'second',
        );
        label.value = 'b';
        record();
        const refreshedChildren = [...host.querySelectorAll('li')];
        result.identities.push(
          mountedChildren[0] === refreshedChildren[0],
          mountedChildren[1] === refreshedChildren[1],
        );
        projection.dispose();
        record();
        label.value = 'c';
        record();
        return result;
      }

      // 2. TSX-09: one reusable-JSX value emitted as ONE inline `createRecipe`
      // projected at TWO `{chip}` sites. The root insertion plus the two site
      // insertions are three independent projections; a tone write refreshes
      // both copies, and the copies are distinct DOM nodes in authored order.
      if (scenario === 'reusable') {
        const tone = runtime.signal('blue');
        const recipe = factories.createChipRecipe!(scope, {
          props: {},
          bindings: { tone },
          propsChanged: runtime.signal(0),
        });
        const projection = runtime.insertRecipe(scope, recipe, host);
        record();
        const chips = [...host.querySelectorAll('i.chip')];
        result.identities.push(
          chips.length === 2,
          chips[0] !== chips[1],
          chips[0]?.parentElement?.tagName === 'DIV',
          chips[1]?.parentElement?.tagName === 'SPAN',
        );
        tone.value = 'red';
        record();
        const refreshedChips = [...host.querySelectorAll('i.chip')];
        result.identities.push(
          chips[0] === refreshedChips[0],
          chips[1] === refreshedChips[1],
          refreshedChips.every((chip) => chip.getAttribute('title') === 'red'),
        );
        projection.dispose();
        record();
        tone.value = 'green';
        record();
        return result;
      }

      // 3. TSX-23: the SAME generated recipe inserted twice through
      // `insertRecipe`. Two isolated projections: distinct region ids, owners,
      // props records and DOM nodes; a signal write refreshes both copies.
      if (scenario === 'same-recipe-twice') {
        const label = runtime.signal('x');
        const recipe = factories.createLeafRecipe!(scope, {
          props: {},
          bindings: { label },
          propsChanged: runtime.signal(0),
        });
        record();
        const first = runtime.insertRecipe(scope, recipe, host);
        const second = runtime.insertRecipe(scope, recipe, host);
        record();
        result.identities.push(
          first.region !== second.region,
          first.owner !== second.owner,
          first.nodes[0] !== second.nodes[0],
          host.childNodes[0] === first.nodes[0],
          host.childNodes[1] === second.nodes[0],
        );
        label.value = 'y';
        record();
        const leaves = [...host.querySelectorAll('p.leaf')];
        result.identities.push(
          leaves[0] === first.nodes[0],
          leaves[1] === second.nodes[0],
          leaves[0]?.textContent === 'y' && leaves[1]?.textContent === 'y',
        );
        return result;
      }

      // 4. Disposal isolation: with two projections live, `dispose(true)` on A
      // removes only A's region; B stays attached and keeps refreshing. Default
      // `dispose()` on B keeps its DOM attached (M04 disconnect/suspend path)
      // while closing its subscriptions.
      if (scenario === 'disposal-isolation') {
        const label = runtime.signal('x');
        const recipe = factories.createLeafRecipe!(scope, {
          props: {},
          bindings: { label },
          propsChanged: runtime.signal(0),
        });
        const a = runtime.insertRecipe(scope, recipe, host);
        const b = runtime.insertRecipe(scope, recipe, host);
        record();
        a.dispose(true);
        record();
        result.flags.push(
          a.nodes.every((node) => !node.isConnected),
          b.nodes.every((node) => node.isConnected),
        );
        label.value = 'y';
        record();
        b.dispose();
        record();
        result.flags.push(b.nodes.every((node) => node.isConnected));
        label.value = 'z';
        record();
        return result;
      }

      // 5. Owner-lineage negatives (TSX-26 shape, no children projection):
      // cross-owner and dead-owner projections fail closed with the catalogue
      // code, before any owner/DOM exists; a legal projection on the definition
      // owner and on one of its descendants is still admitted.
      if (scenario === 'lineage') {
        const codeOf = (error: unknown): string | null => {
          const code = (error as { code?: unknown }).code;
          return typeof code === 'string' ? code : null;
        };
        const reject = (owner: Scope, candidate: unknown): void => {
          try {
            runtime.insertRecipe(owner, candidate, host);
            result.codes.push('NO_THROW');
          } catch (error) {
            result.codes.push(codeOf(error));
          }
        };
        const hostRecord = (): unknown => ({
          props: {},
          bindings: { label: runtime.signal('x') },
          propsChanged: runtime.signal(0),
        });
        const definitionOwner = new runtime.LifetimeScope();
        const recipe = factories.createLeafRecipe!(definitionOwner, hostRecord());
        record();

        // (a) projection owner outside the definition subtree.
        const unrelated = new runtime.LifetimeScope();
        reject(unrelated, recipe);
        record();

        // (b) projection of a recipe whose definition owner is disposed.
        const deadDefinition = new runtime.LifetimeScope();
        const deadRecipe = factories.createLeafRecipe!(deadDefinition, hostRecord());
        deadDefinition.dispose();
        reject(scope, deadRecipe);
        record();

        // (c) projection into a disposed owner.
        const deadSite = new runtime.LifetimeScope();
        deadSite.dispose();
        reject(deadSite, recipe);
        record();

        // (d) legal: the definition owner itself and a live descendant.
        const legal = runtime.insertRecipe(definitionOwner, recipe, host);
        record();
        const descendantProjection = runtime.insertRecipe(definitionOwner.child(), recipe, host);
        record();
        result.identities.push(
          host.childNodes[0] === legal.nodes[0],
          host.childNodes[1] === descendantProjection.nodes[0],
        );
        return result;
      }

      // 6. TSX-10: children projection — `<App>` builds ONE children recipe from
      // `<Counter n={total.value}/>` and `<Frame>` projects `{props.children}` at
      // TWO sites. Two independent instances/subtrees (distinct regions, owners
      // and DOM), authored order, and ONE parent signal write refreshes both.
      if (scenario === 'children-two-sites') {
        const total = runtime.signal(1);
        const recipe = factories.createAppRecipe!(scope, {
          props: {},
          bindings: { total },
          propsChanged: runtime.signal(0),
        });
        const projection = runtime.insertRecipe(scope, recipe, host);
        record();
        const counters = [...host.querySelectorAll('p.counter')];
        result.identities.push(
          counters.length === 2,
          counters[0] !== counters[1],
          counters[0]?.parentElement?.className === 'frame',
          counters[1]?.parentElement?.className === 'frame',
          host.querySelector('div.frame')?.childNodes.length === 2,
        );
        total.value = 2;
        record();
        const refreshed = [...host.querySelectorAll('p.counter')];
        result.identities.push(counters[0] === refreshed[0], counters[1] === refreshed[1]);
        projection.dispose(true);
        record();
        total.value = 3;
        record();
        return result;
      }

      // 7. TSX-26: deletion isolation through the GENERATED children sites. The
      // harness exposes each `__oe_childrenProjectionN` handle; disposing site A
      // in detach mode must remove only A's subtree while site B stays attached
      // and keeps refreshing. Default `dispose()` on B keeps its DOM attached
      // (the M04 disconnect path) and closes its subscription.
      if (scenario === 'children-deletion') {
        const total = runtime.signal(1);
        const recipe = factories.createAppRecipe!(scope, {
          props: {},
          bindings: { total },
          propsChanged: runtime.signal(0),
        });
        runtime.insertRecipe(scope, recipe, host);
        record();
        const handles =
          (window as unknown as { __oeChildrenProjections?: ProjectionHandle[] })
            .__oeChildrenProjections ?? [];
        result.identities.push(
          handles.length === 2,
          handles[0] !== handles[1],
          handles[0]!.region !== handles[1]!.region,
          handles[0]!.nodes.every((node) => node.isConnected),
          handles[1]!.nodes.every((node) => node.isConnected),
        );
        handles[0]!.dispose(true);
        record();
        result.flags.push(
          handles[0]!.nodes.every((node) => !node.isConnected),
          handles[1]!.nodes.every((node) => node.isConnected),
        );
        total.value = 2;
        record();
        result.identities.push(handles[1]!.nodes[0] === host.querySelector('p.counter'));
        handles[1]!.dispose();
        record();
        result.flags.push(handles[1]!.nodes.every((node) => node.isConnected));
        total.value = 3;
        record();
        return result;
      }

      // 8. Host/root boundary: a children-projecting component mounted through
      // its root factory without a real children recipe fails closed with the
      // coded `OEIR_LEAF_MISSING_CHILDREN` error and writes no DOM.
      if (scenario === 'children-missing') {
        const recipe = factories.createFrameRecipe!(scope, {
          props: {},
          bindings: {},
          propsChanged: runtime.signal(0),
        });
        try {
          runtime.insertRecipe(scope, recipe, host);
          result.codes.push('NO_THROW');
        } catch (error) {
          const code = (error as { code?: unknown }).code;
          result.codes.push(typeof code === 'string' ? code : null);
          result.messages.push(String((error as Error).message));
        }
        record();
        return result;
      }

      // 9. TSX-08: unkeyed list (positional identity only — no node-identity
      // claim). Authored order on mount; insert/delete writes land in position
      // order with re-rendered content (the M06b2c entry-local refresh fix), and
      // the list disposes cleanly.
      if (scenario === 'unkeyed-list') {
        const items = runtime.signal([] as string[]);
        const recipe = factories.createListRecipe!(scope, {
          props: {},
          bindings: { items },
          propsChanged: runtime.signal(0),
        });
        const projection = runtime.insertRecipe(scope, recipe, host);
        record();
        items.value = ['a', 'b', 'c'];
        record();
        items.value = ['a', 'b', 'c', 'd'];
        record();
        items.value = ['b', 'd'];
        record();
        items.value = [];
        record();
        projection.dispose(true);
        record();
        return result;
      }

      // 10. TSX-04-adjacent: same-key keyed replacement. Stable `key={item.id}`
      // while the label changes keeps the entry's DOM node identity and
      // re-renders the item-local text (the same M06b2c refresh path).
      if (scenario === 'keyed-replacement') {
        const items = runtime.signal([] as Array<{ id: string; label: string }>);
        const recipe = factories.createKeyedRecipe!(scope, {
          props: {},
          bindings: { items },
          propsChanged: runtime.signal(0),
        });
        const projection = runtime.insertRecipe(scope, recipe, host);
        record();
        items.value = [
          { id: 'a', label: 'A' },
          { id: 'b', label: 'B' },
        ];
        record();
        const before = [...host.querySelectorAll('li')];
        items.value = [
          { id: 'a', label: 'A2' },
          { id: 'b', label: 'B' },
        ];
        record();
        const after = [...host.querySelectorAll('li')];
        result.identities.push(before[0] === after[0], before[1] === after[1]);
        projection.dispose(true);
        record();
        return result;
      }

      return result;
    },
    { scenario },
  );
}

for (const engine of engines()) {
  describe(`M06b1b S2b — owner isolation in ${engine.name} (LOCAL evidence)`, () => {
    let browser: Browser;
    let page: Page;
    let engineVersion = '';

    beforeAll(async () => {
      const runtimeCode = await buildRuntimeBundle();
      browser = await engine.launch();
      engineVersion = browser.version();
      console.log(`[M06b1b-S2b] engine=${engine.name} version=${engineVersion}`);
      page = await browser.newPage();
      await page.setContent('<!doctype html><html><body><div id="host"></div></body></html>');
      await page.addScriptTag({ content: runtimeCode });
    }, 180_000);

    afterAll(async () => {
      await browser?.close();
    });

    test('component reference: module-level child mount, per-read props refresh, distinct instances', async () => {
      const result = await runS2bScenario(
        page,
        generatedModule(CHILD_PARENT_SOURCE),
        'component-refs',
      );
      // Mounted: two child instances in authored order; static prop rendered
      // from literal data, dynamic prop read through the parent-scope getter.
      expect(result.steps[1]?.tags).toEqual(['ul', 'li', 'li']);
      expect(result.steps[1]?.elements[1]).toMatchObject({ text: 'a', label: 'static' });
      expect(result.steps[1]?.elements[2]).toMatchObject({ text: 'literal', label: 'second' });
      expect(result.steps[1]?.text).toBe('aliteral');
      expect(result.identities.slice(0, 4)).toEqual([true, true, true, true]);
      // The dynamic child subscribes twice (data-label attribute + text) through
      // the parent bindings its prop expressions depend on.
      expect(result.probes[1]).toMatchObject({
        projections: 1,
        regions: 1,
        owners: 1,
        nodes: 1,
        rangeCleanups: 1,
        subscriptions: 2,
        unsubscribed: 0,
        lineageAccepted: 1,
        lineageRejected: 0,
        disposed: 0,
      });
      // A parent signal write refreshes the child's dynamic prop getter; the
      // static child and both DOM nodes keep their identity.
      expect(result.steps[2]?.elements[1]).toMatchObject({ text: 'b', label: 'static' });
      expect(result.steps[2]?.elements[2]).toMatchObject({ text: 'literal', label: 'second' });
      expect(result.steps[2]?.text).toBe('bliteral');
      expect(result.identities.slice(4)).toEqual([true, true]);
      // Default dispose keeps the parent region attached and closes the child
      // subscription; a later write no longer leaks into the detached instance.
      expect(result.steps[3]?.childCount).toBe(1);
      expect(result.steps[3]?.tags).toEqual(['ul', 'li', 'li']);
      expect(result.steps[3]?.text).toBe('bliteral');
      expect(result.probes[3]).toMatchObject({ disposed: 1, unsubscribed: 2 });
      expect(result.steps[4]?.text).toBe('bliteral');
      expect(engineVersion.length).toBeGreaterThan(0);
    });

    test('reusable JSX value: one recipe projected at two sites yields two independent copies', async () => {
      const result = await runS2bScenario(page, generatedModule(CHIP_SOURCE), 'reusable');
      expect(result.steps[1]?.tags).toEqual(['div', 'b', 'i', 'span', 'i']);
      expect(result.steps[1]?.elements[2]).toMatchObject({ tag: 'i', text: 'blue', title: 'blue' });
      expect(result.steps[1]?.elements[4]).toMatchObject({ tag: 'i', text: 'blue', title: 'blue' });
      expect(result.identities.slice(0, 4)).toEqual([true, true, true, true]);
      // One root projection + the two `{chip}` site projections: each insertion
      // owns one projection, region, owner and range cleanup; the two recipe
      // instances subscribe twice each (title attribute + text).
      expect(result.probes[1]).toMatchObject({
        projections: 3,
        regions: 3,
        owners: 3,
        nodes: 3,
        rangeCleanups: 3,
        subscriptions: 4,
        unsubscribed: 0,
        lineageAccepted: 3,
        lineageRejected: 0,
        disposed: 0,
      });
      // One tone write refreshes BOTH copies (distinct nodes, same signal).
      expect(result.steps[2]?.text).toBe('aredred');
      expect(result.identities.slice(4)).toEqual([true, true, true]);
      // Default dispose keeps the region and closes every instance subscription.
      expect(result.steps[3]?.childCount).toBe(1);
      expect(result.probes[3]).toMatchObject({ disposed: 1, unsubscribed: 4 });
      expect(result.steps[4]?.text).toBe('aredred');
    });

    test('one recipe inserted twice: isolated owners, regions and nodes, both refresh', async () => {
      const result = await runS2bScenario(page, generatedModule(LEAF_SOURCE), 'same-recipe-twice');
      // Creating a recipe allocates no owner, region or DOM (the insertion is
      // the only place those exist).
      expect(result.probes[1]).toEqual(result.probes[0]);
      expect(result.steps[1]?.childCount).toBe(0);
      // Two insertions => two projections/regions/owners/range cleanups/nodes
      // and two write subscriptions; both lineage checks admitted.
      const delta = (index: number): S2bProbe => {
        const after = result.probes[index]!;
        const before = result.probes[index - 1]!;
        return {
          projections: after.projections - before.projections,
          regions: after.regions - before.regions,
          owners: after.owners - before.owners,
          nodes: after.nodes - before.nodes,
          rangeCleanups: after.rangeCleanups - before.rangeCleanups,
          subscriptions: after.subscriptions - before.subscriptions,
          unsubscribed: after.unsubscribed - before.unsubscribed,
          lineageAccepted: after.lineageAccepted - before.lineageAccepted,
          lineageRejected: after.lineageRejected - before.lineageRejected,
          disposed: after.disposed - before.disposed,
        };
      };
      expect(delta(2)).toMatchObject({
        projections: 2,
        regions: 2,
        owners: 2,
        nodes: 2,
        rangeCleanups: 2,
        subscriptions: 2,
        unsubscribed: 0,
        lineageAccepted: 2,
        lineageRejected: 0,
        disposed: 0,
      });
      expect(result.identities.slice(0, 5)).toEqual([true, true, true, true, true]);
      expect(result.steps[2]?.tags).toEqual(['p', 'p']);
      expect(result.steps[2]?.text).toBe('xx');
      // One write refreshes both projections.
      expect(result.steps[3]?.text).toBe('yy');
      expect(result.identities.slice(5)).toEqual([true, true, true]);
    });

    test('disposal isolation: detach dispose removes only its region; default dispose keeps DOM', async () => {
      const result = await runS2bScenario(page, generatedModule(LEAF_SOURCE), 'disposal-isolation');
      expect(result.steps[1]?.childCount).toBe(2);
      // A's detach dispose removes A's region only; B's node stays attached.
      expect(result.steps[2]?.childCount).toBe(1);
      expect(result.steps[2]?.text).toBe('x');
      expect(result.flags.slice(0, 2)).toEqual([true, true]);
      expect(result.probes[2]).toMatchObject({ disposed: 1, unsubscribed: 1 });
      // B keeps refreshing after A is gone.
      expect(result.steps[3]?.text).toBe('y');
      // Default dispose keeps B's node attached (the M04 disconnect path) while
      // releasing its subscription; the subsequent write no longer lands.
      expect(result.steps[4]?.childCount).toBe(1);
      expect(result.steps[4]?.text).toBe('y');
      expect(result.flags[2]).toBe(true);
      expect(result.probes[4]).toMatchObject({ disposed: 2, unsubscribed: 2 });
      expect(result.steps[5]?.text).toBe('y');
    });

    test('owner lineage negatives: cross-owner and dead-owner projections are rejected with codes', async () => {
      const result = await runS2bScenario(page, generatedModule(LEAF_SOURCE), 'lineage');
      expect(result.codes).toEqual([
        'OE_KERNEL_ROOT_NOT_OWNED',
        'OE_KERNEL_DISPOSED',
        'OE_KERNEL_DISPOSED',
      ]);
      // Fail closed BEFORE any owner/region/DOM exists: the parent stays empty
      // and the rejected attempts allocate nothing (recipe creation included);
      // only the rejection counter moves.
      for (const index of [1, 2, 3, 4]) {
        expect(result.steps[index]?.childCount).toBe(0);
        expect(result.probes[index]).toMatchObject({
          projections: 0,
          regions: 0,
          owners: 0,
          nodes: 0,
          rangeCleanups: 0,
          subscriptions: 0,
          unsubscribed: 0,
          lineageAccepted: 0,
          disposed: 0,
        });
      }
      expect(result.probes[1]?.lineageRejected).toBe(0);
      expect(result.probes[2]?.lineageRejected).toBe(1);
      expect(result.probes[3]?.lineageRejected).toBe(2);
      expect(result.probes[4]?.lineageRejected).toBe(3);
      expect(result.probes[4]?.lineageAccepted).toBe(0);
      // Legal projections stay admitted: the definition owner itself, then one
      // of its live descendants.
      expect(result.probes[5]?.lineageAccepted).toBe(1);
      expect(result.probes[6]?.lineageAccepted).toBe(2);
      expect(result.probes[6]?.lineageRejected).toBe(3);
      expect(result.probes[6]?.projections).toBe(2);
      expect(result.steps[6]?.childCount).toBe(2);
      expect(result.steps[6]?.text).toBe('xx');
      expect(result.identities).toEqual([true, true]);
    });

    test('children projection: two sites build two independent instances that both refresh', async () => {
      const result = await runS2bScenario(
        page,
        generatedModule(CHILDREN_SOURCE),
        'children-two-sites',
      );
      // One children recipe, two projection sites: two independent <p> instances
      // in the frame's authored order.
      expect(result.steps[1]?.tags).toEqual(['div', 'p', 'p']);
      expect(result.steps[1]?.text).toBe('11');
      expect(result.identities.slice(0, 5)).toEqual([true, true, true, true, true]);
      // Root App projection + two generated children-site projections: one
      // owner, region, range cleanup and lineage admission each; one Counter
      // subscription per children instance (dynamic child prop reads the parent
      // signal through propDeps).
      expect(result.probes[1]).toMatchObject({
        projections: 3,
        regions: 3,
        owners: 3,
        nodes: 3,
        rangeCleanups: 3,
        subscriptions: 2,
        unsubscribed: 0,
        lineageAccepted: 3,
        lineageRejected: 0,
        disposed: 0,
      });
      // ONE parent signal write refreshes BOTH children instances in place.
      expect(result.steps[2]?.text).toBe('22');
      expect(
        result.steps[2]?.elements
          .filter((element) => element.tag === 'p')
          .map((element) => element.text),
      ).toEqual(['2', '2']);
      expect(result.identities.slice(5)).toEqual([true, true]);
      expect(result.probes[2]).toMatchObject({ projections: 3, subscriptions: 2 });
      // Detach dispose of the root removes both subtrees and closes both child
      // subscriptions; a later write renders nothing.
      expect(result.steps[3]?.childCount).toBe(0);
      expect(result.probes[3]).toMatchObject({ disposed: 1, unsubscribed: 2 });
      expect(result.steps[4]?.text).toBe('');
    });

    test('children projection: disposing one generated site leaves the sibling subtree live', async () => {
      const result = await runS2bScenario(
        page,
        generatedModule(CHILDREN_SOURCE),
        'children-deletion',
        { exposeChildrenProjections: true },
      );
      // The generated module emitted exactly two children projections, and both
      // inserted their own nodes (distinct handles and regions).
      expect(result.identities.slice(0, 5)).toEqual([true, true, true, true, true]);
      expect(result.steps[1]?.tags).toEqual(['div', 'p', 'p']);
      expect(result.steps[1]?.text).toBe('11');
      // dispose(true) on generated site A removes only A's subtree ...
      expect(result.steps[2]?.tags).toEqual(['div', 'p']);
      expect(result.steps[2]?.text).toBe('1');
      expect(result.flags.slice(0, 2)).toEqual([true, true]);
      expect(result.probes[2]).toMatchObject({ disposed: 1, unsubscribed: 1 });
      // ... and generated site B keeps refreshing on the next parent write.
      expect(result.steps[3]?.text).toBe('2');
      expect(result.identities[5]).toBe(true);
      // Default dispose keeps B's node attached (M04 disconnect path) while
      // closing its subscription; the later write no longer lands.
      expect(result.steps[4]?.childCount).toBe(1);
      expect(result.steps[4]?.tags).toEqual(['div', 'p']);
      expect(result.steps[4]?.text).toBe('2');
      expect(result.flags[2]).toBe(true);
      expect(result.probes[4]).toMatchObject({ disposed: 2, unsubscribed: 2 });
      expect(result.steps[5]?.text).toBe('2');
    });

    test('host-root children component without a recipe throws coded OEIR_LEAF_MISSING_CHILDREN', async () => {
      const result = await runS2bScenario(
        page,
        generatedModule(MISSING_CHILDREN_SOURCE),
        'children-missing',
      );
      // The emitted mount pins the children-recipe shape and throws before any
      // DOM; the coded failure is the compiled runtime's plain Error text (no
      // `.code` property), so the code is asserted from the message.
      expect(result.codes).toEqual([null]);
      expect(result.messages[0]).toContain('OEIR_LEAF_MISSING_CHILDREN');
      expect(result.steps[1]?.childCount).toBe(0);
      expect(result.steps[1]?.html).toBe('');
      // Fail closed after the lineage admission and owner/region allocation, with
      // the mount rolled back: no projection, range cleanup, node or
      // subscription; nothing disposed through a projection handle.
      expect(result.probes[1]).toMatchObject({
        projections: 0,
        regions: 1,
        owners: 1,
        nodes: 0,
        rangeCleanups: 0,
        subscriptions: 0,
        unsubscribed: 0,
        lineageAccepted: 1,
        lineageRejected: 0,
        disposed: 0,
      });
    });

    test('unkeyed list: positional identity, authored order, insert/delete content, clean disposal', async () => {
      const result = await runS2bScenario(page, generatedModule(UNKEYED_SOURCE), 'unkeyed-list');
      const liTexts = (index: number): string[] =>
        result.steps[index]!.elements.filter((element) => element.tag === 'li').map(
          (element) => element.text,
        );
      // Empty mount: one list root, one projection.
      expect(result.steps[1]?.tags).toEqual(['ul']);
      expect(result.steps[1]?.text).toBe('');
      expect(result.probes[1]).toMatchObject({
        projections: 1,
        regions: 1,
        owners: 1,
        nodes: 1,
        rangeCleanups: 1,
        subscriptions: 1,
        lineageAccepted: 1,
        lineageRejected: 0,
      });
      // Authored order on mount.
      expect(result.steps[2]?.tags).toEqual(['ul', 'li', 'li', 'li']);
      expect(result.steps[2]?.text).toBe('abc');
      expect(liTexts(2)).toEqual(['a', 'b', 'c']);
      // Append one entry: positions 0-2 keep their content, 'd' lands last.
      expect(result.steps[3]?.tags).toEqual(['ul', 'li', 'li', 'li', 'li']);
      expect(liTexts(3)).toEqual(['a', 'b', 'c', 'd']);
      // Delete + positional reindex: the surviving positions render the NEW
      // items (M06b2c entry-local refresh). Unkeyed means positional identity,
      // so DOM node identity is NOT claimed across this write.
      expect(result.steps[4]?.tags).toEqual(['ul', 'li', 'li']);
      expect(liTexts(4)).toEqual(['b', 'd']);
      expect(result.probes[4]?.projections).toBe(1);
      // Emptying the list keeps the anchor comment inside <ul>; detach dispose
      // removes the whole region and closes the list subscription.
      expect(result.steps[5]?.tags).toEqual(['ul']);
      expect(result.steps[5]?.text).toBe('');
      expect(result.steps[6]?.childCount).toBe(0);
      expect(result.probes[6]).toMatchObject({ disposed: 1, unsubscribed: 1 });
    });

    test('keyed same-key replacement: node identity preserved, item content updated', async () => {
      const result = await runS2bScenario(page, generatedModule(KEYED_SOURCE), 'keyed-replacement');
      const liTexts = (index: number): string[] =>
        result.steps[index]!.elements.filter((element) => element.tag === 'li').map(
          (element) => element.text,
        );
      expect(result.steps[1]?.tags).toEqual(['ul']);
      expect(result.probes[1]).toMatchObject({
        projections: 1,
        regions: 1,
        owners: 1,
        nodes: 1,
        rangeCleanups: 1,
        subscriptions: 1,
        lineageAccepted: 1,
      });
      // Initial keyed entries: one entry per key, authored order.
      expect(liTexts(2)).toEqual(['A', 'B']);
      // Same keys, first label changed: the keyed reuse keeps both <li> nodes
      // and the entry local text refresh re-renders 'B' -> 'A2'.
      expect(result.identities).toEqual([true, true]);
      expect(liTexts(3)).toEqual(['A2', 'B']);
      // No entry was recreated: still exactly the root projection.
      expect(result.probes[3]?.projections).toBe(1);
      // Clean detach disposal of the list region.
      expect(result.steps[4]?.childCount).toBe(0);
      expect(result.probes[4]).toMatchObject({ disposed: 1, unsubscribed: 1 });
    });
  });
}
