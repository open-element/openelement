/**
 * M09 intrinsic event/ref channels on the generated Native Custom Element —
 * LOCAL Chromium vertical.
 *
 * The bounded capability is compiler-private codegen, not full authored CE
 * parity: authored JSX uses the existing `onClick` / `ref` attributes on
 * intrinsic elements; installation reuses the class-path ownership idioms and
 * the generated class stays a normal Custom Element (no new runtime module, no
 * package export, no callback API).
 *
 * Asserted, in real Chromium:
 *
 * - authored sidecar -> real lane -> generated module -> Node `__ssrHost`
 *   bytes -> parser-adopted DSD root -> claim: the event listener fires, the
 *   ref callback received the element, and no `onClick`/`ref` DOM attributes
 *   exist;
 * - disconnect runs the ref cleanup (`cleanup()` then `ref(null)`) and removes
 *   the listener; reconnect re-installs both under the fresh claim;
 * - CSR mount installs both, and a reconnect after mount claims the retained
 *   DOM with the listener/ref re-installed;
 * - update: a prop write re-renders the value slots of the same nodes in place
 *   and never re-installs the ref/listener (CSR mount and claim paths; the
 *   attach/cleanup counters stay flat and one dispatch is one hit);
 * - `dispose(false)` keeps the claimed tree and `dispose(true)` removes the
 *   owned region;
 * - failure semantics: a claim mismatch installs NOTHING; a phase-2
 *   installation throw (non-callable ref handler) releases the already
 *   installed listener through the claim owner rollback while the borrowed DOM
 *   stays (bounded, nontransactional);
 * - a non-callable event handler fails with the coded
 *   `OEIR_LEAF_EVENT_HANDLER_INVALID` before any listener exists.
 *
 * One engine (Chromium), LOCAL. Not M09 exit, not the M13 matrix; imported
 * handler/owned-signal carry stays refused by the generated-element lane and is
 * not claimed here (the failure test passes bindings by hand to exercise the
 * runtime precondition, not to claim production wiring).
 */

import { describe, expect, test, beforeAll, afterAll } from 'vitest';
import {
  FAILURE_SITE,
  SETUPSUITE_TIMEOUT,
  SITE,
  openPage,
  setupSuite,
  teardownSuite,
} from './generated-element.event-ref-testlib.ts';

beforeAll(setupSuite, SETUPSUITE_TIMEOUT);
afterAll(teardownSuite);

describe('M09 intrinsic event/ref on the generated native element (Chromium)', () => {
  test('authored sidecar -> SSR parse -> claim -> listener/ref -> reconnect -> dispose', async () => {
    const page = await openPage();
    try {
      const result = await page.evaluate(async (tagName) => {
        const mod = window.__oeEventRef;
        const probe = (window as unknown as { __oeProbe: { attachShadowCalls: number } }).__oeProbe;
        const tick = (window as unknown as { __oeTick: () => Promise<void> }).__oeTick;
        const win = window as unknown as {
          __hits?: number;
          __refSeen?: boolean;
          __refCleaned?: boolean;
        };
        win.__hits = 0;
        win.__refSeen = false;
        win.__refCleaned = false;
        customElements.define(tagName, mod.EventRefElement);

        const hostHtml = mod.EventRefCard__ssrHost(undefined);
        const frame = document.createElement('div');
        frame.setHTMLUnsafe(hostHtml);
        const host = frame.firstElementChild as HTMLElement;
        const shadow = host.shadowRoot!;
        const button = shadow.querySelector('#hit') as HTMLElement;
        const field = shadow.querySelector('#field') as HTMLInputElement;
        document.body.append(frame);
        await tick();

        const beforeClick = {
          hits: win.__hits,
          refSeen: win.__refSeen,
          attachShadowCalls: probe.attachShadowCalls,
          hasOnClickAttribute: host.hasAttribute('onClick') || button.hasAttribute('onClick'),
          hasRefAttribute: host.hasAttribute('ref') || field.hasAttribute('ref'),
          mode: shadow.mode,
        };
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        const afterClicks = { hits: win.__hits };

        // Disconnect: the scope cleanup removes the listener and runs the ref
        // cleanup (unsubscribe + ref(null)).
        frame.remove();
        await tick();
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        const afterDisconnect = {
          hits: win.__hits,
          refCleaned: win.__refCleaned,
        };

        // Reconnect claims the retained root again with a fresh scope.
        const errors: string[] = [];
        const onError = (event: ErrorEvent): void => {
          errors.push(
            String((event.error as { message?: string } | null)?.message ?? event.message),
          );
        };
        window.addEventListener('error', onError);
        document.body.append(frame);
        await tick();
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        window.removeEventListener('error', onError);
        const afterReconnect = {
          hits: win.__hits,
          refSeen: win.__refSeen,
          attachShadowCalls: probe.attachShadowCalls,
          errors,
        };

        // dispose(false) keeps the claimed tree; a fresh claim observes
        // dispose(true) removing exactly the owned region.
        (host as unknown as { dispose: (detach?: boolean) => void }).dispose(false);
        const afterPlain = { children: shadow.childNodes.length };
        const detachFrame = document.createElement('div');
        detachFrame.setHTMLUnsafe(hostHtml);
        const detachHost = detachFrame.firstElementChild as HTMLElement;
        const detachShadow = detachHost.shadowRoot!;
        document.body.append(detachFrame);
        await tick();
        (detachHost as unknown as { dispose: (detach?: boolean) => void }).dispose(true);
        const afterDetach = { children: detachShadow.childNodes.length };

        return {
          hostHtml,
          beforeClick,
          afterClicks,
          afterDisconnect,
          afterReconnect,
          afterPlain,
          afterDetach,
        };
      }, SITE.tag);

      expect(result.hostHtml).toContain('<template shadowrootmode="open">');
      expect(result.hostHtml).not.toContain('onClick');
      expect(result.beforeClick).toEqual({
        hits: 0,
        refSeen: true,
        attachShadowCalls: 0,
        hasOnClickAttribute: false,
        hasRefAttribute: false,
        mode: 'open',
      });
      expect(result.afterClicks).toEqual({ hits: 2 });
      expect(result.afterDisconnect).toEqual({ hits: 2, refCleaned: true });
      expect(result.afterReconnect).toEqual({
        hits: 3,
        refSeen: true,
        attachShadowCalls: 0,
        errors: [],
      });
      expect(result.afterPlain).toEqual({ children: 1 });
      expect(result.afterDetach).toEqual({ children: 0 });
    } finally {
      await page.close();
    }
  });

  test('CSR mount installs both and a reconnect re-installs under the retained claim', async () => {
    const page = await openPage();
    try {
      const result = await page.evaluate(async (tagName) => {
        const mod = window.__oeEventRef;
        const tick = (window as unknown as { __oeTick: () => Promise<void> }).__oeTick;
        const win = window as unknown as {
          __hits?: number;
          __refSeen?: boolean;
          __refCleaned?: boolean;
        };
        win.__hits = 0;
        win.__refSeen = false;
        win.__refCleaned = false;
        customElements.define(tagName, mod.EventRefElement);
        const host = document.createElement(tagName);
        document.body.append(host);
        await tick();
        const shadow = host.shadowRoot!;
        const button = shadow.querySelector('#hit') as HTMLElement;
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        const mounted = { hits: win.__hits, refSeen: win.__refSeen };
        host.remove();
        await tick();
        const detached = { refCleaned: win.__refCleaned };
        document.body.append(host);
        await tick();
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return {
          mounted,
          detached,
          reconnected: { hits: win.__hits, refSeen: win.__refSeen },
        };
      }, SITE.tag);
      expect(result.mounted).toEqual({ hits: 1, refSeen: true });
      expect(result.detached).toEqual({ refCleaned: true });
      expect(result.reconnected).toEqual({ hits: 2, refSeen: true });
    } finally {
      await page.close();
    }
  });

  test('claim mismatch installs nothing and borrowed DOM stays', async () => {
    const page = await openPage();
    try {
      const result = await page.evaluate((tagName) => {
        const mod = window.__oeEventRef;
        const win = window as unknown as { __hits?: number; __refSeen?: boolean };
        win.__hits = 0;
        win.__refSeen = false;
        customElements.define(tagName, mod.EventRefElement);
        const hostHtml = mod.EventRefCard__ssrHost(undefined);
        const frame = document.createElement('div');
        frame.setHTMLUnsafe(hostHtml);
        const host = frame.firstElementChild as HTMLElement;
        const shadow = host.shadowRoot!;
        const button = shadow.querySelector('#hit') as HTMLElement;
        // Corrupt the borrowed DOM so the claim's static text check fails.
        button.textContent = 'nope';
        let code: string | null = null;
        try {
          host.connectedCallback();
        } catch (error) {
          code = (error as { code?: string }).code ?? null;
        }
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return {
          code,
          hits: win.__hits,
          refSeen: win.__refSeen,
          borrowedChildren: shadow.childNodes.length,
        };
      }, SITE.tag);
      expect(result.code).toBe('OEIR_LEAF_CLAIM_MISMATCH');
      expect(result.hits).toBe(0);
      expect(result.refSeen).toBe(false);
      expect(result.borrowedChildren).toBeGreaterThan(0);
    } finally {
      await page.close();
    }
  });

  test('a phase-2 installation throw releases the listener and keeps borrowed DOM', async () => {
    const page = await openPage();
    try {
      const result = await page.evaluate((tagName) => {
        const mod = window.__oeEventRef;
        window.__okHits = 0;
        const FailureElement = mod.createGeneratedElementClass({
          tag: tagName,
          root: 'shadow-open',
          // The test supplies the imported binding as a non-callable value;
          // this exercises the runtime precondition, not production carry.
          createInstance: () => ({ badHandler: 'not-a-function' }),
          createRecipe: mod.createFailureCardRecipe,
        });
        customElements.define(tagName, FailureElement);
        const hostHtml = mod.serializeGeneratedElementHtml({
          tag: tagName,
          root: 'open',
          content: mod.FailureCard__ssr(),
        });
        const frame = document.createElement('div');
        frame.setHTMLUnsafe(hostHtml);
        const host = frame.firstElementChild as HTMLElement;
        const shadow = host.shadowRoot!;
        const button = shadow.querySelector('#ok') as HTMLElement;
        const bad = shadow.querySelector('#bad') as HTMLElement;
        const errorFacts = (error: unknown): Record<string, unknown> => {
          const value = error as {
            name?: string;
            code?: string;
            phase?: string;
            severity?: string;
            recoverable?: boolean;
            message?: string;
          };
          return {
            name: value.name,
            code: value.code,
            phase: value.phase,
            severity: value.severity,
            recoverable: value.recoverable,
            authored: /\(authored .*:\d+:\d+\)$/.test(value.message ?? ''),
            message: value.message,
          };
        };
        let failure: Record<string, unknown> | null = null;
        try {
          host.connectedCallback();
        } catch (error) {
          failure = errorFacts(error);
        }
        const afterFailure = {
          failure,
          hits: window.__okHits,
          refSeen: bad.dataset.refSeen ?? null,
          borrowedChildren: shadow.childNodes.length,
        };
        // The first listener was installed before the throwing ref step; the
        // owner rollback must have removed it.
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return { afterFailure, hitsAfterClick: window.__okHits };
      }, FAILURE_SITE.tag);
      expect(result.afterFailure.failure).toMatchObject({
        name: 'OpenElementError',
        code: 'OEIR_LEAF_REF_HANDLER_INVALID',
        phase: 'csr',
        severity: 'error',
        recoverable: false,
        authored: true,
      });
      expect((result.afterFailure.failure as { message: string }).message).toContain(
        'ref handler is not callable',
      );
      expect(result.afterFailure.hits).toBe(0);
      expect(result.afterFailure.refSeen).toBeNull();
      expect(result.afterFailure.borrowedChildren).toBeGreaterThan(0);
      expect(result.hitsAfterClick).toBe(0);
    } finally {
      await page.close();
    }
  });
  test('invalid callable errors use the shared coded dialect + authored origin (event)', async () => {
    const page = await openPage();
    try {
      const result = await page.evaluate((tagName) => {
        const mod = window.__oeEventRef;
        const EventFailureElement = mod.createGeneratedElementClass({
          tag: tagName,
          root: 'shadow-open',
          createInstance: () => ({ badHandler: 'not-a-function' }),
          createRecipe: mod.createEventFailureCardRecipe,
        });
        customElements.define(tagName, EventFailureElement);
        const host = document.createElement(tagName);
        let failure: Record<string, unknown> | null = null;
        try {
          host.connectedCallback();
        } catch (error) {
          const value = error as {
            name?: string;
            code?: string;
            phase?: string;
            severity?: string;
            recoverable?: boolean;
            message?: string;
          };
          failure = {
            name: value.name,
            code: value.code,
            phase: value.phase,
            severity: value.severity,
            recoverable: value.recoverable,
            authored: /\(authored .*:\d+:\d+\)$/.test(value.message ?? ''),
            message: value.message,
          };
        }
        return { failure, shadowChildren: host.shadowRoot?.childNodes.length ?? 0 };
      }, 'event-failure-card');
      expect(result.failure).toMatchObject({
        name: 'OpenElementError',
        code: 'OEIR_LEAF_EVENT_HANDLER_INVALID',
        phase: 'csr',
        severity: 'error',
        recoverable: false,
        authored: true,
      });
      expect((result.failure as { message: string }).message).toContain(
        'onClick handler is not callable',
      );
      // The mount failed: the root may be resolved, but no projection/region exists.
      expect(result.shadowChildren).toBe(0);
    } finally {
      await page.close();
    }
  });

  test('conditional branch event/ref installs and detaches exactly once per activation (CSR)', async () => {
    const page = await openPage();
    try {
      const result = await page.evaluate(async (tagName) => {
        const mod = window.__oeEventRef;
        const tick = (window as unknown as { __oeTick: () => Promise<void> }).__oeTick;
        const win = window as unknown as {
          __condHits?: number;
          __condRefSeen?: number;
          __condRefNull?: number;
        };
        win.__condHits = 0;
        win.__condRefSeen = 0;
        win.__condRefNull = 0;
        customElements.define(tagName, mod.ConditionalElement);
        const host = document.createElement(tagName);
        document.body.append(host);
        await tick();
        const shadow = host.shadowRoot!;
        const state = host as unknown as { flag: boolean };
        const off = {
          branch: shadow.querySelector('#branch') !== null,
          refSeen: win.__condRefSeen,
        };
        state.flag = true;
        await tick();
        const button = shadow.querySelector('#branch') as HTMLElement;
        const on = { branch: button !== null, refSeen: win.__condRefSeen };
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        const hits = win.__condHits;
        state.flag = false;
        await tick();
        const detached = {
          branch: shadow.querySelector('#branch') !== null,
          refNull: win.__condRefNull,
        };
        state.flag = true;
        await tick();
        const reinstalled = {
          branch: shadow.querySelector('#branch') !== null,
          refSeen: win.__condRefSeen,
        };
        (shadow.querySelector('#branch') as HTMLElement).dispatchEvent(
          new MouseEvent('click', { bubbles: true }),
        );
        return { off, on, hits, detached, reinstalled, hitsAfter: win.__condHits };
      }, 'conditional-card');
      expect(result.off).toEqual({ branch: false, refSeen: 0 });
      expect(result.on).toEqual({ branch: true, refSeen: 1 });
      expect(result.hits).toBe(1);
      expect(result.detached).toEqual({ branch: false, refNull: 1 });
      expect(result.reinstalled).toEqual({ branch: true, refSeen: 2 });
      expect(result.hitsAfter).toBe(2);
    } finally {
      await page.close();
    }
  });

  test('conditional branch event/ref detaches and reinstalls exactly once across claim toggles', async () => {
    const page = await openPage();
    try {
      const result = await page.evaluate(async (tagName) => {
        const mod = window.__oeEventRef;
        const tick = (window as unknown as { __oeTick: () => Promise<void> }).__oeTick;
        const win = window as unknown as {
          __condHits?: number;
          __condRefSeen?: number;
          __condRefNull?: number;
        };
        win.__condHits = 0;
        win.__condRefSeen = 0;
        win.__condRefNull = 0;
        // SSR with flag supplied true, so the claimed branch carries the button.
        const hostHtml = mod.ConditionalCard__ssrHost({ flag: true });
        const frame = document.createElement('div');
        frame.setHTMLUnsafe(hostHtml);
        const host = frame.firstElementChild as HTMLElement;
        // No server→client seed exists: the claimed branch must match the
        // client property, supplied here through the pre-upgrade own write.
        (host as unknown as { flag: boolean }).flag = true;
        customElements.define(tagName, mod.ConditionalElement);
        document.body.append(frame);
        await tick();
        const shadow = host.shadowRoot!;
        const state = host as unknown as { flag: boolean };
        const claimed = {
          branch: shadow.querySelector('#branch') !== null,
          refSeen: win.__condRefSeen,
        };
        (shadow.querySelector('#branch') as HTMLElement).dispatchEvent(
          new MouseEvent('click', { bubbles: true }),
        );
        const claimedHits = win.__condHits;
        state.flag = false;
        await tick();
        const off = {
          branch: shadow.querySelector('#branch') !== null,
          refNull: win.__condRefNull,
        };
        state.flag = true;
        await tick();
        const on = { branch: shadow.querySelector('#branch') !== null, refSeen: win.__condRefSeen };
        (shadow.querySelector('#branch') as HTMLElement).dispatchEvent(
          new MouseEvent('click', { bubbles: true }),
        );
        return { claimed, claimedHits, off, on, hitsAfter: win.__condHits };
      }, 'conditional-card');
      expect(result.claimed).toEqual({ branch: true, refSeen: 1 });
      expect(result.claimedHits).toBe(1);
      expect(result.off).toEqual({ branch: false, refNull: 1 });
      expect(result.on).toEqual({ branch: true, refSeen: 2 });
      expect(result.hitsAfter).toBe(2);
    } finally {
      await page.close();
    }
  });

  test('prop updates after CSR mount and after claim rewrite in place without re-installing ref/listener', async () => {
    const page = await openPage();
    try {
      const result = await page.evaluate(async (tagName) => {
        const mod = window.__oeEventRef;
        const tick = (window as unknown as { __oeTick: () => Promise<void> }).__oeTick;
        const win = window as unknown as {
          __updHits?: number;
          __updSeen?: number;
          __updClean?: number;
        };
        const reset = (): void => {
          win.__updHits = 0;
          win.__updSeen = 0;
          win.__updClean = 0;
        };
        const snapshot = (shadow: ShadowRoot, field: HTMLElement): Record<string, unknown> => ({
          seen: win.__updSeen,
          clean: win.__updClean,
          sameNode: shadow.querySelector('#field') === field,
          title: field.getAttribute('title'),
          tick: shadow.querySelector('#tick')?.textContent ?? '',
        });
        const click = (hit: HTMLElement): void => {
          hit.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        };
        reset();
        customElements.define(tagName, mod.UpdateElement);
        // CSR mount: one attach and one listener on the created nodes.
        const host = document.createElement(tagName) as HTMLElement & {
          label: string;
          tick: number;
        };
        document.body.append(host);
        await tick();
        const shadow = host.shadowRoot!;
        const field = shadow.querySelector('#field') as HTMLElement;
        const hit = shadow.querySelector('#hit') as HTMLElement;
        const mounted = snapshot(shadow, field);
        host.label = 'label-a';
        host.tick = 2;
        await tick();
        click(hit);
        const mountedUpdated = { ...snapshot(shadow, field), hits: win.__updHits };
        (host as unknown as { dispose: (detach?: boolean) => void }).dispose(true);
        const mountedDisposed = { clean: win.__updClean };

        // Claim path through the real SSR host producer: same guarantees on the
        // adopted node. Two dispatches must be exactly two hits, so the updates
        // added no second listener.
        reset();
        const frame = document.createElement('div');
        frame.setHTMLUnsafe(mod.UpdateCard__ssrHost({ label: 'seed', tick: 0 }));
        const claimedHost = frame.firstElementChild as HTMLElement & {
          label: string;
          tick: number;
        };
        document.body.append(frame);
        await tick();
        const claimedShadow = claimedHost.shadowRoot!;
        const claimedField = claimedShadow.querySelector('#field') as HTMLElement;
        const claimedHit = claimedShadow.querySelector('#hit') as HTMLElement;
        const claimed = snapshot(claimedShadow, claimedField);
        claimedHost.label = 'after-claim';
        claimedHost.tick = 5;
        await tick();
        click(claimedHit);
        click(claimedHit);
        const claimedUpdated = {
          ...snapshot(claimedShadow, claimedField),
          hits: win.__updHits,
        };
        claimedHost.remove();
        await tick();
        return {
          mounted,
          mountedUpdated,
          mountedDisposed,
          claimed,
          claimedUpdated,
          claimedDisconnected: { clean: win.__updClean },
        };
      }, 'update-card');
      expect(result.mounted).toEqual({
        seen: 1,
        clean: 0,
        sameNode: true,
        title: 'seed',
        tick: '0',
      });
      expect(result.mountedUpdated).toEqual({
        seen: 1,
        clean: 0,
        sameNode: true,
        title: 'label-a',
        tick: '2',
        hits: 1,
      });
      expect(result.mountedDisposed).toEqual({ clean: 1 });
      expect(result.claimed).toEqual({
        seen: 1,
        clean: 0,
        sameNode: true,
        title: 'seed',
        tick: '0',
      });
      expect(result.claimedUpdated).toEqual({
        seen: 1,
        clean: 0,
        sameNode: true,
        title: 'after-claim',
        tick: '5',
        hits: 2,
      });
      expect(result.claimedDisconnected).toEqual({ clean: 1 });
    } finally {
      await page.close();
    }
  });

  test('client-only setup is SSR-pruned and phase-labelled: SSR 0, CSR mount 1', async () => {
    const page = await openPage();
    try {
      const result = await page.evaluate(async (tagName) => {
        const mod = window.__oeEventRef;
        const tick = (window as unknown as { __oeTick: () => Promise<void> }).__oeTick;
        const win = window as unknown as {
          __setupCalls?: number;
          __deadCalls?: number;
          __order?: string[];
        };
        win.__setupCalls = 0;
        win.__deadCalls = 0;
        win.__order = [];
        // SSR producer: the handler-only token and the dead local never run.
        mod.PruneCard__ssrHost({ label: 'server' });
        const afterSsr = {
          setup: win.__setupCalls,
          dead: win.__deadCalls,
          order: win.__order,
        };
        win.__setupCalls = 0;
        win.__deadCalls = 0;
        win.__order = [];
        customElements.define(tagName, mod.PruneElement);
        const host = document.createElement(tagName);
        document.body.append(host);
        await tick();
        const afterMount = {
          setup: win.__setupCalls,
          dead: win.__deadCalls,
          order: win.__order,
          text: host.shadowRoot!.textContent,
        };
        return { afterSsr, afterMount };
      }, 'prune-card');
      // SSR does not evaluate the client-only setup (token/dead); the locals
      // it does read still run once in authored order.
      expect(result.afterSsr).toEqual({ setup: 0, dead: 0, order: ['first', 'second'] });
      expect(result.afterMount.setup).toBe(1);
      expect(result.afterMount.dead).toBe(1);
      // Surviving locals keep the authored order once.
      expect(result.afterMount.order).toEqual(['first', 'second']);
      expect(result.afterMount.text).toContain('seed');
    } finally {
      await page.close();
    }
  });
});
