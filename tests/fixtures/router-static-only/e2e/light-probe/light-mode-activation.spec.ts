/**
 * E2E: Light-mode in-place activation after a delayed upgrade (#1148).
 *
 * The fixture's light-probe page renders a server-rendered light-root island
 * (`open-light-probe`) with the clean-slate SSR host marker `data-oe-ssr` and
 * the `interaction` activation strategy. The spec holds the island chunk with
 * `page.route` while the island loader is live, then:
 *
 *   1. Asserts no chunk is requested before an interaction and the SSR markup
 *      is present in light DOM while the element is not upgraded.
 *   2. Types into the static input, triggers a click on the button (queued by
 *      the loader for the interaction strategy), and sets focus/selection.
 *   3. Releases the chunk and waits for the delayed upgrade.
 *   4. Proves IN PLACE activation: identical host/input/button/span nodes,
 *      preserved value/selection/focus, the queued click replayed exactly once
 *      (counter '1', not '2'), live bindings afterwards (one more click -> '2'),
 *      and no shadow root attached.
 *   5. Asserts no SSR/hydration mismatch diagnostic was logged.
 *
 * Runs on all three configured browser projects (Chromium, Firefox, WebKit).
 */

import '../setup-env.ts';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import {
  clientManifest,
  entryNamed,
  islandEntry,
  islandPattern,
  islandUrl,
} from '../browser-graph.ts';

interface PreUpgradeRefs {
  host: Element;
  input: HTMLInputElement;
  button: Element;
  span: Element;
}

test('fixture build: the probe chunk is loaded dynamically from the page registry', () => {
  const manifest = clientManifest();
  const probe = islandEntry('open-light-probe');
  expect(probe.file).toMatch(/^assets\/open-light-probe-.*\.js$/);

  // The loader entry does not statically import the island chunk; the chunk is
  // reached only through the runtime registry's dynamic import.
  const loader = entryNamed('oe-island-loader');
  const loaderStaticFiles = (loader.imports ?? []).map((key) => manifest[key]?.file ?? key);
  expect(loaderStaticFiles).not.toContain(probe.file);
  expect(loader.dynamicImports ?? []).not.toContain(probe.file);

  const html = readFileSync(
    new URL('../../dist-public/light-probe/index.html', import.meta.url),
    'utf8',
  );
  const script = /<script type="module" src="([^"]+)" data-oe-islands="([^"]+)"/.exec(html);
  expect(script, 'the page declares one external island loader').not.toBeNull();
  expect(script![1]).toBe(`/sub/client/${loader.file}`);
  const registry = JSON.parse(script![2]!.replaceAll('&quot;', '"')) as Record<string, string>;
  expect(registry['open-light-probe']).toBe(islandUrl('open-light-probe'));
  // The island chunk is never a direct <script src> in the document.
  expect(html).not.toContain(`src="${islandUrl('open-light-probe')}"`);
});

test.describe('light-mode in-place activation', () => {
  test('SSR light island activates in place after a delayed upgrade, replaying the queued click once', async ({
    page,
  }) => {
    const mismatchWarnings: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'warning' && msg.text().includes('SSR/hydration mismatch')) {
        mismatchWarnings.push(msg.text());
      }
    });

    // Hold the island chunk: the loader's dynamic import stays pending until
    // releaseChunk() lets the route continue. `finally` releases the gate so
    // a failing assertion can never strand the route handler.
    let chunkRequested = false;
    let releaseChunk!: () => void;
    const chunkGate = new Promise<void>((resolve) => {
      releaseChunk = resolve;
    });
    await page.route(islandPattern('open-light-probe'), async (route) => {
      chunkRequested = true;
      await chunkGate;
      await route.continue();
    });

    try {
      // domcontentloaded, not load: WebKit holds the window load event until
      // the pending dynamic import of the held chunk resolves.
      await page.goto('light-probe', { waitUntil: 'domcontentloaded' });

      // The interaction strategy registers listeners but requests no chunk
      // until the first interaction.
      expect(chunkRequested).toBe(false);

      // ── SSR state, element not upgraded ──────────────────────────────
      const host = page.locator('open-light-probe');
      await expect(host).toHaveAttribute('data-oe-ssr', '');
      await expect(host).toHaveAttribute('data-oe-activate', 'interaction');
      await expect(host).toHaveClass('probe-host');
      const input = page.locator('open-light-probe input.probe-input');
      const button = page.locator('open-light-probe .probe-button');
      const counter = page.locator('open-light-probe .probe-count');
      await expect(counter).toHaveText('0');

      const notUpgraded = await page.evaluate(
        () => customElements.get('open-light-probe') === undefined,
      );
      expect(notUpgraded).toBe(true);

      // Capture node references before the upgrade for identity checks.
      await page.evaluate(() => {
        const host = document.querySelector('open-light-probe');
        if (!host) throw new Error('open-light-probe host missing from SSR DOM');
        const refs: PreUpgradeRefs = {
          host,
          input: host.querySelector('input.probe-input') as HTMLInputElement,
          button: host.querySelector('.probe-button') as Element,
          span: host.querySelector('.probe-count') as Element,
        };
        if (!refs.input || !refs.button || !refs.span) {
          throw new Error('probe SSR subtree incomplete');
        }
        (window as unknown as { __pre: PreUpgradeRefs }).__pre = refs;
      });

      // ── Interact while undefined ───────────────────────────────────────
      // A click event triggers the interaction strategy: the loader queues
      // the event and requests the island chunk (held by the route gate).
      await page.evaluate(() => {
        const button = document.querySelector('open-light-probe .probe-button');
        if (!(button instanceof HTMLButtonElement)) throw new Error('probe button missing');
        button.click();
      });
      await expect.poll(() => chunkRequested).toBe(true);

      // Type into the static input while the element is still undefined.
      await input.pressSequentially('typed-before-upgrade');
      await expect(input).toHaveValue('typed-before-upgrade');
      // Restore a deterministic focus/selection state to assert after upgrade.
      await input.focus();
      await input.evaluate((el: HTMLInputElement) => el.setSelectionRange(2, 5));

      // ── Release the chunk: delayed upgrade runs ────────────────────────
      releaseChunk();
      await page.waitForFunction(() => customElements.get('open-light-probe') !== undefined);

      // The queued click is replayed once against the live bindings.
      await expect(counter).toHaveText('1');

      // ── In-place activation proof ──────────────────────────────────────
      const post = await page.evaluate(() => {
        const pre = (window as unknown as { __pre: PreUpgradeRefs }).__pre;
        const host = document.querySelector('open-light-probe');
        return {
          sameHost: pre.host === host,
          sameInput: pre.input === host?.querySelector('input.probe-input'),
          sameButton: pre.button === host?.querySelector('.probe-button'),
          sameSpan: pre.span === host?.querySelector('.probe-count'),
          noShadowRoot: host?.shadowRoot === null,
          stillMarked: host?.hasAttribute('data-oe-ssr') ?? false,
          inputValue: pre.input.value,
          selectionStart: pre.input.selectionStart,
          selectionEnd: pre.input.selectionEnd,
          inputFocused: document.activeElement === pre.input,
        };
      });
      expect(post).toEqual({
        sameHost: true,
        sameInput: true,
        sameButton: true,
        sameSpan: true,
        noShadowRoot: true,
        stillMarked: true,
        // The pre-upgrade typed value is not clobbered by activation.
        inputValue: 'typed-before-upgrade',
        selectionStart: 2,
        selectionEnd: 5,
        inputFocused: true,
      });

      // ── Live bindings after activation ─────────────────────────────────
      await button.click();
      await expect(counter).toHaveText('2');

      // The matched SSR DOM must activate without the mismatch diagnostic;
      // a degrade would have re-rendered the subtree (and lost node identity).
      expect(mismatchWarnings).toEqual([]);
    } finally {
      releaseChunk();
    }
  });
});
