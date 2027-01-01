import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { StyleSheet } from '@openelement/element/internal/style-sheet';
import {
  createLitSsrAdapter,
  renderLitSsr,
  renderLitSsrSync,
  renderLitTrustedHtml,
  type LitSsrRuntime,
} from '../src/lit.ts';
import { hydrateLitElements, hydrateLitTags, whenLitDefined } from '../src/lit-hydrate.ts';

describe('@openelement/router/lit — T2 DSD SSR adapter', () => {
  test('does not statically import optional peer @openelement/element at runtime', () => {
    const source = readFileSync(fileURLToPath(new URL('../src/lit.ts', import.meta.url)), 'utf8');
    expect(source).not.toMatch(/^\s*import\s+\{[^}]*\}\s+from\s+['"]@openelement\/element/m);
  });

  test('ShimStyleSheet exposes cssText for Lit SSR interoperability', () => {
    const sheet = new StyleSheet();
    sheet.replaceSync(':host { display: inline-flex; color: red; }');
    expect((sheet as unknown as { cssText?: string }).cssText).toContain('display: inline-flex');
    expect(sheet.cssRules.length).toBeGreaterThan(0);
  });

  test('renderLitSsrSync fails closed before runtime preload when no fallback is provided', () => {
    const noSyncRuntime: LitSsrRuntime = {
      render: () => [],
      collectResult: () => Promise.resolve(''),
    };
    expect(() => renderLitSsrSync({}, { runtime: noSyncRuntime })).toThrow(
      /collectResultSync|preload/i,
    );
    const degraded = renderLitSsrSync({}, { runtime: noSyncRuntime, fallback: '<x-el>T0</x-el>' });
    expect(degraded.tier).toBe('T0');
    expect(degraded.html).toBe('<x-el>T0</x-el>');
  });

  test('CSS compactor preserves descendant pseudo-selectors, strings, and space toggles, and only rewrites DSD styles', async () => {
    const stubRuntime: LitSsrRuntime = {
      render() {
        return [
          '<x-card defer-hydration>' +
            '<template shadowrootmode="open">' +
            '<style>\n' +
            '  /* strip comment */\n' +
            '  .card :is(a, button) { color: red; }\n' +
            '  .card ::slotted(span) { display: block; }\n' +
            '  :host :focus-visible { outline: 2px solid blue; }\n' +
            '  .note::before { content: "a : b /* keep */"; }\n' +
            '  :host { --toggle: ; }\n' +
            '</style>' +
            '<slot></slot>' +
            '</template>' +
            '<style>.light-slot :is(p) { margin: 0; }</style>' +
            '</x-card>',
        ];
      },
      collectResult(chunks) {
        return Promise.resolve([...chunks].join(''));
      },
    };

    const res = await renderLitSsr({}, { runtime: stubRuntime, requireDsd: true });
    expect(res.html).toContain('.card :is(a,button){color:red}');
    expect(res.html).toContain('.card ::slotted(span){display:block}');
    expect(res.html).toContain(':host :focus-visible{outline:2px solid blue}');
    expect(res.html).toContain('content:"a : b /* keep */"');
    expect(res.html).toContain('--toggle: ');
    expect(res.html).not.toContain('strip comment');
    // Light-DOM slotted <style> outside <template shadowrootmode=...> is untouched.
    expect(res.html).toContain('<style>.light-slot :is(p) { margin: 0; }</style>');

    // externalStyleHref replaces only DSD <style>, leaving light-DOM <style> untouched.
    const linked = await renderLitSsr(
      {},
      {
        runtime: stubRuntime,
        minifyStyles: false,
        externalStyleHref: () => '/card.css',
      },
    );
    expect(linked.html).toContain('<link rel="stylesheet" href="/card.css">');
    expect(linked.html).toContain('<style>.light-slot :is(p) { margin: 0; }</style>');

    // Rejects unsafe externalStyleHref schemes.
    await expect(
      renderLitSsr({}, { runtime: stubRuntime, externalStyleHref: () => 'javascript:alert(1)' }),
    ).rejects.toThrow(/unsafe URL/i);
  });

  test('renders a LitElement to Declarative Shadow DOM with defer-hydration and minified styles', async () => {
    const adapter = createLitSsrAdapter();
    await adapter.preload([
      async () => {
        const { css, html, LitElement } = await import('lit');
        if (!customElements.get('oe-lit-t2-probe')) {
          class OeLitT2Probe extends LitElement {
            static override styles = css`
              /* comment to strip */
              :host {
                display: block;
                padding: 8px;
              }
            `;
            static override properties = { label: { type: String } };
            declare label: string;
            constructor() {
              super();
              this.label = 'Default';
            }
            protected override render() {
              return html`<span class="probe-label">${this.label}</span><slot></slot>`;
            }
          }
          customElements.define('oe-lit-t2-probe', OeLitT2Probe);
        }
      },
    ]);

    const { html } = await import('lit');
    const result = await adapter.render(
      html`<oe-lit-t2-probe label="Ready">Body</oe-lit-t2-probe>`,
      { requireDsd: true },
    );
    expect(result.tier).toBe('T2');
    expect(result.fallbackReason).toBeUndefined();
    expect(result.html).toContain('defer-hydration');
    expect(result.html).toContain('shadowrootmode="open"');
    expect(result.html).toContain('<style>:host{display:block;padding:8px}</style>');
    expect(result.html).not.toContain('comment to strip');
    expect(result.html).not.toMatch(/^<!--lit-part/);
    expect(result.html).not.toMatch(/<!--\/lit-part-->$/);
    expect(result.html).toContain('Ready');
    expect(result.html).toContain('Body');
  });

  test('renderElement escapes attributes, rejects unsafe attrs/URLs, and enforces requireDsd', async () => {
    const adapter = createLitSsrAdapter();
    const res = await adapter.renderElement(
      'oe-lit-t2-probe',
      { label: 'A "quoted" & <tag>', 'data-flag': true, hidden: false, ignored: undefined },
      '<em>Slot</em>',
      { requireDsd: true },
    );
    expect(res.tier).toBe('T2');
    expect(res.html).toContain('data-flag');
    expect(res.html).not.toContain('hidden');
    expect(res.html).toContain('A &quot;quoted&quot; &amp; &lt;tag&gt;');
    expect(res.html).toContain('<em>Slot</em>');

    await expect(adapter.renderElement('div', {})).rejects.toThrow(/invalid custom element tag/i);
    await expect(adapter.renderElement('oe-lit-t2-probe', { 'bad attr': 'x' })).rejects.toThrow(
      /invalid or unsafe attribute name/i,
    );
    await expect(adapter.renderElement('oe-lit-t2-probe', { onclick: 'alert(1)' })).rejects.toThrow(
      /invalid or unsafe attribute name/i,
    );
    await expect(adapter.renderElement('oe-lit-t2-probe', { srcdoc: '<p>x</p>' })).rejects.toThrow(
      /invalid or unsafe attribute name/i,
    );
    await expect(
      adapter.renderElement('oe-lit-t2-probe', { href: 'javascript:alert(1)' }),
    ).rejects.toThrow(/unsafe URL scheme/i);

    const noDsdRuntime: LitSsrRuntime = {
      render: () => ['<x-plain></x-plain>'],
      collectResult: (chunks) => Promise.resolve([...chunks].join('')),
    };
    await expect(renderLitSsr({}, { runtime: noDsdRuntime, requireDsd: true })).rejects.toThrow(
      /Declarative Shadow DOM/i,
    );
    const dsdFallback = await renderLitSsr(
      {},
      { runtime: noDsdRuntime, requireDsd: true, fallback: '<x-plain>T0</x-plain>' },
    );
    expect(dsdFallback.tier).toBe('T0');
    expect(dsdFallback.html).toBe('<x-plain>T0</x-plain>');
  });

  test('renderElement serializes boolean aria-* attributes as "true"/"false" and preserves non-aria booleans', async () => {
    const stubRuntime: LitSsrRuntime = {
      render(template) {
        return [String(template)];
      },
      collectResult(chunks) {
        return Promise.resolve([...chunks].join(''));
      },
      unsafeHTML(value) {
        return value;
      },
    };
    const adapter = createLitSsrAdapter({ runtime: stubRuntime });

    const res = await adapter.renderElement('oe-lit-t2-probe', {
      'aria-expanded': true,
      'aria-hidden': true,
      'aria-pressed': false,
      'aria-busy': 'true',
      'aria-label': 'A "quoted" & <tag>',
      'ARIA-DESCRIBEDBY': 'hint',
      'data-flag': true,
      hidden: false,
      ignored: undefined,
    });

    expect(res.html).toContain('aria-expanded="true"');
    expect(res.html).toContain('aria-hidden="true"');
    expect(res.html).toContain('aria-pressed="false"');
    expect(res.html).toContain('aria-busy="true"');
    expect(res.html).toContain('aria-label="A &quot;quoted&quot; &amp; &lt;tag&gt;"');
    expect(res.html).toContain('ARIA-DESCRIBEDBY="hint"');
    expect(res.html).toContain('data-flag');
    expect(res.html).not.toContain('data-flag=');
    expect(res.html).not.toMatch(/\shidden(?:\s|=|>)/);
    expect(res.html).not.toContain('ignored');

    const collapsed = await adapter.renderElement('oe-lit-t2-probe', {
      'aria-expanded': false,
    });
    expect(collapsed.html).toBe('<oe-lit-t2-probe aria-expanded="false"></oe-lit-t2-probe>');

    await expect(adapter.renderElement('oe-lit-t2-probe', { onclick: true })).rejects.toThrow(
      /invalid or unsafe attribute name/i,
    );
  });

  test('degrades explicitly to T0 when runtime fails and fallback is supplied', async () => {
    const brokenRuntime: LitSsrRuntime = {
      render() {
        throw new Error('simulated SSR failure');
      },
      collectResult() {
        return Promise.resolve('');
      },
    };
    const fallbackResult = await renderLitSsr(
      {},
      { runtime: brokenRuntime, fallback: '<my-el>Fallback</my-el>' },
    );
    expect(fallbackResult).toEqual({
      html: '<my-el>Fallback</my-el>',
      tier: 'T0',
      fallbackReason: 'simulated SSR failure',
    });

    await expect(renderLitSsr({}, { runtime: brokenRuntime })).rejects.toThrow(
      /simulated SSR failure/,
    );
  });

  test('renderLitTrustedHtml wraps rendered DSD as TrustedHtml', async () => {
    const stubRuntime: LitSsrRuntime = {
      render() {
        return ['<!--lit-part abc--><x-demo defer-hydration></x-demo><!--/lit-part-->'];
      },
      collectResult(chunks) {
        return Promise.resolve([...chunks].join(''));
      },
    };
    const trusted = await renderLitTrustedHtml({}, { runtime: stubRuntime });
    expect(trusted.html).toBe('<x-demo defer-hydration></x-demo>');
  });

  test('renderElementSync and renderElementTrustedHtmlSync work synchronously after preload', () => {
    const adapter = createLitSsrAdapter({ requireDsd: true });
    const result = adapter.renderElementSync('oe-lit-t2-probe', { label: 'Sync' }, 'Now');
    expect(result.tier).toBe('T2');
    expect(result.html).toContain('shadowrootmode="open"');
    expect(result.html).toContain('Sync');
    const trusted = adapter.renderElementTrustedHtmlSync('oe-lit-t2-probe', { label: 'Sync2' });
    expect(trusted.html).toContain('Sync2');

    let capturedCss = '';
    const externalized = adapter.renderElementSync('oe-lit-t2-probe', { label: 'Linked' }, '', {
      externalStyleHref(css) {
        capturedCss = css;
        return '/probe-dsd.css';
      },
    });
    expect(capturedCss).toBe(':host{display:block;padding:8px}');
    expect(externalized.html).toContain('<link rel="stylesheet" href="/probe-dsd.css">');
    expect(externalized.html).not.toContain('<style>');
  });

  test('hydrateLitElements, hydrateLitTags, and whenLitDefined release defer-hydration across roots', async () => {
    const removed: string[] = [];
    const makeEl = (id: string, matchesSelector: string, shadowRoot: ParentNode | null = null) => ({
      shadowRoot,
      matches(selector: string) {
        return selector.split(',').includes(matchesSelector);
      },
      removeAttribute(attr: string) {
        if (attr === 'defer-hydration') removed.push(id);
      },
    });
    const innerTarget = makeEl('inner', 'wa-badge[defer-hydration]');
    const outerTarget = makeEl('outer', 'wa-badge[defer-hydration]');
    const buttonTarget = makeEl('btn', 'wa-button[defer-hydration]');
    const hostWithShadow = makeEl('host', 'x-host[defer-hydration]', {
      querySelectorAll(selector: string) {
        return selector.includes('wa-badge[defer-hydration]') ? [innerTarget] : [];
      },
    } as unknown as ParentNode);
    const fakeRoot = {
      querySelectorAll(selector: string) {
        if (selector === 'wa-badge[defer-hydration]') return [outerTarget];
        if (selector === 'wa-badge[defer-hydration],wa-button[defer-hydration]') {
          return [outerTarget, buttonTarget];
        }
        if (selector === '*') return [hostWithShadow];
        return [];
      },
    } as unknown as ParentNode;

    expect(hydrateLitElements('wa-badge', fakeRoot)).toBe(2);
    expect(removed).toEqual(['outer', 'inner']);

    removed.length = 0;
    expect(hydrateLitTags(['wa-badge', 'wa-button'], fakeRoot)).toBe(3);
    expect(removed).toEqual(['outer', 'btn', 'inner']);
    expect(hydrateLitTags([], fakeRoot)).toBe(0);

    // Matches root itself when host element is passed directly.
    removed.length = 0;
    const selfRoot = {
      ...makeEl('self', 'wa-badge[defer-hydration]'),
      querySelectorAll: () => [],
    } as unknown as ParentNode;
    expect(hydrateLitElements('wa-badge', selfRoot)).toBe(1);
    expect(removed).toEqual(['self']);

    // whenLitDefined resolves against already-registered tag.
    removed.length = 0;
    expect(await whenLitDefined('oe-lit-t2-probe', selfRoot)).toBe(0);
    const definedCount = await whenLitDefined('oe-lit-t2-probe', {
      ...makeEl('probe-self', 'oe-lit-t2-probe[defer-hydration]'),
      querySelectorAll: () => [],
    } as unknown as ParentNode);
    expect(definedCount).toBe(1);
    expect(removed).toEqual(['probe-self']);
  });
});
