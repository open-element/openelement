/**
 * Corrupt the parsed condition, list and directory wire and check that the
 * structural claim fails before activation or DOM writes.
 */

import type { PageModule, RuntimePage } from './generated-leaf.claim-list-testlib.ts';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  createClaimSuite,
  compileFixture,
  SETUPSUITE_TIMEOUT,
  ssr,
} from './testlib/m08-browser-harness.ts';

const FILE = '/proj/src/m08-4-claim-negatives.tsx';

const CONDITION_SOURCE = `import { signal } from '@openelement/element';
function Gate(props) {
  const open = signal(true);
  return <div><span class="before">before</span>{open.value ? <p class="on">open</p> : <em class="off">closed</em>}<span class="after">after</span></div>;
}
`;

const LIST_SOURCE = `import { signal } from '@openelement/element';
function Ledger(props) {
  const items = signal([{ id: 'a', label: 'A' }, { id: 'c', label: 'C' }]);
  return <ul>{items.value.map((item) => <li key={item.id}><b>{item.label}</b>: <i>{item.id}</i></li>)}</ul>;
}
`;

const NESTED_DIRECTORY_SOURCE = `import { signal } from '@openelement/element';
function Nested(props) {
  const label = signal('x');
  return <section>
    <div class="panel" data-kind="nested">
      <span data-a="1" data-b="2">alpha</span>
      <span data-c="3">beta</span>
    </div>
    <p>{label.value}</p>
  </section>;
}
`;

const { setupSuite, teardownSuite, newPage } = createClaimSuite('M08-4 negatives');
beforeAll(setupSuite, SETUPSUITE_TIMEOUT);
afterAll(teardownSuite);

interface Corruption {
  label: string;
  html: string;
  code?: string;
  detail: string;
  path: string;
}

function fixture(source: string, component: string, binding: string, seed: unknown) {
  const compiled = compileFixture(source, FILE);
  const html = ssr(compiled.loaded, component)({}, { bindings: { [binding]: { value: seed } } });
  return { compiled, component, binding, seed, html };
}

async function verifyRejected(
  { compiled, component, binding, seed }: ReturnType<typeof fixture>,
  cases: Corruption[],
): Promise<void> {
  const page = await newPage(compiled);
  try {
    const results = await page.evaluate(
      ({ component, binding, seed, cases }) => {
        const { __oeRuntime: runtime, __oeModule: factories } = window as unknown as {
          __oeRuntime: RuntimePage;
          __oeModule: PageModule;
        };
        return cases.map(({ html, ...expected }) => {
          const host = document.createElement('div');
          document.body.replaceChildren(host);
          host.innerHTML = html;
          const root = host.firstChild!;
          const beforeNodes = [...root.childNodes];
          const beforeHtml = host.innerHTML;
          const scope = new runtime.LifetimeScope();
          const recipe = factories[`create${component}Recipe`]!(scope, {
            props: {},
            bindings: { [binding]: runtime.signal(seed) },
            propsChanged: runtime.signal(0),
          });
          // The claim is synchronous. Drain records before disposing its owner.
          const observer = new MutationObserver(() => {});
          observer.observe(host, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
          });
          runtime.runtimeProbe.reset();
          try {
            runtime.claimRecipe(scope, recipe, host);
          } catch (caught) {
            const failure = caught as { code?: string; message?: string };
            const { subscriptions, unsubscribed } = runtime.runtimeProbe.snapshot();
            return {
              expected,
              code: failure.code,
              error: failure.message ?? String(caught),
              mutations: observer.takeRecords().map((record) => record.type),
              sameRoot: host.firstChild === root,
              sameChildren:
                root.childNodes.length === beforeNodes.length &&
                beforeNodes.every((node, i) => root.childNodes[i] === node),
              sameHtml: beforeHtml === host.innerHTML,
              subscriptions,
              unsubscribed,
            };
          } finally {
            observer.disconnect();
            scope.dispose(false);
          }
          throw new Error('Claim unexpectedly succeeded: ' + expected.label);
        });
      },
      { component, binding, seed, cases },
    );
    for (const {
      expected: { label, code = 'OEIR_LEAF_CLAIM_MISMATCH', detail, path },
      ...outcome
    } of results) {
      expect(outcome.code, label).toBe(code);
      if (code === 'OEIR_LEAF_CLAIM_MISMATCH') expect(outcome.error, label).toContain(code);
      expect(outcome.error, label).toContain(detail);
      expect(outcome.error, label).toContain(path);
      expect(outcome.mutations, label).toEqual([]);
      expect(outcome.sameRoot, label).toBe(true);
      expect(outcome.sameChildren, label).toBe(true);
      expect(outcome.sameHtml, label).toBe(true);
      expect(outcome.subscriptions, label).toBe(0);
      expect(outcome.unsubscribed, label).toBe(0);
    }
  } finally {
    await page.close();
  }
}

describe('M08-4 condition boundary negatives', () => {
  test('a stripped anchor or a foreign end marker fails closed without a write', async () => {
    const input = fixture(CONDITION_SOURCE, 'Gate', 'open', true);
    expect(input.html).toBe(
      '<div><span class="before">before</span><!--oe:when--><p class="on">open</p><!--oe:/when--><span class="after">after</span></div>',
    );
    await verifyRejected(input, [
      {
        label: 'stripped anchor',
        html: input.html.replace('<!--oe:when-->', ''),
        detail: 'condition anchor',
        path: '/0/1/anchor',
      },
      {
        label: 'foreign end marker',
        html: input.html.replace('<!--oe:/when-->', '<!--oe:/each-->'),
        detail: 'condition end',
        path: '/0/1/end',
      },
    ]);
  }, 120_000);
});

describe('M08-4 list entry template negatives', () => {
  test('a wrong tag, a missing child or an extra child fails closed before activation', async () => {
    const input = fixture(LIST_SOURCE, 'Ledger', 'items', [
      { id: 'a', label: 'A' },
      { id: 'c', label: 'C' },
    ]);
    expect(input.html).toBe(
      '<ul><!--oe:each--><!--oe:k:s:61--><li><b><!--oe:t:0-->A<!--oe:/t:0--></b>: <i><!--oe:t:1-->a<!--oe:/t:1--></i></li><!--oe:k:s:63--><li><b><!--oe:t:0-->C<!--oe:/t:0--></b>: <i><!--oe:t:1-->c<!--oe:/t:1--></i></li><!--oe:/each--></ul>',
    );
    await verifyRejected(input, [
      {
        label: 'wrong entry tag',
        html: input.html.replace('<li>', '<span>').replace('</li>', '</span>'),
        detail: "expected element 'li'",
        path: '/0/0/each/entry/0',
      },
      {
        label: 'missing child',
        html: input.html.replace('<b><!--oe:t:0-->A<!--oe:/t:0--></b>', ''),
        detail: "expected element 'b'",
        path: '/0/0/each/entry/0/0',
      },
      {
        label: 'extra child',
        html: input.html.replace('</i></li>', '</i><em>extra</em></li>'),
        detail: 'extra node',
        path: '/0/0/each/entry/0',
      },
    ]);
  }, 120_000);
});

describe('M08-4 nested static sibling directory negative', () => {
  test('a static-attribute seed mismatch at a nested directory fails closed without a write', async () => {
    const input = fixture(NESTED_DIRECTORY_SOURCE, 'Nested', 'label', 'x');
    expect(input.html).toContain('<!--oe:r:0-->');
    expect(input.html).toContain('<!--oe:r:1-->');
    await verifyRejected(input, [
      {
        label: 'directory parent seed',
        html: input.html.replace(
          '<div class="panel" data-kind="nested">',
          '<div data-kind="nested" class="panel">',
        ),
        code: 'OEIR_LEAF_CLAIM_MISMATCH',
        detail: 'static attribute class is out of order',
        path: '/0/0',
      },
      {
        label: 'nested range interior seed',
        html: input.html.replace(
          '<span data-a="1" data-b="2">alpha</span>',
          '<span data-b="2" data-a="1">alpha</span>',
        ),
        code: 'OE_RUNTIME_STATIC_RANGE_MISMATCH',
        detail: 'static-seed: node 0 does not match the declaration',
        // The directory consumer reports its caller-supplied source
        // (`file#Component`), not a numbered DOM path. Only the directory
        // parent's ordinary leaf check carries the path. This precision gap is
        // recorded in the report, not asserted as a requirement here.
        path: '#Nested',
      },
    ]);
  }, 120_000);
});
