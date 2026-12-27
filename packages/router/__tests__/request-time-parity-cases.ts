/** Request-time contracts shared by the Vite and production Nitro HTTP doors. */

import { readFile, writeFile } from 'node:fs/promises';
import { expect, test } from 'vitest';

/** Simulate a browser's same-origin write for tests unrelated to CSRF. */
export function sameOriginFetch(input: string, init?: RequestInit): Promise<Response> {
  if (init?.method && !['GET', 'HEAD', 'OPTIONS'].includes(init.method.toUpperCase())) {
    const headers = new Headers(init.headers);
    if (!headers.has('origin')) headers.set('origin', new URL(input).origin);
    return globalThis.fetch(input, { ...init, headers });
  }
  return globalThis.fetch(input, init);
}

const fetch = sameOriginFetch;

export function formBody(
  fields: Record<string, string>,
  headers?: Record<string, string>,
): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(fields),
    redirect: 'manual',
  };
}

export function registerRequestTimeParityCases(
  both: Readonly<Record<'dev' | 'build', string>>,
  sharedPagePath: () => string,
) {
  test('GET /live → 200, loader data present, Cache-Control: private,no-cache (#943)', async () => {
    for (const [name, base] of Object.entries(both)) {
      const response = await fetch(`${base}/live?x=parity`);
      expect(response.status, `${name}: GET /live status`).toEqual(200);
      expect(response.headers.get('cache-control'), `${name}: GET /live cache-control`).toEqual(
        'private, no-cache',
      );
      const body = await response.text();
      expect(body, `${name}: GET /live loader data`).toContain('x=parity');
    }
  });

  test('GET /missing → styled 404 page with a 404 status (#923)', async () => {
    for (const [name, base] of Object.entries(both)) {
      const response = await fetch(`${base}/missing/route`);
      expect(response.status, `${name}: GET unmatched status`).toEqual(404);
      expect(response.headers.get('cache-control'), `${name}: GET unmatched cache-control`).toEqual(
        'no-store',
      );
      const body = await response.text();
      expect(body, `${name}: styled 404 page rendered`).toContain('styled not found');
      expect(body, `${name}: 404 title present`).toContain('404');
    }
  });

  // #943 amendment: the private,no-cache relaxation applies ONLY to a
  // successful 200 GET. notFound()/redirect()/a throw out of render()
  // (inside __renderLayout) must keep the no-store baseline — the
  // override used to be emitted before the render, leaking onto every
  // error/redirect response.
  test('GET /unstable → notFound() during render: 404 keeps no-store', async () => {
    for (const [name, base] of Object.entries(both)) {
      const response = await fetch(`${base}/unstable`);
      expect(response.status, `${name}: GET /unstable status`).toEqual(404);
      expect(response.headers.get('cache-control'), `${name}: GET /unstable cache-control`).toEqual(
        'no-store',
      );
      const body = await response.text();
      expect(body, `${name}: 404 body carries the message`).toContain('unstable gone');
    }
  });

  test('GET /unstable?kind=redirect → 3xx during render keeps no-store', async () => {
    for (const [name, base] of Object.entries(both)) {
      const response = await fetch(`${base}/unstable?kind=redirect`, { redirect: 'manual' });
      expect(response.status, `${name}: GET /unstable?kind=redirect status`).toEqual(302);
      expect(
        response.headers.get('location'),
        `${name}: GET /unstable?kind=redirect location`,
      ).toEqual('/live');
      expect(
        response.headers.get('cache-control'),
        `${name}: GET /unstable?kind=redirect cache-control`,
      ).toEqual('no-store');
      await response.body?.cancel();
    }
  });

  test('GET /boom → 500 error boundary keeps no-store', async () => {
    for (const [name, base] of Object.entries(both)) {
      const response = await fetch(`${base}/boom`);
      expect(response.status, `${name}: GET /boom status`).toEqual(500);
      expect(response.headers.get('cache-control'), `${name}: GET /boom cache-control`).toEqual(
        'no-store',
      );
      const body = await response.text();
      expect(body, `${name}: error boundary rendered`).toContain('boom boundary');
    }
  });

  test('POST /form empty → 422 + Vary: x-openelement-action', async () => {
    for (const [name, base] of Object.entries(both)) {
      const response = await fetch(`${base}/form`, formBody({ message: '' }));
      expect(response.status, `${name}: POST /form empty status`).toEqual(422);
      expect(response.headers.get('vary') ?? '', `${name}: POST /form empty vary`).toContain(
        'x-openelement-action',
      );
      const body = await response.text();
      expect(body, `${name}: POST /form failure echo`).toContain('message is required');
      expect(body, `${name}: generated form root marker`).toMatch(
        /<form-page\b[^>]*\bdata-oe-page-root=""/,
      );
    }
  });

  // Fetch channel with unserializable fail() data: the JSON channel
  // must still answer the author status (payload degrades to null) —
  // a c.json throw here would turn a 422 into a 500.
  test('POST /fail-unserializable (fetch channel) → 422 with degraded payload', async () => {
    for (const [name, base] of Object.entries(both)) {
      for (const kind of ['undefined', 'function', 'symbol', 'bigint', 'circular']) {
        const response = await fetch(`${base}/fail-unserializable`, {
          method: 'POST',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            'x-openelement-action': 'true',
            origin: new URL(base).origin,
          },
          body: `kind=${kind}`,
        });
        expect(response.status, `${name}/${kind}: unserializable fail status`).toEqual(422);
        const body = await response.json();
        expect(body.type, `${name}/${kind}: failure body shape`).toEqual('failure');
        expect(body.status, `${name}/${kind}: failure body status`).toEqual(422);
        expect(body.data, `${name}/${kind}: unserializable data degrades to null`).toEqual(null);
      }
    }
  });

  // #1146 area 4a — native (no-JS) channel parity for the same five
  // unserializable kinds: a plain form POST WITHOUT the fetch header.
  // Contract (from entry-action-runtime.ts): __runActionProtocol returns
  // { actionResult } and the handler re-renders the page at the author
  // status (entry-codegen.ts:149-154 + c.html(..., __actionStatus)). The
  // raw fail() data rides the __openElementActionData prop, which
  // collectPublicProps drops (props-utils.ts:64), so it never reaches
  // attribute/hydration serialization — the re-render cannot 500.
  test('POST /fail-unserializable (native channel) → 422 page re-render (#1146 4a)', async () => {
    for (const [name, base] of Object.entries(both)) {
      for (const kind of ['undefined', 'function', 'symbol', 'bigint', 'circular']) {
        const response = await fetch(`${base}/fail-unserializable`, formBody({ kind }));
        expect(response.status, `${name}/${kind}: native fail status`).toEqual(422);
        expect(
          response.headers.get('content-type') ?? '',
          `${name}/${kind}: native fail content-type`,
        ).toContain('text/html');
        expect(response.headers.get('vary') ?? '', `${name}/${kind}: native fail vary`).toContain(
          'x-openelement-action',
        );
        expect(
          response.headers.get('cache-control'),
          `${name}/${kind}: native fail cache-control`,
        ).toEqual('no-store');
        const body = await response.text();
        expect(body, `${name}/${kind}: native fail re-renders the page`).toContain(
          '<h1>fail-unserializable</h1>',
        );
      }
    }
  });

  // #1146 area 4b — large-but-serializable fail() data on both channels.
  // Threshold (pinned by the fixture's bigPayload()): 64 nesting levels
  // over a 64 KiB string leaf; serialized payload ≥ 64 KiB. The fetch
  // channel must answer 422 with the payload intact (no truncation, no
  // 500); the native channel re-renders without embedding the data.
  test('large serializable fail() data (64-deep, 64 KiB leaf) → intact on both channels (#1146 4b)', async () => {
    for (const [name, base] of Object.entries(both)) {
      const json = await fetch(`${base}/fail-unserializable`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'x-openelement-action': 'true',
          origin: new URL(base).origin,
        },
        body: 'kind=big',
      });
      expect(json.status, `${name}: big fetch status`).toEqual(422);
      const body = (await json.json()) as {
        type?: string;
        status?: number;
        data?: unknown;
      };
      expect(body.type, `${name}: big fetch body shape`).toEqual('failure');
      expect(body.status, `${name}: big fetch body status`).toEqual(422);
      let node = body.data;
      let depth = 0;
      while (node !== null && typeof node === 'object' && 'child' in node) {
        node = (node as { child: unknown }).child;
        depth++;
      }
      expect(depth, `${name}: big nesting depth survives untruncated`).toEqual(64);
      expect(
        (node as { leaf: string }).leaf.length,
        `${name}: big 64 KiB leaf survives untruncated`,
      ).toEqual(64 * 1024);
      expect(
        JSON.stringify(body.data).length >= 64 * 1024,
        `${name}: big serialized payload is ≥ 64 KiB`,
      ).toBeTruthy();

      const native = await fetch(`${base}/fail-unserializable`, formBody({ kind: 'big' }));
      expect(native.status, `${name}: big native status`).toEqual(422);
      const html = await native.text();
      expect(html, `${name}: big native re-renders the page`).toContain(
        '<h1>fail-unserializable</h1>',
      );
      // fail() data is render-context state, not document state: the
      // 64 KiB leaf must not be embedded into the re-rendered HTML.
      expect(
        !html.includes('x'.repeat(1024)),
        `${name}: big fail data is not embedded in the native HTML`,
      ).toBeTruthy();
    }
  });

  // #1146 area 4c — symbol-KEYED object (not symbol value): JSON.stringify
  // drops symbol keys silently, so the fetch payload keeps only the plain
  // key; the native channel re-renders unaffected.
  test('symbol-keyed fail() data: symbol key dropped, plain key survives (#1146 4c)', async () => {
    for (const [name, base] of Object.entries(both)) {
      const json = await fetch(`${base}/fail-unserializable`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'x-openelement-action': 'true',
          origin: new URL(base).origin,
        },
        body: 'kind=symbol-key',
      });
      expect(json.status, `${name}: symbol-key fetch status`).toEqual(422);
      const body = (await json.json()) as {
        type?: string;
        status?: number;
        data?: unknown;
      };
      expect(body.type, `${name}: symbol-key fetch body shape`).toEqual('failure');
      expect(body.data, `${name}: symbol key dropped silently, plain key survives`).toEqual({
        plain: 1,
      });

      const native = await fetch(`${base}/fail-unserializable`, formBody({ kind: 'symbol-key' }));
      expect(native.status, `${name}: symbol-key native status`).toEqual(422);
      expect(await native.text(), `${name}: symbol-key native re-renders the page`).toContain(
        '<h1>fail-unserializable</h1>',
      );
    }
  });

  // ADR-0129: the loader writes the channel on every GET; the action
  // writes Set-Cookie then redirects; a 422 re-render carries the
  // action's header; protocol headers (Cache-Control) cannot be
  // overridden by the channel.
  test('ADR-0129 response-header channel: render + redirect + 422 + protocol wins', async () => {
    for (const [name, base] of Object.entries(both)) {
      for (const method of ['GET', 'HEAD']) {
        const page = await fetch(`${base}/set-header`, { method });
        expect(page.status, `${name}: ${method} status`).toBe(200);
        expect(page.headers.get('content-type')).toContain('text/html');
        expect(page.headers.get('x-oe-channel')).toBe('loader-render');
        expect(page.headers.get('cache-control')).toBe('private, no-cache');
        if (method === 'HEAD') expect(page.body).toBeNull();
        else expect(await page.text()).toContain('id="identity"');
      }

      const action = await fetch(`${base}/set-header`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          origin: new URL(base).origin,
        },
        body: 'mode=go',
        redirect: 'manual',
      });
      expect(action.status, `${name}: action redirect status`).toEqual(303);
      expect(action.headers.get('set-cookie'), `${name}: Set-Cookie survives the redirect`).toEqual(
        'oe_session=stub-ok; HttpOnly; Path=/; SameSite=Lax',
      );
      expect(action.headers.get('x-oe-channel'), `${name}: action channel header`).toEqual(
        'action-redirect',
      );
      await action.body?.cancel();

      const failed = await fetch(`${base}/set-header`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          origin: new URL(base).origin,
        },
        body: 'mode=fail',
      });
      expect(failed.status, `${name}: 422 status`).toEqual(422);
      // The channel accumulates across the action and the re-run
      // loader (Headers.append join) — assert membership, not equality.
      const channel = failed.headers.get('x-oe-channel') ?? '';
      expect(
        channel.includes('action-422'),
        `${name}: 422 re-render carries the action's channel entry`,
      ).toEqual(true);
      await failed.body?.cancel();
    }
  });

  test('POST /form valid → 303 + Location → GET 200 with the result', async () => {
    for (const [name, base] of Object.entries(both)) {
      const response = await fetch(`${base}/form`, formBody({ message: 'parity-check' }));
      expect(response.status, `${name}: POST /form valid status`).toEqual(303);
      const location = response.headers.get('location');
      expect(location, `${name}: POST /form valid location`).toEqual('/form?echoed=parity-check');
      await response.body?.cancel();
      const target = await fetch(`${base}${location}`, { redirect: 'manual' });
      expect(target.status, `${name}: redirected GET /form status`).toBe(200);
      expect(await target.text(), `${name}: redirected GET /form result`).toContain(
        'echo=parity-check',
      );
    }
  });

  test('POST /form?/nope → 404', async () => {
    for (const [name, base] of Object.entries(both)) {
      const response = await fetch(`${base}/form?/nope`, formBody({ message: 'x' }));
      expect(response.status, `${name}: POST /form?/nope status`).toEqual(404);
      await response.body?.cancel();
    }
  });

  // #1382: the residual window for browser-shaped form bodies. A client
  // that omits Origin AND Fetch Metadata is allowed only when it does not
  // look like a browser form navigation; with browser evidence
  // (Upgrade-Insecure-Requests or a text/html Accept) the missing Origin
  // is fail-closed, in the same dialect as the #921 forged-header rule.
  //
  // Non-vacuity (differential pair): the trailing
  // 'non-browser POST without Origin stays allowed' step sends the SAME
  // urlencoded body with the SAME absent Origin and Fetch Metadata, and
  // only differs by omitting the browser-evidence header — it must be
  // allowed (303). Since no other rule reads anything but Origin and
  // Sec-Fetch-Site, a 403 in this step can only come from the #1382
  // branch; the previous rule set allowed this shape (see #938/#921 E2E).
  test('browser-shaped POST without Origin → 403, both channels (#1382)', async () => {
    for (const [name, base] of Object.entries(both)) {
      for (const browserEvidence of [
        { 'upgrade-insecure-requests': '1' },
        { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
      ] as Array<Record<string, string>>) {
        // Native (no-JS) multipart form navigation.
        const multipart = new FormData();
        multipart.set('message', 'cross-site-probe');
        const html = await globalThis.fetch(`${base}/form`, {
          method: 'POST',
          headers: browserEvidence,
          body: multipart,
          redirect: 'manual',
        });
        expect(
          html.status,
          `${name}: multipart without Origin status for ${Object.keys(browserEvidence)[0]}`,
        ).toEqual(403);
        expect(await html.text(), `${name}: native channel answers plain Forbidden`).toEqual(
          'Forbidden',
        );

        // Same shape on the fetch channel speaks RFC 9457 problem+json.
        const form = new FormData();
        form.set('message', 'cross-site-probe');
        const json = await globalThis.fetch(`${base}/form`, {
          method: 'POST',
          headers: { ...browserEvidence, 'x-openelement-action': 'true' },
          body: form,
          redirect: 'manual',
        });
        expect(json.status, `${name}: fetch channel 403 status`).toEqual(403);
        expect(
          json.headers.get('content-type') ?? '',
          `${name}: fetch channel 403 content-type`,
        ).toContain('application/problem+json');
        const problem = (await json.json()) as { status?: number; detail?: string };
        expect(problem.status, `${name}: fetch channel problem status`).toEqual(403);
        expect(problem.detail, `${name}: fetch channel problem detail`).toEqual(
          'Cross-site form submission rejected',
        );

        // The urlencoded shape is covered by the same rule.
        const urlencoded = await globalThis.fetch(`${base}/form`, {
          method: 'POST',
          headers: {
            ...browserEvidence,
            'content-type': 'application/x-www-form-urlencoded',
          },
          body: 'message=cross-site-probe',
          redirect: 'manual',
        });
        expect(urlencoded.status, `${name}: urlencoded without Origin status`).toEqual(403);
        await urlencoded.body?.cancel();
      }
    }
  });

  test('browser-shaped POST with a same-origin Origin still commits (#1382)', async () => {
    for (const [name, base] of Object.entries(both)) {
      const multipart = new FormData();
      multipart.set('message', 'same-origin-upload');
      const response = await globalThis.fetch(`${base}/form`, {
        method: 'POST',
        headers: {
          origin: new URL(base).origin,
          'upgrade-insecure-requests': '1',
          accept: 'text/html',
        },
        body: multipart,
        redirect: 'manual',
      });
      expect(response.status, `${name}: same-origin multipart status`).toEqual(303);
      expect(response.headers.get('location'), `${name}: same-origin multipart location`).toEqual(
        '/form?echoed=same-origin-upload',
      );
      await response.body?.cancel();

      // Origin: null + Fetch Metadata same-origin is the #938
      // no-referrer case. It must keep passing: an opaque origin is
      // still an Origin the browser sent (the residual-window rule
      // above deliberately only fires when the header is absent).
      const opaque = new FormData();
      opaque.set('message', 'no-referrer-upload');
      const opaqueResponse = await globalThis.fetch(`${base}/form`, {
        method: 'POST',
        headers: {
          origin: 'null',
          'sec-fetch-site': 'same-origin',
          'upgrade-insecure-requests': '1',
          accept: 'text/html',
        },
        body: opaque,
        redirect: 'manual',
      });
      expect(opaqueResponse.status, `${name}: opaque-origin status`).toEqual(403);
      await opaqueResponse.body?.cancel();
    }
  });

  test('non-browser POST without Origin is rejected', async () => {
    for (const [name, base] of Object.entries(both)) {
      const response = await globalThis.fetch(`${base}/form`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: '*/*' },
        body: 'message=scripted-client',
        redirect: 'manual',
      });
      expect(response.status, `${name}: tool-shaped POST status`).toEqual(403);
      await response.body?.cancel();
    }
  });

  test('POST /live (no action) → 404', async () => {
    for (const [name, base] of Object.entries(both)) {
      const response = await fetch(`${base}/live`, formBody({ x: '1' }));
      expect(response.status, `${name}: POST /live status`).toEqual(404);
      await response.body?.cancel();
    }
  });

  // #960 regression: a route module exporting tagName + a same-tag
  // self-registered content element + a definePage default export must
  // run the definePage render (previously the content element won the
  // registration and the page render — with its request context — was
  // silently bypassed).
  test('GET /decoupled → definePage render runs, wrapping the content element', async () => {
    for (const [name, base] of Object.entries(both)) {
      const response = await fetch(`${base}/decoupled?marker=from-request`);
      expect(response.status, `${name}: GET /decoupled status`).toEqual(200);
      const body = await response.text();
      expect(body, `${name}: definePage render output present`).toContain('decoupled-page-render');
      expect(body, `${name}: request context reached the page render`).toContain(
        'content element: from-request',
      );
      expect(body, `${name}: page registers under the path-derived fallback tag`).toContain(
        '<decoupled-page',
      );
    }
  });

  test('PUT /form → 405 + no-store', async () => {
    for (const [name, base] of Object.entries(both)) {
      const response = await fetch(`${base}/form`, { method: 'PUT', body: 'x=1' });
      expect(response.status, `${name}: PUT /form status`).toEqual(405);
      expect(response.headers.get('cache-control'), `${name}: PUT /form cache-control`).toEqual(
        'no-store',
      );
      await response.body?.cancel();
    }
  });

  test('oversized action POST → 413, fetch channel speaks problem+json', async () => {
    // #568 sets a 10 MiB action limit; the fetch channel parses every
    // action error as RFC 9457 problem+json (same fork as the CSRF 403),
    // while the native form channel keeps the plain-text 413. Check the
    // shared status and cache policy at both doors, and the production
    // problem response below.
    const oversized = new Uint8Array(11 * 1024 * 1024);
    const post = (base: string, headers: Record<string, string>) =>
      fetch(`${base}/form`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
        body: oversized,
      });
    for (const [name, base] of Object.entries(both)) {
      const json = await post(base, { 'x-openelement-action': 'true' });
      expect(json.status, `${name}: fetch 413 status`).toEqual(413);
      expect(json.headers.get('cache-control'), `${name}: fetch 413 cache-control`).toEqual(
        'no-store',
      );
      await json.body?.cancel();

      const plain = await post(base, {});
      expect(plain.status, `${name}: native 413 status`).toEqual(413);
      expect(plain.headers.get('content-type') ?? '', `${name}: native 413 content-type`).toContain(
        'text/plain',
      );
      await plain.body?.cancel();
    }

    const json = await post(both.build, { 'x-openelement-action': 'true' });
    expect(json.headers.get('content-type') ?? '', 'build: fetch 413 content-type').toContain(
      'application/problem+json',
    );
    const problem = (await json.json()) as { type?: string; title?: string; status?: number };
    expect(problem.type, 'build: fetch 413 problem type').toEqual('about:blank');
    expect(problem.title, 'build: fetch 413 problem title').toEqual('Payload Too Large');
    expect(problem.status, 'build: fetch 413 problem status').toEqual(413);
  });

  test('fetch-header unknown action → RFC 9457 problem+json 404 (#863)', async () => {
    for (const [name, base] of Object.entries(both)) {
      const response = await fetch(`${base}/form?/nope`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'x-openelement-action': 'true',
        },
        body: 'message=x',
      });
      expect(response.status, `${name}: JSON 404 status`).toEqual(404);
      expect(
        response.headers.get('content-type') ?? '',
        `${name}: JSON 404 content-type`,
      ).toContain('application/problem+json');
      const body = (await response.json()) as {
        type?: string;
        title?: string;
        status?: number;
        detail?: string;
      };
      expect(body.type, `${name}: JSON 404 problem type`).toEqual('about:blank');
      expect(body.title, `${name}: JSON 404 problem title`).toEqual('Not Found');
      expect(body.status, `${name}: JSON 404 problem status`).toEqual(404);
      expect(body.detail, `${name}: JSON 404 problem detail`).toEqual(
        'No action named "nope" on this route.',
      );
    }
  });

  test('action returning a Response → 500 contract violation', async () => {
    for (const [name, base] of Object.entries(both)) {
      const response = await fetch(`${base}/ping?/raw`, formBody({}));
      expect(response.status, `${name}: /ping?/raw status`).toEqual(500);
      const body = await response.text();
      expect(body.includes('<h1>raw</h1>'), `${name}: raw HTML must not leak`).toEqual(false);
    }
  });

  test('malformed body (JSON content-type) → 400, both channels', async () => {
    for (const [name, base] of Object.entries(both)) {
      const response = await fetch(`${base}/form`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"x":1}',
      });
      expect(response.status, `${name}: JSON body status`).toEqual(400);
      const json = await fetch(`${base}/form`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-openelement-action': 'true' },
        body: '{"x":1}',
      });
      expect(json.status, `${name}: JSON body (fetch channel) status`).toEqual(400);
      expect(
        json.headers.get('content-type') ?? '',
        `${name}: fetch channel errors speak problem+json`,
      ).toContain('application/problem+json');
    }
  });

  test('303 PRG chain: POST → 303 → GET renders the target', async () => {
    for (const [name, base] of Object.entries(both)) {
      const post = await fetch(`${base}/form`, {
        ...formBody({ message: 'chain' }),
        redirect: 'manual',
      });
      expect(post.status, `${name}: PRG status`).toEqual(303);
      const get = await fetch(`${base}${post.headers.get('location')}`);
      expect(get.status, `${name}: PRG target status`).toEqual(200);
      expect(await get.text(), `${name}: PRG target body`).toContain('echo=chain');
    }
  });

  // #1146 area 4d — concurrency: one burst of N=20 parallel action POSTs
  // per runtime, alternating valid/fail-unserializable across both
  // channels (5 requests per quadrant). Cross-talk shows up as a wrong
  // per-request marker in the 303/redirect location or a status flip;
  // server-side failures show up as console.error output from the
  // generated entry's catch blocks, captured here for the assertion.
  test('concurrent mixed submissions: 20 parallel, both channels, no cross-talk (#1146 4d)', async () => {
    for (const [name, base] of Object.entries(both)) {
      const origin = new URL(base).origin;
      const errorLogs: unknown[][] = [];
      const originalError = console.error;
      console.error = (...args: unknown[]) => {
        errorLogs.push(args);
      };
      type BurstResult = { quadrant: number; marker: string; response: Response };
      try {
        const results: BurstResult[] = await Promise.all(
          Array.from({ length: 20 }, async (_, i) => {
            const quadrant = i % 4;
            const marker = `mix-${i}`;
            if (quadrant === 0 || quadrant === 2) {
              // Native channel: valid → 303, fail → 422 re-render.
              const target = quadrant === 0 ? '/form' : '/fail-unserializable';
              const fields: Record<string, string> =
                quadrant === 0 ? { message: marker } : { kind: 'circular' };
              const response = await fetch(`${base}${target}`, formBody(fields));
              return { quadrant, marker, response };
            }
            // Fetch channel: valid → 200 JSON redirect, fail → 422 JSON failure.
            const target = quadrant === 1 ? '/form' : '/fail-unserializable';
            const body = quadrant === 1 ? `message=${marker}` : 'kind=circular';
            const response = await fetch(`${base}${target}`, {
              method: 'POST',
              headers: {
                'content-type': 'application/x-www-form-urlencoded',
                'x-openelement-action': 'true',
                origin,
              },
              body,
            });
            return { quadrant, marker, response };
          }),
        );
        expect(results.length, `${name}: every burst request answered`).toEqual(20);
        for (const { quadrant, marker, response } of results) {
          if (quadrant === 0) {
            expect(response.status, `${name}/${marker}: native valid status`).toEqual(303);
            expect(
              response.headers.get('location'),
              `${name}/${marker}: native valid location carries its own marker`,
            ).toEqual(`/form?echoed=${marker}`);
            await response.body?.cancel();
          } else if (quadrant === 1) {
            expect(response.status, `${name}/${marker}: fetch valid status`).toEqual(200);
            const body = (await response.json()) as {
              type?: string;
              status?: number;
              location?: string;
            };
            expect(body.type, `${name}/${marker}: fetch valid shape`).toEqual('redirect');
            expect(body.status, `${name}/${marker}: fetch valid body status`).toEqual(303);
            expect(
              body.location,
              `${name}/${marker}: fetch valid location carries its own marker`,
            ).toEqual(`/form?echoed=${marker}`);
          } else if (quadrant === 2) {
            expect(response.status, `${name}/${marker}: native fail status`).toEqual(422);
            expect(
              await response.text(),
              `${name}/${marker}: native fail re-renders the page`,
            ).toContain('<h1>fail-unserializable</h1>');
          } else {
            expect(response.status, `${name}/${marker}: fetch fail status`).toEqual(422);
            const body = (await response.json()) as { type?: string; data?: unknown };
            expect(body.type, `${name}/${marker}: fetch fail shape`).toEqual('failure');
            expect(body.data, `${name}/${marker}: fetch fail degrades to null`).toEqual(null);
          }
        }
      } finally {
        console.error = originalError;
      }
      expect(errorLogs, `${name}: no server error logs during the concurrent burst`).toEqual([]);
    }
  });

  // ADR-0123 item 2 (#858), Alpha.1 module contract: the fixture's
  // middleware.use entries are MODULE PATHS. app/middleware/outer.ts
  // default-exports a factory result closing over a module constant;
  // app/middleware/inner.ts imports a local helper AND a third-party
  // package (hono/utils/cookie), closes over module constants,
  // short-circuits, and throws on demand. Both runtimes must run the
  // chain with identical semantics.
  test('fetch middleware: onion order + short-circuit parity (#858)', async () => {
    for (const [name, base] of Object.entries(both)) {
      const response = await fetch(`${base}/live?x=mw`);
      expect(response.status, `${name}: GET /live status`).toEqual(200);
      // Onion order: the inner middleware post-processes the response
      // first, so 'inner' precedes 'outer'.
      expect(
        response.headers.get('x-fixture-middleware'),
        `${name}: middleware onion order`,
      ).toEqual('inner, outer');
      await response.body?.cancel();

      const short = await fetch(`${base}/live?mw-short=1`);
      expect(short.status, `${name}: short-circuit status`).toEqual(418);
      expect(await short.text(), `${name}: short-circuit body`).toEqual('fixture short-circuit');
      // The outer middleware still wraps the short-circuit response.
      expect(
        short.headers.get('x-fixture-middleware'),
        `${name}: short-circuit still passes the outer middleware`,
      ).toEqual('outer');
    }
  });

  test('fetch middleware module contract: local helper + third-party dep + closures (#858, Alpha.1)', async () => {
    for (const [name, base] of Object.entries(both)) {
      // Third-party proof: inner.ts parses the Cookie header with
      // hono/utils/cookie — a bare package import the old toString()
      // inlining could never resolve — and echoes the proof cookie.
      const proof = await fetch(`${base}/live?x=mw-dep`, {
        headers: { cookie: 'fixture-proof=hono-cookie-parser' },
      });
      expect(proof.status, `${name}: dependency proof status`).toEqual(200);
      expect(
        proof.headers.get('x-fixture-cookie-proof'),
        `${name}: third-party package import works inside middleware`,
      ).toEqual('hono-cookie-parser');
      // Module-closure proof: the marker header comes from a constant
      // and a helper in ../lib/middleware-marker.ts, and the 'outer'
      // marker comes from a factory closure over a module constant.
      expect(
        proof.headers.get('x-fixture-middleware'),
        `${name}: module-level constants/closures captured`,
      ).toEqual('inner, outer');
      await proof.body?.cancel();
    }
  });

  test('fetch middleware: a throwing middleware is a contained 500, server survives', async () => {
    for (const [name, base] of Object.entries(both)) {
      const boom = await fetch(`${base}/live?mw-boom=1`);
      expect(boom.status, `${name}: throwing middleware status`).toEqual(500);
      await boom.body?.cancel();
      // Contained: the runtime keeps serving afterwards.
      const after = await fetch(`${base}/live?x=after-boom`);
      expect(after.status, `${name}: server survives a middleware throw`).toEqual(200);
      expect(
        after.headers.get('x-fixture-middleware'),
        `${name}: chain intact after a middleware throw`,
      ).toEqual('inner, outer');
      await after.body?.cancel();
    }
  });

  test('dev SSR reloads an edited imported component on the next request (#1091)', async () => {
    const url = `${both.dev}/shared`;
    const warm = await fetch(url);
    expect(warm.status).toBe(200);
    expect(await warm.text()).toContain('Shared submit');

    // Edit the temporary app's compiled page import after the SSR runner
    // has cached it. Teardown discards the edited app.
    const componentPath = sharedPagePath();
    const original = await readFile(componentPath, 'utf8');
    const changed = original.replace('Shared submit', 'Fresh SSR dependency');
    expect(changed).not.toBe(original);
    await writeFile(componentPath, changed);

    const deadline = AbortSignal.timeout(5000);
    while (!deadline.aborted) {
      const response = await fetch(url, { signal: deadline });
      const body = await response.text();
      if (body.includes('Fresh SSR dependency')) {
        expect(response.status).toBe(200);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('dev SSR kept serving the stale imported component after 5s');
  });

  // R6 characterization (C1): HEAD at the not-found terminal answers the
  // GET's status and content type with no body — on both doors.
  test('HEAD /missing/route → 404 with no body and the GET content type', async () => {
    for (const [name, base] of Object.entries(both)) {
      const get = await fetch(`${base}/missing/route`);
      expect(get.status, `${name}: GET unmatched status`).toEqual(404);
      const head = await fetch(`${base}/missing/route`, { method: 'HEAD' });
      expect(head.status, `${name}: HEAD unmatched status`).toEqual(404);
      expect(await head.text(), `${name}: HEAD unmatched carries no body`).toEqual('');
      expect(
        head.headers.get('content-type'),
        `${name}: HEAD unmatched keeps the GET content type`,
      ).toEqual(get.headers.get('content-type'));
      await get.body?.cancel();
    }
  });

  // c2-twin: a chunked action POST (a stream body, no content-length) is
  // fully buffered by the action body limit, which swaps the bound scope's
  // request for a buffered twin before the handler reads it. The dev door's
  // request object is created without the Request constructor
  // (@hono/node-server), so the swap must not depend on one running: the
  // reassembled body must answer exactly like the known-length request, on
  // both doors. The dev door is the subject; the build door is the control.
  test('a chunked action POST is reassembled: same status and JSON as the known-length request', async () => {
    const headers = {
      'content-type': 'application/x-www-form-urlencoded',
      'x-openelement-action': 'true',
    };
    type Answer = { status: number; body: string };
    const read = async (response: Response): Promise<Answer> => ({
      status: response.status,
      body: await response.text(),
    });
    const measured: Record<string, { known: Answer; chunked: Answer }> = {};
    for (const [name, base] of Object.entries(both)) {
      const known = await fetch(`${base}/subscribe`, {
        ...formBody({ email: 'a@b.test' }),
        headers,
      });
      // A stream body has no known length: undici sends it chunked, in two
      // writes split mid-field.
      const chunked = await fetch(`${base}/subscribe`, {
        method: 'POST',
        headers,
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('email=a@b'));
            controller.enqueue(new TextEncoder().encode('.test'));
            controller.close();
          },
        }),
        duplex: 'half',
      } as RequestInit);
      measured[name] = { known: await read(known), chunked: await read(chunked) };
    }
    // Both doors are measured before any assertion, so the control's
    // numbers are on record even when the dev door fails below.
    for (const [name, answer] of Object.entries(measured)) {
      console.log(
        `PROBE ${name} known=${answer.known.status} ${answer.known.body} chunked=${answer.chunked.status} ${answer.chunked.body}`,
      );
    }
    for (const [name, answer] of Object.entries(measured)) {
      expect(answer.chunked.status, `${name}: chunked status`).toEqual(answer.known.status);
      expect(answer.chunked.body, `${name}: chunked body`).toEqual(answer.known.body);
      expect(JSON.parse(answer.chunked.body), `${name}: chunked JSON`).toEqual({
        type: 'redirect',
        status: 303,
        location: '/subscribe?welcome=a%40b.test',
      });
    }
  });
}
