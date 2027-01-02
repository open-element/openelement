/**
 * Third-party Web Components qualification — browser capability probes.
 *
 * The probe drives the clean-slate page: the `wc-fixture` island activates,
 * loads its third-party registration modules, and hosts the foreign custom
 * elements in its shadow root. Hosted OpenElement children are seeded by the
 * page and created inside third-party shadow roots or light DOM.
 */
import { probeSwitchSnapshot } from './qualify-snapshot.ts';
import { expect, type Page } from '@playwright/test';
import {
  launchQualifyBrowser,
  type QualifyBrowserName,
} from '../../lib/qualify-harness/drive-chromium.ts';
import {
  CORPUS,
  type BrowserCapabilityEvidence,
  type HostedIslandEvidence,
  type SlotFirstEvidence,
} from './qualify-corpus.ts';

async function interactAndVerifyEventCount(page: Page, startCount: number): Promise<void> {
  const counter = page.locator('wc-fixture #event-count');
  const expectCount = async (expected: number, label: string) => {
    await expect
      .poll(async () => Number(((await counter.textContent()) ?? '').replace(/\D+/g, '')), {
        message: label,
        timeout: 30_000,
      })
      .toBe(expected);
  };

  // Lit counter click dispatches a composed CustomEvent('lit-count').
  await page.locator('wc-lit-counter').locator('#lit-button').click();
  await expectCount(startCount + 1, 'Lit counter click');

  // Shoelace button click.
  await page.locator('sl-button#sl-button').click();
  await expectCount(startCount + 2, 'Shoelace button click');

  // Shoelace switch change.
  await page.locator('sl-switch#sl-switch').click();
  await expectCount(startCount + 3, 'Shoelace switch change');

  // Material button click.
  await page.locator('md-filled-button#md-button').click();
  await expectCount(startCount + 4, 'Material button click');

  // Material switch change.
  await page.locator('md-switch#md-switch').click();
  await expectCount(startCount + 5, 'Material switch change');

  // Bare-native badge click.
  await page.locator('wc-native-badge#native-badge').click();
  await expectCount(startCount + 6, 'Native badge click');

  await page.locator('wc-fast-counter').locator('#fast-button').click();
  await expectCount(startCount + 7, 'FAST counter event');

  await page.locator('ion-button#ionic-button').click();
  await expectCount(startCount + 8, 'Stencil/Ionic click');
}

export async function verifyBrowser(
  distDir: string,
  browserName: QualifyBrowserName = 'chromium',
): Promise<{
  capabilities: Record<string, BrowserCapabilityEvidence>;
  slotFirst: Record<string, SlotFirstEvidence>;
  browserVersion: string;
  scripts: string[];
  switchSnapshot: Awaited<ReturnType<typeof probeSwitchSnapshot>>;
  hostedIslands: HostedIslandEvidence;
}> {
  const session = await launchQualifyBrowser({ distDir, browserName });
  try {
    const slotFirst: Record<string, SlotFirstEvidence> = {};
    const slotText = new Map(
      CORPUS.filter((entry) => entry.tag !== 'wc-fixture').map(
        (entry) => [entry.tag, entry.expect.lightDomChildren.at(0) ?? null] as const,
      ),
    );
    let switchHtml: string;
    const noJs = await session.browser.newContext({ javaScriptEnabled: false });
    try {
      const rawPage = await noJs.newPage();
      await rawPage.goto(`${session.origin}/third-party-wc/`);
      switchHtml = await rawPage
        .locator('sl-switch')
        .first()
        .evaluate((host) => host.outerHTML);
      for (const [tag, expected] of slotText) {
        const host = rawPage.locator(tag).first();
        slotFirst[tag] = {
          contentWithoutJs:
            !!expected && (await host.isVisible()) && (await host.innerText()).includes(expected),
          undefinedStyle:
            (await rawPage.locator(`${tag}:not(:defined)`).count()) > 0 &&
            (await host.evaluate(
              (node) => getComputedStyle(node).outlineColor === 'rgb(0, 120, 80)',
            )),
          definedStyle: false,
          capturedBeforeUpgrade: false,
          hostPreserved: false,
          identityPreserved: false,
        };
      }
    } finally {
      await noJs.close();
    }
    const page = await session.browser.newPage();
    session.watchPageErrors(page);
    const browserErrors = session.pageErrors;
    // C4 negative control: which island chunks this page actually fetched. The
    // island that is declared but never hosted must not appear here, and a tag
    // that DID activate must — the second half is the positive control that
    // keeps the naming-based assertion honest.
    const requestedUrls: string[] = [];
    page.on('request', (request) => requestedUrls.push(request.url()));
    await page.addInitScript(
      (entries: [string, string | null][]) => {
        const captured = new Map<string, { host: Element; child: Node | null }>();
        const observed = new Set<Node>();
        const watch = new MutationObserver(() => {
          const fixtureRoot = document.querySelector('wc-fixture')?.shadowRoot;
          if (document.body && !observed.has(document.body)) {
            watch.observe(document.body, { childList: true, subtree: true });
            observed.add(document.body);
          }
          if (!fixtureRoot) return;
          if (!observed.has(fixtureRoot)) {
            watch.observe(fixtureRoot, { childList: true, subtree: true });
            observed.add(fixtureRoot);
          }
          for (const [tag, expected] of entries) {
            if (captured.has(tag) || customElements.get(tag)) continue;
            const host = fixtureRoot.querySelector(tag);
            // Pure-text light children (sl-button, md-filled-button) have no
            // firstElementChild, so the identity snapshot pins the first child
            // NODE — a text node carries the same host/child identity evidence
            // an element child does.
            if (host && (!expected || host.firstChild?.textContent?.includes(expected))) {
              captured.set(tag, { host, child: host.firstChild });
            }
          }
          if (captured.size === entries.length) watch.disconnect();
        });
        watch.observe(document, { childList: true, subtree: true });
        (
          globalThis as typeof globalThis & {
            __wcBeforeUpgrade?: Map<string, { host: Element; child: Node | null }>;
          }
        ).__wcBeforeUpgrade = captured;
      },
      [...slotText],
    );
    await page.goto(`${session.origin}/third-party-wc/`);

    const expectedTags = [
      'wc-lit-counter',
      'wc-lit-host',
      'wc-lit-projection',
      'wc-fixture',
      'wc-open-child',
      'wc-native-badge',
      'sl-button',
      'sl-switch',
      'md-filled-button',
      'md-outlined-text-field',
      'md-switch',
      'wc-fast-counter',
      'ion-button',
      // Seeded OpenElement child islands hosted inside third-party shadow
      // roots or light DOM.
      'wc-open-fast',
      'wc-open-native',
      'wc-open-light',
      'wc-open-nested',
      'wc-open-stencil',
    ];
    try {
      await page.waitForFunction(
        (tags) => tags.every((tag) => customElements.get(tag)),
        expectedTags,
        { timeout: 10_000 },
      );
    } catch {
      const missing = await page.evaluate(
        (tags) => tags.filter((tag) => !customElements.get(tag)),
        expectedTags,
      );
      throw new Error(
        `custom-element registration failed; missing=${missing.join(',')}; browserErrors=${browserErrors.join(
          ' | ',
        )}`,
      );
    }

    const thirdPartyReady = (diagnostic = false) => {
      const fixture = document.querySelector('wc-fixture') as HTMLElement | null;
      const lit = fixture?.shadowRoot?.querySelector('wc-lit-counter') as HTMLElement & {
        shadowRoot?: ShadowRoot;
      };
      const litHost = fixture?.shadowRoot?.querySelector('wc-lit-host') as HTMLElement & {
        shadowRoot?: ShadowRoot;
      };
      const readiness = {
        fixture: !!fixture,
        fixtureShadow: !!fixture?.shadowRoot,
        litButton: !!lit?.shadowRoot?.querySelector('#lit-button'),
        litOpenChild: !!litHost?.shadowRoot?.querySelector('wc-open-child'),
        fastShadow: !!fixture?.shadowRoot?.querySelector('wc-fast-counter')?.shadowRoot,
        ionicShadow: !!fixture?.shadowRoot?.querySelector('ion-button')?.shadowRoot,
        // Third-party hosts create their OpenElement child inside their own
        // shadow root; each child must be present and upgraded by its seed.
        fastHosted: !!(
          fixture?.shadowRoot?.querySelector('wc-fast-host') as HTMLElement | null | undefined
        )?.shadowRoot?.querySelector('wc-open-fast'),
        nativeHosted: !!(
          fixture?.shadowRoot?.querySelector('wc-native-late-host') as
            | HTMLElement
            | null
            | undefined
        )?.shadowRoot?.querySelector('wc-open-native'),
        stencilHosted: !!(
          fixture?.shadowRoot?.querySelector('wc-stencil-host') as HTMLElement | null | undefined
        )?.shadowRoot?.querySelector('wc-open-stencil'),
        nestedHosted: !!(
          fixture?.shadowRoot?.querySelector('wc-nested-outer') as HTMLElement | null | undefined
        )?.shadowRoot
          ?.querySelector('wc-lit-nested-host')
          ?.shadowRoot?.querySelector('wc-open-nested'),
        lightHosted: ['sl-button', 'md-filled-button', 'ion-button'].every(
          (selector) =>
            !!fixture?.shadowRoot?.querySelector(selector)?.querySelector('wc-open-light'),
        ),
      };
      return diagnostic ? readiness : Object.values(readiness).every(Boolean);
    };
    try {
      await page.waitForFunction(thirdPartyReady, false, { timeout: 30_000 });
    } catch {
      const readiness = await page.evaluate(thirdPartyReady, true);
      throw new Error(
        `third-party upgrade readiness timed out: ${JSON.stringify(readiness)}; ` +
          `browserErrors=${browserErrors.join(' | ')}`,
      );
    }

    const registryPaths = await page.evaluate(() => {
      const raw = document
        .querySelector('script[data-oe-islands]')
        ?.getAttribute('data-oe-islands');
      if (!raw) return [] as string[];
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      return Object.values(parsed).filter((value): value is string => typeof value === 'string');
    });
    const fetchedIslandChunks = requestedUrls.filter((url) =>
      registryPaths.includes(new URL(url).pathname),
    );

    const fixtureHost = page.locator('wc-fixture');
    const summary = await fixtureHost.evaluate((fixture) => {
      const root = fixture.shadowRoot;
      if (!root) throw new Error('wc-fixture shadow root missing');
      const lit = root.querySelector('wc-lit-counter') as HTMLElement & {
        shadowRoot: ShadowRoot;
      };
      const litHost = root.querySelector('wc-lit-host') as HTMLElement & {
        shadowRoot: ShadowRoot;
      };
      const openChild = litHost.shadowRoot.querySelector('wc-open-child') as HTMLElement & {
        shadowRoot: ShadowRoot;
      };
      const slDialog = root.querySelector('sl-dialog') as HTMLElement | null;
      const eventText = root.querySelector('#event-count')?.textContent ?? '';
      const eventCount = Number(eventText.replace(/\D+/g, ''));

      // Each hosted island tag must be present AND have upgraded inside the
      // third-party host's own open shadow root (or light DOM).
      const upgraded = (el: Element | null | undefined, marker: string): boolean => {
        const host = el as (HTMLElement & { shadowRoot?: ShadowRoot }) | null | undefined;
        return !!host?.shadowRoot?.textContent?.includes(marker);
      };
      /** Descend a chain of shadow hosts, one open root per selector. */
      const pierceRoot = (selectors: readonly string[]): Element | null => {
        let scope: ParentNode | null = root;
        let found: Element | null = null;
        for (const selector of selectors) {
          found = scope?.querySelector(selector) ?? null;
          if (!found) return null;
          scope = (found as HTMLElement & { shadowRoot?: ShadowRoot }).shadowRoot ?? null;
        }
        return found;
      };

      return {
        eventCount,
        litSlot: lit.textContent?.includes('Lit slot label') ?? false,
        litHostContainsOpenElement:
          !!openChild &&
          openChild.shadowRoot?.textContent?.includes('openElement child inside Lit'),
        shoelaceReady: Boolean(slDialog?.shadowRoot),
        materialReady:
          !!(root.querySelector('md-filled-button') as HTMLElement | null)?.shadowRoot &&
          !!(root.querySelector('md-outlined-text-field') as HTMLElement | null)?.shadowRoot &&
          !!(root.querySelector('md-switch') as HTMLElement | null)?.shadowRoot,
        nativeBadgeShadow: !!(
          root.querySelector('wc-native-badge') as HTMLElement
        )?.shadowRoot?.querySelector('slot'),
        fastReady: !!(
          root.querySelector('wc-fast-counter') as HTMLElement
        )?.shadowRoot?.querySelector('#fast-button'),
        ionicReady: !!(root.querySelector('ion-button') as HTMLElement)?.shadowRoot,
        fastHosted: upgraded(
          pierceRoot(['wc-fast-host', 'wc-open-fast']),
          'openElement child inside FAST',
        ),
        nativeHosted: upgraded(
          pierceRoot(['wc-native-late-host', 'wc-open-native']),
          'openElement child inside a native element',
        ),
        nestedHosted: upgraded(
          pierceRoot(['wc-nested-outer', 'wc-lit-nested-host', 'wc-open-nested']),
          'openElement child inside nested shadow roots',
        ),
        stencilHosted: upgraded(
          pierceRoot(['wc-stencil-host', 'wc-open-stencil']),
          'openElement child inside Stencil',
        ),
        lightHosted: upgraded(
          root.querySelector('wc-open-light'),
          'openElement child appended late',
        ),
        // The negative control: a declared island this page never hosts.
        unusedNotRegistered: !customElements.get('wc-unused-late'),
      };
    });

    if (!Number.isFinite(summary.eventCount)) throw new Error('Event counter did not render');
    if (!summary.litSlot) throw new Error('Lit slot content did not render');
    if (!summary.litHostContainsOpenElement) {
      throw new Error('Lit host did not contain openElement child');
    }
    if (!summary.shoelaceReady) throw new Error('Shoelace components were not present');
    if (!summary.materialReady) throw new Error('Material Web components were not present');
    if (!summary.nativeBadgeShadow) throw new Error('Native badge shadow root did not render');
    if (!summary.fastReady) throw new Error('FAST fixture did not upgrade');
    if (!summary.ionicReady) throw new Error('Stencil/Ionic fixture did not upgrade');

    const hostedFailures: string[] = [];
    if (!summary.fastHosted) hostedFailures.push('FAST shadow root hosted island did not upgrade');
    if (!summary.nativeHosted) {
      hostedFailures.push('bare-native shadow root hosted island did not upgrade');
    }
    if (!summary.nestedHosted) {
      hostedFailures.push('nested shadow root hosted island did not upgrade');
    }
    if (!summary.stencilHosted) {
      hostedFailures.push('Stencil shadow root hosted island did not upgrade');
    }
    if (!summary.lightHosted) {
      hostedFailures.push('light-DOM appended hosted island did not upgrade');
    }
    if (!summary.unusedNotRegistered) {
      hostedFailures.push('an island this page never hosts was registered');
    }
    const unusedFetched = requestedUrls.filter((url) => url.includes('wc-unused-late'));
    if (unusedFetched.length > 0) {
      hostedFailures.push(`unused island chunk was fetched: ${unusedFetched.join(', ')}`);
    }
    if (registryPaths.some((path) => path.includes('wc-unused-late'))) {
      hostedFailures.push('unused island entered the page island registry');
    }
    if (fetchedIslandChunks.length === 0) {
      hostedFailures.push(
        'no island chunk URLs were observed at all: the 0-fetch control cannot be trusted',
      );
    }
    if (hostedFailures.length > 0) {
      throw new Error(`hosted-island contract failed: ${hostedFailures.join('; ')}`);
    }

    // Interaction event propagation checks for #221.
    await interactAndVerifyEventCount(page, summary.eventCount);
    const evidence = await fixtureHost.evaluate((fixture) => {
      const root = fixture.shadowRoot;
      if (!root) throw new Error('fixture root unavailable for capability evidence');
      const eventLog =
        (window as Window & { __thirdPartyWcEventLog?: string[] }).__thirdPartyWcEventLog ?? [];
      const probe = (
        tag: string,
        options: { slot?: string; attributeProperty?: boolean; event?: string } = {},
      ) => {
        const element = root.querySelector(tag) as HTMLElement | null;
        return {
          registered: !!customElements.get(tag.split(/[.#]/)[0]),
          upgraded: !!element && element.constructor !== HTMLElement,
          shadowRoot: !!element?.shadowRoot,
          slotContent: options.slot
            ? [...(element?.shadowRoot?.querySelectorAll('slot') ?? [])].some((slot) =>
                slot
                  .assignedNodes({ flatten: true })
                  .some(
                    (node) =>
                      node.parentNode === element &&
                      node.textContent?.includes(options.slot!) === true,
                  ),
              )
            : null,
          attributeProperty: options.attributeProperty ?? null,
          eventObserved: options.event ? eventLog.includes(options.event) : null,
          hydrationSafe: null,
        };
      };
      const fast = root.querySelector('wc-fast-counter') as HTMLElement & { count?: number };
      const ionic = root.querySelector('ion-button') as HTMLElement & { disabled?: boolean };
      const lit = root.querySelector('wc-lit-counter') as HTMLElement & { label?: string };
      const slButton = root.querySelector('sl-button') as HTMLElement & { variant?: string };
      const slSwitch = root.querySelector('sl-switch') as HTMLElement & { checked?: boolean };
      const slDialog = root.querySelector('sl-dialog') as HTMLElement & { label?: string };
      const mdButton = root.querySelector('md-filled-button') as HTMLElement & {
        disabled?: boolean;
      };
      const mdField = root.querySelector('md-outlined-text-field') as HTMLElement & {
        value?: string;
      };
      const mdSwitch = root.querySelector('md-switch') as HTMLElement & { selected?: boolean };
      fast.setAttribute('data-probe', 'fast');
      ionic.disabled = true;
      mdButton.disabled = true;
      const evidence: Record<string, BrowserCapabilityEvidence> = {
        'wc-fixture': {
          registered: !!customElements.get('wc-fixture'),
          upgraded: root.host.constructor !== HTMLElement,
          shadowRoot: true,
          slotContent: null,
          attributeProperty: null,
          eventObserved: null,
          hydrationSafe: null,
        },
        'wc-lit-counter': probe('wc-lit-counter', {
          slot: 'Lit slot label',
          attributeProperty: lit.label === 'Lit counter',
          event: 'lit-count',
        }),
        'wc-lit-host': probe('wc-lit-host'),
        'wc-lit-projection': probe('wc-lit-projection', { slot: 'Lit nested label' }),
        'sl-button': probe('sl-button', {
          slot: 'Shoelace Button',
          attributeProperty: slButton.variant === 'primary',
          event: 'sl-button',
        }),
        'sl-switch': probe('sl-switch', {
          slot: 'Shoelace Switch',
          attributeProperty: typeof slSwitch.checked === 'boolean',
          event: 'sl-switch',
        }),
        'sl-dialog': probe('sl-dialog', {
          slot: 'Dialog content',
          attributeProperty: slDialog.label === 'Shoelace Dialog',
        }),
        'md-filled-button': probe('md-filled-button', {
          slot: 'Material Button',
          attributeProperty: mdButton.disabled === true,
          event: 'md-button',
        }),
        'md-outlined-text-field': probe('md-outlined-text-field', {
          slot: 'Search',
          attributeProperty: mdField.value === 'interop',
        }),
        'md-switch': probe('md-switch', {
          slot: 'On',
          attributeProperty: typeof mdSwitch.selected === 'boolean',
          event: 'md-switch',
        }),
        'wc-native-badge': probe('wc-native-badge', {
          slot: 'Native badge light child',
          event: 'native-badge',
        }),
        'wc-fast-counter': probe('wc-fast-counter', {
          slot: 'FAST slot label',
          attributeProperty: fast.getAttribute('data-probe') === 'fast' && fast.count === 1,
          event: 'fast-count',
        }),
        'ion-button': probe('ion-button', {
          slot: 'Ionic Stencil Button',
          attributeProperty: ionic.disabled === true,
          event: 'ionic-button',
        }),
      };
      ionic.disabled = false;
      mdButton.disabled = false;
      return evidence;
    });
    // Detached foreign controls must stop notifying the application. Reuse
    // all three hosted light children and re-arm each listener once on reconnect.
    for (let cycle = 0; cycle < 2; cycle++) {
      const children = await fixtureHost.evaluateHandle((host) => {
        const root = host.shadowRoot!;
        const badge = root.querySelector<HTMLElement>('wc-native-badge')!;
        const late = [...root.querySelectorAll('wc-open-light')];
        const log = (window as Window & { __thirdPartyWcEventLog?: string[] })
          .__thirdPartyWcEventLog!;
        const before = log.length;
        const parent = host.parentNode!;
        const next = host.nextSibling;
        host.remove();
        badge.click();
        parent.insertBefore(host, next);
        if (log.length !== before) throw Error('Detached badge still has a listener');
        return late;
      });
      try {
        await expect(fixtureHost.locator('wc-open-light')).toHaveCount(3);
        expect(
          await fixtureHost.evaluate((host, previous) => {
            const restored = host.shadowRoot!.querySelectorAll('wc-open-light');
            return previous.length === 3 && previous.every((node, i) => node === restored[i]);
          }, children),
        ).toBe(true);
      } finally {
        await children.dispose();
      }
      await interactAndVerifyEventCount(page, summary.eventCount + 8 * (cycle + 1));
    }
    if (browserErrors.length > 0) {
      throw new Error(`browser/hydration errors: ${browserErrors.join(' | ')}`);
    }
    for (const tag of slotText.keys()) {
      const host = page.locator(tag).first();
      slotFirst[tag].definedStyle =
        (await page.locator(`${tag}:defined`).count()) > 0 &&
        (await host.evaluate((node) => getComputedStyle(node).outlineColor === 'rgb(80, 80, 80)'));
      const identity = await fixtureHost.evaluate((fixture, name) => {
        const before = (
          globalThis as typeof globalThis & {
            __wcBeforeUpgrade?: Map<string, { host: Element; child: Node | null }>;
          }
        ).__wcBeforeUpgrade?.get(name);
        const current = fixture.shadowRoot?.querySelector(name);
        return {
          capturedBeforeUpgrade: !!before,
          hostPreserved: !!before && current === before.host,
          identityPreserved:
            !!before?.child && current === before.host && current.firstChild === before.child,
        };
      }, tag);
      Object.assign(slotFirst[tag], identity);
      // README contract: hydration safety is null unless pre-upgrade identity
      // was actually captured — a missing capture is a probe gap, never
      // evidence of unsafety.
      evidence[tag].hydrationSafe =
        identity.capturedBeforeUpgrade && slotText.get(tag) ? identity.identityPreserved : null;
    }
    return {
      scripts: [
        ...new Set(
          requestedUrls
            .map((url) => new URL(url))
            .filter((url) => url.origin === session.origin && url.pathname.endsWith('.js'))
            .map((url) => url.pathname.slice(1)),
        ),
      ].sort(),
      switchSnapshot: await probeSwitchSnapshot(session, switchHtml, requestedUrls),
      capabilities: evidence,
      slotFirst,
      browserVersion: session.browser.version(),
      hostedIslands: {
        upgraded: {
          lit: summary.litHostContainsOpenElement,
          fast: summary.fastHosted,
          native: summary.nativeHosted,
          nested: summary.nestedHosted,
          stencil: summary.stencilHosted,
          lightDom: summary.lightHosted,
        },
        unused: {
          registered: !summary.unusedNotRegistered,
          chunkRequests: requestedUrls.filter((url) => url.includes('wc-unused-late')).length,
        },
        islandChunkRequests: fetchedIslandChunks.length,
      },
    };
  } finally {
    await session.close();
  }
}
