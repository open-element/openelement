import { hash } from 'node:crypto';
import type { Page } from '@playwright/test';
import type { QualifyBrowserSession } from '../../lib/qualify-harness/drive-chromium.ts';

// A necessary T1 check only. Replaying shadow markup must not add a second
// switch or disconnect the user's edit from the upgraded component.
export async function probeSwitchSnapshot(
  { browser, origin }: QualifyBrowserSession,
  hostHtml: string,
  requests: string[],
) {
  const entry = requests.find((url) => /\/wc-client-[^/]+\.js$/.test(url));
  if (!entry || new URL(entry).origin !== origin)
    throw Error('Missing local WC registration module');
  const url = origin + '/snapshot-probe';
  async function load(page: Page, html: string) {
    await page.route(url, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html>' + html }),
    );
    await page.goto(url);
  }

  const source = await browser.newPage();
  let shadow: string;
  try {
    await load(source, hostHtml);
    shadow = await source.evaluate(async (src) => {
      await import(src);
      const host = document.querySelector('sl-switch') as HTMLElement & {
        updateComplete: Promise<boolean>;
      };
      await host.updateComplete;
      if (host.shadowRoot?.querySelectorAll('input').length !== 1)
        throw Error('Expected one switch input before snapshot');
      return host.shadowRoot.innerHTML;
    }, entry);
  } finally {
    await source.close();
  }

  // Only replay the pinned local fixture in a new registry, never request HTML.
  const page = await browser.newPage();
  try {
    // Let the browser parse the original host and serialize the template, so
    // an attribute containing `>` cannot break the insertion.
    const snapshot = await page.evaluate(
      ({ html, shadowMarkup }: { html: string; shadowMarkup: string }) => {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const host = doc.querySelector('sl-switch');
        if (!host) throw Error('Expected sl-switch host for snapshot replay');
        const template = doc.createElement('template');
        template.setAttribute('shadowrootmode', 'open');
        template.innerHTML = shadowMarkup;
        host.prepend(template);
        return host.outerHTML;
      },
      { html: hostHtml, shadowMarkup: shadow },
    );
    await load(page, snapshot);
    const result = await page.evaluate(async (src) => {
      const host = document.querySelector('sl-switch') as HTMLElement & {
        checked: boolean;
        updateComplete: Promise<boolean>;
      };
      const root = host.shadowRoot;
      const input = root?.querySelector('input');
      if (!root || !input || customElements.get('sl-switch'))
        throw Error('Expected unupgraded DSD switch');
      input.checked = true;
      input.focus();
      if (!input.checked || root.activeElement !== input) throw Error('Pre-upgrade edit failed');
      await import(src);
      await host.updateComplete;
      const controls = host.shadowRoot?.querySelectorAll('input');
      return {
        upgraded: host.matches(':defined'),
        controlCount: controls?.length ?? 0,
        firstIsOriginal: controls?.[0] === input,
        originalConnected: input.isConnected,
        originalFocused: root.activeElement === input,
        originalChecked: input.checked,
        hostChecked: host.checked,
      };
    }, entry);
    const preserved =
      result.upgraded &&
      result.controlCount === 1 &&
      result.firstIsOriginal &&
      result.originalConnected &&
      result.originalFocused &&
      result.originalChecked &&
      result.hostChecked;
    return {
      module: new URL(entry).pathname,
      snapshotSha256: hash('sha256', snapshot),
      ...result,
      preserved,
    };
  } finally {
    await page.close();
  }
}
