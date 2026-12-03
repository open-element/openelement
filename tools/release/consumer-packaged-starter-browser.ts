/**
 * consumer-packaged-starter-browser.ts — the packed three-browser matrix and
 * the candidate docs mirror of the packed-artifact starter consumer walkthrough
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

import { existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runConsumer } from './consumer-packaged-shared.ts';
import { withServer } from './consumer-packaged-server.ts';
import {
  BROWSER_TIMEOUT_MS,
  PACKED_BROWSERS,
  repoRoot,
} from './consumer-packaged-starter-constants.ts';

// ─── Packed three-browser matrix (starter island hydration + continuation) ─
//
// The probe is written INSIDE the generated starter and resolves
// @playwright/test through a devDependency the QUALIFICATION adds to the
// scaffolded manifest before installing (the live PW_PROBE_PIN lives in
// consumer-packaged-starter.ts, which also anchors it against the root pin; the
// shipped starter template deliberately carries no browser dependency — owner
// ruling 2026-10-09): node_modules resolution walks up from the probe file, so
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
  console.log('STARTER-BROWSER-OK ' + browserName + ' ' + browser.version());
} finally {
  await browser.close();
}
`;

/** Boot the starter's `start` script, run the three-browser matrix, then stop it. */
export async function runStarterBrowserMatrix(starter: string): Promise<void> {
  await withServer(
    'Packed starter browser host',
    'start',
    () => [],
    starter,
    async (baseUrl) => {
      const probePath = join(starter, 'pw-starter-probe.ts');
      await writeFile(probePath, PW_STARTER_PROBE_SCRIPT);
      const failures: string[] = [];
      for (const browserName of PACKED_BROWSERS) {
        const probe = await runConsumer(
          process.execPath,
          [probePath, baseUrl, browserName],
          starter,
          { timeoutMs: BROWSER_TIMEOUT_MS },
        );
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
    },
  );
  console.log('Packed starter browser matrix passed (chromium+firefox+webkit).');
}

// The walkthrough is guarded by `import.meta.main` (the node-hosted tool
// convention, npm-manifest.ts): this module must be importable — for the
// PW_PROBE_PIN anchor test — without executing the whole packed-consumer
// walkthrough as a side effect.

/**
 * The agent round's docs origin when no explicit override is set: the
 * CANDIDATE'S OWN docs build, served locally. The round's positive assertion
 * is unchanged — the /errors page must document the failure code — but the
 * page it resolves on is the one THIS release ships, not the currently
 * deployed site (which is one release behind by construction). An explicit
 * `OPENELEMENT_AGENT_DOCS_ORIGIN` still points the round at any other origin
 * (a staged site, a mirror) without changing the assertion.
 */
const DOCS_SITE_TIMEOUT_MS = 6 * 60_000;

export async function buildCandidateDocsSite(): Promise<string> {
  const dist = join(repoRoot, 'www/dist');
  const built = await runConsumer('pnpm', ['run', 'site:build'], repoRoot, {
    timeoutMs: DOCS_SITE_TIMEOUT_MS,
  });
  if (!built.success || !existsSync(join(dist, 'errors/index.html'))) {
    throw new Error(
      'the candidate docs build did not produce www/dist/errors — the agent round needs the ' +
        '/errors page this release ships. Run `pnpm run site:build` at the repository root to see ' +
        'the failure.\n' +
        built.output.slice(-12_000),
    );
  }
  return dist;
}

/** Serve one directory over 127.0.0.1 with the .html/.css/.js/.json map. */
export async function serveDocsMirror(dist: string): Promise<{ server: Server; origin: string }> {
  const types: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.txt': 'text/plain; charset=utf-8',
  };
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      const pathname = decodeURIComponent(url.pathname);
      const candidates = [
        join(dist, pathname),
        join(dist, pathname, 'index.html'),
        join(dist, `${pathname}.html`),
      ];
      for (const candidate of candidates) {
        if (!candidate.startsWith(dist) || !existsSync(candidate)) continue;
        try {
          const bytes = await readFile(candidate);
          const type =
            types[candidate.slice(candidate.lastIndexOf('.'))] ?? 'application/octet-stream';
          response.writeHead(200, { 'content-type': type });
          response.end(bytes);
          return;
        } catch {
          // fall through to the next candidate
        }
      }
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('not found');
    })();
  });
  await new Promise<void>((ready) => {
    server.listen(0, '127.0.0.1', () => ready());
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    server.close();
    throw new Error('the docs mirror failed to bind a loopback port');
  }
  return { server, origin: `http://127.0.0.1:${address.port}` };
}
