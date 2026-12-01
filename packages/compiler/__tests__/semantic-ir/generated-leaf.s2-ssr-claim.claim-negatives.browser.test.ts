/**
 * M08 S2 acceptance — claim negatives in real Chromium (LOCAL).
 *
 * Split from `generated-leaf.s2-ssr-claim.browser.test.ts` (Alpha18 wave 3b):
 * the two tests are moved verbatim under their original describe name, so the
 * registered test ids are unchanged. Shared helpers live in
 * `generated-leaf.s2-ssr-claim-testlib.ts`.
 */

import { describe, expect, test, beforeAll, afterAll } from 'vitest';
import {
  BOARD_FIXTURE,
  S2_INITIAL,
  SETUPSUITE_TIMEOUT,
  newPage,
  renderS2,
  setupSuite,
  teardownSuite,
} from './generated-leaf.s2-ssr-claim-testlib.ts';
import type {
  BrowserProbe,
  MismatchCase,
  MismatchMatrixResult,
} from './generated-leaf.s2-ssr-claim-testlib.ts';

beforeAll(setupSuite, SETUPSUITE_TIMEOUT);
afterAll(teardownSuite);

describe('M08 S2 acceptance — claim negatives', () => {
  test('missing/extra/seed-structure failures open no subscription and keep borrowed DOM', async () => {
    const valid = renderS2();
    const page = await newPage(BOARD_FIXTURE);
    const cases: readonly MismatchCase[] = [
      {
        label: 'server extra entry',
        html: valid,
        items: [{ id: 'a', label: 'A' }],
      },
      {
        label: 'duplicate wire over client',
        html: renderS2([
          { id: 'a', label: 'A' },
          { id: 'a', label: 'A2' },
        ]),
        items: [{ id: 'a', label: 'A' }],
      },
      {
        label: 'missing key marker',
        html: valid.replace('<!--oe:k:s:61-->', ''),
        items: S2_INITIAL,
      },
      {
        label: 'missing list end marker',
        html: valid.replace('<!--oe:/each-->', ''),
        items: S2_INITIAL,
      },
      {
        label: 'extra tail node',
        html: valid.replace('</ul>', '</ul><i>extra</i>'),
        items: S2_INITIAL,
      },
      {
        label: 'server/client branch mismatch',
        html: renderS2(S2_INITIAL, false, 0),
        items: S2_INITIAL,
      },
    ];

    const result = (await page.evaluate(
      ({ inputCases, retryHtml }) => {
        interface Runtime {
          readonly claimRecipe: (
            owner: unknown,
            recipe: unknown,
            parent: Node,
          ) => { dispose(detach?: boolean): void };
          readonly LifetimeScope: new () => { dispose(detach?: boolean): void };
          readonly signal: <T>(value: T) => { value: T };
          readonly runtimeProbe: {
            reset(): void;
            snapshot(): Probe;
          };
        }
        interface Probe {
          projections: number;
          regions: number;
          owners: number;
          nodes: number;
          rangeCleanups: number;
          subscriptions: number;
          unsubscribed: number;
          lineageAccepted: number;
          lineageRejected: number;
          disposed: number;
        }
        interface Factories {
          readonly createBoardRecipe: (owner: unknown, host: unknown) => unknown;
        }
        interface InputCase {
          readonly label: string;
          readonly html: string;
          readonly items: readonly unknown[];
        }
        interface Outcome {
          readonly label: string;
          readonly error: string | null;
          readonly code: string | null;
          readonly mutations: readonly string[];
          readonly probe: Probe;
          readonly domSame: boolean;
        }
        const runtime = (window as unknown as { __oeRuntime: Runtime }).__oeRuntime;
        const factories = (window as unknown as { __oeModule: Factories }).__oeModule;
        const sameNodes = (before: readonly Node[], after: readonly Node[]): boolean =>
          before.length === after.length && before.every((node, index) => node === after[index]);
        const run = (input: InputCase): Outcome => {
          document.body.innerHTML = '<div id="host"></div>';
          const host = document.getElementById('host') as HTMLElement;
          host.innerHTML = input.html;
          const section = host.firstChild as Element;
          const beforeHtml = host.innerHTML;
          const beforeNodes = [...section.childNodes];
          const open = runtime.signal(true);
          const items = runtime.signal(input.items);
          const count = runtime.signal(0);
          const scope = new runtime.LifetimeScope();
          const recipe = factories.createBoardRecipe(scope, {
            props: {},
            bindings: { open, items, count },
            propsChanged: runtime.signal(0),
          });
          const pending: string[] = [];
          const observer = new MutationObserver((records) => {
            for (const record of records) pending.push(record.type);
          });
          observer.observe(host, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
          });
          runtime.runtimeProbe.reset();
          let error: string | null = null;
          let code: string | null = null;
          try {
            runtime.claimRecipe(scope, recipe, host);
            error = 'NO_THROW';
            code = 'NO_THROW';
          } catch (caught) {
            const failure = caught as { readonly code?: string; readonly message?: string };
            error = failure.message ?? String(caught);
            code = failure.code ?? null;
          }
          for (const record of observer.takeRecords()) pending.push(record.type);
          observer.disconnect();
          const probe = runtime.runtimeProbe.snapshot();
          const afterSection = host.firstChild;
          const domSame =
            afterSection === section &&
            beforeHtml === host.innerHTML &&
            sameNodes(beforeNodes, [...section.childNodes]);
          scope.dispose(false);
          return {
            label: input.label,
            error,
            code,
            mutations: [...pending],
            probe,
            domSame,
          };
        };

        const outcomes = inputCases.map(run);

        document.body.innerHTML = '<div id="host"></div>';
        const host = document.getElementById('host') as HTMLElement;
        host.innerHTML = retryHtml;
        const section = host.firstChild as Element;
        const beforeNodes = [...section.childNodes];
        const open = runtime.signal(true);
        const items = runtime.signal([
          { id: 'a', label: 'A' },
          { id: 'c', label: 'C' },
        ]);
        const count = runtime.signal(0);
        const scope = new runtime.LifetimeScope();
        const recipe = factories.createBoardRecipe(scope, {
          props: {},
          bindings: { open, items, count },
          propsChanged: runtime.signal(0),
        });
        const pending: string[] = [];
        const observer = new MutationObserver((records) => {
          for (const record of records) pending.push(record.type);
        });
        observer.observe(host, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
        });
        runtime.runtimeProbe.reset();
        let retryError: string | null = null;
        let projection: { dispose(detach?: boolean): void } | null = null;
        try {
          projection = runtime.claimRecipe(scope, recipe, host);
        } catch (caught) {
          retryError = caught instanceof Error ? caught.message : String(caught);
        }
        for (const record of observer.takeRecords()) pending.push(record.type);
        observer.disconnect();
        const retryProbe = runtime.runtimeProbe.snapshot();
        const retryIdentity =
          host.firstChild === section &&
          sameNodes(beforeNodes, [...section.childNodes]) &&
          [...host.querySelectorAll('li')].length === 2;
        const retryTexts = [...host.querySelectorAll('li')].map((li) => li.textContent);
        projection?.dispose(true);
        scope.dispose(false);
        return {
          outcomes,
          retry: {
            error: retryError,
            probe: retryProbe,
            mutations: [...pending],
            texts: retryTexts,
            identity: retryIdentity,
          },
        };
      },
      { inputCases: cases, retryHtml: valid },
    )) as MismatchMatrixResult;

    expect(result.outcomes.map((outcome) => outcome.code)).toEqual([
      'OEIR_LEAF_CLAIM_MISMATCH',
      'OEIR_LEAF_CLAIM_MISMATCH',
      'OEIR_LEAF_CLAIM_MISMATCH',
      'OEIR_LEAF_CLAIM_MISMATCH',
      'OEIR_LEAF_CLAIM_MISMATCH',
      'OEIR_LEAF_CLAIM_MISMATCH',
    ]);
    for (const outcome of result.outcomes) {
      expect(outcome.error, outcome.label).not.toBeNull();
      expect(outcome.probe.subscriptions, outcome.label).toBe(0);
      expect(outcome.probe.unsubscribed, outcome.label).toBe(0);
      expect(outcome.mutations, outcome.label).toEqual([]);
      expect(outcome.domSame, outcome.label).toBe(true);
    }

    // A failed claim must not leak into the next claim of the same bytes.
    expect(result.retry.error).toBeNull();
    expect(result.retry.probe).toMatchObject({
      owners: 1,
      projections: 1,
      unsubscribed: 0,
    });
    expect(result.retry.probe.subscriptions).toBe(result.retry.texts.length + 2);
    expect(result.retry.mutations).toEqual([]);
    expect(result.retry.identity).toBe(true);
    expect(result.retry.texts).toEqual(['A: 0', 'C: 0']);
    await page.close();
  }, 120_000);

  test('client-extra seeds insert (non-clean) and duplicate keys keep occurrence identity', async () => {
    const valid = renderS2();
    const duplicate = renderS2([
      { id: 'a', label: 'A' },
      { id: 'a', label: 'A2' },
      { id: 'c', label: 'C' },
    ]);
    const page = await newPage(BOARD_FIXTURE);

    const result = (await page.evaluate(
      ({ validHtml, duplicateHtml }) => {
        interface Runtime {
          readonly claimRecipe: (
            owner: unknown,
            recipe: unknown,
            parent: Node,
          ) => { dispose(detach?: boolean): void };
          readonly LifetimeScope: new () => { dispose(detach?: boolean): void };
          readonly signal: <T>(value: T) => { value: T };
          readonly runtimeProbe: { reset(): void; snapshot(): Probe };
        }
        interface Probe {
          projections: number;
          regions: number;
          owners: number;
          nodes: number;
          rangeCleanups: number;
          subscriptions: number;
          unsubscribed: number;
          lineageAccepted: number;
          lineageRejected: number;
          disposed: number;
        }
        interface Factories {
          readonly createBoardRecipe: (owner: unknown, host: unknown) => unknown;
        }
        const runtime = (window as unknown as { __oeRuntime: Runtime }).__oeRuntime;
        const factories = (window as unknown as { __oeModule: Factories }).__oeModule;
        const comments = (root: ParentNode): string[] => {
          const walker = document.createTreeWalker(root as Node, NodeFilter.SHOW_COMMENT);
          const found: string[] = [];
          for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
            found.push((node as Comment).nodeValue ?? '');
          }
          return found;
        };
        const claimOnce = (
          serverHtml: string,
          clientItems: readonly unknown[],
        ): {
          error: string | null;
          code: string | null;
          mutations: string[];
          probe: Probe;
          texts: string[];
          kept: boolean;
          distinct: number;
          markers: string[];
        } => {
          document.body.innerHTML = '<div id="host"></div>';
          const host = document.getElementById('host') as HTMLElement;
          host.innerHTML = serverHtml;
          const ul = host.firstChild as Element;
          const wireLis = [...ul.querySelectorAll('li')];
          const open = runtime.signal(true);
          const items = runtime.signal(clientItems);
          const count = runtime.signal(0);
          const scope = new runtime.LifetimeScope();
          const recipe = factories.createBoardRecipe(scope, {
            props: {},
            bindings: { open, items, count },
            propsChanged: runtime.signal(0),
          });
          const pending: string[] = [];
          const observer = new MutationObserver((records) => {
            for (const record of records) pending.push(record.type);
          });
          observer.observe(host, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
          });
          runtime.runtimeProbe.reset();
          let error: string | null = null;
          let code: string | null = null;
          let projection: { dispose(detach?: boolean): void } | null = null;
          try {
            projection = runtime.claimRecipe(scope, recipe, host);
          } catch (caught) {
            const failure = caught as { readonly code?: string; readonly message?: string };
            error = failure.message ?? String(caught);
            code = failure.code ?? null;
          }
          for (const record of observer.takeRecords()) pending.push(record.type);
          observer.disconnect();
          const probe = runtime.runtimeProbe.snapshot();
          const after = [...ul.querySelectorAll('li')];
          const keptClientExtra =
            after.length === 3 && after[0] === wireLis[0] && after[2] === wireLis[1];
          const keptDuplicate =
            after.length === 3 &&
            after[0] === wireLis[2] &&
            after[1] === wireLis[0] &&
            after[2] === wireLis[1];
          const markers = comments(ul).filter(
            (marker) => marker === 'oe:each' || marker === 'oe:/each' || marker.startsWith('oe:k:'),
          );
          const result = {
            error,
            code,
            mutations: [...pending],
            probe,
            texts: after.map((li) => li.textContent),
            keptClientExtra,
            keptDuplicate,
            distinct: new Set(after).size,
            markers,
          };
          projection?.dispose(true);
          scope.dispose(false);
          return result;
        };

        return {
          clientExtra: claimOnce(validHtml, [
            { id: 'a', label: 'A' },
            { id: 'b', label: 'B' },
            { id: 'c', label: 'C' },
          ]),
          duplicate: claimOnce(duplicateHtml, [
            { id: 'c', label: 'C' },
            { id: 'a', label: 'A' },
            { id: 'a', label: 'A2' },
          ]),
        };
      },
      { validHtml: valid, duplicateHtml: duplicate },
    )) as {
      readonly clientExtra: {
        readonly error: string | null;
        readonly code: string | null;
        readonly mutations: readonly string[];
        readonly probe: BrowserProbe;
        readonly texts: readonly string[];
        readonly keptClientExtra: boolean;
        readonly keptDuplicate: boolean;
        readonly distinct: number;
        readonly markers: readonly string[];
      };
      readonly duplicate: {
        readonly error: string | null;
        readonly code: string | null;
        readonly mutations: readonly string[];
        readonly probe: BrowserProbe;
        readonly texts: readonly string[];
        readonly keptClientExtra: boolean;
        readonly keptDuplicate: boolean;
        readonly distinct: number;
        readonly markers: readonly string[];
      };
    };

    expect(result.clientExtra.error).toBeNull();
    expect(result.clientExtra.probe.unsubscribed).toBe(0);
    expect(result.clientExtra.probe.subscriptions).toBe(result.clientExtra.texts.length + 2);
    expect(result.clientExtra.mutations).toContain('childList');
    expect(result.clientExtra.texts).toEqual(['A: 0', 'B: 0', 'C: 0']);
    expect(result.clientExtra.keptClientExtra).toBe(true);
    expect(result.clientExtra.distinct).toBe(3);
    expect(result.clientExtra.markers).toEqual([
      'oe:each',
      'oe:k:s:61',
      'oe:k:s:62',
      'oe:k:s:63',
      'oe:/each',
    ]);

    expect(result.duplicate.error).toBeNull();
    expect(result.duplicate.probe.unsubscribed).toBe(0);
    expect(result.duplicate.probe.subscriptions).toBe(result.duplicate.texts.length + 2);
    expect(result.duplicate.mutations).toContain('childList');
    expect(result.duplicate.mutations).not.toContain('characterData');
    expect(result.duplicate.texts).toEqual(['C: 0', 'A: 0', 'A2: 0']);
    expect(result.duplicate.keptDuplicate).toBe(true);
    expect(result.duplicate.distinct).toBe(3);
    expect(result.duplicate.markers).toEqual([
      'oe:each',
      'oe:k:s:63',
      'oe:k:s:61',
      'oe:k:s:61',
      'oe:/each',
    ]);
    await page.close();
  }, 120_000);
});
