import { WAIT_FOR_ISLANDS } from './consumer-packaged-unocss-probe.ts';

/** Dev adds a Chromium upgrade check to the HTTP probes. */
export const PW_DEV_PROBE = `import { chromium } from '@playwright/test';

const baseUrl = process.argv[2];
if (!baseUrl) throw new Error('usage: pw-dev-probe.mjs <baseUrl>');

${WAIT_FOR_ISLANDS}

const browser = await chromium.launch({ headless: true });
try {
  // A cold dev server dep-optimizes the island graph on the first browser
  // visit and forces exactly one full reload; that one-time behavior must not
  // be attributed to the island lifecycle, so each attempt uses a FRESH page
  // (its own error channel, no cross-attempt accumulation) and the probe
  // retries across the reload. The failure list is re-seeded per attempt for
  // the same reason, but LIVES outside the loop: the post-loop assertions
  // push into it once a measurement survived.
  let measured = null;
  let failures = [];
  for (let attempt = 0; attempt < 3 && measured === null; attempt += 1) {
    const page = await browser.newPage();
    failures = [];
    page.on('pageerror', (error) => failures.push('page error: ' + error.message));
    try {
      await page.goto(baseUrl + '/', { waitUntil: 'load' });
      await waitForIslands(page);
      measured = await page.evaluate(() => {
        const lab = globalThis.__deepFind('packed-lab');
        const card = globalThis.__deepFind('probe-card');
        const shadowUtility = card?.shadowRoot?.querySelector('.probe-shadow-utility') ?? null;
        const layout = globalThis.__deepFind('probe-shadow-layout');
        const nestedUtility = layout?.shadowRoot?.querySelector('.probe-nested-utility') ?? null;
        return {
          lightUpgraded: lab !== null && lab.constructor === customElements.get('packed-lab'),
          lightPadding: lab?.querySelector('.packed-lab')
            ? getComputedStyle(lab.querySelector('.packed-lab')).paddingTop
            : null,
          // The island UPGRADED: the SSR DSD was claimed by the packed runtime.
          upgraded: card !== null && card.shadowRoot !== null,
          shadowPadding: shadowUtility ? getComputedStyle(shadowUtility).paddingTop : null,
          nestedPadding: nestedUtility ? getComputedStyle(nestedUtility).paddingTop : null,
          nestedToken: nestedUtility
            ? getComputedStyle(nestedUtility).getPropertyValue('--probe-paper').trim()
            : '',
          documentSheetLinked: [...document.querySelectorAll('link[rel=stylesheet]')].some((link) =>
            (link.getAttribute('href') ?? '').includes('unocss-document'),
          ),
          layoutSheetLinks: layout?.shadowRoot
            ? [...layout.shadowRoot.querySelectorAll('link[rel=stylesheet]')].length
            : 0,
        };
      });
    } catch (error) {
      if (attempt === 2) throw error;
      await new Promise((resolveWait) => setTimeout(resolveWait, 2000));
    } finally {
      await page.close();
    }
  }
  if (measured.lightUpgraded !== true) failures.push('the light-root packed-lab island never upgraded in dev');
  if (measured.lightPadding !== '24px') {
    failures.push('dev light utility p-6 = ' + JSON.stringify(measured.lightPadding) + ' (expected 24px)');
  }
  if (measured.upgraded !== true) failures.push('the probe-card island never upgraded in dev');
  if (measured.shadowPadding !== '16px') {
    failures.push('dev shadow utility p-4 = ' + JSON.stringify(measured.shadowPadding) + ' (expected 16px)');
  }
  if (measured.nestedPadding !== '36px') {
    failures.push('dev nested light page p-9 = ' + JSON.stringify(measured.nestedPadding) + ' (expected 36px)');
  }
  if (measured.nestedToken !== '#f8f9fa') {
    failures.push('dev nested token --probe-paper = ' + JSON.stringify(measured.nestedToken) + ' (expected the substituted Open Props value)');
  }
  if (measured.documentSheetLinked !== true) failures.push('the dev head links no document sheet');
  if (measured.layoutSheetLinks === 0) failures.push('the dev shadow layout DSD declares no stylesheet link');
  if (failures.length > 0) throw new Error(failures.join(' | ') + ' :: ' + JSON.stringify(measured));
  console.log('DEV-UPGRADE-OK chromium');
} finally {
  await browser.close();
}
`;
