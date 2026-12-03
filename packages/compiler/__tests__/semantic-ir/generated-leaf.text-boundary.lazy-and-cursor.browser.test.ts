/**
 * M08 text boundary — lazy insert failure containment, shared cursor,
 * parser-context text and parser-normalized values (real Chromium, LOCAL).
 *
 * Split from `generated-leaf.text-boundary.browser.test.ts` (Alpha18 wave 3b):
 * the describe area keeps its original name and its seven tests are moved
 * verbatim, so the registered test ids are unchanged. Shared helpers live in
 * `generated-leaf.text-boundary-testlib.ts`.
 */

import { describe, expect, test, beforeAll, afterAll } from 'vitest';
import { signal } from '../../../element/src/internal/signal/framework.ts';
import {
  SETUPSUITE_TIMEOUT,
  page,
  prepare,
  setupSuite,
  ssr,
  teardownSuite,
} from './generated-leaf.text-boundary-testlib.ts';

beforeAll(setupSuite, SETUPSUITE_TIMEOUT);
afterAll(teardownSuite);

describe('M08 text boundary — Chromium parse and claim', () => {
  test('a failure after a child lazy insert is queued away and keeps borrowed nodes', async () => {
    const { generated } = await prepare();
    const childHtml = ssr(generated.loaded, 'ChildSlot')({ text: '' }, { bindings: {} });
    expect(childHtml).toBe('<b><!--oe:t:0--><!--oe:/t:0--></b>');
    // The parent expects `expected`; the server text is `wrong`, so the parent
    // static claim fails after the child's phase-2 lazy insert already ran.
    const html = `<div>${childHtml}<span>wrong</span></div>`;
    const result = (await page.evaluate(async (serverHtml) => {
      interface SignalLike<T> {
        value: T;
      }
      interface Scope {
        readonly disposed: boolean;
        dispose(detach?: boolean): void;
      }
      interface Projection {
        readonly nodes: readonly Node[];
        dispose(detach?: boolean): void;
      }
      interface ProbeCounts {
        readonly subscriptions: number;
        readonly unsubscribed: number;
        readonly owners: number;
      }
      interface Runtime {
        claimRecipe(owner: unknown, recipe: unknown, parent: Node): Projection;
        LifetimeScope: new () => Scope;
        signal<T>(value: T): SignalLike<T>;
        runtimeProbe: { snapshot(): ProbeCounts };
      }
      const runtime = (window as unknown as { __oeRuntime: Runtime }).__oeRuntime;
      const factories = (
        window as unknown as {
          __oeModule: Record<string, (owner: unknown, host: unknown) => unknown>;
        }
      ).__oeModule;
      const probe = runtime.runtimeProbe;
      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;
      const label = runtime.signal('raised');
      const scope = new runtime.LifetimeScope();
      // The generated claim owns child scopes internally. Track them through
      // the public constructor's prototype so owner release is asserted, not
      // inferred from the probe counters alone.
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
      const mutations: string[] = [];
      const observer = new MutationObserver((records) => {
        for (const record of records) mutations.push(record.type);
      });
      observer.observe(host, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      const before = probe.snapshot();
      let claimError: string | null = null;
      try {
        runtime.claimRecipe(scope, recipe, host);
      } catch (error) {
        claimError = error instanceof Error ? error.message : String(error);
      }
      for (const record of observer.takeRecords()) mutations.push(record.type);
      const after = probe.snapshot();
      const claimMutations = mutations.slice();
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
      const afterMutationRecords = observer.takeRecords();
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
        afterMutationMutations: afterMutationRecords.map((record) => record.type),
        bText,
        hostStillHasBorrowedNodes:
          host.firstChild === div && div.firstChild === b && div.lastChild === span,
      };
    }, html)) as {
      claimError: string | null;
      claimMutations: string[];
      subscriptionDelta: number;
      unsubscribedDelta: number;
      ownerDelta: number;
      childScopeStates: boolean[];
      divNodes: string[];
      bNodes: string[];
      spanNodes: string[];
      afterMutationMutations: string[];
      bText: string | null;
      hostStillHasBorrowedNodes: boolean;
    };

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
    await page.close();
  });
  test('shared cursor: a child root slot inserts during claim and the parent still finds its sibling', async () => {
    const { generated } = await prepare();
    const childHtml = ssr(generated.loaded, 'Child')({ text: '' }, { bindings: {} });
    expect(childHtml).toBe('<!--oe:t:0--><!--oe:/t:0-->');
    const html = `<div>${childHtml}<i>after</i></div>`;
    const result = (await page.evaluate((serverHtml) => {
      interface SignalLike<T> {
        value: T;
      }
      interface Scope {
        dispose(detach?: boolean): void;
      }
      interface Projection {
        readonly nodes: readonly Node[];
        dispose(detach?: boolean): void;
      }
      interface Runtime {
        claimRecipe(owner: unknown, recipe: unknown, parent: Node): Projection;
        LifetimeScope: new () => Scope;
        signal<T>(value: T): SignalLike<T>;
      }
      const runtime = (window as unknown as { __oeRuntime: Runtime }).__oeRuntime;
      const factories = (
        window as unknown as {
          __oeModule: Record<string, (owner: unknown, host: unknown) => unknown>;
        }
      ).__oeModule;
      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;
      const value = runtime.signal('raised');
      const scope = new runtime.LifetimeScope();
      const recipe = factories.createParentRecipe!(scope, {
        props: {},
        bindings: { value },
        propsChanged: runtime.signal(0),
      });
      const mutations: string[] = [];
      const observer = new MutationObserver((records) => {
        for (const record of records) mutations.push(record.type);
      });
      observer.observe(host, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      let claimError: string | null = null;
      let projection: Projection | undefined;
      try {
        projection = runtime.claimRecipe(scope, recipe, host);
      } catch (error) {
        claimError = error instanceof Error ? error.message : String(error);
      }
      for (const record of observer.takeRecords()) mutations.push(record.type);
      const div = host.firstChild as Element;
      observer.disconnect();
      return {
        claimError,
        mutations,
        childNodes: [...div.childNodes].map((node) =>
          node.nodeType === 8
            ? `C:${node.nodeValue ?? ''}`
            : node.nodeType === 3
              ? `T:${node.nodeValue ?? ''}`
              : `E:${(node as Element).localName}`,
        ),
        text: div.querySelector('i')?.textContent ?? null,
        sameRoot: projection !== undefined && projection.nodes[0] === div,
      };
    }, html)) as {
      claimError: string | null;
      mutations: string[];
      childNodes: string[];
      text: string | null;
      sameRoot: boolean;
    };

    expect(result.claimError).toBeNull();
    expect(result.mutations).toEqual(['childList']);
    expect(result.childNodes).toEqual(['C:oe:t:0', 'T:raised', 'C:oe:/t:0', 'E:i']);
    expect(result.text).toBe('after');
    expect(result.sameRoot).toBe(true);
    await page.close();
  });
  test('a zero-dependency empty slot claims without an early claim return', async () => {
    const { generated } = await prepare();
    const html = ssr(generated.loaded, 'ConstantEmpty')({}, { bindings: {} });
    expect(html).toBe('<p><!--oe:t:0--><!--oe:/t:0--></p>');
    const result = (await page.evaluate((serverHtml) => {
      interface Scope {
        dispose(detach?: boolean): void;
      }
      interface Projection {
        readonly nodes: readonly Node[];
        dispose(detach?: boolean): void;
      }
      interface Runtime {
        claimRecipe(owner: unknown, recipe: unknown, parent: Node): Projection;
        LifetimeScope: new () => Scope;
        signal<T>(value: T): { value: T };
      }
      const runtime = (window as unknown as { __oeRuntime: Runtime }).__oeRuntime;
      const factories = (
        window as unknown as {
          __oeModule: Record<string, (owner: unknown, host: unknown) => unknown>;
        }
      ).__oeModule;
      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;
      const parsed = host.firstChild as Element;
      const scope = new runtime.LifetimeScope();
      const recipe = factories.createConstantEmptyRecipe!(scope, {
        props: {},
        bindings: {},
        propsChanged: runtime.signal(0),
      });
      const mutations: string[] = [];
      const observer = new MutationObserver((records) => {
        for (const record of records) mutations.push(record.type);
      });
      observer.observe(host, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      let claimError: string | null = null;
      let projection: Projection | undefined;
      try {
        projection = runtime.claimRecipe(scope, recipe, host);
      } catch (error) {
        claimError = error instanceof Error ? error.message : String(error);
      }
      for (const record of observer.takeRecords()) mutations.push(record.type);
      observer.disconnect();
      return {
        claimError,
        mutations,
        sameRoot: projection !== undefined && projection.nodes[0] === parsed,
      };
    }, html)) as {
      claimError: string | null;
      mutations: string[];
      sameRoot: boolean;
    };

    expect(result.claimError).toBeNull();
    expect(result.mutations).toEqual([]);
    expect(result.sameRoot).toBe(true);
    await page.close();
  });
  test('legal td/p text under a table is claimed in place with zero mutation', async () => {
    const { generated } = await prepare();
    const html = ssr(generated.loaded, 'TableCell')({ value: 'x' }, { bindings: {} });
    expect(html).toBe(
      '<table><tbody><tr><td><p><!--oe:t:0-->x<!--oe:/t:0--></p></td></tr></tbody></table>',
    );
    const result = (await page.evaluate((serverHtml) => {
      interface Scope {
        dispose(detach?: boolean): void;
      }
      interface Projection {
        readonly nodes: readonly Node[];
        dispose(detach?: boolean): void;
      }
      interface Runtime {
        claimRecipe(owner: unknown, recipe: unknown, parent: Node): Projection;
        LifetimeScope: new () => Scope;
        signal<T>(value: T): { value: T };
      }
      const runtime = (window as unknown as { __oeRuntime: Runtime }).__oeRuntime;
      const factories = (
        window as unknown as {
          __oeModule: Record<string, (owner: unknown, host: unknown) => unknown>;
        }
      ).__oeModule;
      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;
      const parsed = host.firstChild as Element;
      const scope = new runtime.LifetimeScope();
      const recipe = factories.createTableCellRecipe!(scope, {
        props: { value: 'x' },
        bindings: {},
        propsChanged: runtime.signal(0),
      });
      const mutations: string[] = [];
      const observer = new MutationObserver((records) => {
        for (const record of records) mutations.push(record.type);
      });
      observer.observe(host, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      let claimError: string | null = null;
      let projection: Projection | undefined;
      try {
        projection = runtime.claimRecipe(scope, recipe, host);
      } catch (error) {
        claimError = error instanceof Error ? error.message : String(error);
      }
      for (const record of observer.takeRecords()) mutations.push(record.type);
      observer.disconnect();
      const paragraph = parsed.querySelector('td p');
      const text = [...(paragraph?.childNodes ?? [])].find(
        (node): node is Text => node.nodeType === 3,
      );
      return {
        claimError,
        mutations,
        sameRoot: projection !== undefined && projection.nodes[0] === parsed,
        text: text?.nodeValue ?? null,
        comments: [...(paragraph?.childNodes ?? [])]
          .filter((node) => node.nodeType === 8)
          .map((node) => node.nodeValue),
      };
    }, html)) as {
      claimError: string | null;
      mutations: string[];
      sameRoot: boolean;
      text: string | null;
      comments: (string | null)[];
    };

    expect(result.claimError).toBeNull();
    expect(result.mutations).toEqual([]);
    expect(result.sameRoot).toBe(true);
    expect(result.text).toBe('x');
    expect(result.comments).toEqual(['oe:t:0', 'oe:/t:0']);
    await page.close();
  });
  test('static adjacent text is one parsed run: claim stays zero-mutation', async () => {
    const { generated } = await prepare();
    const html = ssr(generated.loaded, 'StaticRuns')({}, { bindings: {} });
    expect(html).toBe('<p>AB</p>');
    const result = (await page.evaluate((serverHtml) => {
      interface Scope {
        dispose(detach?: boolean): void;
      }
      interface Projection {
        readonly nodes: readonly Node[];
        dispose(detach?: boolean): void;
      }
      interface Runtime {
        claimRecipe(owner: unknown, recipe: unknown, parent: Node): Projection;
        LifetimeScope: new () => Scope;
        signal<T>(value: T): { value: T };
      }
      const runtime = (window as unknown as { __oeRuntime: Runtime }).__oeRuntime;
      const factories = (
        window as unknown as {
          __oeModule: Record<string, (owner: unknown, host: unknown) => unknown>;
        }
      ).__oeModule;
      document.body.innerHTML = '<div id="host"></div>';
      const host = document.getElementById('host') as HTMLElement;
      host.innerHTML = serverHtml;
      const parsed = host.firstChild as Element;
      const scope = new runtime.LifetimeScope();
      const recipe = factories.createStaticRunsRecipe!(scope, {
        props: {},
        bindings: {},
        propsChanged: runtime.signal(0),
      });
      const mutations: string[] = [];
      const observer = new MutationObserver((records) => {
        for (const record of records) mutations.push(record.type);
      });
      observer.observe(host, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      let claimError: string | null = null;
      let projection: Projection | undefined;
      try {
        projection = runtime.claimRecipe(scope, recipe, host);
      } catch (error) {
        claimError = error instanceof Error ? error.message : String(error);
      }
      for (const record of observer.takeRecords()) mutations.push(record.type);
      observer.disconnect();
      const p = parsed;
      return {
        claimError,
        mutations,
        sameRoot: projection !== undefined && projection.nodes[0] === parsed,
        childNodes: [...p.childNodes].map((node) =>
          node.nodeType === 3 ? node.nodeValue : `#${node.nodeType}`,
        ),
      };
    }, html)) as {
      claimError: string | null;
      mutations: string[];
      sameRoot: boolean;
      childNodes: (string | null)[];
    };

    expect(result.claimError).toBeNull();
    expect(result.mutations).toEqual([]);
    expect(result.sameRoot).toBe(true);
    expect(result.childNodes).toEqual(['AB']);
    await page.close();
  });
  test('negative structures fail closed with the leaf mismatch and no fallback', async () => {
    const { generated } = await prepare();
    const good = ssr(generated.loaded, 'Empty')({}, { bindings: { value: signal('seed') } });
    const cases = [
      ['missing pair', '<p>seed</p>', /text boundary|missing node/],
      ['wrong ordinal', '<p><!--oe:t:1-->seed<!--oe:/t:1--></p>', /text boundary/],
      ['wrong end', '<p><!--oe:t:0-->seed<!--oe:t:0--></p>', /text boundary/],
      ['element inside pair', '<p><!--oe:t:0--><b>x</b><!--oe:/t:0--></p>', /text boundary/],
      ['two texts in pair', '<p><!--oe:t:0-->a<!--oe:t:0-->b<!--oe:/t:0--></p>', /text boundary/],
      ['foreign comment', '<p><!--foreign-->seed<!--oe:/t:0--></p>', /text boundary/],
      ['stripped markers', good.replace(/<!--oe:\/?t:\d+-->/g, ''), /text boundary/],
    ] as const;
    for (const [name, html, pattern] of cases) {
      const result = (await page.evaluate((serverHtml) => {
        interface Scope {
          dispose(detach?: boolean): void;
        }
        interface Projection {
          readonly nodes: readonly Node[];
          dispose(detach?: boolean): void;
        }
        interface Runtime {
          claimRecipe(owner: unknown, recipe: unknown, parent: Node): Projection;
          LifetimeScope: new () => Scope;
          signal<T>(value: T): { value: T };
        }
        const runtime = (window as unknown as { __oeRuntime: Runtime }).__oeRuntime;
        const factories = (
          window as unknown as {
            __oeModule: Record<string, (owner: unknown, host: unknown) => unknown>;
          }
        ).__oeModule;
        document.body.innerHTML = '<div id="host"></div>';
        const host = document.getElementById('host') as HTMLElement;
        host.innerHTML = serverHtml;
        const scope = new runtime.LifetimeScope();
        const recipe = factories.createEmptyRecipe!(scope, {
          props: {},
          bindings: { value: runtime.signal('seed') },
          propsChanged: runtime.signal(0),
        });
        const mutations: string[] = [];
        const observer = new MutationObserver((records) => {
          for (const record of records) mutations.push(record.type);
        });
        observer.observe(host, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
        });
        let claimError: string | null = null;
        try {
          runtime.claimRecipe(scope, recipe, host);
        } catch (error) {
          claimError = error instanceof Error ? error.message : String(error);
        }
        for (const record of observer.takeRecords()) mutations.push(record.type);
        observer.disconnect();
        return { claimError, mutations };
      }, html)) as { claimError: string | null; mutations: string[] };

      expect(result.claimError, name).not.toBeNull();
      expect(result.claimError, name).toMatch(pattern);
      expect(result.mutations, name).toEqual([]);
    }
    await page.close();
  });
  test('CR/NUL: parser-normalized values are a legitimate claim write, not 0 mutation', async () => {
    const { generated } = await prepare();
    const cr = ssr(generated.loaded, 'Empty')({}, { bindings: { value: signal('a\rb') } });
    const nul = ssr(generated.loaded, 'Empty')({}, { bindings: { value: signal('a\0b') } });
    const result = (await page.evaluate(
      async ({ crHtml, nulHtml }) => {
        interface Scope {
          dispose(detach?: boolean): void;
        }
        interface Projection {
          readonly nodes: readonly Node[];
          dispose(detach?: boolean): void;
        }
        interface Runtime {
          claimRecipe(owner: unknown, recipe: unknown, parent: Node): Projection;
          LifetimeScope: new () => Scope;
          signal<T>(value: T): { value: T };
        }
        const runtime = (window as unknown as { __oeRuntime: Runtime }).__oeRuntime;
        const factories = (
          window as unknown as {
            __oeModule: Record<string, (owner: unknown, host: unknown) => unknown>;
          }
        ).__oeModule;
        const run = (serverHtml: string, value: string) => {
          document.body.innerHTML = '<div id="host"></div>';
          const host = document.getElementById('host') as HTMLElement;
          host.innerHTML = serverHtml;
          const scope = new runtime.LifetimeScope();
          const recipe = factories.createEmptyRecipe!(scope, {
            props: {},
            bindings: { value: runtime.signal(value) },
            propsChanged: runtime.signal(0),
          });
          const mutations: string[] = [];
          const observer = new MutationObserver((records) => {
            for (const record of records) mutations.push(record.type);
          });
          observer.observe(host, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
          });
          let claimError: string | null = null;
          try {
            runtime.claimRecipe(scope, recipe, host);
          } catch (error) {
            claimError = error instanceof Error ? error.message : String(error);
          }
          for (const record of observer.takeRecords()) mutations.push(record.type);
          observer.disconnect();
          const p = host.firstChild as Element;
          return {
            claimError,
            mutations,
            text: (p.childNodes[1] as Text | undefined)?.nodeValue ?? null,
          };
        };
        return { cr: await run(crHtml, 'a\rb'), nul: await run(nulHtml, 'a\0b') };
      },
      { crHtml: cr, nulHtml: nul },
    )) as {
      cr: { claimError: string | null; mutations: string[]; text: string | null };
      nul: { claimError: string | null; mutations: string[]; text: string | null };
    };

    expect(result.cr.claimError).toBeNull();
    expect(result.cr.mutations).toEqual(['characterData']);
    expect(result.cr.text).toBe('a\rb');
    expect(result.nul.claimError).toBeNull();
    expect(result.nul.mutations).toEqual(['characterData']);
    expect(result.nul.text).toBe('a\0b');
    await page.close();
  });
});
