/**
 * KR-2 diagnostic — loader definition rows.
 *
 * Production registration over repeated navigation and with a delayed stylesheet.
 *
 * Split from `kr2-diagnostic.spec.ts` (1210 lines) by the Alpha18 size pass;
 * the product rows run with the same engine
 * matrix (the e2e playwright config's chromium/firefox/webkit projects apply
 * to every spec in this directory). See `kr2-testlib.ts` for the shared
 * fixtures and probes.
 */
import { expect, test } from '@playwright/test';
import process from 'node:process';
import {
  ISLAND_TAGS,
  GATE_TIMEOUT_MS,
  ATTEMPTS,
  chunkOrderingEvidence,
  installRecorder,
  gatherFailureEvidence,
} from './kr2-testlib.ts';

test('KR-2: repeated navigations all define every load-strategy island tag', async ({ page }) => {
  // The loader's own failure is caught by the activation wrapper, so it never
  // reaches unhandledrejection. Record the page's console and page errors too:
  // a swallowed rejection still leaves a trace there.
  const consoleLines: string[] = [];
  page.on('console', (message) => consoleLines.push(`${message.type()}: ${message.text()}`));
  page.on('pageerror', (error) => consoleLines.push(`pageerror: ${error.message}`));

  // The static post-fix precondition: registration is decoupled from style
  // readiness, so no entry chunk awaits its style asset at module scope. A
  // chunk that did would reintroduce the network window KR-2 rode on.
  const ordering = chunkOrderingEvidence();
  expect(
    ordering.every((line) => line.includes('registration is decoupled from style readiness')),
    `entry chunk shape changed; island registration must not await the style asset:\n  ${ordering.join('\n  ')}`,
  ).toBe(true);

  await installRecorder(page);

  const failures: string[] = [];
  let navigations = 0;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    navigations++;
    await page.goto('/combobox', { waitUntil: 'load' });
    let missing: string[] = [];
    try {
      await page.waitForFunction(
        (tags: string[]) => tags.every((tag) => customElements.get(tag) !== undefined),
        ISLAND_TAGS,
        { timeout: GATE_TIMEOUT_MS },
      );
    } catch {
      missing = await page.evaluate(
        (tags: string[]) => tags.filter((tag) => customElements.get(tag) === undefined),
        ISLAND_TAGS,
      );
    }
    if (missing.length === 0) continue;
    const swallowed = consoleLines.slice(-6);
    consoleLines.length = 0;
    failures.push(
      `attempt ${attempt}:\n    ${await gatherFailureEvidence(page)}` +
        `\n    console trace: ${swallowed.length > 0 ? `\n      ${swallowed.join('\n      ')}` : '(nothing logged)'}`,
    );
  }

  // The sustained gate is only evidence when every attempt actually ran: a
  // pass must never be vacuous (`failures` is trivially empty if the loop
  // did not execute).
  expect(navigations, 'every KR2_ATTEMPTS navigation must run').toBe(ATTEMPTS);
  expect(
    failures,
    `${failures.length}/${ATTEMPTS} attempts never defined an island tag:\n\n${failures.join('\n\n')}\n\nentry chunk shape:\n  ${ordering.join('\n  ')}`,
  ).toEqual([]);
});

/**
 * Controlled trigger for the same failure mode: every style request of the
 * page is delayed, so the island chunks' style adapters are still in flight
 * (and their parser-declared links still loading) while the loader registers
 * the tags. The delay is test-side and the only perturbation: the product's
 * scheduling, read path and gates are untouched, and the unperturbed procedure
 * above stays the baseline.
 *
 * A correct loader must define every tag regardless of how long the style asset
 * takes — the gate is deliberately above the injected delay. A loader that
 * reads the entry namespace behind the style fetch never defines the tag at
 * all, which is the original failure observed in the field.
 */
test('KR-2 controlled trigger: a held style asset must not cost the island its definition', async ({
  page,
}) => {
  const styleDelayMs = Number(process.env.KR2_STYLE_DELAY_MS ?? 1_500);
  await installRecorder(page);
  await page.route('**/*.css', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, styleDelayMs));
    await route.continue();
  });

  await page.goto('/combobox', { waitUntil: 'load' });
  let missing: string[] = [];
  try {
    await page.waitForFunction(
      (tags: string[]) => tags.every((tag) => customElements.get(tag) !== undefined),
      ISLAND_TAGS,
      { timeout: GATE_TIMEOUT_MS },
    );
  } catch {
    missing = await page.evaluate(
      (tags: string[]) => tags.filter((tag) => customElements.get(tag) === undefined),
      ISLAND_TAGS,
    );
  }

  const detail =
    missing.length === 0
      ? 'every tag defined'
      : `held style asset (${styleDelayMs}ms) left tags undefined:\n    ${await gatherFailureEvidence(page)}`;
  expect(missing, detail).toEqual([]);
});
