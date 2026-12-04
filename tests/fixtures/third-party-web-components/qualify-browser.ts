/**
 * Third-party Web Components qualification — browser capability probes.
 *
 * Extracted from `qualify.ts` (1382 lines) by the Alpha18 size pass: the
 * per-engine capability probe (`verifyBrowser`) and the interaction event
 * counters it drives. The probe contract is unchanged.
 */
import type { Page } from '@playwright/test';
import {
  launchQualifyBrowser,
  type QualifyBrowserName,
} from '../../lib/qualify-harness/drive-chromium.ts';
import {
  CORPUS,
  type BrowserCapabilityEvidence,
  type LateHostEvidence,
  type SlotFirstEvidence,
} from './qualify-corpus.ts';

export async function readEventCount(page: Page): Promise<number> {
  return await page.evaluate(() => {
    // The route element composes through the starter's layout shadow root
    // (the alpha.15 starter ships the layout); the probe pierces it.
    const pierce = (sel: string): Element | null => {
      const flat = document.querySelector(sel);
      if (flat) return flat;
      for (const shell of document.querySelectorAll('app-layout')) {
        const hit = (shell.shadowRoot ?? shell).querySelector(sel);
        if (hit) return hit;
      }
      return null;
    };
    const fixture = pierce('third-party-wc')?.shadowRoot?.querySelector(
      'wc-fixture',
    ) as HTMLElement | null;
    const root = fixture?.shadowRoot;
    const eventText = root?.querySelector('#event-count')?.textContent ?? '';
    return Number(eventText.replace(/\D+/g, ''));
  });
}

export async function interactAndVerifyEventCount(page: Page, startCount: number): Promise<void> {
  const expectCount = async (expected: number, label: string): Promise<void> => {
    await page.waitForFunction((target) => {
      // The compiled page class renders under the path-derived tag; with the
      // starter's layout the page element composes through the
      // layout's shadow root, so the probe pierces the layout.
      const pierce = (sel: string): Element | null => {
        const flat = document.querySelector(sel);
        if (flat) return flat;
        for (const shell of document.querySelectorAll('app-layout')) {
          const hit = (shell.shadowRoot ?? shell).querySelector(sel);
          if (hit) return hit;
        }
        return null;
      };
      const fixture = pierce('third-party-wc')?.shadowRoot?.querySelector(
        'wc-fixture',
      ) as HTMLElement | null;
      const root = fixture?.shadowRoot;
      const eventText = root?.querySelector('#event-count')?.textContent ?? '';
      return Number(eventText.replace(/\D+/g, '')) >= target;
    }, expected);
    const actual = await readEventCount(page);
    if (actual < expected) {
      throw new Error(`${label}: expected event count >= ${expected}, got ${actual}`);
    }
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
  lateHosts: LateHostEvidence;
}> {
  const session = await launchQualifyBrowser({ distDir, browserName });
  try {
    const slotFirst: Record<string, SlotFirstEvidence> = {};
    const slotText = new Map(
      CORPUS.filter((entry) => entry.expect.lightDomChildren.length > 0).map(
        (entry) => [entry.tag, entry.expect.lightDomChildren[0]] as const,
      ),
    );
    const noJs = await session.browser.newContext({ javaScriptEnabled: false });
    try {
      const rawPage = await noJs.newPage();
      await rawPage.goto(`${session.origin}/third-party-wc/`);
      for (const [tag, expected] of slotText) {
        const host = rawPage.locator(tag).first();
        slotFirst[tag] = {
          contentWithoutJs: (await host.textContent())?.includes(expected) === true,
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
    // The probe's give-up signal: registered before load so nothing is missed,
    // and read back after the readiness poll. It is informational — an app may
    // legitimately declare islands a page never hosts — so the fixture uses it
    // as evidence about WHICH tags the runtime could not reach, not as a
    // failure trigger of its own.
    await page.addInitScript(() => {
      const seen: unknown[] = [];
      (globalThis as typeof globalThis & { __oeHostTimeouts?: unknown[] }).__oeHostTimeouts = seen;
      document.addEventListener('open:island-host-timeout', (event) => {
        seen.push((event as CustomEvent).detail);
      });
    });
    // C4 negative control: which island chunks this page actually fetched. The
    // island that is declared but never hosted must not appear here, and a tag
    // that DID activate must — the second half is the positive control that
    // keeps the naming-based assertion honest.
    const requestedUrls: string[] = [];
    page.on('request', (request) => requestedUrls.push(request.url()));
    await page.addInitScript(
      (tags: string[]) => {
        const captured = new Map<string, { host: Element; child: Node }>();
        const observed = new Set<Node>();
        const watch = new MutationObserver(() => {
          // The route element is body-level (no layout island, #1530): body is
          // the outermost node the pre-upgrade capture watches.
          const appRoot = document.body;
          const pierce = (sel: string): Element | null => {
            const flat = document.querySelector(sel);
            if (flat) return flat;
            for (const shell of document.querySelectorAll('app-layout')) {
              const hit = (shell.shadowRoot ?? shell).querySelector(sel);
              if (hit) return hit;
            }
            return null;
          };
          const routeRoot = pierce('third-party-wc')?.shadowRoot;
          const root = routeRoot?.querySelector('wc-fixture')?.shadowRoot;
          for (const candidate of [appRoot, routeRoot, root]) {
            if (candidate && !observed.has(candidate)) {
              watch.observe(candidate, { childList: true, subtree: true });
              observed.add(candidate);
            }
          }
          if (!root) return;
          for (const tag of tags) {
            if (captured.has(tag) || customElements.get(tag)) continue;
            const host = root.querySelector(tag);
            // Pure-text light children (sl-button, md-filled-button) have no
            // firstElementChild, so the identity snapshot pins the first child
            // NODE — a text node carries the same host/child identity evidence
            // an element child does.
            if (host && host.firstChild) captured.set(tag, { host, child: host.firstChild });
          }
          if (captured.size === tags.length) watch.disconnect();
        });
        watch.observe(document, { childList: true, subtree: true });
        (
          globalThis as typeof globalThis & {
            __wcBeforeUpgrade?: Map<string, { host: Element; child: Node }>;
          }
        ).__wcBeforeUpgrade = captured;
      },
      [...slotText.keys()],
    );
    await page.goto(`${session.origin}/third-party-wc/`);

    const expectedTags = [
      'wc-lit-counter',
      'wc-lit-host',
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
      // Late-host corpus (A2/A4/B/C1). Registration is the contract-level
      // assertion: each of these tags has no host at page ready, so it can
      // only appear here if the runtime rediscovered a late host. The two
      // deliberate exceptions are asserted the other way round below.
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
      // Browser-evaluable end to end: the page element composes through the
      // starter's layout shadow root, so the probe pierces the layout.
      const pierce = (sel: string): Element | null => {
        const flat = document.querySelector(sel);
        if (flat) return flat;
        for (const shell of document.querySelectorAll('app-layout')) {
          const hit = (shell.shadowRoot ?? shell).querySelector(sel);
          if (hit) return hit;
        }
        return null;
      };
      const fixture = pierce('third-party-wc')?.shadowRoot?.querySelector(
        'wc-fixture',
      ) as HTMLElement | null;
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
        // Late-host corpus: the host exists only after the dynamically
        // imported module defined its creator, so these clauses can only be
        // true if the runtime found a host that appeared after page ready.
        // Each is read through the creator's OWN open shadow root (or, for the
        // light-DOM case, as a light child of the third-party host).
        fastLateHost: !!fixture?.shadowRoot
          ?.querySelector('wc-fast-host')
          ?.shadowRoot?.querySelector('wc-open-fast'),
        nativeLateHost: !!fixture?.shadowRoot
          ?.querySelector('wc-native-late-host')
          ?.shadowRoot?.querySelector('wc-open-native'),
        stencilLateHost: !!fixture?.shadowRoot
          ?.querySelector('wc-stencil-host')
          ?.shadowRoot?.querySelector('wc-open-stencil'),
        nestedLateHost: !!fixture?.shadowRoot
          ?.querySelector('wc-nested-outer')
          ?.shadowRoot?.querySelector('wc-lit-nested-host')
          ?.shadowRoot?.querySelector('wc-open-nested'),
        lightLateHosts: ['sl-button', 'md-filled-button', 'ion-button'].every(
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

    // Read back the probe's give-up signal now that the page has settled: on
    // this page the closed-root island is expected to appear here (that is the
    // diagnosable substitute for a silent drop), while the unused island's
    // absence from the request log is the negative control on fetching.
    //
    // The wait is real and bounded: the probe spends its whole budget before it
    // gives up, so at readiness time the event has not fired yet. A miss here
    // is not thrown — the assertion below reports it with the event payloads,
    // which is a far better message than a raw poll timeout.
    await page
      .waitForFunction(
        () =>
          (globalThis as typeof globalThis & { __oeHostTimeouts?: unknown[] }).__oeHostTimeouts
            ?.length !== 0,
        undefined,
        { timeout: 15_000 },
      )
      .catch(() => undefined);
    const hostTimeouts = (await page.evaluate(
      () =>
        (
          globalThis as typeof globalThis & {
            __oeHostTimeouts?: { pending: string[]; attempts: number; elapsedMs: number }[];
          }
        ).__oeHostTimeouts ?? [],
    )) as { pending: string[]; attempts: number; elapsedMs: number }[];
    const strandedTags = new Set(hostTimeouts.flatMap((entry) => entry.pending));
    const fetchedIslandChunks = requestedUrls.filter(
      (url) => url.includes('/islands/') || url.includes('island'),
    );

    const summary = await page.evaluate(() => {
      // The page element composes through the starter's layout shadow root.
      const pierce = (sel: string): Element | null => {
        const flat = document.querySelector(sel);
        if (flat) return flat;
        for (const shell of document.querySelectorAll('app-layout')) {
          const hit = (shell.shadowRoot ?? shell).querySelector(sel);
          if (hit) return hit;
        }
        return null;
      };
      const fixture = pierce('third-party-wc')?.shadowRoot?.querySelector(
        'wc-fixture',
      ) as HTMLElement | null;
      const root = fixture?.shadowRoot;
      if (!fixture || !root) throw new Error('wc-fixture shadow root missing');
      const lit = root.querySelector('wc-lit-counter') as HTMLElement & {
        shadowRoot: ShadowRoot;
      };
      const litHost = root.querySelector('wc-lit-host') as HTMLElement & {
        shadowRoot: ShadowRoot;
      };
      const openChild = litHost.shadowRoot.querySelector('wc-open-child') as HTMLElement & {
        shadowRoot: ShadowRoot;
      };
      const eventText = root.querySelector('#event-count')?.textContent ?? '';
      const eventCount = Number(eventText.replace(/\D+/g, ''));

      // Late-host corpus: the island tag has to be there AND have upgraded —
      // registration alone would prove the chunk loaded, not that it landed on
      // a host that arrived after page ready.
      //
      // Shadow-interior islands are NOT reachable from this root with a plain
      // querySelector: they live inside the creator's own shadow root, which is
      // the entire point of the corpus. Each one is resolved through its
      // creator's chain instead, and `upgraded` is only the last step.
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
        shoelaceReady: !!root.querySelector('sl-dialog'),
        materialReady:
          !!root.querySelector('md-filled-button') &&
          !!root.querySelector('md-outlined-text-field') &&
          !!root.querySelector('md-switch'),
        nativeBadgeShadow: !!(
          root.querySelector('wc-native-badge') as HTMLElement
        )?.shadowRoot?.querySelector('slot'),
        fastReady: !!(
          root.querySelector('wc-fast-counter') as HTMLElement
        )?.shadowRoot?.querySelector('#fast-button'),
        ionicReady: !!(root.querySelector('ion-button') as HTMLElement)?.shadowRoot,
        lateFast: upgraded(
          pierceRoot(['wc-fast-host', 'wc-open-fast']),
          'openElement child inside FAST',
        ),
        lateNative: upgraded(
          pierceRoot(['wc-native-late-host', 'wc-open-native']),
          'openElement child inside a native element',
        ),
        lateNested: upgraded(
          pierceRoot(['wc-nested-outer', 'wc-lit-nested-host', 'wc-open-nested']),
          'openElement child inside nested shadow roots',
        ),
        lateStencil: upgraded(
          pierceRoot(['wc-stencil-host', 'wc-open-stencil']),
          'openElement child inside Stencil',
        ),
        lateLight: upgraded(root.querySelector('wc-open-light'), 'openElement child appended late'),
        // The closed-root gap, stated as an observation rather than a failure:
        // `wc-open-closed` is created inside a closed root, so it can never be
        // reached and must NOT be registered. Recorded as a documented gap.
        closedRootProbe: {
          closedHostPresent: !!root.querySelector('wc-closed-host'),
          unreachableNotRegistered: !customElements.get('wc-open-closed'),
          unreachableNotUpgraded: !(
            root.querySelector('wc-closed-host') as HTMLElement & { shadowRoot?: ShadowRoot }
          )?.shadowRoot,
        },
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

    // ── Late-host contract (the assertions the probe exists to satisfy) ──
    const lateHostFailures: string[] = [];
    if (!summary.lateFast) lateHostFailures.push('FAST open shadow root late host did not upgrade');
    if (!summary.lateNative) {
      lateHostFailures.push('bare-native open shadow root late host did not upgrade');
    }
    if (!summary.lateNested) {
      lateHostFailures.push('nested open shadow root late host did not upgrade');
    }
    if (!summary.lateStencil) {
      lateHostFailures.push('Stencil open shadow root late host did not upgrade');
    }
    if (!summary.lateLight) {
      lateHostFailures.push('light-DOM appended late host did not upgrade');
    }
    if (!summary.closedRootProbe.closedHostPresent) {
      lateHostFailures.push('closed-root host was not created (fixture wiring broken)');
    }
    if (!summary.closedRootProbe.unreachableNotRegistered) {
      // If this ever fires, something reached into a closed root — a contract
      // violation, not a missing feature.
      lateHostFailures.push('a host inside a CLOSED shadow root was activated');
    }
    if (!summary.unusedNotRegistered) {
      lateHostFailures.push('an island this page never hosts was registered (B2 violation)');
    }
    // C5: the unreachable tag must be NAMED, not silently dropped. The probe's
    // event is informational, so the fixture reads it as evidence that the
    // runtime knew it had given up and said which tag it gave up on.
    if (!strandedTags.has('wc-open-closed')) {
      lateHostFailures.push(
        'the closed-root island was never named by open:island-host-timeout ' +
          `(a silent drop); events=${JSON.stringify(hostTimeouts)}`,
      );
    }
    // C4 negative: an island this page never hosts must cost zero fetches. The
    // positive half keeps the assertion honest — a chunk that DID activate has
    // to show up in the same log, otherwise the check proves nothing.
    const unusedFetched = fetchedIslandChunks.filter((url) => url.includes('wc-unused-late'));
    if (unusedFetched.length > 0) {
      lateHostFailures.push(`unused island chunk was fetched: ${unusedFetched.join(', ')}`);
    }
    if (fetchedIslandChunks.length === 0) {
      lateHostFailures.push(
        'no island chunk URLs were observed at all: the 0-fetch control cannot be trusted',
      );
    }
    if (lateHostFailures.length > 0) {
      throw new Error(
        `late-host contract failed: ${lateHostFailures.join('; ')}; ` +
          `hostTimeouts=${JSON.stringify(hostTimeouts)}`,
      );
    }

    // Interaction event propagation checks for #221.
    await interactAndVerifyEventCount(page, summary.eventCount);
    const evidence = await page.evaluate(() => {
      const pierce = (sel: string): Element | null => {
        const flat = document.querySelector(sel);
        if (flat) return flat;
        for (const shell of document.querySelectorAll('app-layout')) {
          const hit = (shell.shadowRoot ?? shell).querySelector(sel);
          if (hit) return hit;
        }
        return null;
      };
      const root = pierce('third-party-wc')?.shadowRoot?.querySelector('wc-fixture')?.shadowRoot;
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
                  .some((node) => node.textContent?.includes(options.slot!) === true),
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
    if (browserErrors.length > 0) {
      throw new Error(`browser/hydration errors: ${browserErrors.join(' | ')}`);
    }
    for (const tag of slotText.keys()) {
      const host = page.locator(tag).first();
      slotFirst[tag].definedStyle =
        (await page.locator(`${tag}:defined`).count()) > 0 &&
        (await host.evaluate((node) => getComputedStyle(node).outlineColor === 'rgb(80, 80, 80)'));
      const identity = await page.evaluate((name) => {
        const before = (
          globalThis as typeof globalThis & {
            __wcBeforeUpgrade?: Map<string, { host: Element; child: Node }>;
          }
        ).__wcBeforeUpgrade?.get(name);
        const root = document
          .querySelector('third-party-wc')
          ?.shadowRoot?.querySelector('wc-fixture')?.shadowRoot;
        const current = root?.querySelector(name);
        return {
          capturedBeforeUpgrade: !!before,
          hostPreserved: !!before && current === before.host,
          identityPreserved:
            !!before && current === before.host && current.firstChild === before.child,
        };
      }, tag);
      Object.assign(slotFirst[tag], identity);
      // README contract: hydration safety is null unless pre-upgrade identity
      // was actually captured — a missing capture is a probe gap, never
      // evidence of unsafety.
      evidence[tag].hydrationSafe = identity.capturedBeforeUpgrade
        ? identity.identityPreserved
        : null;
    }
    return {
      capabilities: evidence,
      slotFirst,
      browserVersion: session.browser.version(),
      lateHosts: {
        upgraded: {
          lit: summary.litHostContainsOpenElement,
          fast: summary.lateFast,
          native: summary.lateNative,
          nested: summary.lateNested,
          stencil: summary.lateStencil,
          lightDom: summary.lateLight,
        },
        closedRoot: {
          hostPresent: summary.closedRootProbe.closedHostPresent,
          notRegistered: summary.closedRootProbe.unreachableNotRegistered,
          notUpgraded: summary.closedRootProbe.unreachableNotUpgraded,
        },
        unused: {
          registered: !summary.unusedNotRegistered,
          chunkRequests: requestedUrls.filter((url) => url.includes('wc-unused-late')).length,
        },
        hostTimeouts,
        islandChunkRequests: fetchedIslandChunks.length,
      },
    };
  } finally {
    await session.close();
  }
}
