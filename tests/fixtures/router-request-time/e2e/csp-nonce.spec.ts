/**
 * Strict CSP + per-request nonce coverage for the clean-slate request-time
 * fixture. Every dynamic HTML response carries the nonce in both the CSP header
 * and every <script> opening tag, so islands and the form-enhance client load
 * under a script-src that has no 'unsafe-inline' and requires the nonce.
 */
import { expect, test } from '@playwright/test';
import { BASE, cspNonce, postForm } from './fixture-helpers.ts';

function scriptOpenTags(html: string): string[] {
  return [...html.matchAll(/<script\b[^>]*>/gi)].map((match) => match[0]);
}

test.describe('strict CSP with per-request nonce', () => {
  test('the island and enhanced form hydrate and stay interactive under the strict CSP', async ({
    page,
  }) => {
    const consoleViolations: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error' && /content.security.policy/i.test(message.text())) {
        consoleViolations.push(message.text());
      }
    });
    page.on('pageerror', (error) => {
      if (/content.security.policy/i.test(String(error))) consoleViolations.push(String(error));
    });
    await page.addInitScript(() => {
      const holder = window as unknown as { __cspViolations?: string[] };
      holder.__cspViolations = [];
      document.addEventListener('securitypolicyviolation', (event) => {
        holder.__cspViolations!.push(
          `${event.violatedDirective} blocked ${event.blockedURI || 'inline'}`,
        );
      });
    });

    const liveResponse = await page.goto('/live?x=browser', { waitUntil: 'load' });
    expect(liveResponse).not.toBeNull();
    const liveCsp = liveResponse!.headers()['content-security-policy'];
    const liveNonce = cspNonce(liveCsp);
    expect(liveNonce).toBeTruthy();
    expect(liveCsp).toContain("default-src 'self'");
    const scriptSrc =
      liveCsp
        ?.split(';')
        .map((part) => part.trim())
        .find((part) => part.startsWith('script-src')) ?? '';
    expect(scriptSrc).toContain("'strict-dynamic'");
    expect(scriptSrc).toContain(`'nonce-${liveNonce}'`);
    expect(scriptSrc).not.toContain("'unsafe-inline'");

    const liveHtml = await liveResponse!.text();
    const liveScripts = scriptOpenTags(liveHtml);
    expect(liveScripts.length).toBeGreaterThan(0);
    for (const tag of liveScripts) {
      expect(tag).toContain(`nonce="${liveNonce}"`);
    }

    const liveCounter = page.locator('live-counter');
    await expect(liveCounter.locator('#increment')).toBeVisible();
    await liveCounter.locator('#increment').click();
    await expect(liveCounter.locator('#count')).toHaveText('1');
    await liveCounter.locator('#increment').click();
    await expect(liveCounter.locator('#count')).toHaveText('2');
    expect(
      await page.evaluate(
        () => (window as unknown as { __cspViolations: string[] }).__cspViolations,
      ),
    ).toEqual([]);
    // The enhanced form client is loaded under the same nonced policy and can
    // submit in place (422) and navigate via PRG (303 -> /form?echoed=...).
    const formResponse = await page.goto('/form', { waitUntil: 'load' });
    const formNonce = cspNonce(formResponse!.headers()['content-security-policy']);
    expect(formNonce).toBeTruthy();
    const formHtml = await formResponse!.text();
    for (const tag of scriptOpenTags(formHtml)) {
      expect(tag).toContain(`nonce="${formNonce}"`);
    }
    await page.evaluate(() => {
      (window as unknown as { __cspAlive?: string }).__cspAlive = 'yes';
    });
    await page.fill('#message', '');
    await page.click('#submit');
    await expect(page.locator('#error')).toHaveText('message is required');
    expect(
      await page.evaluate(() => (window as unknown as { __cspAlive?: string }).__cspAlive),
    ).toBe('yes');

    await page.fill('#message', 'under-csp');
    await page.click('#submit');
    await page.waitForURL('**/form?echoed=under-csp');
    await expect(page.locator('#echo')).toHaveText('echo=under-csp');
    expect(
      await page.evaluate(
        () => (window as unknown as { __cspViolations: string[] }).__cspViolations,
      ),
    ).toEqual([]);
    expect(consoleViolations).toEqual([]);
  });

  test('nonces are unique per request and script tags match the response header', async ({
    request,
  }) => {
    const first = await request.get('/live?x=one');
    const second = await request.get('/live?x=two');
    const firstNonce = cspNonce(first.headers()['content-security-policy']);
    const secondNonce = cspNonce(second.headers()['content-security-policy']);
    expect(firstNonce).toBeTruthy();
    expect(secondNonce).toBeTruthy();
    expect(firstNonce).not.toBe(secondNonce);

    for (const [response, nonce] of [
      [first, firstNonce!],
      [second, secondNonce!],
    ] as const) {
      const html = await response.text();
      expect(html).toContain(`nonce="${nonce}"`);
      for (const tag of scriptOpenTags(html)) {
        expect(tag).toContain(`nonce="${nonce}"`);
      }
    }

    // POST error responses keep the per-request nonce contract too.
    const failure = await postForm(request, '/form', { message: '' }, { maxRedirects: 0 });
    expect(failure.status()).toBe(422);
    const failureNonce = cspNonce(failure.headers()['content-security-policy']);
    expect(failureNonce).toBeTruthy();
    const failureHtml = await failure.text();
    for (const tag of scriptOpenTags(failureHtml)) {
      expect(tag).toContain(`nonce="${failureNonce}"`);
    }

    // The streaming route preserves streaming while assigning the nonce.
    const stream = await request.get('/stream');
    const streamNonce = cspNonce(stream.headers()['content-security-policy']);
    expect(streamNonce).toBeTruthy();
    const streamHtml = await stream.text();
    expect(streamHtml).toContain('stream body chunk');
    for (const tag of scriptOpenTags(streamHtml)) {
      expect(tag).toContain(`nonce="${streamNonce}"`);
    }
  });

  test('the browser enforces the policy: un-nonced inline script and handlers are blocked, nonced script runs', async ({
    page,
  }) => {
    // Inject an un-nonced and a correctly nonced inline script into the real
    // dynamic response while preserving the server's CSP header.
    await page.route('**/live?x=csp-enforce', async (route) => {
      const response = await route.fetch();
      const nonce = cspNonce(response.headers()['content-security-policy']);
      if (!nonce) throw new Error('missing CSP nonce on /live');
      const html = await response.text();
      const injected = html.replace(
        '</body>',
        `<script>window.__unNoncedInline = true;</script>` +
          `<script nonce="${nonce}">window.__noncedInline = true;</script></body>`,
      );
      await route.fulfill({ response, body: injected });
    });

    const response = await page.goto('/live?x=csp-enforce', { waitUntil: 'load' });
    const nonce = cspNonce(response!.headers()['content-security-policy']);
    expect(nonce).toBeTruthy();

    const result = await page.evaluate(() => {
      const button = document.createElement('button');
      button.id = 'csp-inline-handler';
      button.setAttribute('onclick', 'window.__inlineHandlerRan = true;');
      button.textContent = 'press';
      document.body.appendChild(button);
      button.click();
      return {
        unNoncedInline: (window as unknown as { __unNoncedInline?: boolean }).__unNoncedInline,
        noncedInline: (window as unknown as { __noncedInline?: boolean }).__noncedInline,
        inlineHandler: (window as unknown as { __inlineHandlerRan?: boolean }).__inlineHandlerRan,
      };
    });
    expect(result.unNoncedInline).toBeUndefined();
    expect(result.noncedInline).toBe(true);
    expect(result.inlineHandler).toBeUndefined();
  });

  test('dynamic HTML responses carry baseline security headers and fixture middleware', async ({
    request,
  }) => {
    const response = await request.get('/live?x=headers');
    expect(response.status()).toBe(200);
    expect(response.headers()['x-content-type-options']).toBe('nosniff');
    expect(response.headers()['x-frame-options']).toBe('DENY');
    expect(response.headers()['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(response.headers()['permissions-policy']).toContain('camera=()');
    expect(response.headers()['cache-control']).toBe('private, no-cache');
    const layers = (response.headers()['x-fixture-middleware'] ?? '')
      .split(',')
      .map((s) => s.trim());
    expect(layers).toEqual(expect.arrayContaining(['outer', 'inner']));
    expect(response.headers()['content-security-policy']).toContain("default-src 'self'");
    expect(new URL(response.url()).origin).toBe(BASE);
  });
});
