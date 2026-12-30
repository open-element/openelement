/**
 * Compile authored shadow islands through their sidecar and parse server host
 * bytes in Chromium. Claim adopts the existing declarative root and content.
 */

import { describe, expect, test, beforeAll, afterAll } from 'vitest';
import {
  LIVE_ID,
  SETUPSUITE_TIMEOUT,
  STATIC_ID,
  openPage,
  setupSuite,
  siteFor,
  teardownSuite,
} from './generated-element.shadow-authoring-testlib.ts';

beforeAll(setupSuite, SETUPSUITE_TIMEOUT);
afterAll(teardownSuite);

describe('M09-2a authored shadow island (Chromium)', () => {
  test('sidecar root -> lane class -> host bytes -> DSD claim -> refresh -> dispose', async () => {
    await using page = await openPage();
    const staticSite = siteFor(STATIC_ID);
    const liveSite = siteFor(LIVE_ID);
    const result = await page.evaluate(
      async ({ staticTag, liveTag }) => {
        const mod = window.__oeVertical;
        const probe = (window as unknown as { __oeProbe: { attachShadowCalls: number } }).__oeProbe;
        const tick = (window as unknown as { __oeTick: () => Promise<void> }).__oeTick;
        const observe = (
          window as unknown as {
            __oeObserve: (target: Node) => { records: MutationRecord[]; stop: () => void };
          }
        ).__oeObserve;

        // ---- the author-facing island -------------------------------------
        customElements.define(staticTag, mod.GeneratedElement);
        const hostHtml = mod.ProfileCard__ssrHost(undefined, '<span slot="title">Title</span>');
        const frame = document.createElement('div');
        frame.setHTMLUnsafe(hostHtml);
        const host = frame.firstElementChild as HTMLElement;
        const shadow = host.shadowRoot!;
        const panelBefore = shadow.querySelector('#panel')!;
        const lightChild = host.firstElementChild!;
        const observer = observe(shadow);
        document.body.append(frame);
        await tick();
        observer.stop();
        const claimed = {
          hostTag: host.localName,
          mode: shadow.mode,
          delegatesFocus: shadow.delegatesFocus,
          mutations: observer.records.length,
          identity: shadow.querySelector('#panel') === panelBefore,
          count: shadow.querySelectorAll('#panel').length,
          lightChildren: host.childNodes.length,
          slotted: shadow.querySelector<HTMLSlotElement>('slot[name="title"]')!.assignedNodes()
            .length,
          sameLightChild: host.firstElementChild === lightChild,
          attachShadowCalls: probe.attachShadowCalls,
        };

        // ---- dispose(false) keeps the tree -------------------------------
        (host as unknown as { dispose: (detach?: boolean) => void }).dispose(false);
        const afterPlain = {
          identity: shadow.querySelector('#panel') === panelBefore,
          childCount: shadow.childNodes.length,
          lightChild: host.firstElementChild === lightChild,
        };

        // ---- dispose(true) removes exactly the owned region ---------------
        // A second instance: the shell's one-shot ownership rule means a
        // dispose(true) after a dispose(false) has nothing left to detach
        // (asserted on the first instance by `afterPlain`), so the detach
        // mode is observed on a fresh claim of the same generated class.
        const detachFrame = document.createElement('div');
        detachFrame.setHTMLUnsafe(hostHtml);
        const detachHost = detachFrame.firstElementChild as HTMLElement;
        const detachShadow = detachHost.shadowRoot!;
        const detachLight = detachHost.firstElementChild!;
        const detachObserver = observe(detachShadow);
        document.body.append(detachFrame);
        await tick();
        detachObserver.stop();
        const secondClaim = {
          mutations: detachObserver.records.length,
          identity: detachShadow.querySelector('#panel') !== null,
        };
        (detachHost as unknown as { dispose: (detach?: boolean) => void }).dispose(true);
        const afterDetach = {
          children: detachShadow.childNodes.length,
          panel: detachShadow.querySelector('#panel') === null,
          lightChild: detachHost.firstElementChild === detachLight,
          lightCount: detachHost.childNodes.length,
        };

        // Refresh a declared property on the compiled shadow host.
        customElements.define(liveTag, mod.LiveElement);
        const liveHtml = mod.LiveCard__ssrHost({});
        const liveFrame = document.createElement('div');
        liveFrame.setHTMLUnsafe(liveHtml);
        const liveHost = liveFrame.firstElementChild as HTMLElement;
        const liveShadow = liveHost.shadowRoot!;
        const liveNodeBefore = liveShadow.querySelector('#live')!;
        const liveObserver = observe(liveShadow);
        document.body.append(liveFrame);
        await tick();
        liveObserver.stop();
        const liveClaimed = {
          text: liveNodeBefore.textContent,
          mutations: liveObserver.records.length,
          identity: liveShadow.querySelector('#live') === liveNodeBefore,
          attachShadowCalls: probe.attachShadowCalls,
        };
        const updateObserver = observe(liveShadow);
        liveHost.setAttribute('label', 'updated');
        await tick();
        updateObserver.stop();
        const updated = {
          text: liveNodeBefore.textContent,
          identity: liveShadow.querySelector('#live') === liveNodeBefore,
          count: liveShadow.querySelectorAll('#live').length,
          property: (liveHost as unknown as { label: string }).label,
          mutations: updateObserver.records.length,
        };

        return {
          hostHtml,
          claimed,
          afterPlain,
          secondClaim,
          afterDetach,
          liveHtml,
          liveClaimed,
          updated,
        };
      },
      { staticTag: staticSite.tag, liveTag: liveSite.tag },
    );

    // The tag is the path-derived one, in the emitted bytes and in the DOM.
    expect(staticSite.tag).toBe('profile-card');
    expect(liveSite.tag).toBe('live-card');
    expect(result.hostHtml.startsWith(`<${staticSite.tag}>`)).toBe(true);
    expect(result.hostHtml.endsWith(`</span></${staticSite.tag}>`)).toBe(true);
    // The template carries exactly the requested shadowroot options.
    expect(result.hostHtml).toContain('<template shadowrootmode="open">');
    expect(result.hostHtml.match(/shadowroot[a-z]*=/g) ?? []).toEqual(['shadowrootmode=']);
    expect(result.hostHtml.indexOf('</template>')).toBeLessThan(
      result.hostHtml.indexOf('<span slot="title">'),
    );
    expect(result.claimed.hostTag).toBe(staticSite.tag);
    expect(result.claimed.mode).toBe('open');
    expect(result.claimed.delegatesFocus).toBe(false);
    // DSD adopted by the parser, claimed in place, light child distributed.
    expect(result.claimed.attachShadowCalls).toBe(0);
    expect(result.claimed.mutations).toBe(0);
    expect(result.claimed.identity).toBe(true);
    expect(result.claimed.count).toBe(1);
    expect(result.claimed.lightChildren).toBe(1);
    expect(result.claimed.slotted).toBe(1);
    expect(result.claimed.sameLightChild).toBe(true);
    // dispose(false) keeps the tree; dispose(true) removes the owned region.
    expect(result.afterPlain).toEqual({ identity: true, childCount: 1, lightChild: true });
    expect(result.secondClaim).toEqual({ mutations: 0, identity: true });
    expect(result.afterDetach).toEqual({
      children: 0,
      panel: true,
      lightChild: true,
      lightCount: 1,
    });
    // The refresh: the same claimed node re-renders in place.
    expect(result.liveHtml.startsWith(`<${liveSite.tag}>`)).toBe(true);
    expect(result.liveHtml).toContain('<template shadowrootmode="open">');
    expect(result.liveClaimed.mutations).toBe(0);
    expect(result.liveClaimed.identity).toBe(true);
    expect(result.liveClaimed.text).toBe('');
    expect(result.updated.text).toBe('updated');
    expect(result.updated.identity).toBe(true);
    expect(result.updated.count).toBe(1);
    expect(result.updated.property).toBe('updated');
    expect(result.updated.mutations).toBeGreaterThan(0);
    expect(result.liveClaimed.attachShadowCalls).toBe(0);
  });
});

describe('M09-2e styled shadow host DSD link prefix (Chromium)', () => {
  test('claim skips only the canonical marked link prefix', async () => {
    await using page = await openPage();
    const result = await page.evaluate(async () => {
      const mod = window.__oeVertical;
      const probe = (window as unknown as { __oeProbe: { attachShadowCalls: number } }).__oeProbe;
      const tick = (window as unknown as { __oeTick: () => Promise<void> }).__oeTick;
      const observe = (
        window as unknown as {
          __oeObserve: (target: Node) => { records: MutationRecord[]; stop: () => void };
        }
      ).__oeObserve;
      customElements.define('styled-card', mod.StyledElement);
      const hostHtml = mod.StyledCard__ssrHost(undefined, undefined, undefined, [
        '/client/assets/styled-abc.css',
      ]);
      const frame = document.createElement('div');
      frame.setHTMLUnsafe(hostHtml);
      const host = frame.firstElementChild as HTMLElement;
      const shadow = host.shadowRoot!;
      const linkBefore = shadow.querySelector('link')!;
      const styledBefore = shadow.querySelector('#styled')!;
      const observer = observe(shadow);
      document.body.append(frame);
      await tick();
      observer.stop();
      return {
        hostHtml,
        mutations: observer.records.length,
        links: shadow.querySelectorAll('link').length,
        linkIdentity: shadow.querySelector('link') === linkBefore,
        marker: linkBefore.hasAttribute('data-oe-static-styles'),
        href: linkBefore.getAttribute('href'),
        styledIdentity: shadow.querySelector('#styled') === styledBefore,
        styledCount: shadow.querySelectorAll('#styled').length,
        attachShadowCalls: probe.attachShadowCalls,
      };
    });
    expect(result.hostHtml).toContain(
      '<link rel="stylesheet" href="/client/assets/styled-abc.css" data-oe-static-styles />',
    );
    expect(result.mutations).toBe(0);
    expect(result.links).toBe(1);
    expect(result.linkIdentity).toBe(true);
    expect(result.marker).toBe(true);
    expect(result.href).toBe('/client/assets/styled-abc.css');
    expect(result.styledIdentity).toBe(true);
    expect(result.styledCount).toBe(1);
    expect(result.attachShadowCalls).toBe(0);
  });

  test('an unmarked link and a marked non-link are refused, not swallowed', async () => {
    for (const [name, mutate] of [
      ['unmarked link', (html: string) => html.replace(' data-oe-static-styles', '')],
      [
        'unmarked inline style',
        (html: string) =>
          html.replace(
            '<link rel="stylesheet" href="/client/assets/styled-abc.css" data-oe-static-styles />',
            '<style>:host{display:block}</style>',
          ),
      ],
      [
        'marked non-link',
        (html: string) =>
          html.replace(
            '<link rel="stylesheet" href="/client/assets/styled-abc.css" data-oe-static-styles />',
            '<div data-oe-static-styles=""></div>',
          ),
      ],
    ] as const) {
      const page = await openPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      try {
        const hostHtml = await page.evaluate(() =>
          window.__oeVertical.StyledCard__ssrHost(undefined, undefined, undefined, [
            '/client/assets/styled-abc.css',
          ]),
        );
        const mutated = mutate(hostHtml);
        expect(mutated, `${name}: the fixture mutation must apply`).not.toBe(hostHtml);
        await page.evaluate(async (html: string) => {
          customElements.define('styled-card', window.__oeVertical.StyledElement);
          const frame = document.createElement('div');
          frame.setHTMLUnsafe(html);
          document.body.append(frame);
          await new Promise((resolve) => setTimeout(resolve, 0));
        }, mutated);
        await page.waitForTimeout(50);
        expect(errors.join('\n'), `${name}: claim must fail closed`).toMatch(
          /expected element .* at \/0|mismatch|extra node/i,
        );
      } finally {
        await page.close();
      }
    }
  });

  test('claim skips a marked inline DSD style prefix without mutating it', async () => {
    await using page = await openPage();
    const result = await page.evaluate(async () => {
      const mod = window.__oeVertical;
      const tick = (window as unknown as { __oeTick: () => Promise<void> }).__oeTick;
      const observe = (
        window as unknown as {
          __oeObserve: (target: Node) => { records: MutationRecord[]; stop: () => void };
        }
      ).__oeObserve;
      customElements.define('styled-card', mod.StyledElement);
      const hostHtml = mod
        .StyledCard__ssrHost(undefined, undefined, undefined, ['/client/assets/styled-abc.css'])
        .replace(
          '<link rel="stylesheet" href="/client/assets/styled-abc.css" data-oe-static-styles />',
          '<style data-oe-static-styles>:host{display:block}</style>',
        );
      const frame = document.createElement('div');
      frame.setHTMLUnsafe(hostHtml);
      const host = frame.firstElementChild as HTMLElement;
      const shadow = host.shadowRoot!;
      const styleBefore = shadow.querySelector('style')!;
      const styledBefore = shadow.querySelector('#styled')!;
      const observer = observe(shadow);
      document.body.append(frame);
      await tick();
      observer.stop();
      return {
        mutations: observer.records.length,
        styles: shadow.querySelectorAll('style').length,
        styleIdentity: shadow.querySelector('style') === styleBefore,
        marked: styleBefore.hasAttribute('data-oe-static-styles'),
        styledIdentity: shadow.querySelector('#styled') === styledBefore,
        styledCount: shadow.querySelectorAll('#styled').length,
      };
    });
    expect(result.mutations).toBe(0);
    expect(result.styles).toBe(1);
    expect(result.styleIdentity).toBe(true);
    expect(result.marked).toBe(true);
    expect(result.styledIdentity).toBe(true);
    expect(result.styledCount).toBe(1);
  });

  test('the styled producer refuses an old 3-arg caller and an empty styleLinks list', async () => {
    await using page = await openPage();
    const result = await page.evaluate(() => {
      const mod = window.__oeVertical;
      const attempt = (run: () => string): { ok: boolean; value?: string; message?: string } => {
        try {
          return { ok: true, value: run() };
        } catch (error) {
          return { ok: false, message: String((error as Error).message ?? error) };
        }
      };
      return {
        // The old caller model: exactly the pre-M09-2e three-argument call.
        threeArg: attempt(() => mod.StyledCard__ssrHost(undefined, undefined, undefined)),
        empty: attempt(() => mod.StyledCard__ssrHost(undefined, undefined, undefined, [])),
        valid: attempt(() =>
          mod.StyledCard__ssrHost(undefined, undefined, undefined, [
            '/client/assets/styled-abc.css',
          ]),
        ),
        // The guard does not replace the canonical per-URL validation: a
        // non-empty list with an invalid href must still fail in the one
        // marked-link serializer, not here.
        invalidHref: attempt(() =>
          mod.StyledCard__ssrHost(undefined, undefined, undefined, ['javascript:alert(1)']),
        ),
      };
    });
    for (const [name, refused] of [
      ['three-argument caller', result.threeArg],
      ['empty styleLinks', result.empty],
    ] as const) {
      expect(refused.ok, `${name}: styled producer must fail closed`).toBe(false);
      expect(refused.message).toContain('OEIR_LEAF_MISSING_VALUE');
      expect(refused.message).toContain('styleLinks');
    }
    expect(result.invalidHref.ok).toBe(false);
    expect(result.invalidHref.message).toContain('component stylesheet href must be');
    expect(result.valid.ok).toBe(true);
    expect(result.valid.value).toContain(
      '<link rel="stylesheet" href="/client/assets/styled-abc.css" data-oe-static-styles />',
    );
    expect((result.valid.value ?? '').match(/<link\b/g)?.length).toBe(1);
  });
});

describe('F16 an unstyled shadow host skips the lifted link prefix (Chromium)', () => {
  test('the general walk adopts the content after a lifted link and keeps the link', async () => {
    await using page = await openPage();
    const result = await page.evaluate(async () => {
      const mod = window.__oeVertical;
      const probe = (window as unknown as { __oeProbe: { attachShadowCalls: number } }).__oeProbe;
      const tick = (window as unknown as { __oeTick: () => Promise<void> }).__oeTick;
      const observe = (
        window as unknown as {
          __oeObserve: (target: Node) => { records: MutationRecord[]; stop: () => void };
        }
      ).__oeObserve;
      customElements.define('profile-card', mod.GeneratedElement);
      // The page module declares no styles; the link is exactly what the
      // runtime lifts from a nested LIGHT child (`zag-combobox-light`).
      const hostHtml = mod.ProfileCard__ssrHost(undefined, undefined, undefined, [
        '/client/assets/lifted-light.css',
      ]);
      const frame = document.createElement('div');
      frame.setHTMLUnsafe(hostHtml);
      const host = frame.firstElementChild as HTMLElement;
      const shadow = host.shadowRoot!;
      const linkBefore = shadow.querySelector('link')!;
      const panelBefore = shadow.querySelector('#panel')!;
      const observer = observe(shadow);
      document.body.append(frame);
      await tick();
      observer.stop();
      return {
        hostHtml,
        firstNode: shadow.firstChild?.nodeType === 1 ? (shadow.firstChild as Element).nodeName : '',
        firstMarker:
          shadow.firstChild?.nodeType === 1
            ? (shadow.firstChild as Element).hasAttribute('data-oe-static-styles')
            : false,
        mutations: observer.records.length,
        links: shadow.querySelectorAll('link').length,
        linkIdentity: shadow.querySelector('link') === linkBefore,
        href: linkBefore.getAttribute('href'),
        rel: linkBefore.getAttribute('rel'),
        panelIdentity: shadow.querySelector('#panel') === panelBefore,
        panelCount: shadow.querySelectorAll('#panel').length,
        panelText: shadow.querySelector('#panel')?.textContent ?? null,
        attachShadowCalls: probe.attachShadowCalls,
      };
    });
    // The producer wrote the lifted link as the template's first node ...
    expect(result.hostHtml.startsWith('<profile-card')).toBe(true);
    expect(result.hostHtml).toContain(
      '<link rel="stylesheet" href="/client/assets/lifted-light.css" data-oe-static-styles />',
    );
    expect((result.hostHtml.match(/<link\b/g) ?? []).length).toBe(1);
    // ... and the claim adopted the content after it, borrowing the link.
    expect(result.firstNode).toBe('LINK');
    expect(result.firstMarker).toBe(true);
    expect(result.mutations).toBe(0);
    expect(result.links).toBe(1);
    expect(result.linkIdentity).toBe(true);
    expect(result.href).toBe('/client/assets/lifted-light.css');
    expect(result.rel).toBe('stylesheet');
    expect(result.panelIdentity).toBe(true);
    expect(result.panelCount).toBe(1);
    expect(result.panelText).toBe('hello');
    expect(result.attachShadowCalls).toBe(0);
  });

  test('the directory claim adopts the ranges after a lifted link', async () => {
    const page = await openPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    try {
      const result = await page.evaluate(async () => {
        const mod = window.__oeVertical;
        const tick = (window as unknown as { __oeTick: () => Promise<void> }).__oeTick;
        const observe = (
          window as unknown as {
            __oeObserve: (target: Node) => { records: MutationRecord[]; stop: () => void };
          }
        ).__oeObserve;
        customElements.define('directory-card', mod.DirectoryElement);
        const hostHtml = mod.DirectoryCard__ssrHost(undefined, undefined, undefined, [
          '/client/assets/lifted-light.css',
        ]);
        const frame = document.createElement('div');
        frame.setHTMLUnsafe(hostHtml);
        const host = frame.firstElementChild as HTMLElement;
        const shadow = host.shadowRoot!;
        const linkBefore = shadow.querySelector('link')!;
        const aBefore = shadow.querySelector('#dir-a')!;
        const bBefore = shadow.querySelector('#dir-b')!;
        const observer = observe(shadow);
        document.body.append(frame);
        await tick();
        observer.stop();
        return {
          hostHtml,
          mutations: observer.records.length,
          links: shadow.querySelectorAll('link').length,
          linkIdentity: shadow.querySelector('link') === linkBefore,
          aIdentity: shadow.querySelector('#dir-a') === aBefore,
          bIdentity: shadow.querySelector('#dir-b') === bBefore,
          aCount: shadow.querySelectorAll('#dir-a').length,
          bCount: shadow.querySelectorAll('#dir-b').length,
          text: shadow.textContent ?? null,
        };
      });
      // The SSR path really took the marker-prefixed directory shape...
      expect(result.hostHtml).toContain('data-oe-static-styles');
      expect(result.hostHtml).toContain('oe:r:0');
      expect(result.hostHtml).toContain('oe:r:1');
      // ... and the directory consumer skipped only the leading link.
      expect(result.mutations).toBe(0);
      expect(result.links).toBe(1);
      expect(result.linkIdentity).toBe(true);
      expect(result.aIdentity).toBe(true);
      expect(result.bIdentity).toBe(true);
      expect(result.aCount).toBe(1);
      expect(result.bCount).toBe(1);
      expect(result.text).toBe('ab');
      expect(errors, `the directory claim must not fail closed (${errors.join(' | ')})`).toEqual(
        [],
      );
    } finally {
      await page.close();
    }
  });

  test('a DECLARED directory host keeps the directory fast path and skips its own link', async () => {
    const page = await openPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    try {
      const result = await page.evaluate(async () => {
        const mod = window.__oeVertical;
        const tick = (window as unknown as { __oeTick: () => Promise<void> }).__oeTick;
        const observe = (
          window as unknown as {
            __oeObserve: (target: Node) => { records: MutationRecord[]; stop: () => void };
          }
        ).__oeObserve;
        customElements.define('styled-directory-card', mod.StyledDirectoryElement);
        const hostHtml = mod.StyledDirectoryCard__ssrHost(undefined, undefined, undefined, [
          '/client/assets/styled-directory.css',
        ]);
        const frame = document.createElement('div');
        frame.setHTMLUnsafe(hostHtml);
        const host = frame.firstElementChild as HTMLElement;
        const shadow = host.shadowRoot!;
        const linkBefore = shadow.querySelector('link')!;
        const aBefore = shadow.querySelector('#sdir-a')!;
        const bBefore = shadow.querySelector('#sdir-b')!;
        const observer = observe(shadow);
        document.body.append(frame);
        await tick();
        observer.stop();
        return {
          hostHtml,
          mutations: observer.records.length,
          links: shadow.querySelectorAll('link').length,
          linkIdentity: shadow.querySelector('link') === linkBefore,
          href: linkBefore.getAttribute('href'),
          aIdentity: shadow.querySelector('#sdir-a') === aBefore,
          bIdentity: shadow.querySelector('#sdir-b') === bBefore,
          text: shadow.textContent ?? null,
        };
      });
      expect(result.hostHtml).toContain(
        '<link rel="stylesheet" href="/client/assets/styled-directory.css" data-oe-static-styles />',
      );
      expect(result.hostHtml).toContain('oe:r:0');
      expect(result.hostHtml).toContain('oe:r:1');
      expect(result.mutations).toBe(0);
      expect(result.links).toBe(1);
      expect(result.linkIdentity).toBe(true);
      expect(result.href).toBe('/client/assets/styled-directory.css');
      expect(result.aIdentity).toBe(true);
      expect(result.bIdentity).toBe(true);
      expect(result.text).toBe('ab');
      expect(errors, `the declared directory claim must not fail (${errors.join(' | ')})`).toEqual(
        [],
      );
    } finally {
      await page.close();
    }
  });

  test('a prefix that is not the canonical marked-link run still fails closed', async () => {
    for (const [name, mutate] of [
      // The marker is what makes a leading link borrowed delivery markup; a
      // plain link is authored content the claim never had.
      ['unmarked leading link', (html: string) => html.replace(' data-oe-static-styles', '')],
      // A marked link PAST the prefix is not swallowed: the content walk sees
      // it where the authored tree ends and reports the extra node.
      [
        'marked link after the first element',
        (html: string) =>
          html.replace(
            '<p id="panel">hello</p>',
            '<p id="panel">hello</p><link rel="stylesheet" href="/client/assets/late.css" data-oe-static-styles />',
          ),
      ],
    ] as const) {
      const page = await openPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      try {
        const hostHtml = await page.evaluate(() =>
          window.__oeVertical.ProfileCard__ssrHost(undefined, undefined, undefined, [
            '/client/assets/lifted-light.css',
          ]),
        );
        const html = mutate(hostHtml);
        expect(html, `${name}: the fixture mutation must apply`).not.toBe(hostHtml);
        await page.evaluate(async (mutated: string) => {
          const mod = window.__oeVertical;
          customElements.define('profile-card', mod.GeneratedElement);
          const frame = document.createElement('div');
          frame.setHTMLUnsafe(mutated);
          document.body.append(frame);
          await new Promise((resolve) => setTimeout(resolve, 0));
        }, html);
        await page.waitForTimeout(50);
        // Both claim forms report their own identity text: the general walk
        // says "expected element …"/"extra node", the directory consumer says
        // "static-seed: interior length …". Either way the row fails closed.
        expect(errors.join('\n'), `${name}: claim must fail closed`).toMatch(
          /expected element .* at \/0|mismatch|extra node|interior length/i,
        );
      } finally {
        await page.close();
      }
    }
  });
});
