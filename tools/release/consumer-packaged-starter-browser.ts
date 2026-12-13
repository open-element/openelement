/**
 * The packed three-browser matrix for the starter consumer walkthrough
 * (tools/release/consumer-packaged-starter.ts).
 *
 * The probe is written INSIDE the generated starter and resolves
 * @playwright/test through a devDependency the qualification adds to the
 * scaffolded manifest before installing (the shipped starter template
 * deliberately carries no browser dependency — owner ruling 2026-10-09):
 * node_modules resolution walks up from the probe file, so a probe outside the
 * starter has no declaring package.json and fails to resolve the import. It
 * runs as a plain node child with cwd=starter, matching consumer-packaged-
 * element.ts and the fixture e2e tasks. Args: <baseUrl> <chromium|firefox|webkit>.
 */

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runConsumer } from './consumer-packaged-shared.ts';
import { BROWSER_TIMEOUT_MS, PACKED_BROWSERS } from './consumer-packaged-starter-constants.ts';

// ─── Packed three-browser matrix (starter island hydration + continuation) ─
//
// The probe is written INSIDE the generated starter and resolves
// @playwright/test through a devDependency the QUALIFICATION adds to the
// scaffolded manifest before installing (the package graph gate checks the
// packed probe's pin against the root pin). The shipped starter template carries
// no browser dependency. Node's resolution walks up from the probe file, so
// a probe outside the starter has no declaring package.json and fails to
// resolve the import (the alpha.7 CI defect). It runs as a plain node child
// with cwd=starter, matching consumer-packaged-element.ts and the fixture e2e
// tasks.
// Args: <baseUrl> <chromium|firefox|webkit>.

const PW_STARTER_PROBE_SCRIPT = `import { chromium, firefox, webkit } from '@playwright/test';

const [baseUrl, browserName] = process.argv.slice(2);
const browserType = browserName === 'chromium'
  ? chromium
  : browserName === 'firefox'
  ? firefox
  : browserName === 'webkit'
  ? webkit
  : null;
if (!baseUrl || !browserType) {
  throw new Error('usage: pw-starter-probe.ts <baseUrl> <chromium|firefox|webkit>');
}
const browser = await browserType.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.goto(baseUrl + '/', { waitUntil: 'load' });
  // A full document reload would drop this marker; island interaction must
  // not reload.
  await page.evaluate(() => {
    (globalThis as { __starterContinuation?: string }).__starterContinuation = 'alive';
  });
  // The idle island hydrates in place: the SSR node identity must survive
  // activation and interaction (no re-render, no reload). The packed SSR
  // nests page hosts inside the shell DSD, so the island is found through a
  // shadow-piercing search (same deep traversal the starter-smoke matrix
  // uses) rather than a document-level querySelector.
  const countText = (expected: string): string =>
    '(function(){var deep=function(r){var d=r.querySelector("my-counter");' +
    'if(d)return d;var els=r.querySelectorAll("*");' +
    'for(var k=0;k<els.length;k++){var sh=els[k].shadowRoot;' +
    'if(sh){var f=deep(sh);if(f)return f}}return null;};' +
    'var c=deep(document);' +
    'var s=c&&c.shadowRoot&&c.shadowRoot.querySelector("#count");' +
    'return !!(s&&s.textContent==="' + expected + '");})()';
  await page.waitForFunction(countText('0'), undefined, { timeout: 60000 });
  const count = page.locator('my-counter #count');
  const ssrCount = await count.elementHandle();
  const plus = page.locator('my-counter').getByRole('button', { name: '+' });
  await plus.click();
  await page.waitForFunction(countText('1'), undefined, { timeout: 60000 });
  const activeCount = await count.elementHandle();
  if (!await ssrCount!.evaluate((node, candidate) => node === candidate, activeCount)) {
    throw new Error('starter island re-rendered instead of claiming the SSR node');
  }
  const marker = await page.evaluate(() =>
    (globalThis as { __starterContinuation?: string }).__starterContinuation ?? null
  );
  if (marker !== 'alive') throw new Error('starter island interaction caused a full reload');
  // Static navigation through the packed server output (the showcase About
  // page is the zero-JS static route).
  await page.goto(baseUrl + '/about', { waitUntil: 'load' });
  await page.getByText('Static first, interactive where it counts').waitFor({ timeout: 30000 });
  if (await page.locator('script[src*="open-page-hmr"]').count()) {
    throw new Error('dev page script leaked into packed production HTML');
  }
  console.log('STARTER-BROWSER-OK ' + browserName + ' ' + browser.version());
} finally {
  await browser.close();
}
`;

export async function runStarterBrowserMatrix(starter: string, baseUrl: string): Promise<void> {
  const probePath = join(starter, 'pw-starter-probe.ts');
  await writeFile(probePath, PW_STARTER_PROBE_SCRIPT);
  const failures: string[] = [];
  for (const browserName of PACKED_BROWSERS) {
    const probe = await runConsumer(process.execPath, [probePath, baseUrl, browserName], starter, {
      timeoutMs: BROWSER_TIMEOUT_MS,
    });
    if (probe.success && probe.output.includes(`STARTER-BROWSER-OK ${browserName}`)) {
      console.log(`PASS starter / ${browserName} / pass`);
    } else {
      failures.push(`starter / ${browserName} / FAIL:\n${probe.output.slice(-2000)}`);
      console.log(`FAIL starter / ${browserName} / fail`);
    }
  }
  if (failures.length > 0) {
    throw new Error(
      `Packed starter browser matrix failed (${failures.length}/${PACKED_BROWSERS.length} browsers):\n` +
        failures.join('\n'),
    );
  }
  console.log('Packed starter browser matrix passed (chromium+firefox+webkit).');
}
