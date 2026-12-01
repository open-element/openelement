/**
 * `16b-LC` author lifecycle intrinsics (owner-approved option 1a) — REAL
 * Chromium evidence.
 *
 * A real generated element module for an admitted island root is bundled with
 * the real recipe/LifetimeScope runtime and the real generated-element shell,
 * registered as a Custom Element in Chromium, and exercised through the
 * platform lifecycle. The authored callbacks only observe themselves through
 * `globalThis` (the function-component expression model admits ECMAScript
 * builtins, not `window`/`document`); no generated code is hand-written and the
 * shell/runtime are the shipped modules, not stubs.
 *
 * Asserted here:
 *
 * - `onConnect` runs on the INITIAL mount and again on EVERY reconnect claim,
 *   while the root setup still runs exactly once (retained instance record);
 *   its optional returned cleanup runs at every disconnection, never at setup;
 * - `onDispose` does NOT run on disconnect and runs exactly ONCE at explicit
 *   teardown, AFTER that connection's connect-cleanup (cleanup-first ordering
 *   preserved by the existing LifetimeScope cascade);
 * - a reconnect callback reads live props while the retained setup snapshot
 *   stays at its first-connect value (setup once, callback per connection);
 * - `dispose(false)` then reconnect is a NEW instance: setup runs again
 *   (dispose is not disconnect);
 * - the emitted SSR producer performs NO invocation: calling it returns HTML
 *   with every lifecycle counter untouched;
 * - a THROWING `onConnect` releases the cleanups already registered by earlier
 *   callbacks and rethrows into the shell's existing connect catch (the pass is
 *   aborted, the failed first connect mounts nothing); a THROWING cleanup never
 *   blocks the remaining cleanups (existing first-error rule) on both the
 *   connection and the disposal side.
 *
 * One engine (Chromium), LOCAL. Not M09 exit, not the M13 matrix, no
 * nested/hostless hook admission, no public API freeze.
 *
 * Env form (`onConnect(env)` / `onDispose(env)`, 2026-11-16): the callback
 * receives `{ host, signal }`. `host` is the generated element the connection
 * belongs to (the nearest ancestor generated element for a depth-1 retained
 * hostless child) and is a real, queryable DOM node. The connection `signal`
 * aborts at the START of the disconnection, so the callback's own cleanup
 * observes `aborted === true`; a reconnect gets a FRESH signal. The dispose
 * `signal` is the instance-lifetime teardown signal, aborted before the
 * disposal callbacks run. Zero-argument callbacks keep the pre-env behaviour
 * (asserted by the C1–C4 rows still passing unchanged).
 */

import { describe, expect, test, beforeAll, afterAll } from 'vitest';
import {
  FORM_SHADOW_CHANGE_SOURCE,
  SETUPSUITE_TIMEOUT,
  buildBundle,
  changeBundle,
  changeTag,
  compileIsland,
  connCleanupBundle,
  connCleanupTag,
  disposeCleanupBundle,
  disposeCleanupTag,
  envBundle,
  envTag,
  mainBundle,
  mainTag,
  nestedBundle,
  nestedEnvBundle,
  nestedEnvTag,
  nestedSsrBundle,
  nestedSsrTag,
  nestedTag,
  nestedThrowBundle,
  nestedThrowTag,
  openPage,
  setupSuite,
  teardownSuite,
  tempDir,
  throwBundle,
  throwTag,
} from './generated-element.lifecycle-testlib.ts';

beforeAll(setupSuite, SETUPSUITE_TIMEOUT);
afterAll(teardownSuite);

describe('16b-LC lifecycle hooks (Chromium)', () => {
  test('C1 onConnect runs per connection, its cleanup at disconnect, setup once; onDispose only at teardown', async () => {
    const page = await openPage(mainBundle);
    try {
      const result = await page.evaluate(async (tagName) => {
        const mod = window.__oeLifecycle;
        const tick = window.__oeTick;
        customElements.define(tagName, mod.GeneratedElement);
        const host = document.createElement(tagName) as HTMLElement & {
          seed: number;
          dispose: (detach?: boolean) => void;
        };
        host.seed = 1;
        document.body.append(host);
        await tick();
        const mountedNode = host.firstChild;
        const mounted = {
          text: host.textContent,
          journal: window.__oeJournal.slice(),
          setupRuns: window.__oeSetupRuns,
          snapshotAtConnect: window.__oeSnapshotAtConnect,
          liveSeedAtConnect: window.__oeLiveSeedAtConnect,
        };
        host.remove();
        await tick();
        const disconnected = {
          journal: window.__oeJournal.slice(),
          setupRuns: window.__oeSetupRuns,
        };
        host.seed = 3;
        document.body.append(host);
        await tick();
        const reconnected = {
          text: host.textContent,
          sameNode: host.firstChild === mountedNode,
          journal: window.__oeJournal.slice(),
          setupRuns: window.__oeSetupRuns,
          snapshotAtConnect: window.__oeSnapshotAtConnect,
          liveSeedAtConnect: window.__oeLiveSeedAtConnect,
        };
        host.dispose(true);
        const afterDispose = {
          journal: window.__oeJournal.slice(),
          setupRuns: window.__oeSetupRuns,
        };
        host.dispose(true);
        const afterSecondDispose = { journal: window.__oeJournal.slice() };
        host.remove();
        await tick();
        document.body.append(host);
        await tick();
        const afterReconnectPostTeardown = {
          text: host.textContent,
          journal: window.__oeJournal.slice(),
          setupRuns: window.__oeSetupRuns,
        };
        const errors = window.__oeErrors.slice();
        return {
          mounted,
          disconnected,
          reconnected,
          afterDispose,
          afterSecondDispose,
          afterReconnectPostTeardown,
          errors,
        };
      }, mainTag);
      // Initial mount is a connection: BOTH callbacks ran, setup ran once.
      expect(result.mounted.text).toBe('1');
      expect(result.mounted.journal).toEqual(['connect-1', 'connect-2']);
      expect(result.mounted.setupRuns).toBe(1);
      expect(result.mounted.snapshotAtConnect).toBe(1);
      expect(result.mounted.liveSeedAtConnect).toBe(1);
      // Disconnect: the returned cleanup ran, onDispose did NOT, setup retained.
      expect(result.disconnected.journal).toEqual(['connect-1', 'connect-2', 'cleanup-1']);
      expect(result.disconnected.setupRuns).toBe(1);
      // Reconnect claims the retained DOM: callbacks re-run, setup does NOT, the
      // snapshot stays at first connect while live props reads see the new value.
      expect(result.reconnected.text).toBe('1');
      expect(result.reconnected.sameNode).toBe(true);
      expect(result.reconnected.journal).toEqual([
        'connect-1',
        'connect-2',
        'cleanup-1',
        'connect-1',
        'connect-2',
      ]);
      expect(result.reconnected.setupRuns).toBe(1);
      expect(result.reconnected.snapshotAtConnect).toBe(1);
      expect(result.reconnected.liveSeedAtConnect).toBe(3);
      // Explicit teardown: that connection's cleanup first, then onDispose, once.
      expect(result.afterDispose.journal).toEqual([
        'connect-1',
        'connect-2',
        'cleanup-1',
        'connect-1',
        'connect-2',
        'cleanup-1',
        'dispose',
      ]);
      // A second dispose is a one-shot no-op (never a second onDispose run).
      expect(result.afterSecondDispose.journal).toEqual(result.afterDispose.journal);
      // dispose is not disconnect: the next connect is a NEW instance, so setup
      // runs again and the live prop is snapshotted fresh.
      expect(result.afterReconnectPostTeardown.setupRuns).toBe(2);
      expect(result.afterReconnectPostTeardown.text).toBe('3');
      expect(result.errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 120_000);

  test('C1b the generated host joins the document-theme broadcast', async () => {
    const page = await openPage(mainBundle);
    try {
      const result = await page.evaluate(async (tagName) => {
        const mod = window.__oeLifecycle;
        customElements.define(tagName, mod.GeneratedElement);
        document.documentElement.setAttribute('data-theme', 'light');
        const host = document.createElement(tagName) as HTMLElement;
        document.body.append(host);
        await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
        const initial = host.getAttribute('data-theme');
        document.documentElement.setAttribute('data-theme', 'dark');
        await new Promise((resolve) => setTimeout(resolve, 0));
        const updated = host.getAttribute('data-theme');
        host.remove();
        document.documentElement.removeAttribute('data-theme');
        return { initial, updated };
      }, mainTag);
      // The shared component sheet's token layer keys its dark overrides off
      // `:host([data-theme])`; the class lane's manager writes it on connect and
      // follows the document. A generated host does the same.
      expect(result).toEqual({ initial: 'light', updated: 'dark' });
    } finally {
      await page.close();
    }
  });

  test('C2 a throwing onConnect releases the earlier cleanup and aborts the pass', async () => {
    const page = await openPage(throwBundle);
    try {
      const result = await page.evaluate(async (tagName) => {
        const mod = window.__oeThrow;
        const tick = window.__oeTick;
        customElements.define(tagName, mod.GeneratedElement);
        const host = document.createElement(tagName) as HTMLElement & { seed: number };
        host.seed = 1;
        document.body.append(host);
        await tick();
        return {
          journal: window.__oeJournal.slice(),
          mountedChildCount: host.childNodes.length,
          errors: window.__oeErrors.slice(),
        };
      }, throwTag);
      // The first callback ran and registered a cleanup; the second threw. The
      // shell's existing connect catch released the registered cleanup, then
      // aborted the pass: nothing was mounted.
      expect(result.journal).toEqual(['connect-1', 'connect-2', 'cleanup-1', 'dispose']);
      expect(result.mountedChildCount).toBe(0);
      expect(result.errors.some((message) => message.includes('onConnect boom'))).toBe(true);
    } finally {
      await page.close();
    }
  }, 120_000);

  test('C3a a throwing connection cleanup does not block the remaining connection cleanup', async () => {
    const page = await openPage(connCleanupBundle);
    try {
      const result = await page.evaluate(async (tagName) => {
        const mod = window.__oeConnCleanup;
        const tick = window.__oeTick;
        customElements.define(tagName, mod.GeneratedElement);
        const host = document.createElement(tagName) as HTMLElement & {
          seed: number;
          dispose: (detach?: boolean) => void;
        };
        host.seed = 1;
        document.body.append(host);
        await tick();
        host.remove();
        await tick();
        const afterDisconnect = {
          journal: window.__oeJournal.slice(),
          errors: window.__oeErrors.slice(),
        };
        document.body.append(host);
        await tick();
        let disposeError = '';
        try {
          host.dispose(true);
        } catch (error) {
          disposeError = String((error as Error).message);
        }
        return {
          afterDisconnect,
          afterDispose: { journal: window.__oeJournal.slice(), disposeError },
        };
      }, connCleanupTag);
      // LIFO: the throwing second cleanup runs first, then the first cleanup
      // still runs; the first error surfaces to the platform handler.
      expect(result.afterDisconnect.journal).toEqual(['conn-cleanup-2', 'conn-cleanup-1']);
      expect(
        result.afterDisconnect.errors.some((message) =>
          message.includes('connection cleanup boom'),
        ),
      ).toBe(true);
      // Teardown of the reconnected connection: the same two cleanups run again
      // (LIFO) before the instance-lifetime disposal; the connection error is
      // still what surfaces first (the existing first-error rule).
      expect(result.afterDispose.journal).toEqual([
        'conn-cleanup-2',
        'conn-cleanup-1',
        'conn-cleanup-2',
        'conn-cleanup-1',
        'dispose',
      ]);
      expect(result.afterDispose.disposeError).toContain('connection cleanup boom');
    } finally {
      await page.close();
    }
  }, 120_000);

  test('C3b a throwing onDispose cleanup never blocks the remaining disposal cleanups', async () => {
    const page = await openPage(disposeCleanupBundle);
    try {
      const result = await page.evaluate(async (tagName) => {
        const mod = window.__oeDisposeCleanup;
        const tick = window.__oeTick;
        customElements.define(tagName, mod.GeneratedElement);
        const host = document.createElement(tagName) as HTMLElement & {
          seed: number;
          dispose: (detach?: boolean) => void;
        };
        host.seed = 1;
        document.body.append(host);
        await tick();
        let disposeError = '';
        try {
          host.dispose(true);
        } catch (error) {
          disposeError = String((error as Error).message);
        }
        return { journal: window.__oeJournal.slice(), disposeError };
      }, disposeCleanupTag);
      // LIFO: dispose-3, then the throwing dispose-2, then dispose-1 — every
      // cleanup attempted, the first error surfaces from dispose() itself.
      expect(result.journal).toEqual(['dispose-3', 'dispose-2', 'dispose-1']);
      expect(result.disposeError).toContain('dispose boom');
    } finally {
      await page.close();
    }
  }, 120_000);

  test('C4 the emitted SSR producer performs no lifecycle invocation', async () => {
    const page = await openPage(mainBundle);
    try {
      const result = await page.evaluate(() => {
        const mod = window.__oeLifecycle;
        const ssr = mod.LifeCard__ssr as (props: unknown, host: unknown) => string;
        const html = ssr({ seed: 7 }, undefined);
        return {
          html,
          journal: window.__oeJournal.slice(),
          setupRuns: window.__oeSetupRuns,
          snapshotAtConnect: window.__oeSnapshotAtConnect,
        };
      });
      expect(typeof result.html).toBe('string');
      expect(result.html).toContain('<span');
      expect(result.html).toContain('7');
      // Never invoked on the server producer: no callback, no onDispose, no
      // setup side effect (the probe local is pruned from the SSR chunk).
      expect(result.journal).toEqual([]);
      expect(result.setupRuns).toBeUndefined();
      expect(result.snapshotAtConnect).toBeUndefined();
    } finally {
      await page.close();
    }
  }, 120_000);

  test('C5 a depth-1 nested hostless child connects per insertion, cleans at disconnect, setup once; SSR invokes nothing', async () => {
    // SSR first, on the unconditional fixture whose real root producer is
    // emitted: no child hook runs on the server path.
    const ssrPage = await openPage(nestedSsrBundle);
    try {
      const ssr = await ssrPage.evaluate(() => {
        const mod = window.__oeNestedSsr;
        const html = mod.NestedSsrHost__ssr({ seed: 1, showChild: true });
        return { html, journal: [...window.__oeJournal] };
      });
      expect(ssr.journal).toEqual([]);
      expect(ssr.html).toContain('<em>');
      expect(ssr.html).toContain('1<!--oe:/t:0-->');
    } finally {
      await ssrPage.close();
    }
    const page = await openPage(nestedSsrBundle);
    try {
      const result = await page.evaluate(async (tagName) => {
        const mod = window.__oeNestedSsr;
        const tick = window.__oeTick;
        customElements.define(tagName, mod.GeneratedElement);
        const host = document.createElement(tagName) as HTMLElement & {
          seed: number;
          showChild: boolean;
          dispose: (detach?: boolean) => void;
        };
        host.seed = 1;
        host.showChild = true;
        document.body.append(host);
        await tick();
        const afterFirstConnect = [...window.__oeJournal];
        const setupRunsAfterFirst = window.__oeNestedSetupRuns;
        const snapshotAtConnect = window.__oeNestedSnapshotAtConnect;
        host.remove();
        await tick();
        const afterDisconnect = [...window.__oeJournal];
        const setupRunsAfterDisconnect = window.__oeNestedSetupRuns;
        document.body.append(host);
        await tick();
        const afterReconnect = [...window.__oeJournal];
        const setupRunsAfterReconnect = window.__oeNestedSetupRuns;
        host.dispose(true);
        await tick();
        return {
          afterFirstConnect,
          setupRunsAfterFirst,
          snapshotAtConnect,
          afterDisconnect,
          setupRunsAfterDisconnect,
          afterReconnect,
          setupRunsAfterReconnect,
          afterTeardown: [...window.__oeJournal],
          errors: window.__oeErrors,
        };
      }, nestedSsrTag);
      expect(result.errors).toEqual([]);
      expect(result.afterFirstConnect).toEqual(['child-connect']);
      expect(result.setupRunsAfterFirst).toBe(1);
      expect(result.snapshotAtConnect).toBe(1);
      expect(result.afterDisconnect).toEqual(['child-connect', 'child-cleanup']);
      expect(result.setupRunsAfterDisconnect).toBe(1);
      expect(result.afterReconnect).toEqual(['child-connect', 'child-cleanup', 'child-connect']);
      expect(result.setupRunsAfterReconnect).toBe(1);
      expect(result.afterTeardown).toEqual([
        'child-connect',
        'child-cleanup',
        'child-connect',
        'child-cleanup',
        'child-dispose',
      ]);
    } finally {
      await page.close();
    }
  });

  test('C5b structural removal disposes the retained depth-1 child exactly once', async () => {
    const page = await openPage(nestedBundle);
    try {
      const result = await page.evaluate(async (tagName) => {
        const mod = window.__oeNested;
        const tick = window.__oeTick;
        customElements.define(tagName, mod.GeneratedElement);
        const host = document.createElement(tagName) as HTMLElement & {
          seed: number;
          showChild: boolean;
          dispose: (detach?: boolean) => void;
        };
        host.seed = 1;
        host.showChild = true;
        document.body.append(host);
        await tick();
        const afterConnect = [...window.__oeJournal];
        const setupRunsAfterConnect = window.__oeNestedSetupRuns;
        // Structural removal of the retained child (condition flips): the
        // ledger releases the retained instance; its connection cleanup runs
        // first, then its onDispose exactly once.
        host.showChild = false;
        await tick();
        const afterStructuralRemoval = [...window.__oeJournal];
        host.dispose(true);
        await tick();
        return {
          afterConnect,
          setupRunsAfterConnect,
          afterStructuralRemoval,
          afterTeardown: [...window.__oeJournal],
          errors: window.__oeErrors,
        };
      }, nestedTag);
      expect(result.errors).toEqual([]);
      expect(result.afterConnect).toEqual(['child-connect']);
      expect(result.setupRunsAfterConnect).toBe(1);
      expect(result.afterStructuralRemoval).toEqual([
        'child-connect',
        'child-cleanup',
        'child-dispose',
      ]);
      // Parent teardown after the child was already released adds no duplicate
      // child disposal (except-once contract).
      expect(result.afterTeardown).toEqual(result.afterStructuralRemoval);
    } finally {
      await page.close();
    }
  });

  test('C6 a throwing nested child connect releases earlier cleanups and surfaces the original error', async () => {
    const page = await openPage(nestedThrowBundle);
    try {
      const result = await page.evaluate(async (tagName) => {
        const mod = window.__oeNestedThrow;
        const tick = window.__oeTick;
        customElements.define(tagName, mod.GeneratedElement);
        const host = document.createElement(tagName) as HTMLElement & {
          seed: number;
          showChild: boolean;
        };
        host.seed = 1;
        host.showChild = true;
        document.body.append(host);
        await tick();
        return {
          journal: [...window.__oeJournal],
          errors: [...window.__oeErrors],
          connected: host.isConnected,
        };
      }, nestedThrowTag);
      // First child callback registered a cleanup, second threw: the shell's
      // connect catch released it and the original error surfaced.
      expect(result.errors.join('\n')).toContain('nested onConnect boom');
      expect(result.journal).toEqual(['child-connect-1', 'child-connect-2', 'child-cleanup-1']);
    } finally {
      await page.close();
    }
  });

  test('C7 onConnect(env) gets the owning element and a signal that aborts at disconnect', async () => {
    const page = await openPage(envBundle);
    try {
      const result = await page.evaluate(async (tagName) => {
        window.__oeEnv = {
          hosts: [],
          tags: [],
          connected: [],
          aborted: [],
          signals: [],
          queried: [],
          cleanupAborted: [],
          cleanupSameSignal: [],
          disposeAborted: [],
        };
        const mod = window.__oeEnvCard as unknown as {
          GeneratedElement: CustomElementConstructor;
        };
        const tick = window.__oeTick;
        customElements.define(tagName, mod.GeneratedElement);
        const host = document.createElement(tagName) as HTMLElement & {
          seed: number;
          dispose: (detach?: boolean) => void;
        };
        host.seed = 1;
        document.body.append(host);
        await tick();
        const snapshot = () => ({
          hosts: [...window.__oeEnv.hosts],
          tags: [...window.__oeEnv.tags],
          connected: [...window.__oeEnv.connected],
          aborted: [...window.__oeEnv.aborted],
          signals: [...window.__oeEnv.signals],
          queried: [...window.__oeEnv.queried],
          cleanupAborted: [...window.__oeEnv.cleanupAborted],
          cleanupSameSignal: [...window.__oeEnv.cleanupSameSignal],
          disposeAborted: [...window.__oeEnv.disposeAborted],
        });
        const mounted = snapshot();
        const sameHost = window.__oeEnv.hosts[0] === host;
        host.remove();
        await tick();
        const disconnected = snapshot();
        document.body.append(host);
        await tick();
        const reconnected = snapshot();
        host.dispose(true);
        const afterDispose = snapshot();
        const errors = [...window.__oeErrors];
        return {
          mounted,
          sameHost,
          disconnected,
          reconnected,
          afterDispose,
          errors,
          sameHostOnReconnect: window.__oeEnv.hosts[1] === host,
        };
      }, envTag);
      // First connection: the element is the real, connected custom element;
      // its signal is live; the DOM is not mounted yet (the replay is a
      // prologue), so querySelector finds nothing yet.
      expect(result.mounted.tags).toEqual([envTag.toUpperCase()]);
      expect(result.sameHost).toBe(true);
      expect(result.mounted.connected).toEqual([true]);
      expect(result.mounted.aborted).toEqual([false]);
      expect(result.mounted.queried).toEqual([false]);
      // Disconnect: the signal aborted BEFORE the callback's own cleanup ran.
      expect(result.disconnected.cleanupAborted).toEqual([true]);
      expect(result.disconnected.cleanupSameSignal).toEqual([true]);
      // Reconnect: a FRESH, un-aborted signal for the new connection, and the
      // retained DOM is now queryable from the host element.
      expect(result.reconnected.aborted).toEqual([false, false]);
      expect(result.mounted.signals[0]).not.toBe(result.reconnected.signals[1]);
      expect(result.reconnected.queried).toEqual([false, true]);
      expect(result.sameHostOnReconnect).toBe(true);
      // Teardown: the instance-lifetime signal is aborted before the dispose
      // callbacks run, and the disposal callback ran exactly once.
      expect(result.afterDispose.disposeAborted).toEqual([true]);
      expect(result.errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 120_000);

  test('C8 a depth-1 child onConnect(env).host is the nearest generated element', async () => {
    const page = await openPage(nestedEnvBundle);
    try {
      const result = await page.evaluate(async (tagName) => {
        window.__oeNestedEnv = {
          root: null as unknown as HTMLElement,
          hosts: [],
          confirmed: [],
          cleanupAborted: [],
        };
        const mod = window.__oeNestedEnvCard as unknown as {
          GeneratedElement: CustomElementConstructor;
        };
        const tick = window.__oeTick;
        customElements.define(tagName, mod.GeneratedElement);
        const host = document.createElement(tagName) as HTMLElement & {
          seed: number;
          showChild: boolean;
        };
        window.__oeNestedEnv.root = host;
        host.seed = 1;
        host.showChild = true;
        document.body.append(host);
        await tick();
        const connected = {
          confirmed: [...window.__oeNestedEnv.confirmed],
          hostIsRoot: window.__oeNestedEnv.hosts[0] === host,
          childText: host.querySelector('em')?.textContent,
        };
        host.showChild = false;
        await tick();
        const afterRemoval = {
          cleanupAborted: [...window.__oeNestedEnv.cleanupAborted],
          childNodes: host.querySelectorAll('em').length,
        };
        return { connected, afterRemoval, errors: [...window.__oeErrors] };
      }, nestedEnvTag);
      // The retained child's env.host is the root generated element, not its
      // own <em>, and its cleanup sees the aborted projection signal.
      expect(result.connected.confirmed).toEqual([true]);
      expect(result.connected.hostIsRoot).toBe(true);
      expect(result.connected.childText).toBe('1');
      expect(result.afterRemoval.cleanupAborted).toEqual([true]);
      expect(result.afterRemoval.childNodes).toBe(0);
      expect(result.errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 120_000);

  test('C9 onPropertyChange runs after a committed declared-row change, not at setup or after teardown', async () => {
    const page = await openPage(changeBundle);
    try {
      const result = await page.evaluate(async (tagName) => {
        window.__oeChangeJournal = [];
        window.__oeChangeHosts = [];
        window.__oeChangeAborted = [];
        const mod = window.__oeChangeCard as unknown as {
          GeneratedElement: CustomElementConstructor;
        };
        const tick = window.__oeTick;
        customElements.define(tagName, mod.GeneratedElement);
        const host = document.createElement(tagName) as HTMLElement & {
          seed: number;
          dispose: (detach?: boolean) => void;
        };
        // Before the listener exists: this write must not be reported.
        host.seed = 5;
        document.body.append(host);
        await tick();
        const afterConnect = [...window.__oeChangeJournal];
        host.seed = 7;
        await tick();
        const afterProperty = [...window.__oeChangeJournal];
        const stateAfterProperty = host.matches(':state(changed)');
        host.setAttribute('seed', '9');
        await tick();
        const afterAttribute = [...window.__oeChangeJournal];
        // Removing the attribute resolves the declared row to its default and is
        // a committed change in its own right.
        host.removeAttribute('seed');
        await tick();
        const afterAttributeRemoval = [...window.__oeChangeJournal];
        host.dispose(true);
        host.seed = 11;
        await tick();
        const afterTeardown = [...window.__oeChangeJournal];
        document.body.append(host);
        await tick();
        host.seed = 13;
        await tick();
        return {
          afterConnect,
          afterProperty,
          stateAfterProperty,
          afterAttribute,
          afterAttributeRemoval,
          afterTeardown,
          afterReconnect: [...window.__oeChangeJournal],
          hostMatch: window.__oeChangeHosts.every((element) => element === host),
          aborted: [...window.__oeChangeAborted],
          errors: [...window.__oeErrors],
        };
      }, changeTag);
      // Setup-time seeding and the initial connect report nothing.
      expect(result.afterConnect).toEqual([]);
      // A property write and an attribute write each report the committed row.
      expect(result.afterProperty).toEqual([['seed', 7]]);
      // The change callback's env carries the element's CustomStateSet.
      expect(result.stateAfterProperty).toBe(true);
      expect(result.afterAttribute).toEqual([
        ['seed', 7],
        ['seed', 9],
      ]);
      // Removing the attribute resolves the row back to its declared default and
      // IS a committed change (the value moves 9 -> 0), so the channel reports
      // it. This path had no row before; the open-input error projection depends
      // on it.
      expect(result.afterAttributeRemoval).toEqual([
        ['seed', 7],
        ['seed', 9],
        ['seed', 0],
      ]);
      // Teardown clears the element-lifetime listeners.
      expect(result.afterTeardown).toEqual(result.afterAttributeRemoval);
      // A fresh instance registers exactly once (no duplicate from the old one).
      expect(result.afterReconnect).toEqual([
        ['seed', 7],
        ['seed', 9],
        ['seed', 0],
        ['seed', 13],
      ]);
      expect(result.hostMatch).toBe(true);
      expect(result.aborted).toEqual([false, false, false, false]);
      expect(result.errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 120_000);

  test('C9b the change channel also fires on a form-associated SHADOW root', async () => {
    const compiled = compileIsland('lifecycle-form-shadow-change', FORM_SHADOW_CHANGE_SOURCE);
    const tag = compiled.tag;
    const bundle = await buildBundle(
      tempDir,
      compiled.code,
      'form-shadow-change',
      '__oeFsMod',
      compiled.component,
    );
    const page = await openPage(bundle);
    try {
      const result = await page.evaluate(async (tagName) => {
        globalThis.__oeFsJournal = [];
        void 0;
        const mod = globalThis.__oeFsMod as unknown as {
          GeneratedElement: CustomElementConstructor;
        };
        const tick = globalThis.__oeTick;
        customElements.define(tagName, mod.GeneratedElement);
        const host = document.createElement(tagName);
        document.body.append(host);
        await tick();
        const afterConnect = [...globalThis.__oeFsJournal];
        host.setAttribute('seed', '4');
        await tick();
        const afterAttribute = [...globalThis.__oeFsJournal];
        host.setAttribute('error', 'boom');
        await tick();
        const afterError = [...globalThis.__oeFsJournal];
        host.removeAttribute('error');
        await tick();
        return {
          afterConnect,
          afterAttribute,
          afterError,
          afterRemoval: [...globalThis.__oeFsJournal],
          hasShadow: Boolean(host.shadowRoot),
        };
      }, tag);
      // Setup/connect report nothing; each committed declared row does.
      expect(result.hasShadow, 'the shadow root exists').toBe(true);
      expect(result.afterConnect).toEqual([]);
      expect(result.afterAttribute).toEqual([['seed', 4]]);
      expect(result.afterError).toEqual([
        ['seed', 4],
        ['error', 'boom'],
      ]);
      expect(result.afterRemoval).toEqual([
        ['seed', 4],
        ['error', 'boom'],
        ['error', ''],
      ]);
    } finally {
      await page.close();
    }
  }, 120_000);
});
