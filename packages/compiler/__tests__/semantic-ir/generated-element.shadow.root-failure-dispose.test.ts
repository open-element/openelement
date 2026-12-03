/**
 * M09-shadow generated element — coded root failures, rollback and
 * dispose/reconnect ownership (LOCAL Chromium).
 *
 * Split from `generated-element.shadow.test.ts` (Alpha18 wave 3b): the describe
 * area keeps its original name and the six tests are moved verbatim, so the
 * registered test ids are unchanged. Shared helpers live in
 * `generated-element.shadow-testlib.ts`.
 */

import { describe, expect, test, beforeAll, afterAll } from 'vitest';
import {
  SETUPSUITE_TIMEOUT,
  closedPanelHost,
  openPage,
  openPanelHost,
  setupSuite,
  teardownSuite,
} from './generated-element.shadow-testlib.ts';

beforeAll(setupSuite, SETUPSUITE_TIMEOUT);
afterAll(teardownSuite);

describe('M09-shadow generated element — Chromium (LOCAL)', () => {
  test('root/DSD mismatches are coded, preserve existing content and roll back the attempt', async () => {
    const page = await openPage();
    try {
      const result = await page.evaluate(
        async (payload: { optionMismatchHtml: string; closedPreinternalsHtml: string }) => {
          const setup = window.__oeSetup;
          const mod = window.__oeM09;
          const results: Record<string, unknown> = {};

          // 1. A light descriptor on a host that already has an open shadow root.
          {
            const el = document.createElement('oe-m09-shadow-light') as HTMLElement;
            const foreign = el.attachShadow({ mode: 'open' });
            foreign.innerHTML = '<p>foreign</p>';
            const errors = setup.errors();
            document.body.append(el);
            await setup.tick();
            errors.stop();
            results.lightOnShadow = {
              errors: errors.list,
              content: foreign.innerHTML,
              childCount: el.childNodes.length,
              claims: setup.probe('light').claims,
              mounts: setup.probe('light').mounts,
            };
          }

          // 2. A shadow-open descriptor on a host that already has a closed root:
          // attachShadow cannot replace it, and the closed content must survive.
          {
            const el = document.createElement('oe-m09-shadow-open') as HTMLElement;
            const closed = el.attachShadow({ mode: 'closed' });
            closed.innerHTML = '<p>closed</p>';
            el.append(document.createElement('i'));
            const errors = setup.errors();
            document.body.append(el);
            await setup.tick();
            errors.stop();
            results.openOnClosed = {
              errors: errors.list,
              shadowRoot: el.shadowRoot,
              content: closed.textContent,
              lightChildren: el.childNodes.length,
              claims: setup.probe('panel').claims,
              mounts: setup.probe('panel').mounts,
            };
          }

          // 3. A shadow-closed descriptor on a host that already has an open root.
          {
            const el = document.createElement('oe-m09-shadow-closed') as HTMLElement;
            const open = el.attachShadow({ mode: 'open' });
            open.innerHTML = '<p>open</p>';
            const errors = setup.errors();
            document.body.append(el);
            await setup.tick();
            errors.stop();
            results.closedOnOpen = {
              errors: errors.list,
              content: open.innerHTML,
              claims: setup.probe('closed').claims,
              mounts: setup.probe('closed').mounts,
            };
          }

          // 4. delegatesFocus drift between the DSD root and the descriptor.
          {
            const el = setup.parse(
              setup.fill(
                payload.optionMismatchHtml,
                mod.ShadowPanel__ssr(
                  { label: 'server' },
                  { bindings: {}, props: {}, propsChanged: { value: 0 } },
                ),
              ),
            ) as HTMLElement;
            const root = el.shadowRoot!;
            const before = root.innerHTML;
            const errors = setup.errors();
            document.body.append(el);
            await setup.tick();
            errors.stop();
            results.optionMismatch = {
              errors: errors.list,
              content: root.innerHTML,
              unchanged: root.innerHTML === before,
              lightChildren: el.childNodes.length,
              claims: setup.probe('focus').claims,
              mounts: setup.probe('focus').mounts,
            };
          }

          // 5. A parser-inert template from innerHTML: never CSR-fallback.
          {
            const el = document.createElement('oe-m09-shadow-open') as HTMLElement;
            el.innerHTML = '<template shadowrootmode="open"><p>fake</p></template>';
            const errors = setup.errors();
            document.body.append(el);
            await setup.tick();
            errors.stop();
            results.dsdNotAdopted = {
              errors: errors.list,
              shadowRoot: el.shadowRoot,
              template: el.firstElementChild?.tagName ?? null,
              templateMode: el.firstElementChild?.getAttribute('shadowrootmode') ?? null,
              claims: setup.probe('panel').claims,
              mounts: setup.probe('panel').mounts,
            };
          }

          // 6. Closed + already-attached internals is explicitly unsupported:
          // discovery is impossible and a second attachInternals throws. Never
          // fall back to attachShadow: with a same-mode declarative root it
          // clears that root's children; with a different mode or an existing
          // imperative root it throws. Neither is a discovery path.
          {
            const base = mod.createGeneratedElementClass({
              tag: 'oe-m09-shadow-closed-preinternals',
              root: 'shadow-closed',
              properties: [{ name: 'label', attribute: 'label', type: 'string' }],
              createRecipe: mod.createShadowPanelRecipe,
            }) as new () => HTMLElement;
            class PreAttachedInternals extends base {
              constructor() {
                super();
                (this as unknown as { __internals: ElementInternals }).__internals =
                  this.attachInternals();
              }
            }
            customElements.define('oe-m09-shadow-closed-preinternals', PreAttachedInternals);
            const el = setup.parse(
              setup.fill(
                payload.closedPreinternalsHtml,
                mod.ShadowPanel__ssr(
                  { label: 'server' },
                  { bindings: {}, props: {}, propsChanged: { value: 0 } },
                ),
              ),
            ) as HTMLElement & {
              __internals: ElementInternals;
            };
            const internalsRoot = el.__internals.shadowRoot as ShadowRoot | null;
            const before = internalsRoot?.textContent ?? null;
            const errors = setup.errors();
            document.body.append(el);
            await setup.tick();
            errors.stop();
            results.closedPreinternals = {
              errors: errors.list,
              hostShadowRoot: el.shadowRoot,
              internalsRootMode: internalsRoot?.mode ?? null,
              content: internalsRoot?.textContent ?? null,
              unchanged: (internalsRoot?.textContent ?? null) === before,
              mounts: setup.probe('preinternals').mounts,
              claims: setup.probe('preinternals').claims,
            };
          }

          return results;
        },
        {
          optionMismatchHtml: openPanelHost('oe-m09-shadow-open-focus'),
          closedPreinternalsHtml: closedPanelHost('oe-m09-shadow-closed-preinternals'),
        },
      );

      expect(result.lightOnShadow).toMatchObject({
        content: '<p>foreign</p>',
        childCount: 0,
        claims: 0,
        mounts: 0,
      });
      expect(
        (result.lightOnShadow as { errors: { code: string }[] }).errors.map((e) => e.code),
      ).toEqual(['OEIR_SHELL_ROOT_MODE_MISMATCH']);

      expect(result.openOnClosed).toMatchObject({
        shadowRoot: null,
        content: 'closed',
        lightChildren: 1,
        claims: 0,
        mounts: 0,
      });
      expect(
        (result.openOnClosed as { errors: { code: string }[] }).errors.map((e) => e.code),
      ).toEqual(['OEIR_SHELL_ATTACH_SHADOW_FAILED']);

      expect(result.closedOnOpen).toMatchObject({
        content: '<p>open</p>',
        claims: 0,
        mounts: 0,
      });
      expect(
        (result.closedOnOpen as { errors: { code: string }[] }).errors.map((e) => e.code),
      ).toEqual(['OEIR_SHELL_ROOT_MODE_MISMATCH']);

      expect(result.optionMismatch).toMatchObject({
        unchanged: true,
        lightChildren: 2,
        claims: 0,
        mounts: 0,
      });
      expect(
        (result.optionMismatch as { errors: { code: string }[] }).errors.map((e) => e.code),
      ).toEqual(['OEIR_SHELL_ROOT_OPTION_MISMATCH']);

      expect(result.dsdNotAdopted).toMatchObject({
        shadowRoot: null,
        template: 'TEMPLATE',
        templateMode: 'open',
        claims: 0,
        mounts: 0,
      });
      expect(
        (result.dsdNotAdopted as { errors: { code: string }[] }).errors.map((e) => e.code),
      ).toEqual(['OEIR_SHELL_DSD_NOT_ADOPTED']);

      expect(result.closedPreinternals).toMatchObject({
        hostShadowRoot: null,
        internalsRootMode: 'closed',
        unchanged: true,
        mounts: 0,
        claims: 0,
      });
      expect(
        (result.closedPreinternals as { errors: { code: string }[] }).errors.map((e) => e.code),
      ).toEqual(['OEIR_SHELL_CLOSED_ROOT_UNREACHABLE']);
    } finally {
      await page.close();
    }
  });
  test('a coded root failure preserves content and rolls back, but pre-upgrade reflection may land first', async () => {
    const page = await openPage();
    try {
      const result = await page.evaluate(async () => {
        const setup = window.__oeSetup;
        const mod = window.__oeM09;
        const tag = 'oe-m09-shadow-preupgrade-failure';
        const counters = { mounts: 0, claims: 0 };
        const base = mod.createGeneratedElementClass({
          tag,
          root: 'shadow-closed',
          properties: [{ name: 'label', attribute: 'label', type: 'string', reflect: true }],
          createRecipe: (owner: unknown) =>
            mod.createRecipe({
              definitionOwner: owner,
              mount: () => {
                counters.mounts += 1;
                return [];
              },
              claim: () => {
                counters.claims += 1;
                return [];
              },
            }),
        }) as new () => HTMLElement;
        const el = document.createElement(tag) as HTMLElement;
        const foreign = el.attachShadow({ mode: 'open' });
        foreign.innerHTML = '<p>foreign</p>';
        (el as unknown as { label: string }).label = 'pre-upgrade-value';
        const before = {
          ownProperty: Object.prototype.hasOwnProperty.call(el, 'label'),
          attribute: el.getAttribute('label'),
          content: foreign.innerHTML,
        };
        customElements.define(tag, base as unknown as CustomElementConstructor);
        customElements.upgrade(el);
        const errors = setup.errors();
        document.body.append(el);
        await setup.tick();
        errors.stop();
        const after = {
          attribute: el.getAttribute('label'),
          ownProperty: Object.prototype.hasOwnProperty.call(el, 'label'),
          content: foreign.innerHTML,
          sameRoot: el.shadowRoot === foreign,
          mounts: counters.mounts,
          claims: counters.claims,
        };
        const capture = () => {
          try {
            el.connectedCallback();
            return null;
          } catch (error) {
            return {
              code: (error as { code?: string }).code ?? null,
              message: (error as { message?: string }).message ?? '',
            };
          }
        };
        return { before, after, errors: errors.list, retry: capture() };
      });
      expect(result.before).toEqual({
        ownProperty: true,
        attribute: null,
        content: '<p>foreign</p>',
      });
      expect(result.errors.map((error) => error.code)).toEqual(['OEIR_SHELL_ROOT_MODE_MISMATCH']);
      // The failed connect is not a zero-write path: reconciliation ran before
      // root resolution and reflected the own property. It still preserved the
      // foreign root content, created no projection and mounted/claimed nothing.
      expect(result.after).toEqual({
        attribute: 'pre-upgrade-value',
        ownProperty: false,
        content: '<p>foreign</p>',
        sameRoot: true,
        mounts: 0,
        claims: 0,
      });
      expect(result.retry?.code).toBe('OEIR_SHELL_ROOT_MODE_MISMATCH');
    } finally {
      await page.close();
    }
  });
  test('dispose removes only owned nodes; light and foreign shadow children stay', async () => {
    const page = await openPage();
    try {
      const html = openPanelHost();
      const result = await page.evaluate(async (hostHtml: string) => {
        const setup = window.__oeSetup;
        const mod = window.__oeM09;
        const probe = setup.probe('panel');
        const el = setup.parse(
          setup.fill(
            hostHtml,
            mod.ShadowPanel__ssr(
              { label: 'server' },
              { bindings: {}, props: {}, propsChanged: { value: 0 } },
            ),
          ),
        ) as HTMLElement;
        const root = el.shadowRoot!;
        document.body.append(el);
        await setup.tick();
        const panel = root.querySelector('#panel') as Element;
        const lightCount = el.childNodes.length;
        const foreignShadow = document.createElement('u');
        foreignShadow.textContent = 'foreign-shadow';
        root.append(foreignShadow);
        const foreignLight = document.createElement('i');
        foreignLight.textContent = 'foreign';
        el.append(foreignLight);
        el.dispose(true);
        const disposed = {
          sameRoot: el.shadowRoot === root,
          ownedRemoved: root.querySelector('#panel') === null,
          foreignShadow: root.querySelector('u')?.textContent ?? null,
          lightCount: el.childNodes.length,
          foreignLight: el.querySelector('i')?.textContent ?? null,
          panelConnected: panel.isConnected,
        };
        el.remove();
        document.body.append(el);
        await setup.tick();
        const panel2 = root.querySelector('#panel') as Element;
        const remounted = {
          sameRoot: el.shadowRoot === root,
          newPanel: panel2 !== panel,
          text: panel2?.textContent ?? null,
          mounts: probe.mounts,
          claims: probe.claims,
          lightCount: el.childNodes.length,
          foreignLight: el.contains(foreignLight),
          foreignShadow: root.querySelector('u')?.textContent ?? null,
          oldPanelDetached: !panel.isConnected,
        };
        // Remove the foreign node only for the retained-DOM claim half: the
        // generated claim starts at the root's first child, and this test is
        // about dispose(true) preserving foreign nodes across the remount.
        root.querySelector('u')?.remove();
        el.dispose(false);
        const plainDisposed = {
          retained: root.querySelector('#panel') === panel2,
          rootRetained: el.shadowRoot === root,
          lightCount: el.childNodes.length,
        };
        el.remove();
        document.body.append(el);
        await setup.tick();
        const reclaimed = {
          samePanel: root.querySelector('#panel') === panel2,
          claims: probe.claims,
          mounts: probe.mounts,
          text: panel2?.textContent ?? null,
        };
        return { lightCount, disposed, remounted, plainDisposed, reclaimed };
      }, html);
      expect(result.lightCount).toBe(2);
      expect(result.disposed).toMatchObject({
        sameRoot: true,
        ownedRemoved: true,
        foreignShadow: 'foreign-shadow',
        lightCount: 3,
        foreignLight: 'foreign',
        panelConnected: false,
      });
      expect(result.remounted).toMatchObject({
        sameRoot: true,
        newPanel: true,
        text: 'server',
        mounts: 1,
        claims: 1,
        lightCount: 3,
        foreignLight: true,
        foreignShadow: 'foreign-shadow',
        oldPanelDetached: true,
      });
      expect(result.plainDisposed).toMatchObject({
        retained: true,
        rootRetained: true,
        lightCount: 3,
      });
      expect(result.reclaimed).toMatchObject({
        samePanel: true,
        claims: 2,
        mounts: 1,
        text: 'server',
      });
    } finally {
      await page.close();
    }
  });
  test('closed option mismatch keeps shell-owned internals and the same coded error on retry', async () => {
    const page = await openPage();
    try {
      const html = closedPanelHost('oe-m09-shadow-closed-focus');
      const result = await page.evaluate((hostHtml: string) => {
        const setup = window.__oeSetup;
        const mod = window.__oeM09;
        const probe = setup.probe('closed');
        const el = setup.parse(
          setup.fill(
            hostHtml,
            mod.ShadowPanel__ssr(
              { label: 'server' },
              { bindings: {}, props: {}, propsChanged: { value: 0 } },
            ),
          ),
        ) as HTMLElement;
        const capture = () => {
          try {
            el.connectedCallback();
            return null;
          } catch (error) {
            return {
              code: (error as { code?: string }).code ?? null,
              message: (error as { message?: string }).message ?? '',
            };
          }
        };
        const first = capture();
        const second = capture();
        let attachInternalsAfter: string | null = null;
        try {
          el.attachInternals();
        } catch (error) {
          attachInternalsAfter = (error as Error).name;
        }
        return {
          first,
          second,
          attachInternalsAfter,
          hostShadowRoot: el.shadowRoot,
          claims: probe.claims,
          mounts: probe.mounts,
        };
      }, html);
      expect(result.first).toMatchObject({ code: 'OEIR_SHELL_ROOT_OPTION_MISMATCH' });
      expect(result.second).toEqual(result.first);
      expect(result.second?.message).toContain('delegatesFocus mismatch');
      expect(result.second?.message).not.toContain('another subsystem');
      expect(result.attachInternalsAfter).toBe('NotSupportedError');
      expect(result.hostShadowRoot).toBe(null);
      expect(result.claims).toBe(0);
      expect(result.mounts).toBe(0);
    } finally {
      await page.close();
    }
  });
  test('dispose(true) preserves foreign root children and the next connect mounts beside them', async () => {
    const page = await openPage();
    try {
      const result = await page.evaluate(async () => {
        const setup = window.__oeSetup;
        const probe = setup.probe('panel');
        const el = document.createElement('oe-m09-shadow-open') as HTMLElement;
        el.setAttribute('label', 'csr');
        document.body.append(el);
        await setup.tick();
        const root = el.shadowRoot!;
        const firstSection = root.querySelector('section');
        const firstPanel = root.querySelector('#panel');
        const foreign = document.createElement('u');
        foreign.textContent = 'foreign-root-child';
        root.append(foreign);

        el.dispose(true);
        const afterDispose = {
          sameRoot: el.shadowRoot === root,
          generatedGone: root.querySelector('#panel') === null,
          foreignIdentity: root.querySelector('u') === foreign,
          childNodes: [...root.childNodes].map((node) => node.nodeName),
          mounts: probe.mounts,
          claims: probe.claims,
        };

        el.remove();
        document.body.append(el);
        await setup.tick();
        const secondSection = root.querySelector('section');
        const remounted = {
          sameRoot: el.shadowRoot === root,
          mounts: probe.mounts,
          claims: probe.claims,
          freshSection: secondSection !== null && secondSection !== firstSection,
          freshPanel: root.querySelector('#panel') !== firstPanel,
          foreignIdentity: root.querySelector('u') === foreign,
          foreignText: root.querySelector('u')?.textContent ?? null,
          text: root.querySelector('#panel')?.textContent ?? null,
          firstPanelDetached: !firstPanel?.isConnected,
        };
        el.dispose(true);
        return {
          afterDispose,
          remounted,
          secondDispose: {
            foreignIdentity: root.querySelector('u') === foreign,
            generatedGone: root.querySelector('#panel') === null,
          },
        };
      });
      expect(result.afterDispose).toMatchObject({
        sameRoot: true,
        generatedGone: true,
        foreignIdentity: true,
        childNodes: ['U'],
        mounts: 1,
        claims: 0,
      });
      expect(result.remounted).toMatchObject({
        sameRoot: true,
        mounts: 2,
        claims: 0,
        freshSection: true,
        freshPanel: true,
        foreignIdentity: true,
        foreignText: 'foreign-root-child',
        text: 'csr',
        firstPanelDetached: true,
      });
      expect(result.secondDispose).toEqual({ foreignIdentity: true, generatedGone: true });
    } finally {
      await page.close();
    }
  });
  test('an adopted imperative root with SSR content is claimed once, not re-attached', async () => {
    const page = await openPage();
    try {
      const result = await page.evaluate(async () => {
        const setup = window.__oeSetup;
        const mod = window.__oeM09;
        const probe = setup.probe('panel');
        const el = document.createElement('oe-m09-shadow-open') as HTMLElement;
        el.setAttribute('label', 'foreign-root');
        const root = el.attachShadow({ mode: 'open' });
        root.innerHTML = mod.ShadowPanel__ssr(
          { label: 'foreign-root' },
          { bindings: {}, props: {}, propsChanged: { value: 0 } },
        );
        const section = root.querySelector('section');
        document.body.append(el);
        await setup.tick();
        const claimed = {
          sameRoot: el.shadowRoot === root,
          claims: probe.claims,
          mounts: probe.mounts,
          sameSection: root.querySelector('section') === section,
          claimParent: probe.parents[0] === root,
          text: root.querySelector('#panel')?.textContent ?? null,
          rootChildCount: root.childNodes.length,
        };
        el.setAttribute('label', 'updated');
        return {
          claimed,
          updated: root.querySelector('#panel')?.textContent ?? null,
        };
      });
      expect(result.claimed).toMatchObject({
        sameRoot: true,
        claims: 1,
        mounts: 0,
        sameSection: true,
        claimParent: true,
        text: 'foreign-root',
        rootChildCount: 1,
      });
      expect(result.updated).toBe('updated');
    } finally {
      await page.close();
    }
  });
});
