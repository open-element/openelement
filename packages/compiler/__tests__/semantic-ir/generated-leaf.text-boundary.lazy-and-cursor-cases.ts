/** Lazy insertion, claim cursor and parser cases share the text-boundary browser fixture. */
import { expect, test } from 'vitest';
import { signal } from '../../../element/src/internal/signal/preact-engine.ts';
import { prepare, ssr } from './generated-leaf.text-boundary-testlib.ts';

export function describeLazyAndCursorCases() {
  test('a failure after a child lazy insert is queued away and keeps borrowed nodes', async () => {
    const { generated, browser } = await prepare();
    const childHtml = ssr(generated.loaded, 'ChildSlot')({ text: '' }, { bindings: {} });
    expect(childHtml).toBe('<b><!--oe:t:0--><!--oe:/t:0--></b>');
    // The mismatch follows the child slot, whose pending insert must be discarded.
    const html = `<div>${childHtml}<span>wrong</span></div>`;
    const result = await browser.evaluate(
      async ({ runtime, factories, parse, observe }, serverHtml) => {
        const probe = runtime.runtimeProbe;
        const host = parse(serverHtml);
        const label = runtime.signal('raised');
        const scope = new runtime.LifetimeScope();
        // The generated claim owns child scopes internally. Track them through
        // the public constructor's prototype so owner release is asserted, not
        // inferred from the probe counters alone.
        type Scope = { readonly disposed: boolean };
        const scopePrototype = runtime.LifetimeScope.prototype as unknown as {
          child(): Scope;
        };
        const originalChild = scopePrototype.child;
        const childScopes: Scope[] = [];
        scopePrototype.child = function (this: unknown): Scope {
          const child = originalChild.call(this);
          childScopes.push(child);
          return child;
        };
        const recipe = factories.createParentSlotRecipe!(scope, {
          props: {},
          bindings: { label },
          propsChanged: runtime.signal(0),
        });
        const observer = observe(host);
        const before = probe.snapshot();
        let claimError: string | null = null;
        try {
          runtime.claimRecipe(scope, recipe, host);
        } catch (error) {
          claimError = error instanceof Error ? error.message : String(error);
        }
        const claimMutations = observer.take();
        const after = probe.snapshot();
        const childScopeStates = childScopes.map((child) => child.disposed);
        scopePrototype.child = originalChild;
        const div = host.firstChild as Element;
        const b = div.firstChild as Element;
        const span = div.lastChild as Element;
        const snapshot = (node: Node): string =>
          node.nodeType === 8
            ? `C:${node.nodeValue ?? ''}`
            : node.nodeType === 3
              ? `T:${node.nodeValue ?? ''}`
              : `E:${(node as Element).localName}`;
        const divNodes = [...div.childNodes].map(snapshot);
        const bNodes = [...b.childNodes].map(snapshot);
        const spanNodes = [...span.childNodes].map(snapshot);

        // The child subscription must be gone: even though the runtime guard
        // would also ignore a disposed scope, the probe below proves unsubscribe.
        label.value = 'later';
        await Promise.resolve();
        await Promise.resolve();
        const afterMutationRecords = observer.take();
        observer.disconnect();
        const bText = b.childNodes[1]?.nodeType === 3 ? (b.childNodes[1] as Text).nodeValue : null;
        return {
          claimError,
          claimMutations,
          subscriptionDelta: after.subscriptions - before.subscriptions,
          unsubscribedDelta: after.unsubscribed - before.unsubscribed,
          ownerDelta: after.owners - before.owners,
          childScopeStates,
          divNodes,
          bNodes,
          spanNodes,
          afterMutationMutations: afterMutationRecords,
          bText,
          hostStillHasBorrowedNodes:
            host.firstChild === div && div.firstChild === b && div.lastChild === span,
        };
      },
      html,
    );

    expect(result.claimError).toContain('OEIR_LEAF_CLAIM_MISMATCH');
    expect(result.claimError).toContain('static text at /0/1/0');
    // B2 ordering: the child's phase-2 lazy insert is queued and never runs
    // because the enclosing parent structure later fails. This is no longer a
    // "child write leaked before the enclosing mismatch" shape: no DOM write and
    // no subscription, while the claim/child owners are still released and the
    // borrowed nodes are kept.
    expect(result.claimMutations).toEqual([]);
    expect(result.subscriptionDelta).toBe(0);
    expect(result.unsubscribedDelta).toBe(0);
    expect(result.ownerDelta).toBeGreaterThanOrEqual(1);
    expect(result.childScopeStates.length).toBeGreaterThanOrEqual(1);
    expect(result.childScopeStates.every((disposed) => disposed)).toBe(true);
    expect(result.divNodes).toEqual(['E:b', 'E:span']);
    expect(result.bNodes).toEqual(['C:oe:t:0', 'C:oe:/t:0']);
    expect(result.spanNodes).toEqual(['T:wrong']);
    expect(result.afterMutationMutations).toEqual([]);
    expect(result.bText).toBeNull();
    expect(result.hostStillHasBorrowedNodes).toBe(true);
  });
  test('shared cursor: a child root slot inserts during claim and the parent still finds its sibling', async () => {
    const { generated, browser } = await prepare();
    const childHtml = ssr(generated.loaded, 'Child')({ text: '' }, { bindings: {} });
    expect(childHtml).toBe('<!--oe:t:0--><!--oe:/t:0-->');
    const html = `<div>${childHtml}<i>after</i></div>`;
    const result = await browser.evaluate(({ runtime, factories, parse, observe }, serverHtml) => {
      const host = parse(serverHtml);
      const value = runtime.signal('raised');
      const scope = new runtime.LifetimeScope();
      const recipe = factories.createParentRecipe!(scope, {
        props: {},
        bindings: { value },
        propsChanged: runtime.signal(0),
      });
      const observer = observe(host);
      const projection = runtime.claimRecipe(scope, recipe, host);
      const mutations = observer.take();
      const div = host.firstChild as Element;
      observer.disconnect();
      return {
        mutations,
        childNodes: [...div.childNodes].map((node) =>
          node.nodeType === 8
            ? `C:${node.nodeValue ?? ''}`
            : node.nodeType === 3
              ? `T:${node.nodeValue ?? ''}`
              : `E:${(node as Element).localName}`,
        ),
        text: div.querySelector('i')?.textContent ?? null,
        sameRoot: projection.nodes[0] === div,
      };
    }, html);

    expect(result.mutations).toEqual(['childList']);
    expect(result.childNodes).toEqual(['C:oe:t:0', 'T:raised', 'C:oe:/t:0', 'E:i']);
    expect(result.text).toBe('after');
    expect(result.sameRoot).toBe(true);
  });
  test.each([
    {
      name: 'a zero-dependency empty slot claims without an early claim return',
      component: 'ConstantEmpty',
      props: {},
      wire: '<p><!--oe:t:0--><!--oe:/t:0--></p>',
      content: ['C:oe:t:0', 'C:oe:/t:0'],
    },
    {
      name: 'legal td/p text under a table is claimed in place with zero mutation',
      component: 'TableCell',
      props: { value: 'x' },
      wire: '<table><tbody><tr><td><p><!--oe:t:0-->x<!--oe:/t:0--></p></td></tr></tbody></table>',
      content: ['C:oe:t:0', 'T:x', 'C:oe:/t:0'],
    },
    {
      name: 'static adjacent text is one parsed run: claim stays zero-mutation',
      component: 'StaticRuns',
      props: {},
      wire: '<p>AB</p>',
      content: ['T:AB'],
    },
  ])('$name', async ({ component, props, wire, content }) => {
    const { generated, browser } = await prepare();
    const html = ssr(generated.loaded, component)(props, { bindings: {} });
    expect(html).toBe(wire);
    const result = await browser.evaluate(
      ({ runtime, factories, parse, observe }, { html, component, props }) => {
        const host = parse(html);
        const root = host.firstChild as Element;
        const scope = new runtime.LifetimeScope();
        const recipe = factories[`create${component}Recipe`]!(scope, {
          props,
          bindings: {},
          propsChanged: runtime.signal(0),
        });
        const observer = observe(host);
        const projection = runtime.claimRecipe(scope, recipe, host);
        const mutations = observer.take();
        observer.disconnect();
        const paragraph = root.matches('p') ? root : root.querySelector('td p')!;
        return {
          mutations,
          sameRoot: projection.nodes[0] === root,
          content: [...paragraph.childNodes].map((node) =>
            node.nodeType === 8
              ? `C:${node.nodeValue}`
              : node.nodeType === 3
                ? `T:${node.nodeValue}`
                : `#${node.nodeType}`,
          ),
        };
      },
      { html, component, props },
    );
    expect(result.mutations).toEqual([]);
    expect(result.sameRoot).toBe(true);
    expect(result.content).toEqual(content);
  });
  test('negative structures fail closed with the leaf mismatch and no fallback', async () => {
    const { generated, browser } = await prepare();
    const good = ssr(generated.loaded, 'Empty')({}, { bindings: { value: signal('seed') } });
    const cases = [
      ['missing pair', '<p>seed</p>', /text boundary|missing node/],
      ['missing start', '<p></p>', /text boundary start is missing/],
      ['missing end after text', '<p><!--oe:t:0-->seed</p>', /text boundary end is missing/],
      ['missing end after start', '<p><!--oe:t:0--></p>', /text boundary end is missing/],
      ['wrong ordinal', '<p><!--oe:t:1-->seed<!--oe:/t:1--></p>', /text boundary/],
      ['wrong end', '<p><!--oe:t:0-->seed<!--oe:t:0--></p>', /text boundary/],
      ['element inside pair', '<p><!--oe:t:0--><b>x</b><!--oe:/t:0--></p>', /text boundary/],
      ['two texts in pair', '<p><!--oe:t:0-->a<!--oe:t:0-->b<!--oe:/t:0--></p>', /text boundary/],
      ['foreign comment', '<p><!--foreign-->seed<!--oe:/t:0--></p>', /text boundary/],
      ['stripped markers', good.replace(/<!--oe:\/?t:\d+-->/g, ''), /text boundary/],
    ] as const;
    for (const [name, html, pattern] of cases) {
      const result = await browser.evaluate(
        ({ runtime, factories, parse, observe }, serverHtml) => {
          const host = parse(serverHtml);
          const scope = new runtime.LifetimeScope();
          const recipe = factories.createEmptyRecipe!(scope, {
            props: {},
            bindings: { value: runtime.signal('seed') },
            propsChanged: runtime.signal(0),
          });
          const observer = observe(host);
          let claimError: string | null = null;
          try {
            runtime.claimRecipe(scope, recipe, host);
          } catch (error) {
            claimError = error instanceof Error ? error.message : String(error);
          }
          const mutations = observer.take();
          observer.disconnect();
          return { claimError, mutations };
        },
        html,
      );

      expect(result.claimError, name).not.toBeNull();
      expect(result.claimError, name).toMatch(pattern);
      expect(result.mutations, name).toEqual([]);
    }
  });
  test('CR/NUL: parser-normalized values are a legitimate claim write, not 0 mutation', async () => {
    const { generated, browser } = await prepare();
    const cr = ssr(generated.loaded, 'Empty')({}, { bindings: { value: signal('a\rb') } });
    const nul = ssr(generated.loaded, 'Empty')({}, { bindings: { value: signal('a\0b') } });
    const result = await browser.evaluate(
      ({ runtime, factories, parse, observe }, { crHtml, nulHtml }) => {
        const run = (serverHtml: string, value: string) => {
          const host = parse(serverHtml);
          const scope = new runtime.LifetimeScope();
          const recipe = factories.createEmptyRecipe!(scope, {
            props: {},
            bindings: { value: runtime.signal(value) },
            propsChanged: runtime.signal(0),
          });
          const observer = observe(host);
          let claimError: string | null = null;
          try {
            runtime.claimRecipe(scope, recipe, host);
          } catch (error) {
            claimError = error instanceof Error ? error.message : String(error);
          }
          const mutations = observer.take();
          observer.disconnect();
          const p = host.firstChild as Element;
          return {
            claimError,
            mutations,
            text: (p.childNodes[1] as Text | undefined)?.nodeValue ?? null,
          };
        };
        return { cr: run(crHtml, 'a\rb'), nul: run(nulHtml, 'a\0b') };
      },
      { crHtml: cr, nulHtml: nul },
    );

    expect(result.cr.claimError).toBeNull();
    expect(result.cr.mutations).toEqual(['characterData']);
    expect(result.cr.text).toBe('a\rb');
    expect(result.nul.claimError).toBeNull();
    expect(result.nul.mutations).toEqual(['characterData']);
    expect(result.nul.text).toBe('a\0b');
  });
}
