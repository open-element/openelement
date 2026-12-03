/**
 * M09-shadow generated element — static-directory claim parent, cross-realm
 * ShadowRoot brand and claim-mismatch containment (LOCAL Chromium).
 *
 * Split from `generated-element.shadow.test.ts` (Alpha18 wave 3b): the describe
 * area keeps its original name and the three tests are moved verbatim, so the
 * registered test ids are unchanged. Shared helpers live in
 * `generated-element.shadow-testlib.ts`.
 */

import { describe, expect, test, beforeAll, afterAll } from 'vitest';
import {
  HTML_NAMESPACE,
  SETUPSUITE_TIMEOUT,
  openPage,
  openPanelHost,
  setupSuite,
  staticHost,
  teardownSuite,
} from './generated-element.shadow-testlib.ts';

beforeAll(setupSuite, SETUPSUITE_TIMEOUT);
afterAll(teardownSuite);

describe('M09-shadow generated element — Chromium (LOCAL)', () => {
  test('static directory claim accepts a real ShadowRoot and a bare fragment is refused', async () => {
    const page = await openPage();
    try {
      const html = staticHost();
      const result = await page.evaluate(async (hostHtml: string) => {
        const setup = window.__oeSetup;
        const mod = window.__oeM09;
        const probe = setup.probe('static');
        const el = setup.parse(setup.fill(hostHtml, mod.ShadowStatic__ssr())) as HTMLElement;
        const root = el.shadowRoot!;
        const before = [...root.childNodes];
        document.body.append(el);
        await setup.tick();
        const slot = root.querySelector('slot[name="title"]');
        const span = el.querySelector('span')!;
        const p = root.querySelector('#static');
        const claimed = {
          sameRoot: el.shadowRoot === root,
          claims: probe.claims,
          mounts: probe.mounts,
          mutations: probe.mutations,
          parent: probe.parents[0] === root,
          sameP: p !== null && root.querySelector('#static') === p,
          assigned: span.assignedSlot === slot,
          beforeNodes: before.length,
          slotName: slot?.getAttribute('name') ?? null,
        };

        const holder = document.createElement('div');
        document.body.append(holder);
        const fresh = holder.attachShadow({ mode: 'open' });
        const opened = mod.openStaticSiblingDirectory(fresh, [], 'probe');
        const acceptedParent = opened.parent === fresh;

        const fragment = document.createDocumentFragment();
        let fragmentError: { code?: string; message: string } | null = null;
        try {
          mod.openStaticSiblingDirectory(fragment, [], 'probe');
        } catch (error) {
          fragmentError = {
            code: (error as { code?: string }).code,
            message: (error as { message: string }).message,
          };
        }
        // A fragment with spoofed ShadowRoot fields is still not a ShadowRoot.
        const spoofed = document.createDocumentFragment();
        Object.defineProperty(spoofed, 'host', { value: el, configurable: true });
        Object.defineProperty(spoofed, 'mode', { value: 'open', configurable: true });
        let spoofedDirectoryError: { code?: string; message: string } | null = null;
        try {
          mod.openStaticSiblingDirectory(spoofed, [], 'probe');
        } catch (error) {
          spoofedDirectoryError = {
            code: (error as { code?: string }).code,
            message: (error as { message: string }).message,
          };
        }
        let spoofedAssertError: { code?: string; message: string } | null = null;
        try {
          mod.assertElementInHtmlNamespace(spoofed, 'probe');
        } catch (error) {
          spoofedAssertError = {
            code: (error as { code?: string }).code,
            message: (error as { message: string }).message,
          };
        }
        let assertFragmentError: { code?: string; message: string } | null = null;
        try {
          mod.assertElementInHtmlNamespace(fragment, 'probe');
        } catch (error) {
          assertFragmentError = {
            code: (error as { code?: string }).code,
            message: (error as { message: string }).message,
          };
        }
        let assertRootError: unknown = null;
        try {
          mod.assertElementInHtmlNamespace(root, 'probe');
        } catch (error) {
          assertRootError = error;
        }

        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        const foreignObject = document.createElementNS(
          'http://www.w3.org/2000/svg',
          'foreignObject',
        );
        svg.append(foreignObject);
        document.body.append(svg);
        const htmlChild = document.createElement('div');
        foreignObject.append(htmlChild);
        const foreignShadow = htmlChild.attachShadow({ mode: 'open' });
        let ancestorDirectoryError: { code?: string; message: string } | null = null;
        try {
          mod.openStaticSiblingDirectory(foreignShadow, [], 'probe');
        } catch (error) {
          ancestorDirectoryError = {
            code: (error as { code?: string }).code,
            message: (error as { message: string }).message,
          };
        }
        let ancestorNamespaceError: { code?: string; message: string } | null = null;
        try {
          mod.assertElementInHtmlNamespace(foreignShadow, 'probe');
        } catch (error) {
          ancestorNamespaceError = {
            code: (error as { code?: string }).code,
            message: (error as { message: string }).message,
          };
        }

        return {
          claimed,
          acceptedParent,
          fragmentError,
          spoofedDirectoryError,
          spoofedAssertError,
          assertFragmentError,
          assertRootError,
          ancestorDirectoryError,
          ancestorNamespaceError,
          leafCode: mod.LEAF_CLAIM_MISMATCH,
          namespace: root.host.namespaceURI,
        };
      }, html);
      expect(result.claimed).toMatchObject({
        sameRoot: true,
        claims: 1,
        mounts: 0,
        mutations: 0,
        parent: true,
        sameP: true,
        assigned: true,
        slotName: 'title',
      });
      expect(result.acceptedParent).toBe(true);
      expect(result.assertRootError).toBeNull();
      expect(result.fragmentError).not.toBeNull();
      expect(result.fragmentError?.code).toBe('OE_RUNTIME_STATIC_RANGE_MISMATCH');
      expect(result.fragmentError?.message).toContain('unsupported directory parent');
      expect(result.assertFragmentError?.code).toBe(result.leafCode);
      expect(result.assertFragmentError?.message).toContain('not an element');
      expect(result.spoofedDirectoryError?.code).toBe('OE_RUNTIME_STATIC_RANGE_MISMATCH');
      expect(result.spoofedAssertError?.code).toBe(result.leafCode);
      expect(result.spoofedAssertError?.message).toContain('not an element');
      expect(result.ancestorDirectoryError?.code).toBe('OE_RUNTIME_STATIC_RANGE_MISMATCH');
      expect(result.ancestorDirectoryError?.message).toContain('directory is inside');
      expect(result.ancestorNamespaceError?.code).toBe(result.leafCode);
      expect(result.ancestorNamespaceError?.message).toContain('non-HTML namespace');
      expect(result.namespace).toBe(HTML_NAMESPACE);
    } finally {
      await page.close();
    }
  });
  test('cross-realm real ShadowRoot passes the native brand check; spoofed fragments do not', async () => {
    const page = await openPage();
    try {
      const result = await page.evaluate(async () => {
        const mod = window.__oeM09;
        const tryCall = (run: () => unknown) => {
          try {
            const value = run() as { parent?: Node } | undefined;
            return {
              ok: true as const,
              parentMode:
                value && typeof value === 'object' && 'parent' in value
                  ? ((value.parent as ShadowRoot | undefined)?.mode ?? null)
                  : null,
            };
          } catch (error) {
            return {
              ok: false as const,
              code: (error as { code?: string }).code ?? null,
              message: (error as { message?: string }).message ?? '',
            };
          }
        };

        const iframe = document.createElement('iframe');
        iframe.srcdoc = '<!doctype html><body></body>';
        document.body.append(iframe);
        await new Promise<void>((resolve) => {
          iframe.addEventListener('load', () => resolve(), { once: true });
        });
        const frameDocument = iframe.contentWindow!.document;
        const host = frameDocument.createElement('div');
        frameDocument.body.append(host);
        const foreignRoot = host.attachShadow({ mode: 'open' });
        foreignRoot.innerHTML = '<p>cross-realm</p>';
        const emptyHost = frameDocument.createElement('div');
        frameDocument.body.append(emptyHost);
        const emptyRoot = emptyHost.attachShadow({ mode: 'open' });
        const foreignFragment = frameDocument.createDocumentFragment();

        // A parent-realm fragment that spoofs every surface the old duck-typed
        // check read: toStringTag, host and mode. The native brand accessor
        // still rejects it.
        const forged = document.createDocumentFragment();
        Object.defineProperties(forged, {
          [Symbol.toStringTag]: { value: 'ShadowRoot', configurable: true },
          host: { value: host, configurable: true },
          mode: { value: 'open', configurable: true },
          delegatesFocus: { value: false, configurable: true },
        });

        const report = {
          brandRoot: mod.isClaimParentShadowRoot(foreignRoot),
          brandEmptyRoot: mod.isClaimParentShadowRoot(emptyRoot),
          brandFragment: mod.isClaimParentShadowRoot(foreignFragment),
          forgedToString: Object.prototype.toString.call(forged),
          brandForged: mod.isClaimParentShadowRoot(forged),
          rootHost: foreignRoot.host === host,
          assertRoot: tryCall(() => mod.assertElementInHtmlNamespace(foreignRoot, 'probe')),
          directoryRoot: tryCall(() => mod.openStaticSiblingDirectory(emptyRoot, [], 'probe')),
          assertFragment: tryCall(() => mod.assertElementInHtmlNamespace(foreignFragment, 'probe')),
          directoryFragment: tryCall(() =>
            mod.openStaticSiblingDirectory(foreignFragment, [], 'probe'),
          ),
          assertForged: tryCall(() => mod.assertElementInHtmlNamespace(forged, 'probe')),
          directoryForged: tryCall(() => mod.openStaticSiblingDirectory(forged, [], 'probe')),
        };
        iframe.remove();
        return report;
      });
      expect(result.brandRoot).toBe(true);
      expect(result.brandEmptyRoot).toBe(true);
      expect(result.brandFragment).toBe(false);
      expect(result.forgedToString).toBe('[object ShadowRoot]');
      expect(result.brandForged).toBe(false);
      expect(result.rootHost).toBe(true);
      expect(result.assertRoot).toEqual({ ok: true, parentMode: null });
      expect(result.directoryRoot).toEqual({ ok: true, parentMode: 'open' });
      expect(result.assertFragment).toMatchObject({
        ok: false,
        code: 'OEIR_LEAF_CLAIM_MISMATCH',
      });
      expect(result.assertFragment.ok === false && result.assertFragment.message).toContain(
        'not an element',
      );
      expect(result.directoryFragment).toMatchObject({
        ok: false,
        code: 'OE_RUNTIME_STATIC_RANGE_MISMATCH',
      });
      expect(result.directoryFragment.ok === false && result.directoryFragment.message).toContain(
        'unsupported directory parent',
      );
      expect(result.assertForged).toMatchObject({ ok: false, code: 'OEIR_LEAF_CLAIM_MISMATCH' });
      expect(result.assertForged.ok === false && result.assertForged.message).toContain(
        'not an element',
      );
      expect(result.directoryForged).toMatchObject({
        ok: false,
        code: 'OE_RUNTIME_STATIC_RANGE_MISMATCH',
      });
    } finally {
      await page.close();
    }
  });
  test('claim mismatch in a shadow root is coded, does not clear content and does not mount', async () => {
    const page = await openPage();
    try {
      const html = openPanelHost().replace(
        '<template shadowrootmode="open">',
        '<template shadowrootmode="open"><p id="wrong">wrong</p>',
      );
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
        const before = root.innerHTML;
        const probe = setup.probe('panel');
        document.body.append(el);
        await setup.tick();
        // Custom-element reaction errors are reported as page errors, not
        // thrown from `append`. Drive the same lifecycle method directly to
        // capture the coded failure; the automatic attempt already happened.
        const capture = () => {
          try {
            el.connectedCallback();
            return null;
          } catch (error) {
            return {
              code: (error as { code?: string }).code ?? null,
              message: (error as { message: string }).message,
            };
          }
        };
        const firstError = capture();
        const first = {
          error: firstError,
          sameRoot: el.shadowRoot === root,
          contentUnchanged: root.innerHTML === before,
          childCount: root.childNodes.length,
          claims: probe.claims,
          mounts: probe.mounts,
          lightChildren: el.childNodes.length,
          probeNodes: probe.nodes.length,
          probeErrorCode: probe.errorCode,
        };
        const retryError = capture();
        const retry = {
          error: retryError,
          contentUnchanged: root.innerHTML === before,
          claims: probe.claims,
          mounts: probe.mounts,
        };
        return { first, retry };
      }, html);
      expect(result.first).toMatchObject({
        sameRoot: true,
        contentUnchanged: true,
        mounts: 0,
        lightChildren: 2,
        probeErrorCode: 'OEIR_LEAF_CLAIM_MISMATCH',
      });
      expect(result.first.error?.code).toBe('OEIR_LEAF_CLAIM_MISMATCH');
      expect(result.first.error?.message).toContain("expected element 'section'");
      expect(result.first.claims).toBeGreaterThanOrEqual(2);
      expect(result.retry).toMatchObject({
        contentUnchanged: true,
        mounts: 0,
      });
      expect(result.retry.error?.code).toBe('OEIR_LEAF_CLAIM_MISMATCH');
      expect(result.retry.claims).toBeGreaterThan(result.first.claims);
    } finally {
      await page.close();
    }
  });
});
