import { afterAll, beforeAll, expect, test } from 'vitest';
import type { PageModule, RuntimePage } from './generated-leaf.claim-list-testlib.ts';
import {
  compileFixture,
  createClaimSuite,
  SETUPSUITE_TIMEOUT,
  ssr,
} from './testlib/m08-browser-harness.ts';

const generated = compileFixture(
  `import { signal } from '@openelement/element';
function Destructured({label}) {
  const props = signal(1);
  return <p>{label + props.value}|{props.value + label}</p>;
}
function NoProps() {
  const props = signal(1);
  return <p>{props.value}</p>;
}
function Named(input) {
  const props = signal(1);
  return <p>{input.label + props.value}|{props.value + input.label}</p>;
}
function Snapshot(props) {
  const visible = props.visible;
  const label = props.mark();
  return <section>{visible ? <p>{label}</p> : null}</section>;
}
function Child() {
  return <b>child</b>;
}
function StaticRun() {
  const open = signal(true);
  return <section><Child />{open.value ? <><>A</>B</> : null}<i>after</i></section>;
}
function Guard(props) {
  return <section><span>neighbor</span>{props.explode ? <p title={props.boom}>x</p> : <em>safe</em>}</section>;
}
function Panel(props) {
  const open = signal(true);
  const label = signal('shown');
  const mark = props.mark();
  return <section>{open.value ? <p>{label.value}{mark}</p> : null}<Child /><span>after</span></section>;
}`,
  '/proj/src/claim-condition.tsx',
);

function panelHtml(visible = true): string {
  return ssr(generated.loaded, 'Panel')(
    { mark: () => '!' },
    { bindings: { open: { value: visible }, label: { value: 'shown' } } },
  );
}

const suite = createClaimSuite('condition claim');
beforeAll(suite.setupSuite, SETUPSUITE_TIMEOUT);
afterAll(suite.teardownSuite);

test.each([
  [
    'props and setup',
    `function Row(document) {
    const displayValue = document.label;
    return <p>{displayValue}</p>;
  }`,
  ],
  [
    'a list mapper named props with a live destructured alias',
    `function Row({label: text = 'missing'}) {
      const items = [{id: 1, label: 'inner'}];
      return <div>{items.map(props => {
        const record = {text};
        return <p key={props.id}>{record.text}</p>;
      })}</div>;
    }`,
  ],
  [
    'module host bindings read after the first expression',
    `const displayValue = 'unused';
    const escapeText = 'unused';
    const document = 'unused';
    function Row(props) {
      return <section><i>{props.show}</i><p>{displayValue + escapeText + document}</p></section>;
    }`,
  ],
  [
    'guard locals',
    `function Row(props) {
    if (props.show) {
      const document = props;
      const displayValue = document.label;
      return <p>{displayValue}</p>;
    }
    return <em>hidden</em>;
  }`,
  ],
])('%s cannot capture generated helpers in SSR, mount or claim', async (_, source) => {
  const fixture = compileFixture(source, '/proj/src/row.tsx');
  const props = { show: true, label: 'A & B' };
  const bindings = { displayValue: 'A', escapeText: ' & ', document: 'B' };
  const html = ssr(fixture.loaded, 'Row')(props, { bindings });
  expect(html).toContain('A &amp; B');
  const page = await suite.newPage(fixture);
  try {
    const results = await page.evaluate(
      ({ html, props, bindings }) => {
        const { __oeRuntime: runtime, __oeModule: recipes } = window as unknown as {
          __oeRuntime: RuntimePage;
          __oeModule: PageModule;
        };
        return [false, true].map((claim) => {
          const host = document.createElement('main');
          if (claim) host.innerHTML = html;
          const original = host.querySelector('p');
          const scope = new runtime.LifetimeScope();
          const recipe = recipes.createRowRecipe!(scope, {
            props,
            bindings,
            propsChanged: runtime.signal(0),
          });
          const projection = claim
            ? runtime.claimRecipe(scope, recipe, host)
            : runtime.insertRecipe(scope, recipe, host);
          const row = host.querySelector('p');
          const matched = row?.textContent === props.label && (!claim || row === original);
          projection.dispose(true);
          scope.dispose();
          return matched && !host.hasChildNodes();
        });
      },
      { html, props, bindings },
    );
    expect(results).toEqual([true, true]);
  } finally {
    await page.close();
  }
});

test.each(['Destructured', 'Named', 'NoProps'])(
  '%s keeps a signal named props independent of the props channel',
  async (name) => {
    const html = ssr(generated.loaded, name)({ label: 'A' }, { bindings: { props: { value: 1 } } });
    const page = await suite.newPage(generated);
    try {
      const results = await page.evaluate(
        ({ html, name }) => {
          const { __oeRuntime: runtime, __oeModule: recipes } = window as unknown as {
            __oeRuntime: RuntimePage;
            __oeModule: PageModule;
          };
          return [false, true].map((claim) => {
            const host = document.createElement('main');
            if (claim) host.innerHTML = html;
            const scope = new runtime.LifetimeScope();
            const props = { label: 'A' };
            const propsChanged = runtime.signal(0);
            const count = runtime.signal(1);
            const recipe = recipes[`create${name}Recipe`]!(scope, {
              props,
              propsChanged,
              bindings: { props: count },
            });
            const projection = claim
              ? runtime.claimRecipe(scope, recipe, host)
              : runtime.insertRecipe(scope, recipe, host);
            const text = [host.textContent];
            count.value = 2;
            text.push(host.textContent);
            props.label = 'B';
            propsChanged.value++;
            text.push(host.textContent);
            projection.dispose(true);
            scope.dispose();
            return text;
          });
        },
        { html, name },
      );
      const expected = name === 'NoProps' ? ['1', '2', '2'] : ['A1|1A', 'A2|2A', 'B2|2B'];
      expect(results).toEqual(Array(2).fill(expected));
    } finally {
      await page.close();
    }
  },
);

test('a setup-local condition snapshot survives the claim walk and evaluates setup once', async () => {
  const html = ssr(generated.loaded, 'Snapshot')({ visible: true, mark: () => 'same' });
  const page = await suite.newPage(generated);
  try {
    const result = await page.evaluate((html) => {
      const { __oeRuntime: runtime, __oeModule: recipes } = window as unknown as {
        __oeRuntime: RuntimePage;
        __oeModule: PageModule;
      };
      const host = document.createElement('main');
      host.innerHTML = html;
      const before = host.querySelector('p');
      const observer = new MutationObserver(() => {});
      observer.observe(host, { subtree: true, childList: true, characterData: true });
      let reads = 0;
      const scope = new runtime.LifetimeScope();
      const recipe = recipes.createSnapshotRecipe!(scope, {
        props: { visible: true, mark: () => (reads++, 'same') },
      });
      const projection = runtime.claimRecipe(scope, recipe, host);
      const adopted = before !== null && before === host.querySelector('p');
      const writes = observer.takeRecords().length;
      projection.dispose(true);
      return { reads, adopted, writes, detached: !host.hasChildNodes() };
    }, html);
    expect(result).toEqual({ reads: 1, adopted: true, writes: 0, detached: true });
  } finally {
    await page.close();
  }
});

test('a condition adopts matching nodes, switches around fixed markers, and releases its branch', async () => {
  const html = panelHtml();
  const page = await suite.newPage(generated);
  try {
    const result = await page.evaluate((html) => {
      const { __oeRuntime: runtime, __oeModule: recipes } = window as unknown as {
        __oeRuntime: RuntimePage;
        __oeModule: PageModule;
      };
      const host = document.createElement('main');
      host.innerHTML = html;
      const section = host.firstElementChild!;
      const [anchor, initial, end, child, after] = section.childNodes;
      const open = runtime.signal(true);
      const label = runtime.signal('shown');
      const owner = new runtime.LifetimeScope();
      const recipe = recipes.createPanelRecipe!(owner, {
        props: { mark: () => '!' },
        bindings: { open, label },
      });
      const observer = new MutationObserver(() => {});
      observer.observe(host, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      runtime.runtimeProbe.reset();
      const projection = runtime.claimRecipe(owner, recipe, host);
      const clean = observer.takeRecords().length === 0 && section.querySelector('p') === initial;
      open.value = false;
      const empty = section.querySelector('p') === null;
      const unsubscribedOnSwitch = runtime.runtimeProbe.snapshot().unsubscribed;
      open.value = true;
      const replacement = section.querySelector('p');
      label.value = 'updated';
      const restored = replacement !== initial && replacement?.textContent === 'updated!';
      const siblingsPreserved =
        [...section.childNodes].every(
          (node, index) => node === [anchor, replacement, end, child, after][index],
        ) && section.childNodes.length === 5;
      projection.dispose(false);
      const probe = runtime.runtimeProbe.snapshot();
      label.value = 'after dispose';
      return {
        clean,
        empty,
        restored,
        siblingsPreserved,
        unsubscribedOnSwitch,
        cleanup: probe.subscriptions === probe.unsubscribed,
        kept: host.firstChild === section && replacement?.textContent === 'updated!',
      };
    }, html);
    expect(result).toEqual({
      clean: true,
      empty: true,
      restored: true,
      siblingsPreserved: true,
      unsubscribedOnSwitch: 1,
      cleanup: true,
      kept: true,
    });
  } finally {
    await page.close();
  }
});

test.each(['root tail', 'nested child'] as const)(
  'a late %s mismatch discards queued activation and allows a fresh claim',
  async (mismatch) => {
    const html = panelHtml(false);
    const page = await suite.newPage(generated);
    try {
      const result = await page.evaluate(
        ({ html, mismatch }) => {
          const { __oeRuntime: runtime, __oeModule: recipes } = window as unknown as {
            __oeRuntime: RuntimePage;
            __oeModule: PageModule;
          };
          const host = document.createElement('main');
          host.innerHTML = html;
          const root = host.firstElementChild!;
          const child = root.querySelector('b')!;
          const extra = document.createElement('i');
          if (mismatch === 'root tail') host.append(extra);
          else child.replaceWith(extra);
          const before = host.innerHTML;
          const owner = new runtime.LifetimeScope();
          const open = runtime.signal(true);
          const label = runtime.signal('shown');
          let reads = 0;
          const recipe = recipes.createPanelRecipe!(owner, {
            props: { mark: () => (reads++, '!') },
            bindings: { open, label },
          });
          const observer = new MutationObserver(() => {});
          observer.observe(host, { subtree: true, childList: true, characterData: true });
          runtime.runtimeProbe.reset();
          let code: unknown;
          try {
            runtime.claimRecipe(owner, recipe, host);
          } catch (error) {
            code = (error as { code?: string }).code;
          }
          const failed = {
            code,
            reads,
            writes: observer.takeRecords().length,
            subscriptions: runtime.runtimeProbe.snapshot().subscriptions,
            untouched: host.firstElementChild === root && host.innerHTML === before,
          };
          if (mismatch === 'root tail') extra.remove();
          else extra.replaceWith(child);
          const projection = runtime.claimRecipe(owner, recipe, host);
          label.value = 'live';
          const recovered = root.querySelector('p')?.textContent === 'live!' && reads === 2;
          projection.dispose(true);
          const probe = runtime.runtimeProbe.snapshot();
          return {
            failed,
            recovered,
            detached: !host.hasChildNodes(),
            cleanup: probe.subscriptions === probe.unsubscribed,
          };
        },
        { html, mismatch },
      );
      expect(result).toEqual({
        failed: {
          code: 'OEIR_LEAF_CLAIM_MISMATCH',
          reads: 1,
          writes: 0,
          subscriptions: 0,
          untouched: true,
        },
        recovered: true,
        detached: true,
        cleanup: true,
      });
    } finally {
      await page.close();
    }
  },
);

test('a throwing condition activation keeps the borrowed region and releases subscriptions', async () => {
  const html = panelHtml();
  const page = await suite.newPage(generated);
  try {
    const result = await page.evaluate((html) => {
      const { __oeRuntime: runtime, __oeModule: recipes } = window as unknown as {
        __oeRuntime: RuntimePage;
        __oeModule: PageModule;
      };
      const host = document.createElement('main');
      host.innerHTML = html;
      const branch = host.querySelector('p');
      const owner = new runtime.LifetimeScope();
      const open = runtime.signal(true);
      const label = {
        get value() {
          throw new Error('condition activation');
        },
      };
      const recipe = recipes.createPanelRecipe!(owner, {
        props: { mark: () => '!' },
        bindings: { open, label },
      });
      runtime.runtimeProbe.reset();
      let message: string | undefined;
      try {
        runtime.claimRecipe(owner, recipe, host);
      } catch (error) {
        message = (error as Error).message;
      }
      const probe = runtime.runtimeProbe.snapshot();
      return {
        message,
        clean: host.querySelector('p') === branch && host.innerHTML === html,
        released: probe.subscriptions === probe.unsubscribed,
      };
    }, html);
    expect(result).toEqual({ message: 'condition activation', clean: true, released: true });
  } finally {
    await page.close();
  }
});

test('mount and SSR agree on one static text run after a component in the shared claim cursor', async () => {
  const html = ssr(generated.loaded, 'StaticRun')({}, { bindings: { open: { value: true } } });
  const page = await suite.newPage(generated);
  try {
    const result = await page.evaluate((html) => {
      const { __oeRuntime: runtime, __oeModule: recipes } = window as unknown as {
        __oeRuntime: RuntimePage;
        __oeModule: PageModule;
      };
      const owner = new runtime.LifetimeScope();
      const open = runtime.signal(true);
      const recipe = recipes.createStaticRunRecipe!(owner, { props: {}, bindings: { open } });
      const host = document.createElement('main');
      const run = () =>
        [...host.firstElementChild!.childNodes].filter((node) => node instanceof Text);
      const mounted = runtime.insertRecipe(owner, recipe, host);
      const mountText = run().map((node) => node.data);
      const sameBytes = host.innerHTML === html;
      mounted.dispose(true);
      host.innerHTML = html;
      const [parsed] = run();
      const [child, anchor, text, end, tail] = host.firstElementChild!.childNodes;
      const observer = new MutationObserver(() => {});
      observer.observe(host, { subtree: true, childList: true, characterData: true });
      const claimed = runtime.claimRecipe(owner, recipe, host);
      const adopted = run().length === 1 && parsed === run()[0] && parsed === text;
      const claimWrites = observer.takeRecords().length;
      open.value = false;
      const after = [...host.firstElementChild!.childNodes];
      const sharedOrder =
        after.length === 4 &&
        after.every((node, index) => node === [child, anchor, end, tail][index]);
      claimed.dispose(true);
      return { mountText, sameBytes, adopted, claimWrites, sharedOrder };
    }, html);
    expect(result).toEqual({
      mountText: ['AB'],
      sameBytes: true,
      adopted: true,
      claimWrites: 0,
      sharedOrder: true,
    });
  } finally {
    await page.close();
  }
});

test('mount recovers from a throwing branch update with neighbors intact', async () => {
  const page = await suite.newPage(generated);
  try {
    const result = await page.evaluate(() => {
      const { __oeRuntime: runtime, __oeModule: recipes } = window as unknown as {
        __oeRuntime: RuntimePage;
        __oeModule: PageModule;
      };
      const owner = new runtime.LifetimeScope();
      const revision = runtime.signal(0);
      const props = {
        explode: false,
        get boom() {
          throw new Error('branch update');
        },
      };
      const host = document.createElement('main');
      const recipe = recipes.createGuardRecipe!(owner, {
        props,
        propsChanged: revision,
        bindings: {},
      });
      const mounted = runtime.insertRecipe(owner, recipe, host);
      const neighbor = host.querySelector('span');
      props.explode = true;
      let message: string | undefined;
      try {
        revision.value++;
      } catch (error) {
        message = (error as Error).message;
      }
      const afterError = host.textContent;
      props.explode = false;
      revision.value++;
      const recovered =
        host.textContent === 'neighborsafe' && host.querySelector('span') === neighbor;
      mounted.dispose(true);
      return { message, afterError, recovered, detached: !host.hasChildNodes() };
    });
    expect(result).toEqual({
      message: 'branch update',
      afterError: 'neighbor',
      recovered: true,
      detached: true,
    });
  } finally {
    await page.close();
  }
});
