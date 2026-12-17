/**
 * E2E: pre-paint presentation markers — `html[data-js]` and `html[data-platform]`.
 *
 * The Site's one synchronous head script (`www/public/theme-init.js`, generated
 * from `packages/ui/src/theme-contract.ts` by
 * `tools/repo/generate-theme-init.ts`) records two first-paint facts on the
 * document root besides the theme:
 *
 *   - `data-js` — client JavaScript started before first paint. The
 *     hand-authored document chrome stylesheet keys the no-JS presentation on
 *     its ABSENCE (`html:not([data-js])` removes the search trigger, the theme
 *     controls, the home layer strip and the hydrated counter; the static
 *     counter read-out takes over). This marker is presentation-only: the theme
 *     contract never reads it.
 *   - `data-platform` — the shortcut family for the search hint. The SSR bytes
 *     carry BOTH glyphs and the stylesheet shows exactly one
 *     (`html[data-platform='other']`), so the label never swaps after
 *     hydration. Without the script the Apple variant stays as the static
 *     fallback.
 *
 * Neither marker is the theme seam (`html[data-theme]`, see
 * `theme-seam-consumer.spec.ts`). This suite is the consumer form for the
 * marker ↔ stylesheet seam: a pinned `navigator` (the init script runs before
 * the pre-paint script, so the Site's platform read sees the controlled
 * values) proves both platform families on the first animation frame and after
 * hydration, and the no-JS context proves the absent-marker presentation. All
 * three engines accept the navigator override; the assertions are the same in
 * each.
 */
import { expect, type Page, test } from '@playwright/test';

/** The two first-paint facts sampled on the first animation frame. */
interface PaintFacts {
  platform: string | null;
  js: string | null;
  apple: string;
  other: string;
}

declare global {
  interface Window {
    __paintFacts?: PaintFacts[];
  }
}

/** A controlled Mac: `platform` and `userAgent` both name the Apple family. */
const MAC_NAVIGATOR = {
  platform: 'MacIntel',
  userAgent:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36',
};

/** A controlled non-Apple platform: both navigator facts disagree with Mac. */
const LINUX_NAVIGATOR = {
  platform: 'Linux x86_64',
  userAgent:
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36',
};

/**
 * Pin the navigator before ANY page script runs. `addInitScript` runs before
 * the parsed document's first script, which is exactly where the pre-paint
 * script reads `navigator.platform` / `navigator.userAgent`.
 */
async function pinNavigator(
  page: Page,
  navigator: { platform: string; userAgent: string },
): Promise<void> {
  await page.addInitScript(({ platform, userAgent }) => {
    Object.defineProperty(navigator, 'platform', { value: platform, configurable: true });
    Object.defineProperty(navigator, 'userAgent', { value: userAgent, configurable: true });
  }, navigator);
}

/** Record both markers and both shortcut glyph displays on the first frame. */
async function observeFirstFrame(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__paintFacts = [];
    requestAnimationFrame(() => {
      const displayOf = (selector: string): string => {
        const node = document.querySelector(selector);
        return node ? getComputedStyle(node).display : 'missing';
      };
      window.__paintFacts?.push({
        platform: document.documentElement.getAttribute('data-platform'),
        js: document.documentElement.getAttribute('data-js'),
        apple: displayOf('.oe-search-kbd-apple'),
        other: displayOf('.oe-search-kbd-other'),
      });
    });
  });
}

async function firstFrame(page: Page): Promise<PaintFacts> {
  await page.waitForFunction(() => (window.__paintFacts?.length ?? 0) > 0);
  const facts = await page.evaluate(() => window.__paintFacts?.[0]);
  expect(facts).toBeDefined();
  return facts as PaintFacts;
}

/** The glyph displays after hydration (the "no swap after first paint" half). */
function glyphsAfterLoad(page: Page): Promise<{ apple: string; other: string }> {
  return page.evaluate(() => {
    const displayOf = (selector: string): string => {
      const node = document.querySelector(selector);
      return node ? getComputedStyle(node).display : 'missing';
    };
    return { apple: displayOf('.oe-search-kbd-apple'), other: displayOf('.oe-search-kbd-other') };
  });
}

test.describe('pre-paint presentation markers', () => {
  for (const { name, navigator, platform, shown, hidden } of [
    { name: 'Mac', navigator: MAC_NAVIGATOR, platform: 'apple', shown: 'apple', hidden: 'other' },
    {
      name: 'non-Mac',
      navigator: LINUX_NAVIGATOR,
      platform: 'other',
      shown: 'other',
      hidden: 'apple',
    },
  ] as const) {
    test(`a ${name} navigator paints the ${platform} family before the first frame and keeps it`, async ({
      page,
    }) => {
      await pinNavigator(page, navigator);
      await observeFirstFrame(page);
      await page.goto('/');
      const first = await firstFrame(page);

      // Both markers are written by the pre-paint script — already on the
      // first animation frame, not by a later island.
      expect(first.platform, 'data-platform on the first frame').toBe(platform);
      expect(first.js, 'data-js on the first frame').toBe('1');
      // Exactly one glyph family is shown, and it is the one the marker names.
      expect(first[shown], `the shown ${shown} glyph on the first frame`).not.toBe('none');
      expect(first[hidden], `the hidden ${hidden} glyph on the first frame`).toBe('none');

      // Hydration must not swap the label: the post-load computed state is the
      // first-frame state, byte for byte.
      await page.waitForLoadState('networkidle');
      const after = await glyphsAfterLoad(page);
      expect(after).toEqual({ apple: first.apple, other: first.other });
    });
  }

  test('the markers describe the navigator the pre-paint script actually saw', async ({ page }) => {
    await page.goto('/');
    const state = await page.evaluate(() => ({
      platform: document.documentElement.getAttribute('data-platform'),
      js: document.documentElement.getAttribute('data-js'),
      navigator:
        /Mac|iPhone|iPad|iPod/.test(navigator.platform) || /Macintosh/.test(navigator.userAgent)
          ? 'apple'
          : 'other',
    }));
    // Engine-independent inverse check: whatever navigator the engine ships,
    // the marker must agree with the contract's own test of that navigator.
    expect(state.platform).toBe(state.navigator);
    expect(state.js).toBe('1');
  });
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('both markers stay absent and the static presentation stays in charge', async ({ page }) => {
    await page.goto('/');
    const state = await page.evaluate(() => {
      const displayOf = (selector: string): string | null => {
        const node = document.querySelector(selector);
        return node ? getComputedStyle(node).display : null;
      };
      return {
        platform: document.documentElement.getAttribute('data-platform'),
        js: document.documentElement.getAttribute('data-js'),
        apple: displayOf('.oe-search-kbd-apple'),
        other: displayOf('.oe-search-kbd-other'),
        searchTrigger: displayOf('open-search .oe-search-trigger'),
      };
    });

    // No script ran, so neither marker exists: the no-JS presentation is keyed
    // on the absence, not on an explicit "off" value.
    expect(state.platform).toBeNull();
    expect(state.js).toBeNull();
    // The SSR bytes carry both shortcut glyphs; the static fallback is the
    // Apple label, and the non-Apple variant stays hidden.
    expect(state.apple).not.toBe('none');
    expect(state.other).toBe('none');
    // A JS-only surface is removed rather than shipped inert.
    expect(state.searchTrigger).toBe('none');
  });
});
