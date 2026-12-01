/**
 * M09-shadow generated element — rendered bundle graph, platform root facts,
 * open/closed DSD takeover and CSR attaches (LOCAL Chromium).
 *
 * Split from `generated-element.shadow.test.ts` (Alpha18 wave 3b): the describe
 * area keeps its original name and the six tests are moved verbatim, so the
 * registered test ids are unchanged. Shared helpers live in
 * `generated-element.shadow-testlib.ts`.
 */

import { describe, expect, test, beforeAll, afterAll } from 'vitest';
import {
  FORBIDDEN_MODULE_SUFFIXES,
  SETUPSUITE_TIMEOUT,
  bundleModuleIds,
  bundleParsedModuleIds,
  closedPanelHost,
  openPage,
  openPanelHost,
  setupSuite,
  teardownSuite,
} from './generated-element.shadow-testlib.ts';

beforeAll(setupSuite, SETUPSUITE_TIMEOUT);
afterAll(teardownSuite);

describe('M09-shadow generated element — Chromium (LOCAL)', () => {
  test('the rendered bundle reaches the shell and never the old backend or server DSD leaf', () => {
    expect(bundleModuleIds.length).toBeGreaterThan(0);
    expect(bundleParsedModuleIds.length).toBeGreaterThan(0);
    const has = (suffix: string) => bundleModuleIds.some((id) => id.endsWith(suffix));
    const parsedHas = (suffix: string) => bundleParsedModuleIds.some((id) => id.endsWith(suffix));
    // The shell's entry is a re-export facade since the Alpha18 bigpass-l2
    // split: the class factory module is the one that renders, while the entry
    // stays on the parse graph as the emitted import target.
    expect(has('/internal/compiled/generated-element/shell-class.ts')).toBe(true);
    expect(parsedHas('/internal/compiled/generated-element/shell.ts')).toBe(true);
    expect(has('/internal/compiled/runtime/claim-invariants.ts')).toBe(true);
    expect(has('/internal/compiled/runtime/static-sibling-ranges.ts')).toBe(true);
    expect(has('/internal/compiled/dsd.ts')).toBe(false);
    // M09-2a, converted not weakened: this bundle is hand-built and its tail is
    // a light-root generated module, so nothing calls the host producer. The
    // producer leaf and `dsd.ts` are therefore PARSED (the one internal entry
    // re-exports the producer) but must be tree-shaken out of the shipped
    // chunk. The rendered-graph refusal above is unchanged; the parse-graph
    // fact is asserted explicitly instead of being left implicit.
    expect(parsedHas('/internal/compiled/dsd.ts')).toBe(true);
    expect(parsedHas('/generated-element/dsd-ssr.ts')).toBe(true);
    const leaked = bundleModuleIds.filter((id) =>
      FORBIDDEN_MODULE_SUFFIXES.some((suffix) => id.endsWith(suffix)),
    );
    expect(leaked, `forbidden modules reached the bundle:\n${leaked.join('\n')}`).toEqual([]);
    const parsedLeaked = bundleParsedModuleIds.filter((id) =>
      FORBIDDEN_MODULE_SUFFIXES.some((suffix) => id.endsWith(suffix)),
    );
    expect(
      parsedLeaked,
      `forbidden modules parsed for the bundle (before tree-shaking):\n${parsedLeaked.join('\n')}`,
    ).toEqual([]);
  });
  test('platform fact: same-mode declarative roots are cleared, other roots throw', async () => {
    const page = await openPage();
    try {
      const result = await page.evaluate(() => {
        const parse = (html: string): HTMLElement => {
          const frame = document.createElement('div');
          frame.setHTMLUnsafe(html);
          return frame.firstElementChild as HTMLElement;
        };
        const tryAttach = (host: HTMLElement, mode: 'open' | 'closed') => {
          try {
            const root = host.attachShadow({ mode, delegatesFocus: true });
            return {
              ok: true as const,
              mode: root.mode,
              delegatesFocus: root.delegatesFocus,
              childCount: root.childNodes.length,
              text: root.textContent,
            };
          } catch (error) {
            return {
              ok: false as const,
              name: (error as Error).name,
              message: (error as Error).message,
            };
          }
        };

        // Same-mode declarative open root: attachShadow succeeds by clearing it.
        const openHost = parse(
          '<div><template shadowrootmode="open" shadowrootdelegatesfocus><p>open-dsd</p></template></div>',
        );
        document.body.append(openHost);
        const openRoot = openHost.shadowRoot!;
        const openBefore = { text: openRoot.textContent, childCount: openRoot.childNodes.length };
        const openAttach = tryAttach(openHost, 'open');

        // Same-mode declarative closed root: the internals-visible channel lets
        // the probe observe the same clearing behavior.
        const closedTag = 'oe-m09-attach-fact-closed';
        class ClosedProbe extends HTMLElement {
          readonly internals: ElementInternals;
          constructor() {
            super();
            this.internals = this.attachInternals();
          }
        }
        customElements.define(closedTag, ClosedProbe);
        const closedHost = parse(
          `<${closedTag}><template shadowrootmode="closed" shadowrootdelegatesfocus><p>closed-dsd</p></template></${closedTag}>`,
        ) as HTMLElement & { internals: ElementInternals };
        document.body.append(closedHost);
        const closedRoot = closedHost.internals.shadowRoot!;
        const closedBefore = {
          text: closedRoot.textContent,
          childCount: closedRoot.childNodes.length,
        };
        const closedAttach = tryAttach(closedHost, 'closed');

        // Different mode: throws and the declarative content is untouched.
        const crossHost = parse(
          '<div><template shadowrootmode="open"><p>cross-dsd</p></template></div>',
        );
        document.body.append(crossHost);
        const crossRoot = crossHost.shadowRoot!;
        const crossAttach = tryAttach(crossHost, 'closed');

        // Existing imperative root: throws even for the same mode.
        const imperativeHost = document.createElement('div');
        document.body.append(imperativeHost);
        const imperativeRoot = imperativeHost.attachShadow({ mode: 'open' });
        imperativeRoot.innerHTML = '<p>imperative</p>';
        const imperativeAttach = tryAttach(imperativeHost, 'open');

        return {
          openBefore,
          openAttach,
          openAfter: {
            sameRoot: openHost.shadowRoot === openRoot,
            childCount: openRoot.childNodes.length,
            text: openRoot.textContent,
          },
          closedBefore,
          closedAttach,
          closedAfter: {
            sameRoot: closedHost.internals.shadowRoot === closedRoot,
            childCount: closedRoot.childNodes.length,
            text: closedRoot.textContent,
          },
          crossAttach,
          crossAfter: { text: crossRoot.textContent, childCount: crossRoot.childNodes.length },
          imperativeAttach,
          imperativeAfter: {
            sameRoot: imperativeHost.shadowRoot === imperativeRoot,
            text: imperativeRoot.textContent,
          },
        };
      });
      expect(result.openBefore).toEqual({ text: 'open-dsd', childCount: 1 });
      expect(result.openAttach).toMatchObject({
        ok: true,
        mode: 'open',
        delegatesFocus: true,
        childCount: 0,
        text: '',
      });
      expect(result.openAfter).toEqual({ sameRoot: true, childCount: 0, text: '' });

      expect(result.closedBefore).toEqual({ text: 'closed-dsd', childCount: 1 });
      expect(result.closedAttach).toMatchObject({
        ok: true,
        mode: 'closed',
        delegatesFocus: true,
        childCount: 0,
        text: '',
      });
      expect(result.closedAfter).toEqual({ sameRoot: true, childCount: 0, text: '' });

      expect(result.crossAttach).toMatchObject({ ok: false, name: 'NotSupportedError' });
      expect(result.crossAttach.ok === false && result.crossAttach.message).toContain(
        'does not match the existing declarative shadow root',
      );
      expect(result.crossAfter).toEqual({ text: 'cross-dsd', childCount: 1 });

      expect(result.imperativeAttach).toMatchObject({ ok: false, name: 'NotSupportedError' });
      expect(result.imperativeAttach.ok === false && result.imperativeAttach.message).toContain(
        'already hosts a shadow tree',
      );
      expect(result.imperativeAfter).toEqual({ sameRoot: true, text: 'imperative' });
    } finally {
      await page.close();
    }
  });
  test('open DSD takeover: native slot, identity, zero claim mutations, reconnect', async () => {
    const page = await openPage();
    try {
      const html = openPanelHost('oe-m09-shadow-open-focus', { delegatesFocus: true });
      const result = await page.evaluate(async (hostHtml: string) => {
        const setup = window.__oeSetup;
        const mod = window.__oeM09;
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
        const probe = setup.probe('focus');
        const light = [...el.childNodes];
        const mutations: MutationRecord[] = [];
        const observer = new MutationObserver((records) => mutations.push(...records));
        observer.observe(root, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
        });
        const errors = setup.errors();
        document.body.append(el);
        await setup.tick();
        errors.stop();
        mutations.push(...observer.takeRecords());
        observer.disconnect();

        const section = root.querySelector('section');
        const slot = root.querySelector('slot[name="title"]');
        const panel = root.querySelector('#panel');
        const span = el.querySelector('span')!;
        const claimed = {
          sameRoot: el.shadowRoot === root,
          mode: root.mode,
          delegatesFocus: root.delegatesFocus,
          lightChildren: el.childNodes.length,
          lightIdentity: el.childNodes[0] === light[0] && el.childNodes[1] === light[1],
          shadowSection: section !== null,
          slotName: slot?.getAttribute('name') ?? null,
          assignedSlot: span.assignedSlot === slot,
          text: panel?.textContent ?? null,
          title: panel?.getAttribute('title') ?? null,
          inputId: root.querySelector('input')?.id ?? null,
          claimParent: probe.parents[0] === root,
          claimNodes: probe.nodes[0]?.[0] === section,
          claimBefore: probe.before[0]?.[0] === section,
          claims: probe.claims,
          mounts: probe.mounts,
          probeMutations: probe.mutations,
        };
        el.focus();
        const focus = {
          activeHost: document.activeElement === el,
          activeShadow: root.activeElement?.id ?? null,
        };
        el.setAttribute('label', 'next');
        const afterUpdate = {
          text: panel?.textContent ?? null,
          title: panel?.getAttribute('title') ?? null,
          samePanel: root.querySelector('#panel') === panel,
        };
        el.remove();
        const retained = {
          sameRoot: el.shadowRoot === root,
          samePanel: root.querySelector('#panel') === panel,
          text: panel?.textContent ?? null,
          attached: el.isConnected,
        };
        document.body.append(el);
        await setup.tick();
        const reconnected = {
          sameRoot: el.shadowRoot === root,
          samePanel: root.querySelector('#panel') === panel,
          text: panel?.textContent ?? null,
          claims: probe.claims,
          mounts: probe.mounts,
        };
        el.setAttribute('label', 'again');
        const afterReconnect = {
          text: panel?.textContent ?? null,
          title: panel?.getAttribute('title') ?? null,
        };
        return {
          errors: errors.list,
          mutations: mutations.length,
          claims: claimed,
          focus,
          afterUpdate,
          retained,
          reconnected,
          afterReconnect,
        };
      }, html);
      expect(result.errors, html).toEqual([]);
      expect(result.mutations).toBe(0);
      expect(result.claims).toMatchObject({
        sameRoot: true,
        mode: 'open',
        delegatesFocus: true,
        lightChildren: 2,
        lightIdentity: true,
        shadowSection: true,
        slotName: 'title',
        assignedSlot: true,
        text: 'server',
        title: 'server',
        inputId: 'field',
        claimParent: true,
        claimNodes: true,
        claimBefore: true,
        claims: 1,
        mounts: 0,
        probeMutations: 0,
      });
      expect(result.focus).toEqual({ activeHost: true, activeShadow: 'field' });
      expect(result.afterUpdate).toMatchObject({
        text: 'next',
        title: 'next',
        samePanel: true,
      });
      expect(result.retained).toMatchObject({
        sameRoot: true,
        samePanel: true,
        text: 'next',
        attached: false,
      });
      expect(result.reconnected).toMatchObject({
        sameRoot: true,
        samePanel: true,
        text: 'next',
        claims: 2,
        mounts: 0,
      });
      expect(result.afterReconnect).toMatchObject({ text: 'again', title: 'again' });
    } finally {
      await page.close();
    }
  });
  test('closed DSD takeover: internals root, zero mount, identity, reconnect', async () => {
    const page = await openPage();
    try {
      const html = closedPanelHost();
      const result = await page.evaluate(async (hostHtml: string) => {
        const setup = window.__oeSetup;
        const mod = window.__oeM09;
        const el = setup.parse(
          setup.fill(
            hostHtml,
            mod.ShadowPanel__ssr(
              { label: 'server' },
              { bindings: {}, props: {}, propsChanged: { value: 0 } },
            ),
          ),
        ) as HTMLElement;
        const probe = setup.probe('closed');
        const light = [...el.childNodes];
        const errors = setup.errors();
        document.body.append(el);
        await setup.tick();
        errors.stop();
        const parent = probe.parents[0] as ShadowRoot;
        const adopted = probe.nodes[0]?.[0] as Element;
        const panel = adopted?.querySelector('#panel');
        const claimed = {
          hostShadowRoot: el.shadowRoot,
          parentMode: parent?.mode ?? null,
          parentHost: parent?.host === el,
          lightChildren: el.childNodes.length,
          lightIdentity: el.childNodes[0] === light[0] && el.childNodes[1] === light[1],
          sameAdopted: probe.before[0]?.[0] === adopted,
          text: panel?.textContent ?? null,
          title: panel?.getAttribute('title') ?? null,
          claims: probe.claims,
          mounts: probe.mounts,
          mutations: probe.mutations,
          html: el.innerHTML,
        };
        el.setAttribute('label', 'next');
        const afterUpdate = {
          text: panel?.textContent ?? null,
          title: panel?.getAttribute('title') ?? null,
        };
        el.remove();
        const retained = {
          sameParent: (probe.parents[0] as ShadowRoot) === parent,
          samePanel: panel?.isConnected ?? false,
          attached: el.isConnected,
        };
        document.body.append(el);
        await setup.tick();
        const reconnected = {
          sameParent: (probe.parents[1] as ShadowRoot) === parent,
          samePanel: panel?.isConnected ?? false,
          text: panel?.textContent ?? null,
          claims: probe.claims,
          mounts: probe.mounts,
        };
        el.setAttribute('label', 'again');
        const afterReconnect = {
          text: panel?.textContent ?? null,
          title: panel?.getAttribute('title') ?? null,
        };
        return {
          errors: errors.list,
          claims: claimed,
          afterUpdate,
          retained,
          reconnected,
          afterReconnect,
        };
      }, html);
      expect(result.errors, html).toEqual([]);
      expect(result.claims).toMatchObject({
        hostShadowRoot: null,
        parentMode: 'closed',
        parentHost: true,
        lightChildren: 2,
        lightIdentity: true,
        sameAdopted: true,
        text: 'server',
        title: 'server',
        claims: 1,
        mounts: 0,
        mutations: 0,
      });
      expect(result.claims.html).not.toContain('<template');
      expect(result.claims.html).toContain('light-title');
      expect(result.afterUpdate).toMatchObject({ text: 'next', title: 'next' });
      expect(result.retained).toMatchObject({ sameParent: true, attached: false });
      expect(result.reconnected).toMatchObject({
        sameParent: true,
        text: 'next',
        claims: 2,
        mounts: 0,
      });
      expect(result.afterReconnect).toMatchObject({ text: 'again', title: 'again' });
    } finally {
      await page.close();
    }
  });
  test('open CSR attachShadow passes delegatesFocus and focus delegates into the root', async () => {
    const page = await openPage();
    try {
      const result = await page.evaluate(async () => {
        const setup = window.__oeSetup;
        const probe = setup.probe('focus');
        const el = document.createElement('oe-m09-shadow-open-focus') as HTMLElement;
        el.setAttribute('label', 'csr');
        document.body.append(el);
        await setup.tick();
        const root = el.shadowRoot!;
        const panel = root.querySelector('#panel');
        el.focus();
        return {
          hasRoot: root !== null,
          mode: root.mode,
          delegatesFocus: root.delegatesFocus,
          hostLightChildren: el.childNodes.length,
          activeHost: document.activeElement === el,
          activeShadow: root.activeElement?.id ?? null,
          claims: probe.claims,
          mounts: probe.mounts,
          text: panel?.textContent ?? null,
        };
      });
      expect(result).toMatchObject({
        hasRoot: true,
        mode: 'open',
        delegatesFocus: true,
        hostLightChildren: 0,
        activeHost: true,
        activeShadow: 'field',
        claims: 0,
        mounts: 1,
        text: 'csr',
      });
    } finally {
      await page.close();
    }
  });
  test('closed CSR creates a closed root without exposing host.shadowRoot', async () => {
    const page = await openPage();
    try {
      const result = await page.evaluate(async () => {
        const setup = window.__oeSetup;
        const probe = setup.probe('closed');
        const el = document.createElement('oe-m09-shadow-closed') as HTMLElement;
        el.setAttribute('label', 'csr-closed');
        document.body.append(el);
        await setup.tick();
        const mounted = probe.mountNodes[0]?.[0] as Element;
        const root = mounted?.getRootNode() as ShadowRoot;
        const panel = mounted?.querySelector?.('#panel') ?? null;
        const first = {
          hostShadowRoot: el.shadowRoot,
          rootMode: root?.mode ?? null,
          rootHost: root?.host === el,
          claims: probe.claims,
          mounts: probe.mounts,
          text: panel?.textContent ?? null,
        };
        el.setAttribute('label', 'next');
        const afterUpdate = { text: panel?.textContent ?? null };
        el.dispose(true);
        const disposed = {
          rootChildCount: root?.childNodes.length ?? -1,
          hostShadowRoot: el.shadowRoot,
        };
        el.remove();
        document.body.append(el);
        await setup.tick();
        const remounted = {
          mounts: probe.mounts,
          text: (probe.mountNodes[1]?.[0] as Element)?.textContent ?? null,
        };
        return { first, afterUpdate, disposed, remounted };
      });
      expect(result.first).toMatchObject({
        hostShadowRoot: null,
        rootMode: 'closed',
        rootHost: true,
        claims: 0,
        mounts: 1,
        text: 'csr-closed',
      });
      expect(result.afterUpdate).toEqual({ text: 'next' });
      expect(result.disposed).toMatchObject({ rootChildCount: 0, hostShadowRoot: null });
      expect(result.remounted).toMatchObject({ mounts: 2 });
      expect(result.remounted.text).toContain('next');
    } finally {
      await page.close();
    }
  });
});
