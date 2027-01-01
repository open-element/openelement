import { expect, test } from 'vitest';
import { OpenElementError } from '@openelement/protocol/errors';
import { trustedHtml } from '@openelement/element/html';
import {
  ActionFailure,
  fail,
  isActionFailure,
  isRedirectResponse,
  redirect,
} from '../src/index.ts';
import { Form } from '../src/form.ts';
import { createLitSsrAdapter } from '../src/lit.ts';
import { createRenderTracker, runWithRenderTracker } from '../src/runtime/render-context.ts';

test('fail()/redirect() carry structured outcomes and refuse unsafe URLs', () => {
  const failure = fail(422, { error: 'Required' });
  expect(failure).toBeInstanceOf(ActionFailure);
  expect(failure.status).toBe(422);
  expect(failure.data).toEqual({ error: 'Required' });
  expect(isActionFailure(failure)).toBe(true);
  expect(isActionFailure({ status: 422 })).toBe(false);
  expect(() => fail(200, {})).toThrow(RangeError);

  const redirectResponse = redirect('/next');
  expect(redirectResponse.status).toBe(303);
  expect(redirectResponse.location).toBe('/next');
  expect(isRedirectResponse(redirectResponse)).toBe(true);
  expect(isRedirectResponse({ location: '/x', status: 303 })).toBe(false);
  expect(redirect('/next', 307).status).toBe(307);

  for (const location of ['javascript:alert(1)', 'data:text/html,<script>', 'vbscript:x']) {
    let caught: unknown;
    try {
      redirect(location);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(OpenElementError);
    expect((caught as OpenElementError).code).toBe('OE_ROUTER_UNSAFE_REDIRECT');
  }
  expect(() => redirect('/bad\r\nLocation: x')).toThrow(OpenElementError);
  expect(() => redirect('/x', 200)).toThrow(OpenElementError);
});

test('Form renders a safe native form, tracks enhancement, and validates options', () => {
  const tracker = createRenderTracker();
  const html = runWithRenderTracker(tracker, () =>
    String(
      Form({
        action: '/submit',
        method: 'post',
        enhance: true,
        id: 'demo',
        class: 'form',
        noValidate: true,
        'aria-label': 'Demo form',
        'aria-labelledby': 'title',
        'aria-describedby': 'help',
        children: trustedHtml('<label for="name">Name</label><input id="name" name="name">'),
      }),
    ),
  );
  expect(tracker.formEnhanced).toBe(true);
  expect(html).toContain('<form method="post"');
  expect(html).toContain(' action="/submit"');
  expect(html).toContain(' novalidate');
  expect(html).toContain(' id="demo"');
  expect(html).toContain(' class="form"');
  expect(html).toContain(' aria-label="Demo form"');
  expect(html).toContain(' aria-labelledby="title"');
  expect(html).toContain(' aria-describedby="help"');
  expect(html).toContain(' data-oe-enhance=""');
  expect(html).toContain('<label for="name">Name</label><input id="name" name="name"></form>');

  const defaultForm = String(Form({ children: '<script>alert(1)</script>' }));
  expect(defaultForm).toContain('<form method="post">');
  expect(defaultForm).not.toContain('data-oe-enhance');
  expect(defaultForm).toContain('&lt;script&gt;');
  expect(String(Form({ method: 'get', encType: 'multipart/form-data' }))).toContain(
    'enctype="multipart/form-data"',
  );

  expect(() => Form({ action: 'javascript:alert(1)' })).toThrow(OpenElementError);
  expect(() => Form({ method: 'bogus' })).toThrow(OpenElementError);
  expect(() => Form({ enctype: 'text/evil' })).toThrow(OpenElementError);
});

test('Lit SSR adapter renders DSD T2, boolean aria attributes, fallback T0, and external styles', async () => {
  const adapter = createLitSsrAdapter({ requireDsd: true, deferHydration: true });
  await adapter.preload([
    async () => {
      const { LitElement, html, css } = await import('lit');
      class TestHello extends LitElement {
        static styles = css`
          :host {
            color: red;
          }
        `;
        render(): unknown {
          return html`<p>Hello ${this.getAttribute('name') ?? 'world'}</p>`;
        }
      }
      if (!customElements.get('test-lit-hello')) {
        customElements.define('test-lit-hello', TestHello);
      }
    },
  ]);
  const rendered = adapter.renderElementSync('test-lit-hello', {
    name: 'Sam',
    'aria-hidden': false,
    'aria-label': 'Greeting',
    disabled: true,
  });
  expect(rendered.tier).toBe('T2');
  expect(rendered.html).toContain('shadowrootmode="open"');
  expect(rendered.html).toContain('defer-hydration');
  expect(rendered.html).toContain('name="Sam"');
  expect(rendered.html).toContain('aria-hidden="false"');
  expect(rendered.html).toContain('aria-label="Greeting"');
  expect(rendered.html).toContain('disabled');

  const external = adapter.renderElementSync('test-lit-hello', { name: 'Sam' }, '', {
    externalStyleHref: () => '/styles/hello.css',
  });
  expect(external.html).toContain('<link rel="stylesheet" href="/styles/hello.css">');
  expect(external.html).not.toContain('<style>');

  const fallback = adapter.renderElementSync('test-lit-missing', {}, '', {
    fallback: '<span>fallback</span>',
    requireDsd: true,
  });
  expect(fallback.tier).toBe('T0');
  expect(fallback.html).toBe('<span>fallback</span>');
  expect(fallback.fallbackReason).toBeTruthy();
});
