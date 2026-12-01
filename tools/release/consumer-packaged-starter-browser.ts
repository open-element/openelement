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

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { reservePort, runConsumer } from './consumer-packaged-shared.ts';
import {
  BROWSER_TIMEOUT_MS,
  PACKED_BROWSERS,
  SERVER_READY_TIMEOUT_MS,
  repoRoot,
} from './consumer-packaged-starter-constants.ts';

// ─── Packed three-browser matrix (starter island hydration + continuation) ─
//
// The probe is written INSIDE the generated starter and resolves
// @playwright/test through a devDependency the QUALIFICATION adds to the
// scaffolded manifest before installing (PW_PROBE_PIN below; the shipped
// starter template deliberately carries no browser dependency — owner ruling
// 2026-10-09): node_modules resolution walks up from the probe file, so a
// probe outside the starter has no declaring package.json and fails to resolve
// the import (the alpha.7 CI defect). It runs as a plain node child with
// cwd=starter, matching consumer-packaged-element.ts and the fixture e2e
// tasks.
// Args: <baseUrl> <chromium|firefox|webkit>.

/**
 * The probe's own Playwright pin, added to the scaffolded starter by this gate.
 *
 * Exported so consumer-packaged-starter.test.ts can anchor it against the root
 * manifest's devDependencies['@playwright/test']: CI installs the browser
 * builds for the ROOT pin, so a root upgrade that leaves this copy behind must
 * fail a gate instead of surfacing as a launch failure at the far end of the
 * release train. check-package-graph.ts reads this same declaration out of the
 * file text (probePlaywrightPinFailures), so no comment above it may restate
 * the declaration's assignment pattern — that text anchor takes the FIRST
 * match in the file.
 */
export const PW_PROBE_PIN = '1.59.1';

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
  const port = await reservePort();
  const server = spawn('pnpm', ['run', 'start'], {
    cwd: starter,
    env: { ...process.env, OPEN_ELEMENT_PORT: String(port), OPEN_ELEMENT_HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    // Own process group: the stop below must signal pnpm's node/sh
    // grandchildren (vite, cli/start) too, not just pnpm. Orphaned
    // grandchildren keep the inherited stdio pipes open, and the piped-output
    // pumps above keep this process alive — the success path never exits
    // (observed on macOS: vite + cli/start survivors on the walkthrough ports).
    detached: true,
  });
  let exited = false;
  server.addListener('exit', () => {
    exited = true;
  });
  const stdoutChunks: Uint8Array[] = [];
  const stderrChunks: Uint8Array[] = [];
  void (async () => {
    for await (const chunk of server.stdout!) stdoutChunks.push(chunk);
  })();
  void (async () => {
    for await (const chunk of server.stderr!) stderrChunks.push(chunk);
  })();
  const stdoutText = () =>
    new TextDecoder().decode(Buffer.concat(stdoutChunks.map((c) => Buffer.from(c))));
  const stderrText = () =>
    new TextDecoder().decode(Buffer.concat(stderrChunks.map((c) => Buffer.from(c))));
  try {
    const baseUrl = `http://127.0.0.1:${port}`;
    let ready = false;
    const deadline = Date.now() + SERVER_READY_TIMEOUT_MS;
    while (Date.now() < deadline && !exited) {
      try {
        const response = await fetch(`${baseUrl}/`);
        await response.text();
        ready = true;
        break;
      } catch {
        await new Promise((resolveWait) => setTimeout(resolveWait, 150));
      }
    }
    if (!ready) {
      throw new Error(
        `Packed starter browser host did not become ready within ${SERVER_READY_TIMEOUT_MS}ms:\n${stdoutText()}\n${stderrText()}`,
      );
    }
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
    console.log('Packed starter browser matrix passed (chromium+firefox+webkit).');
  } finally {
    if (!exited) {
      try {
        // Negative pid: signal the whole process group (see detached above).
        process.kill(-server.pid!, 'SIGTERM');
      } catch {
        // process group already gone
      }
    }
    await new Promise((resolveSettled) => {
      if (exited) resolveSettled(null);
      else server.addListener('exit', () => resolveSettled(null));
    });
  }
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
  const built = await new Promise<boolean>((settled) => {
    const child = spawn('pnpm', ['run', 'site:build'], {
      cwd: repoRoot,
      stdio: ['ignore', 'ignore', 'inherit'],
      detached: false,
    });
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      settled(false);
    }, DOCS_SITE_TIMEOUT_MS);
    child.addListener('exit', (code) => {
      clearTimeout(timer);
      settled(code === 0);
    });
  });
  if (!built || !existsSync(join(dist, 'errors/index.html'))) {
    throw new Error(
      'the candidate docs build did not produce www/dist/errors — the agent round needs the ' +
        '/errors page this release ships. Run `pnpm run site:build` at the repository root to see ' +
        'the failure.',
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
