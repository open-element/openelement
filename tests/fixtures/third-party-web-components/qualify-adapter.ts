import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveModuleURL } from 'exsolve';
import { serveFetch } from '../../../packages/router/src/internal/node-http.ts';
import { CONTRACT_ENGINES } from './qualify-corpus.ts';
import type { QualifyBrowserName } from '../../lib/qualify-harness/drive-chromium.ts';

type Respond = (
  request: Request,
  version: string,
  tail: (signal: AbortSignal) => Promise<void>,
  fault?: 'missing' | 'preflight' | 'late' | 'shoelace',
) => Promise<{ response: Response; reason: string | null }>;

export async function verifyAdapter(appDir: string, engines: readonly QualifyBrowserName[]) {
  const { respond }: { respond: Respond } = await import(
    pathToFileURL(join(appDir, 'tests/route.ts')).href
  );
  const { version } = JSON.parse(
    await readFile(join(appDir, 'node_modules/@material/web/package.json'), 'utf8'),
  );
  const request = () => new Request('http://localhost/buy?probe&count=3');
  const downgrades: Record<string, string> = {};
  const unexpectedTail = () => assert.fail('unexpected tail');
  for (const mode of ['missing', 'version', 'preflight', 'shoelace'] as const) {
    const { response, reason } = await respond(
      request(),
      mode === 'version' ? '0.0.0' : version,
      unexpectedTail,
      mode === 'version' ? undefined : mode,
    );
    const tag = mode === 'shoelace' ? 'sl-button' : 'md-filled-button';
    assert(reason);
    if (mode !== 'shoelace')
      assert.equal(
        reason,
        {
          missing: 'missing adapter',
          version: 'unsupported version',
          preflight: 'failed preflight',
        }[mode],
      );
    assert.equal(response.status, 200);
    assert.equal(await response.text(), `<!doctype html><${tag}>Buy 3</${tag}>`);
    downgrades[mode] = reason;
  }

  for (const body of ['', 'count=0', 'count=1.5', 'count=2&count=3', 'count=9007199254740992']) {
    const post = new Request('http://localhost/buy', {
      method: 'POST',
      body: new URLSearchParams(body),
    });
    assert.equal((await respond(post, version, unexpectedTail)).response.status, 400);
  }
  const unsupported = new Request('http://localhost/buy', { method: 'POST', body: 'count=3' });
  assert.equal((await respond(unsupported, version, unexpectedTail)).response.status, 415);

  // The application can downgrade before emitting a byte. After the prefix,
  // an error must reach the reader, and cancellation must stop the tail.
  for (const mode of ['cancel', 'abort', 'late'] as const) {
    const req = request();
    const abort = new AbortController();
    let pulls = 0;
    const { response, reason } = await respond(
      new Request(req, { signal: abort.signal }),
      version,
      () => {
        pulls++;
        return Promise.resolve();
      },
      mode === 'late' ? 'late' : undefined,
    );
    assert.equal(reason, null);
    const reader = response.body!.getReader();
    const prefix = new TextDecoder().decode((await reader.read()).value);
    assert.match(
      prefix,
      /<md-filled-button[^>]*defer-hydration><template [^>]*shadowrootmode="open"/,
    );
    assert.match(prefix, /Buy <!--lit-part-->3<!--\/lit-part-->/);
    assert.equal(pulls, 0);
    if (mode === 'cancel') {
      await reader.cancel();
      assert.equal(pulls, 0);
    } else if (mode === 'abort') {
      abort.abort();
      await assert.rejects(reader.read(), { name: 'AbortError' });
      assert.equal(pulls, 0);
    } else {
      await assert.rejects(reader.read(), /post-flush failure/);
      assert.equal(pulls, 1);
    }
  }

  // A pending read must settle even if the producer ignores cancellation.
  for (const mode of ['cancel', 'abort'] as const) {
    const source = new AbortController();
    const started = Promise.withResolvers<AbortSignal>();
    const release = Promise.withResolvers<void>();
    const { response, reason } = await respond(
      new Request(request(), { signal: source.signal }),
      version,
      (signal) => {
        started.resolve(signal);
        return release.promise;
      },
    );
    assert.equal(reason, null);
    const reader = response.body!.getReader();
    assert.equal((await reader.read()).done, false);
    const pending = reader.read().then(
      (result) => result.done,
      (error) => error,
    );
    try {
      const upstream = await started.promise;
      const cause = new DOMException('Stopped during tail', 'AbortError');
      if (mode === 'abort') source.abort(cause);
      else await reader.cancel(cause);
      assert.equal(upstream.reason, cause);
      const outcome = await Promise.race([
        pending,
        new Promise((resolve) => setImmediate(() => resolve('pending'))),
      ]);
      assert.equal(outcome, mode === 'abort' ? cause : true);
    } finally {
      release.resolve();
    }
  }

  const vite: typeof import('vite') = await import(
    resolveModuleURL('vite', { from: appDir, cache: false })
  );
  const result = await vite.build({
    root: appDir,
    configFile: false,
    logLevel: 'warn',
    build: {
      write: false,
      rolldownOptions: { input: 'tests/material.ts', preserveEntrySignatures: 'strict' },
    },
  });
  assert('output' in result && result.output.length === 1 && result.output[0].type === 'chunk');
  const code = result.output[0].code;
  const playwright = await import('@playwright/test');
  const observed: Record<string, string> = {};
  const checkoutPosts: Record<string, string[]> = {};
  for (const engine of engines) {
    const browser = await playwright[engine].launch();
    const gate = Promise.withResolvers<void>();
    const registration = Promise.withResolvers<void>();
    const submissions: string[] = [];
    const server = serveFetch({
      hostname: '127.0.0.1',
      port: 0,
      async handler(req) {
        const path = new URL(req.url).pathname;
        if (path === '/material.js') {
          await registration.promise;
          return new Response(code, { headers: { 'content-type': 'text/javascript' } });
        }
        if (path !== '/buy') return new Response(null, { status: 404 });
        if (req.method === 'POST') submissions.push(await req.clone().text());
        const fault = new URL(req.url).searchParams.has('fallback') ? 'missing' : undefined;
        return (await respond(req, version, () => gate.promise, fault)).response;
      },
    });
    try {
      await once(server, 'listening');
      const address = server.address();
      assert(address && typeof address !== 'string');
      const origin = 'http://127.0.0.1:' + address.port;
      const page = await browser.newPage();
      page.setDefaultTimeout(8000);
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const res = await page.goto(origin + '/buy?probe&count=2', { waitUntil: 'commit' });
      assert.equal(res?.status(), 200);
      assert.match(res!.headers()['content-type'], /^text\/html/);
      const host = page.locator('md-filled-button');
      await host.locator('button').waitFor({ state: 'attached' });
      const initial = await host.evaluateHandle((node) => {
        const root = node.shadowRoot!;
        const button = root.querySelector('button')!;
        button.focus();
        if (root.activeElement !== button || customElements.get(node.localName))
          throw Error('Expected a focused server button before registration');
        return { node, root, button, children: [...node.childNodes] };
      });
      const focused = await browser.newPage();
      focused.setDefaultTimeout(8000);
      await focused.goto(origin + '/buy?count=5', { waitUntil: 'commit' });
      const native = focused.locator('form > button');
      await native.focus();
      registration.resolve();
      // WebKit can defer animation frames until the response ends.
      await page.waitForFunction(
        () => document.querySelector('md-filled-button:defined') !== null,
        undefined,
        { polling: 25 },
      );
      const state = await initial.evaluate(async ({ node, root, button, children }) => {
        const host = node as HTMLElement & { updateComplete: Promise<boolean>; disabled: boolean };
        if (host.hasAttribute('defer-hydration'))
          throw Error('Module did not release deferred hydration');
        await host.updateComplete;
        const focused = root.activeElement === button;
        host.disabled = true;
        await host.updateComplete;
        const updated = button.disabled;
        host.disabled = false;
        await host.updateComplete;
        return (
          focused &&
          updated &&
          !button.disabled &&
          node === document.querySelector('md-filled-button') &&
          root === host.shadowRoot &&
          root.querySelectorAll('button').length === 1 &&
          root.querySelector('button') === button &&
          children.length === node.childNodes.length &&
          children.every((child, i) => node.childNodes[i] === child) &&
          node.textContent === 'Buy 2' &&
          !document.querySelector('#done')
        );
      });
      assert(state, engine + ' deferred button identity, focus or update failed');
      await host.locator('button').focus();
      await page.keyboard.press('Enter');
      assert.equal(await host.getAttribute('data-clicks'), '1');
      // Keep the response open while the same server button leaves and
      // rejoins the page. Detached clicks must not reach the application.
      for (const expected of [2, 3]) {
        const disconnected = await initial.evaluate(async ({ node, root, button, children }) => {
          const parent = node.parentNode!;
          const next = node.nextSibling;
          node.remove();
          button.click();
          const count = node.getAttribute('data-clicks');
          parent.insertBefore(node, next);
          await (node as HTMLElement & { updateComplete: Promise<boolean> }).updateComplete;
          if (
            node.shadowRoot !== root ||
            root.querySelectorAll('button').length !== 1 ||
            root.querySelector('button') !== button ||
            children.length !== node.childNodes.length ||
            !children.every((child, i) => node.childNodes[i] === child) ||
            document.querySelector('#done')
          )
            throw Error('Reconnection replaced server content or waited for EOF');
          return count;
        });
        assert.equal(disconnected, String(expected - 1), engine + ' counted a detached click');
        await host.locator('button').focus();
        await page.keyboard.press('Enter');
        assert.equal(await host.getAttribute('data-clicks'), String(expected));
      }
      await initial.dispose();
      // Navigate away while the original HTML response is still open.
      await focused.waitForFunction(
        () => !!document.querySelector('md-filled-button:defined:not([defer-hydration])'),
        undefined,
        { polling: 25 },
      );
      await focused.locator('md-filled-button').evaluate(async (node) => {
        await (node as HTMLElement & { updateComplete: Promise<boolean> }).updateComplete;
      });
      assert(await native.evaluate((node) => node === document.activeElement));
      const expectedPosts: string[] = [];
      for (const [mode, count] of [
        ['focused', 5],
        ['no-js', 6],
        ['blocked', 7],
        ['fallback', 8],
        ['enhanced', 9],
      ] as const) {
        const checkout =
          mode === 'focused'
            ? focused
            : await browser.newPage({ javaScriptEnabled: mode !== 'no-js' });
        checkout.setDefaultTimeout(8000);
        const failedScript =
          mode === 'blocked'
            ? checkout.waitForEvent(
                'requestfailed',
                (request) => request.url() === origin + '/material.js',
              )
            : undefined;
        if (mode === 'blocked') await checkout.route('**/material.js', (route) => route.abort());
        if (mode !== 'focused') {
          await checkout.goto(
            origin + '/buy?count=' + count + (mode === 'fallback' ? '&fallback' : ''),
            { waitUntil: 'commit' },
          );
        }
        await failedScript;
        const button = checkout.locator(
          mode === 'enhanced' ? 'md-filled-button button' : 'form > button',
        );
        await button.waitFor({ state: 'visible' });
        assert.equal(
          await checkout.getByRole('button', { name: 'Buy ' + count }).count(),
          1,
          engine + ' ' + mode,
        );
        assert.equal(await checkout.locator('#done').count(), 0);
        if (mode !== 'focused') await button.focus();
        const receipt = checkout.waitForResponse((r) => r.request().method() === 'POST');
        await checkout.keyboard.press('Enter');
        assert.equal((await receipt).status(), 200);
        await checkout.waitForURL(origin + '/buy');
        assert.equal(await checkout.locator('body').innerText(), 'Received ' + count);
        expectedPosts.push('count=' + count);
        assert.deepEqual(submissions, expectedPosts, engine + ' ' + mode);
        await checkout.close();
      }
      gate.resolve();
      await page.locator('#done').waitFor();
      assert.deepEqual(errors, []);
      const noJs = await browser.newPage({ javaScriptEnabled: false });
      await noJs.goto(origin + '/buy?probe&count=4');
      assert.equal(await noJs.locator('md-filled-button').innerText(), 'Buy 4');
      assert(await noJs.locator('md-filled-button button').isVisible());
      assert.deepEqual(submissions, expectedPosts);
      checkoutPosts[engine] = submissions;
      observed[engine] = browser.version();
    } finally {
      registration.resolve();
      gate.resolve();
      server.closeAllConnections();
      server.close();
      await browser.close();
    }
  }
  return {
    placement: '/buy',
    tag: 'md-filled-button',
    highestPassedTier: CONTRACT_ENGINES.every((engine) => observed[engine]) ? 'T2' : null,
    serverSha256: hash('sha256', await readFile(join(appDir, 'tests/route.ts'))),
    lockSha256: hash('sha256', await readFile(join(appDir, 'pnpm-lock.yaml'))),
    version,
    clientBytes: Buffer.byteLength(code),
    clientSha256: hash('sha256', code),
    observed,
    checkoutPosts,
    downgrades,
  };
}
