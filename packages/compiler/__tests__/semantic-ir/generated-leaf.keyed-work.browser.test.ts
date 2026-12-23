/**
 * Deterministic keyed-list work inside real Chromium. Show the per-operation
 * measurements by adding --disable-console-intercept to the compiler test.
 * DOM counts include detached construction, wire markers and node moves.
 */
import { afterAll, beforeAll, expect, test } from 'vitest';
import {
  SETUPSUITE_TIMEOUT,
  fixture,
  page,
  prepare,
  setupSuite,
  ssr,
  teardownSuite,
  type PageModule,
  type RuntimePage,
} from './generated-leaf.claim-list-testlib.ts';

const SOURCE = (body: string) => `import { signal } from '@openelement/element';
function KeyedWork(props) {
  const items = signal([]);
  const open = signal(true);
  return <section>
    {open.value ? <b data-probe-branch="">open</b> : <i data-probe-branch="">closed</i>}
    <ul>{items.value.map((item) => <li key={item.key} data-id={item.id}>${body}</li>)}</ul>
  </section>;
}
`;

// The authored getters count expression evaluations. These two probes see the
// previous-entry key reads, which are private to the generated matcher.
function instrumentMatcher(module: string): string {
  const sites = [
    ['if (entry !== undefined && entry.key === key)', 'positions += Number(entry !== undefined)'],
    ['const key = entries[index][field];', 'indexed++'],
  ] as const;
  for (const [site, counter] of sites) {
    expect(module.split(site), site).toHaveLength(2);
    module = module.replace(site, `window.__oeKeyedWork.${counter}; ${site}`);
  }
  return module;
}

beforeAll(setupSuite, SETUPSUITE_TIMEOUT);
afterAll(teardownSuite);

test.each(['mount', 'claim', 'mount with entry condition'] as const)(
  '1,000 keyed rows in Chromium (%s)',
  async (mode) => {
    // Conditions inside a keyed row are currently mount-only. Keep the
    // claimable fixture identical apart from the entry body.
    const conditional = mode === 'mount with entry condition';
    const generated = fixture(
      SOURCE(
        conditional
          ? '{item.enabled ? <span data-row-branch=""><input />{item.label}</span> : null}'
          : '{item.label}',
      ),
    );
    const original = Array.from({ length: 1000 }, (_, key) => ({
      key,
      enabled: true,
      id: String(key),
      label: `Row ${key}`,
    }));
    const html =
      mode === 'claim'
        ? ssr(generated.loaded, 'KeyedWork')(
            {},
            {
              bindings: { items: { value: original }, open: { value: true } },
            },
          )
        : '';
    await prepare({ ...generated, module: instrumentMatcher(generated.module) });
    try {
      const result = await page.evaluate(
        ({ html, original, mode }) => {
          const keyReads = { positions: 0, indexed: 0 };
          const globals = window as unknown as {
            __oeRuntime: RuntimePage;
            __oeModule: PageModule;
            __oeKeyedWork: typeof keyReads;
          };
          globals.__oeKeyedWork = keyReads;
          const runtime = globals.__oeRuntime;
          const host = document.createElement('main');
          if (mode === 'claim') host.innerHTML = html;
          document.body.append(host);
          const rows = () => [...host.querySelectorAll('li')];
          const borrowed = rows();
          const branch = () => host.querySelector('[data-probe-branch]');
          const borrowedBranch = branch();

          const evaluations = { keys: 0, attributes: 0, labels: 0, conditions: 0 };
          const instrumentRow = (data: (typeof original)[number]) => ({
            data,
            get key() {
              evaluations.keys++;
              return data.key;
            },
            get id() {
              evaluations.attributes++;
              return data.id;
            },
            get enabled() {
              evaluations.conditions++;
              return data.enabled;
            },
            get label() {
              evaluations.labels++;
              return data.label;
            },
          });
          const items = runtime.signal(original.map(instrumentRow));
          const open = runtime.signal(true);
          const scope = new runtime.LifetimeScope();
          const recipe = globals.__oeModule.createKeyedWorkRecipe!(scope, {
            props: {},
            bindings: { items, open },
          });

          const observer = new MutationObserver(() => {});
          const watch = { subtree: true, childList: true, attributes: true, characterData: true };
          observer.observe(host, watch);
          const created = { rows: 0, branches: 0, rowBranches: 0 };
          let mountedAttributeReads = 0;
          const getAttribute = Element.prototype.getAttribute;
          Element.prototype.getAttribute = function (name) {
            if (name === 'data-id') mountedAttributeReads++;
            return getAttribute.call(this, name);
          };
          const createElement = document.createElement;
          const createTextNode = document.createTextNode;
          // Newly created nodes are detached while their first bindings run.
          // Observe from creation to count those writes during mount as well.
          document.createElement = ((tag, options) => {
            const element = createElement.call(document, tag, options);
            observer.observe(element, watch);
            if (tag === 'li') created.rows++;
            if (tag === 'b' || tag === 'i') created.branches++;
            if (tag === 'span') created.rowBranches++;
            return element;
          }) as typeof document.createElement;
          document.createTextNode = (data) => {
            const text = createTextNode.call(document, data);
            observer.observe(text, { characterData: true });
            return text;
          };

          const readCounts = () => {
            const dom = { attributes: 0, text: 0, addedNodes: 0, removedNodes: 0 };
            const destroyed = { rows: 0, branches: 0, rowBranches: 0 };
            for (const record of observer.takeRecords()) {
              if (record.type === 'attributes') dom.attributes++;
              if (record.type === 'characterData') dom.text++;
              dom.addedNodes += record.addedNodes.length;
              dom.removedNodes += record.removedNodes.length;
              for (const node of record.removedNodes) {
                // Moves also have removal records. The moved nodes are still live.
                if (!(node instanceof Element) || node.isConnected) continue;
                if (node.matches('li')) destroyed.rows++;
                if (node.matches('[data-probe-branch]')) destroyed.branches++;
                if (node.matches('[data-row-branch]')) destroyed.rowBranches++;
              }
            }
            const counts = {
              ...keyReads,
              evaluations: { ...evaluations },
              dom,
              created: { ...created },
              destroyed,
            };
            keyReads.positions = keyReads.indexed = 0;
            evaluations.keys =
              evaluations.attributes =
              evaluations.labels =
              evaluations.conditions =
                0;
            created.rows = created.branches = created.rowBranches = 0;
            return counts;
          };

          try {
            const projection =
              mode === 'claim'
                ? runtime.claimRecipe(scope, recipe, host)
                : runtime.insertRecipe(scope, recipe, host);
            const initial = { ...readCounts(), attributeReads: mountedAttributeReads };
            const initialRows = rows();
            const initialBranch = branch();
            const sameOutput = () => {
              const current = rows();
              return (
                current.length === items.value.length &&
                items.value.every(({ data }, index) => {
                  const row = current[index];
                  return (
                    row === initialRows[data.key] &&
                    row?.getAttribute('data-id') === data.id &&
                    row.textContent === data.label
                  );
                })
              );
            };
            const seeded =
              sameOutput() &&
              (mode !== 'claim' ||
                (borrowedBranch === initialBranch &&
                  borrowed.every((row, index) => row === initialRows[index])));

            const input = initialRows[0]?.querySelector('input');
            if (input) {
              input.value = 'typed';
              input.focus();
              input.setSelectionRange(1, 3);
            }
            const focusedBeforeUpdate = input !== null && document.activeElement === input;
            items.value = items.value.map((row, index) =>
              index % 10 === 0 ? instrumentRow({ ...row.data, label: `${row.data.label}!` }) : row,
            );
            const update100 = readCounts();
            const replaced = sameOutput();
            const updatedInput = initialRows[0]?.querySelector('input');
            const focus =
              input && updatedInput
                ? {
                    focusedBeforeUpdate,
                    sameInput: updatedInput === input,
                    keepsValue: updatedInput.value === 'typed',
                    keepsFocus: document.activeElement === updatedInput,
                    keepsSelection:
                      updatedInput.selectionStart === 1 && updatedInput.selectionEnd === 3,
                  }
                : null;

            items.value[0]!.data.label = 'Mutated';
            items.value[0]!.data.id = 'Mutated ID';
            items.value = items.value.slice();
            const updateSameObject = readCounts();
            const mutated = sameOutput();

            initialRows[0]!.setAttribute('data-id', 'outside edit');
            observer.takeRecords();
            items.value = items.value.slice();
            const repair = readCounts();
            const repaired = sameOutput();

            const swapped = items.value.slice();
            [swapped[1], swapped[998]] = [swapped[998]!, swapped[1]!];
            items.value = swapped;
            const swap = readCounts();
            const moved = sameOutput();

            items.value = items.value.filter((row) => row.data.key !== 5);
            const remove = readCounts();
            const removed = sameOutput() && !initialRows[5]!.isConnected;

            const keptBranch = branch() === initialBranch && initialBranch?.textContent === 'open';
            open.value = false;
            const toggle = readCounts();
            const toggled =
              branch()?.textContent === 'closed' && !initialBranch?.isConnected && sameOutput();

            projection.dispose(true);
            return {
              counts: { initial, update100, updateSameObject, repair, swap, remove, toggle },
              focus,
              behavior: {
                seeded,
                replaced,
                mutated,
                repaired,
                moved,
                removed,
                keptBranch,
                toggled,
              },
            };
          } finally {
            Element.prototype.getAttribute = getAttribute;
            document.createElement = createElement;
            document.createTextNode = createTextNode;
            observer.disconnect();
            scope.dispose();
            host.remove();
          }
        },
        { html, original, mode },
      );

      console.log(
        `[keyed-work] ${mode} ${JSON.stringify({ ...result.counts, focus: result.focus })}`,
      );
      const { initial, update100, updateSameObject, repair, swap, remove, toggle } = result.counts;
      // Initial text belongs in createTextNode, without a second characterData write.
      if (mode === 'mount') expect(initial.dom.text).toBe(0);
      if (mode !== 'claim') expect(initial.attributeReads).toBe(0);
      expect(initial.created.rows).toBe(mode === 'claim' ? 0 : 1000);
      expect(remove.destroyed.rows).toBe(1);
      expect(toggle).toMatchObject({ created: { branches: 1 }, destroyed: { branches: 1 } });
      if (mode === 'claim') {
        expect(initial.dom).toEqual({ attributes: 0, text: 0, addedNodes: 0, removedNodes: 0 });
      }
      if (conditional) {
        expect(initial.created.rowBranches).toBe(1000);
        expect(result.focus).toEqual({
          focusedBeforeUpdate: true,
          sameInput: true,
          keepsValue: true,
          keepsFocus: true,
          keepsSelection: true,
        });
        expect(update100).toMatchObject({
          dom: { attributes: 0, text: 100, addedNodes: 0, removedNodes: 0 },
          created: { rowBranches: 0 },
          destroyed: { rowBranches: 0 },
        });
      } else {
        expect(update100.dom).toEqual({ attributes: 0, text: 100, addedNodes: 0, removedNodes: 0 });
        expect(updateSameObject.dom).toEqual({
          attributes: 1,
          text: 1,
          addedNodes: 0,
          removedNodes: 0,
        });
        expect(repair.dom).toEqual({ attributes: 1, text: 0, addedNodes: 0, removedNodes: 0 });
        expect(swap.dom).toEqual({ attributes: 0, text: 0, addedNodes: 4, removedNodes: 4 });
        expect(remove.dom).toEqual({ attributes: 0, text: 0, addedNodes: 0, removedNodes: 2 });
      }

      expect(result.behavior).toEqual({
        seeded: true,
        replaced: true,
        mutated: true,
        repaired: true,
        moved: true,
        removed: true,
        keptBranch: true,
        toggled: true,
      });
    } finally {
      await page.close();
    }
  },
);

test('a retained row arm keeps child state, repairs live bindings and releases on switch or error', async () => {
  const generated = fixture(
    SOURCE(
      '{item.enabled ? <article data-id={item.id} data-site={item.tag`attr`} title="authored"><oe-keyed-state /><input value="seed" /><h2>{item.label}{(item.tag`text`).suffix}</h2></article> : <i>off<input value={item.label} /></i>}',
    ),
  );
  await prepare(generated);
  try {
    const result = await page.evaluate(() => {
      const { __oeRuntime: runtime, __oeModule: factories } = window as unknown as {
        __oeRuntime: RuntimePage;
        __oeModule: PageModule;
      };
      const lifecycle = { constructed: 0, connected: 0, disconnected: 0 };
      class Child extends HTMLElement {
        draft = '';
        constructor() {
          super();
          lifecycle.constructed++;
        }
        connectedCallback() {
          lifecycle.connected++;
        }
        disconnectedCallback() {
          lifecycle.disconnected++;
        }
      }
      customElements.define('oe-keyed-state', Child);
      const host = document.createElement('main');
      document.body.append(host);
      const sites = new Set<readonly string[]>();
      const row = {
        key: 0,
        enabled: false,
        id: 'initial',
        label: 'Initial',
        tag(strings: TemplateStringsArray) {
          sites.add(strings.raw);
          return { suffix: '' };
        },
      };
      const items = runtime.signal([row]);
      const scope = new runtime.LifetimeScope();
      const recipe = factories.createKeyedWorkRecipe!(scope, {
        props: {},
        bindings: { items, open: runtime.signal(true) },
      });
      const projection = runtime.insertRecipe(scope, recipe, host);

      const entry = host.querySelector('li')!;
      const initialControl = entry.querySelector('input')!;
      const startsClosed = entry.textContent === 'off' && initialControl.value === 'Initial';
      row.label = 'Still off';
      items.value = [row];
      const updatedControl = entry.querySelector('input')!;
      const propertyArmRebuilt =
        updatedControl !== initialControl && updatedControl.value === 'Still off';
      row.enabled = true;
      items.value = [row];
      const firstBranch = entry.querySelector('article')!;
      const child = firstBranch.querySelector('oe-keyed-state') as Child;
      child.draft = 'draft';
      const control = firstBranch.querySelector('input')!;
      const startsSeeded = control.value === 'seed' && control.defaultValue === 'seed';
      control.value = 'typed';

      // The item is still the same object, and the two bindings see both a
      // changed model and the live DOM edits on the retained branch.
      row.label = 'Updated';
      row.id = 'updated';
      items.value = [row];
      firstBranch.setAttribute('data-id', 'outside');
      firstBranch.querySelector('h2')!.firstChild!.nodeValue = 'outside';
      items.value = [row];
      const repaired =
        firstBranch === entry.querySelector('article') &&
        firstBranch.getAttribute('data-id') === 'updated' &&
        firstBranch.textContent === 'Updated' &&
        firstBranch.querySelector('oe-keyed-state') === child &&
        child.draft === 'draft';
      const retainsDirtyValue =
        firstBranch.querySelector('input') === control &&
        control.value === 'typed' &&
        control.defaultValue === 'seed';
      const retainedLifecycle = { ...lifecycle };

      // Retained mounted bindings address their original nodes. Replacing a
      // descendant or editing a literal attribute does not rebuild the arm.
      const boundHeading = firstBranch.querySelector('h2')!;
      const outsideHeading = document.createElement('h2');
      outsideHeading.textContent = 'outside descendant';
      boundHeading.replaceWith(outsideHeading);
      firstBranch.title = 'outside static attribute';
      row.label = 'New binding value';
      items.value = [row];
      const leavesNestedStructureAndStaticAttributes =
        entry.querySelector('article') === firstBranch &&
        firstBranch.querySelector('h2') === outsideHeading &&
        outsideHeading.textContent === 'outside descendant' &&
        boundHeading.textContent === 'New binding value' &&
        firstBranch.title === 'outside static attribute';
      row.label = 'Updated';

      const failure = new Error('row label failure');
      let catchesOriginal = false;
      try {
        items.value = [
          {
            ...row,
            get label() {
              throw failure;
            },
          },
        ];
      } catch (error) {
        catchesOriginal = error === failure;
      }
      const clearedOnError = !firstBranch.isConnected && entry.textContent === '';

      items.value = [row];
      const recoveredChild = entry.querySelector('oe-keyed-state') as Child;
      const recovered =
        entry.textContent === 'Updated' &&
        recoveredChild instanceof Child &&
        recoveredChild !== child &&
        recoveredChild.draft === '';

      // A top-level arm node removed by outside code needs the regular
      // placement path even if the authored predicate still selects that arm.
      entry.querySelector('article')!.remove();
      items.value = [row];
      const repairedChild = entry.querySelector('oe-keyed-state') as Child;
      const reattached =
        repairedChild instanceof Child &&
        repairedChild !== recoveredChild &&
        repairedChild.isConnected &&
        entry.textContent === 'Updated' &&
        entry.querySelector('article')!.title === 'authored';

      const beforeSwitch = entry.querySelector('input')!;
      beforeSwitch.value = 'second draft';
      row.enabled = false;
      items.value = [row];
      const closes =
        entry.textContent === 'off' &&
        !repairedChild.isConnected &&
        !beforeSwitch.isConnected &&
        host.querySelector('li') === entry;
      row.enabled = true;
      items.value = [row];
      const reopened = entry.querySelector('input')!;
      const resetsWhenReopened =
        reopened !== beforeSwitch && reopened.value === 'seed' && reopened.defaultValue === 'seed';
      projection.dispose(true);
      scope.dispose();
      const disposed = host.childNodes.length === 0;
      host.remove();
      return {
        templateSites: sites.size,
        startsClosed,
        propertyArmRebuilt,
        startsSeeded,
        repaired,
        retainsDirtyValue,
        retainedLifecycle,
        leavesNestedStructureAndStaticAttributes,
        catchesOriginal,
        clearedOnError,
        recovered,
        reattached,
        closes,
        resetsWhenReopened,
        disposed,
        lifecycle,
      };
    });
    expect(result).toEqual({
      templateSites: 2,
      startsClosed: true,
      propertyArmRebuilt: true,
      startsSeeded: true,
      repaired: true,
      retainsDirtyValue: true,
      retainedLifecycle: { constructed: 1, connected: 1, disconnected: 0 },
      leavesNestedStructureAndStaticAttributes: true,
      catchesOriginal: true,
      clearedOnError: true,
      recovered: true,
      reattached: true,
      closes: true,
      resetsWhenReopened: true,
      disposed: true,
      lifecycle: { constructed: 4, connected: 4, disconnected: 4 },
    });
  } finally {
    await page.close();
  }
});

test.each(['native', 'fallback'] as const)(
  'moving a focused keyed row with %s placement',
  async (placement) => {
    await prepare(fixture(SOURCE('<oe-keyed-move /><input />{item.label}')));
    try {
      const result = await page.evaluate((placement) => {
        const { __oeRuntime: runtime, __oeModule: factories } = window as unknown as {
          __oeRuntime: RuntimePage;
          __oeModule: PageModule;
        };
        const lifecycle = { connected: 0, moved: 0, disconnected: 0 };
        customElements.define(
          'oe-keyed-move',
          class extends HTMLElement {
            connectedCallback() {
              lifecycle.connected++;
            }
            connectedMoveCallback() {
              lifecycle.moved++;
            }
            disconnectedCallback() {
              lifecycle.disconnected++;
            }
          },
        );
        const host = document.createElement('main');
        document.body.append(host);
        const first = { key: 1, id: 'first', label: 'First' };
        const second = { key: 2, id: 'second', label: 'Second' };
        const items = runtime.signal([first, second]);
        const scope = new runtime.LifetimeScope();
        const recipe = factories.createKeyedWorkRecipe!(scope, {
          props: {},
          bindings: { items, open: runtime.signal(true) },
        });
        const projection = runtime.insertRecipe(scope, recipe, host);

        const list = host.querySelector('ul')!;
        const supportsMove = typeof list.moveBefore === 'function';
        if (placement === 'fallback')
          Object.defineProperty(list, 'moveBefore', { value: undefined });
        const [firstRow, secondRow] = list.querySelectorAll('li');
        const input = firstRow!.querySelector('input')!;
        input.value = 'draft';
        input.focus();
        input.setSelectionRange(1, 3);
        const startedFocused = document.activeElement === input;

        let blurs = 0;
        input.addEventListener('blur', () => blurs++);
        // Fallback placement must leave the active row attached throughout.
        items.value = [second, first];
        const result = {
          supportsMove,
          startedFocused,
          blurs,
          orderAndIdentity:
            list.firstElementChild === secondRow && list.lastElementChild === firstRow,
          sameInput: firstRow!.querySelector('input') === input,
          focused: document.activeElement === input,
          value: input.value,
          selection: [input.selectionStart, input.selectionEnd],
          lifecycle: { ...lifecycle },
        };
        projection.dispose(true);
        scope.dispose();
        host.remove();
        return result;
      }, placement);
      const native = placement === 'native';
      expect(result).toMatchObject({
        supportsMove: true,
        startedFocused: true,
        orderAndIdentity: true,
        sameInput: true,
        focused: true,
        blurs: 0,
        value: 'draft',
        lifecycle: native
          ? { connected: 2, moved: 1, disconnected: 0 }
          : { connected: 3, moved: 0, disconnected: 1 },
      });
      expect(result.selection).toEqual([1, 3]);
    } finally {
      await page.close();
    }
  },
);

test('mount-only lists scan for a following sibling only when placement needs it', async () => {
  await prepare(
    fixture(`import { signal } from '@openelement/element';
function List() {
  const items = signal([]);
  const rows = <ul>{items.value.map(item => <li key={item.id}>{item.label}</li>)}<li>end</li></ul>;
  return <div>{rows}</div>;
}`),
  );
  try {
    const result = await page.evaluate(() => {
      const { __oeRuntime: runtime, __oeModule: factories } = window as unknown as {
        __oeRuntime: RuntimePage;
        __oeModule: PageModule;
      };
      const scope = new runtime.LifetimeScope();
      const host = document.createElement('main');
      const initial = ['a', 'b', 'a', 'c', 'd'].map((id, index) => ({ id, label: String(index) }));
      const items = runtime.signal(initial);
      try {
        const recipe = factories.createListRecipe!(scope, { props: {}, bindings: { items } });
        runtime.insertRecipe(scope, recipe, host);
        const list = host.querySelector('ul')!;
        const original = [...list.children];
        // A non-wire list has to find its tail from the anchor before placement.
        const next = Object.getOwnPropertyDescriptor(Node.prototype, 'nextSibling')!.get!;
        let scans = 0;
        Object.defineProperty(list.firstChild!, 'nextSibling', {
          get() {
            scans++;
            return next.call(this);
          },
        });
        const snapshot = () => ({
          rows: [...list.children].map((el) => original.indexOf(el)),
          text: list.textContent,
          scans,
        });
        const [a, b, duplicate, c, d] = initial;
        // Reorder the middle while retaining the first and last entries.
        items.value = [a!, c!, duplicate!, b!, d!];
        const middleSwap = snapshot();
        // Matching tail identity is not sufficient once its node is detached.
        original[4]!.remove();
        items.value = initial.slice();
        const detachedTail = snapshot();
        duplicate!.label = 'changed';
        items.value = [a!, duplicate!, d!];
        const removed = snapshot();
        items.value = [c!, a!, duplicate!, d!];
        const prepended = snapshot();
        items.value = [d!, a!];
        const reordered = snapshot();
        original[0]!.remove();
        items.value = [a!];
        const repaired = snapshot();
        items.value = [];
        const cleared = snapshot();
        items.value = [c!];
        return {
          middleSwap,
          detachedTail,
          removed,
          prepended,
          reordered,
          repaired,
          cleared,
          appended: snapshot(),
        };
      } finally {
        scope.dispose();
      }
    });
    expect(result).toEqual({
      middleSwap: { rows: [0, 3, 2, 1, 4, 5], text: '03214end', scans: 0 },
      detachedTail: { rows: [0, 1, 2, 3, 4, 5], text: '01234end', scans: 1 },
      removed: { rows: [0, 2, 4, 5], text: '0changed4end', scans: 1 },
      prepended: { rows: [-1, 0, 2, 4, 5], text: '30changed4end', scans: 1 },
      reordered: { rows: [4, 0, 5], text: '40end', scans: 2 },
      repaired: { rows: [0, 5], text: '0end', scans: 3 },
      cleared: { rows: [5], text: 'end', scans: 3 },
      appended: { rows: [-1, 5], text: '3end', scans: 4 },
    });
  } finally {
    await page.close();
  }
});
