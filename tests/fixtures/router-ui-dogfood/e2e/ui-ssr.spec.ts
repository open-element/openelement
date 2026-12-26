/**
 * ui dogfood — SSR/DSD evidence (#1226).
 *
 * Request-level assertions on the prerendered pages: the compiled framework
 * emits declarative shadow DOM for the shadow-open ui primitives, inline
 * light-DOM output for light roots, and shadowrootmode="closed" for closed
 * roots. This is the no-JS contract the hydration specs then claim.
 */
import { expect, test, type Page } from '@playwright/test';
import { deepAllExpr, deepFirstExpr } from './helpers.ts';

test.describe('ui dogfood SSR/DSD output', () => {
  test('/dialog emits open-dialog as DSD with the native dialog inside', async ({ request }) => {
    const response = await request.get('/dialog');
    expect(response.ok()).toBe(true);
    const html = await response.text();
    expect(html).not.toMatch(/<style\b|\sstyle\s*=/i);
    // delegatesFocus surfaces as the DSD marker (SSR/CSR parity fix, #1226).
    expect(html).toContain(
      '<open-dialog label="Dogfood dialog"><template shadowrootmode="open" shadowrootdelegatesfocus>',
    );
    // The atomic facts, not an attribute-order literal: the native dialog
    // element carries the documented `overlay` part (its class list is the
    // alpha15 utility authoring, which may grow).
    expect(html).toMatch(/<dialog [^>]*part="overlay"/);
    expect(html).toMatch(/<dialog [^>]*aria-labelledby="open-dialog-title"/);
    expect(html).toMatch(/<h2 id="open-dialog-title"[^>]*>(?:<!--[^>]*-->)*Dogfood dialog/);
    // Trigger/footer slots stay in the light DOM (slot projection).
    expect(html).toContain('<button slot="trigger" id="dialog-trigger" type="button">');
    // The SSR-open dialog: host `open` attribute + bool sink opened the inner
    // dialog at render time (#1030 choreography input state). The facts are
    // atomic, not attribute-order literals: the generated host wrapper spells
    // attributes in the seed order, not the authored spelling.
    const ssrOpenHost = html.match(/<open-dialog [^>]*id="ssr-open-dialog"[^>]*>/)?.[0] ?? '';
    expect(ssrOpenHost, 'the SSR-open host exists').not.toBe('');
    expect(ssrOpenHost).toContain('open=""');
    expect(ssrOpenHost).toContain('label="SSR open dialog"');
    const ssrOpenFragment = html.slice(html.indexOf(ssrOpenHost));
    const ssrOpenDialog = ssrOpenFragment.match(/<dialog [^>]*>/)?.[0] ?? '';
    expect(ssrOpenDialog, 'the inner dialog rendered open').not.toBe('');
    expect(ssrOpenDialog).toContain('open=""');
    expect(ssrOpenDialog).toContain('part="overlay"');
    expect(ssrOpenDialog).toContain('aria-labelledby="open-dialog-title"');
    expect(ssrOpenFragment).toMatch(
      /<h2 id="open-dialog-title"[^>]*>(?:<!--[^>]*-->)*SSR open dialog/,
    );
    expect(html).toMatch(/<button [^>]*part="close"[^>]*aria-label="关闭"/);
  });

  test('/dropdown emits open-dropdown DSD with a native popover content block', async ({
    request,
  }) => {
    const response = await request.get('/dropdown');
    expect(response.ok()).toBe(true);
    const html = await response.text();
    expect(html).toContain('<open-dropdown id="main-dropdown"><template shadowrootmode="open">');
    expect(html).toContain('popover="auto"');
    expect(html).toContain('<button slot="trigger" id="dropdown-trigger" type="button">');
  });

  test('/form emits open-input DSD with the form contract markup and the island entry', async ({
    request,
    page,
  }) => {
    const response = await request.get('/form');
    expect(response.ok()).toBe(true);
    const html = await response.text();
    // Attribute ORDER is not the contract. The class lane serialized the
    // attribute set in one order and the generated lane serializes its declared
    // rows in another; a consumer reads attributes by NAME. Assert the set.
    const usernameTag = /<open-input\b[^>]*\bid="username"[^>]*>/.exec(html)?.[0] ?? '';
    expect(usernameTag, 'the open-input host exists').not.toBe('');
    for (const attribute of ['label="Username"', 'name="username"', 'required']) {
      expect(usernameTag, `the open-input host carries ${attribute}`).toContain(attribute);
    }
    // The initial value round-trips through the compiled value sink.
    expect(html).toMatch(/<input\b[^>]*\bvalue="ada@example\.com"/);
    // The label + required marker are SSR'd inside the shadow template.
    expect(html).toContain('Username');
    // Hydration delivery: the island client entry is injected. Parse the
    // serialized HTML in the browser instead of matching markup with a regex.
    const scripts = await page.evaluate((markup: string) => {
      const doc = new DOMParser().parseFromString(markup, 'text/html');
      return [...doc.querySelectorAll('script')].map((script) => ({
        type: script.getAttribute('type'),
        src: script.getAttribute('src'),
        islands: script.getAttribute('data-oe-islands'),
        body: script.textContent,
      }));
    }, html);
    expect(scripts).toEqual([
      {
        type: 'module',
        src: expect.stringMatching(/^\/client\/islands\/client-[\w-]{8}\.js$/),
        islands: '*',
        body: '',
      },
    ]);
  });

  test('/boundaries emits the three root contracts side by side', async ({ request }) => {
    const response = await request.get('/boundaries');
    expect(response.ok()).toBe(true);
    const html = await response.text();
    // open: the ui primitive carries a declarative open shadow root.
    expect(html).toContain('<open-button id="open-boundary" variant="primary">');
    expect(html).toContain('<template shadowrootmode="open">');
    // light: consumer-authored light root serializes inline with the marker.
    expect(html).toContain('<dogfood-light data-oe-light>');
    expect(html).toContain('<p id="light-content">light root boundary content</p>');
    // closed: consumer-authored closed root emits a closed DSD template whose
    // content renders but stays encapsulated.
    expect(html).toContain('<dogfood-closed><template shadowrootmode="closed">');
    expect(html).toContain('closed root boundary content');
  });
});

/**
 * Tailwind entry delivery over compiled DSD (the C-seam integration proof).
 *
 * The fixture is preset-ON with `injectDsdLinks` explicitly false — the
 * exact-claim contract: the compiled bundle reaches the document through the
 * head link, every DSD template stays byte-exact Part Program children (the
 * compiled-hydration walk fails closed on an injected node), and shadow trees
 * take the theme through CSS custom property inheritance. Verified here end
 * to end: SSR bytes, then real hydration on the prerendered page.
 */
test.describe('tailwind entry delivery (entry-on + compiled DSD)', () => {
  /** The compiled document stylesheet: a content-hashed client asset. */
  const BUNDLE_HREF = /^\/client\/assets\/.+\.css$/;

  test('the document stylesheet is head-linked exactly once and no DSD template carries an injected link', async ({
    request,
  }) => {
    const response = await request.get('/dialog');
    expect(response.ok()).toBe(true);
    const html = await response.text();
    // Document adoption: exactly one compiled-stylesheet link in the HEAD.
    // (Shadow templates carry their own marked links — see the loop below.)
    const head = html.slice(0, html.indexOf('</head>'));
    const headStylesheetHrefs = [...head.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(
      (match) => match[1]!,
    );
    expect(
      headStylesheetHrefs.filter((href) => BUNDLE_HREF.test(href)),
      `exactly one document stylesheet link, got ${headStylesheetHrefs.join(', ')}`,
    ).toHaveLength(1);
    expect(html).toMatch(/<head>[\s\S]*?<link rel="stylesheet" href="\/client\/assets\//);
    // Shadow adoption: every DSD template link must be the framework's MARKED
    // component-stylesheet declaration (alpha15 S lane) — a declarative
    // external resource the serializer wrote, never an unmarked node and never
    // a runtime-injected one. Unmarked links in templates stay structural
    // drift.
    for (const match of html.matchAll(/<template shadowrootmode=[^>]*>([\s\S]*?)<\/template>/g)) {
      for (const link of match[1].matchAll(/<link\b[^>]*>/g)) {
        expect(link[0], 'a DSD template link must be the marked stylesheet').toContain(
          'data-oe-static-styles',
        );
        expect(link[0], 'a DSD template link must be a stylesheet reference').toContain(
          'rel="stylesheet"',
        );
      }
    }
  });

  test('hydration claims the preset-on DSD and the theme layer reaches shadow trees', async ({
    page,
  }) => {
    await gotoDialog(page);
    // The compiled claim succeeded (it fails closed on any injected node),
    // so the hydrated dialog actually drives the shadow <dialog>. The
    // declared `open` property is the programmatic path (the class's
    // show()/close() sugar retired with the class export).
    await page.evaluate(`${deepFirstExpr('#ssr-open-dialog')}.open = true`);
    await page.waitForFunction(
      `${deepFirstExpr('#ssr-open-dialog')}?.matches(':state(open)') ?? false`,
    );
    await page.evaluate(`${deepFirstExpr('#ssr-open-dialog')}.open = false`);

    // The theme layer is custom properties delivered by the head link: a
    // shadow-tree element resolves a bundle token through inheritance.
    const inherited = await page.evaluate<{
      card: string;
      border: string;
      wrapper: string;
    } | null>(`(() => {
      const host = ${deepFirstExpr('open-dialog')};
      const inner = host?.shadowRoot?.querySelector('dialog');
      if (!inner) return null;
      const style = getComputedStyle(inner);
      return {
        wrapper: getComputedStyle(inner.parentElement).display,
        card: style.getPropertyValue('--color-card').trim(),
        border: style.getPropertyValue('--color-border').trim(),
      };
    })()`);
    expect(inherited, 'the dialog shadow tree resolved').not.toBeNull();
    expect(inherited!.wrapper).toBe('contents');
    expect(inherited!.card).not.toBe('');
    expect(inherited!.border).not.toBe('');
  });
});

/** Waits until open-dialog is defined, then opens /dialog. */
async function gotoDialog(page: Page): Promise<void> {
  await page.goto('/dialog');
  await page.waitForFunction(`customElements.get('open-dialog') !== undefined`);
  // Every instance activated: its shadow dialog exists and the state machine
  // settled (open or closed).
  await page.waitForFunction(
    `${deepAllExpr('open-dialog')}.every((host) => ` +
      `host.shadowRoot?.querySelector('dialog') !== null && ` +
      `(host.matches(':state(open)') || host.matches(':state(closed)')))`,
  );
}

for (const javaScriptEnabled of [false, true]) {
  test.describe('document palette with scripts ' + (javaScriptEnabled ? 'on' : 'off'), () => {
    test.use({ javaScriptEnabled });

    test('nested controls follow the document and retain independent defaults', async ({
      page,
    }) => {
      await page.route('**/boundaries', async (route) => {
        const response = await route.fetch();
        const body = (await response.text()).replace('<html ', '<html data-theme="dark" ');
        await route.fulfill({ response, body });
      });
      await page.goto('/boundaries');
      const host = page.locator('#open-boundary');
      const control = host.locator('[part=control]');
      if (javaScriptEnabled) await page.locator('#open-boundary:defined').waitFor();
      const primary = () =>
        page.evaluate(() => {
          const sample = document.createElement('span');
          sample.style.backgroundColor = 'var(--color-primary)';
          document.body.append(sample);
          const value = getComputedStyle(sample).backgroundColor;
          sample.remove();
          return value;
        });
      await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
      const dark = await primary();
      await expect(control).toHaveCSS('background-color', dark);
      await page.locator('html').evaluate((el) => el.setAttribute('data-theme', 'light'));
      await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
      const light = await primary();
      expect(light).not.toBe(dark);
      await expect(control).toHaveCSS('background-color', light);
      const custom = 'rgb(18, 99, 139)';
      await page.evaluate(
        (color) => document.documentElement.style.setProperty('--color-primary', color),
        custom,
      );
      await expect(control).toHaveCSS('background-color', custom);
      await page.locator('html').evaluate((el) => el.setAttribute('data-theme', 'dark'));
      await expect(control).toHaveCSS('background-color', custom);
      await host.evaluate((el) => el.setAttribute('data-theme', 'light'));
      await expect(control).toHaveCSS('background-color', light);
      await host.evaluate((el) => el.style.setProperty('--color-primary', 'rgb(32, 81, 155)'));
      await expect(control).toHaveCSS('background-color', 'rgb(32, 81, 155)');
      await page.evaluate(() => {
        document.head.querySelectorAll('link[rel=stylesheet]').forEach((link) => link.remove());
        document.documentElement.removeAttribute('data-theme');
        document.documentElement.style.removeProperty('--color-primary');
      });
      await host.evaluate((el) => {
        el.style.removeProperty('--color-primary');
        el.removeAttribute('data-theme');
      });
      await expect(control).toHaveCSS('background-color', light);
      await host.evaluate((el) => el.setAttribute('data-theme', 'dark'));
      await expect(control).toHaveCSS('background-color', dark);
      expect((await page.pageErrors()).map((error) => error.message)).toEqual([]);
    });
  });
}
