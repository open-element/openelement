import { describe, expect, test } from 'vitest';
import { StyleSheet } from '@openelement/element';
import {
  createLitSsrAdapter,
  renderLitSsr,
  renderLitTrustedHtml,
  type LitSsrRuntime,
} from '../src/lit.ts';
import { hydrateLitElements, hydrateLitTags } from '../src/lit-hydrate.ts';

describe('@openelement/router/lit — T2 DSD SSR adapter', () => {
  test('ShimStyleSheet exposes cssText for Lit SSR interoperability', () => {
    const sheet = new StyleSheet();
    sheet.replaceSync(':host { display: inline-flex; color: red; }');
    expect((sheet as unknown as { cssText?: string }).cssText).toContain('display: inline-flex');
    expect(sheet.cssRules.length).toBeGreaterThan(0);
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

  test('renderElement escapes attributes, handles boolean attrs, and rejects invalid tags', async () => {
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
      /invalid attribute name/i,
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

  test('hydrateLitElements releases defer-hydration across light and open shadow roots', () => {
    const removed: string[] = [];
    const makeEl = (id: string, shadowRoot: ParentNode | null = null) => ({
      shadowRoot,
      removeAttribute(attr: string) {
        if (attr === 'defer-hydration') removed.push(id);
      },
    });
    const innerTarget = makeEl('inner');
    const outerTarget = makeEl('outer');
    const hostWithShadow = makeEl('host', {
      querySelectorAll(selector: string) {
        return selector === 'wa-badge[defer-hydration]' ? [innerTarget] : [];
      },
    } as unknown as ParentNode);
    const fakeRoot = {
      querySelectorAll(selector: string) {
        if (selector === 'wa-badge[defer-hydration]') return [outerTarget];
        if (selector === '*') return [hostWithShadow];
        return [];
      },
    } as unknown as ParentNode;

    expect(hydrateLitElements('wa-badge', fakeRoot)).toBe(2);
    expect(removed).toEqual(['outer', 'inner']);
    expect(hydrateLitTags(['wa-badge'], fakeRoot)).toBe(2);
  });
});
