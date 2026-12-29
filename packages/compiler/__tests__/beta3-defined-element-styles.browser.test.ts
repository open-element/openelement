import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { build } from 'vite';
import { expect, test } from 'vitest';
import { element } from '../src/vite.ts';

const widget = (tag: string, rootOptions: string, component: string, named?: string) => `
import './a.css';
import './b.css?v=1#frag';
import './setup.js';
import { defineElement, signal } from '@openelement/element';
function ${component}() {
  const count = signal(0);
  return <button type="button" onClick={() => { count.value += 1; }}>${component} {count.value}</button>;
}
${
  named === undefined
    ? `export default defineElement(${component}, { tag: '${tag}', ${rootOptions} });`
    : `export const ${named} = defineElement(${component}, { tag: '${tag}', ${rootOptions} });`
}
`;

test('standalone defineElement CSS imports deliver to light, shadow and closed roots with scripts preserved', async () => {
  const parent = join(process.cwd(), 'www', '.openElement');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'beta3-defined-styles-'));
  const browser = await chromium.launch();
  try {
    await writeFile(
      join(root, 'a.css'),
      'button { color: rgb(1, 2, 3); background-color: rgb(4, 5, 6); }\n',
    );
    await writeFile(
      join(root, 'b.css'),
      'button { color: rgb(13, 14, 15); border-top: 2px solid rgb(7, 8, 9); }\n',
    );
    await writeFile(
      join(root, 'setup.js'),
      [
        'window.__oeStyleSideEffects = (window.__oeStyleSideEffects ?? 0) + 1;',
        'window.__oeStyleSideEffectReady = true;',
        '',
      ].join('\n'),
    );
    await writeFile(
      join(root, 'light.tsx'),
      widget('adv-styles-light', '', 'LightWidget', 'LightElement'),
    );
    await writeFile(
      join(root, 'shadow.tsx'),
      widget('adv-styles-shadow', 'shadow: true', 'ShadowWidget'),
    );
    await writeFile(
      join(root, 'closed.tsx'),
      widget('adv-styles-closed', "shadow: { mode: 'closed' }", 'ClosedWidget'),
    );
    await writeFile(
      join(root, 'entry.ts'),
      [
        "import { LightElement } from './light.tsx';",
        "import ShadowWidget from './shadow.tsx';",
        "import ClosedWidget from './closed.tsx';",
        'window.__styleWidgets = { LightElement, ShadowWidget, ClosedWidget };',
        '',
      ].join('\n'),
    );
    const output = await build({
      configFile: false,
      root,
      logLevel: 'silent',
      plugins: [element()],
      build: {
        write: false,
        minify: false,
        rollupOptions: { input: join(root, 'entry.ts'), output: { format: 'iife' } },
      },
    });
    const built = Array.isArray(output) ? output[0] : output;
    const entries = built && 'output' in built ? built.output : [];
    const code = entries
      .filter((entry) => entry.type === 'chunk')
      .map((entry) => entry.code)
      .join('\n');
    const cssAssets = entries.filter(
      (entry) => entry.type === 'asset' && entry.fileName.endsWith('.css'),
    );
    expect(cssAssets).toEqual([]);
    expect(code).toContain('rgb(1, 2, 3)');
    expect(code).toContain('rgb(13, 14, 15)');
    expect(code).toContain('StyleSheet');

    const page = await browser.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    try {
      await page.setContent('<!doctype html><html><head></head><body></body></html>');
      await page.addScriptTag({ content: code });
      const result = await page.evaluate(async () => {
        const originalAttachShadow = Element.prototype.attachShadow;
        const closedRoots: ShadowRoot[] = [];
        Element.prototype.attachShadow = function (this: Element, init: ShadowRootInit) {
          const shadow = originalAttachShadow.call(this, init);
          if (init.mode === 'closed') closedRoots.push(shadow);
          return shadow;
        };
        const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
        const light = document.createElement('adv-styles-light');
        const shadow = document.createElement('adv-styles-shadow');
        const closed = document.createElement('adv-styles-closed');
        document.body.append(light, shadow, closed);
        await tick();
        const closedRoot = closedRoots.find((candidate) => candidate.host === closed) ?? null;
        const styleOf = (scope: ParentNode) => {
          const button = scope.querySelector('button');
          if (button === null) return null;
          const style = getComputedStyle(button);
          return {
            color: style.color,
            backgroundColor: style.backgroundColor,
            borderTopColor: style.borderTopColor,
            text: button.textContent,
          };
        };
        return {
          sideEffects: {
            runs:
              (window as unknown as { __oeStyleSideEffects?: number }).__oeStyleSideEffects ?? 0,
            ready:
              (window as unknown as { __oeStyleSideEffectReady?: boolean })
                .__oeStyleSideEffectReady === true,
          },
          registered: [
            customElements.get('adv-styles-light') !== undefined,
            customElements.get('adv-styles-shadow') !== undefined,
            customElements.get('adv-styles-closed') !== undefined,
          ],
          light: {
            shadowRoot: light.shadowRoot,
            adopted: document.adoptedStyleSheets.length,
            style: styleOf(light),
          },
          shadow: {
            hasRoot: shadow.shadowRoot !== null,
            adopted: shadow.shadowRoot?.adoptedStyleSheets.length ?? 0,
            style: shadow.shadowRoot ? styleOf(shadow.shadowRoot) : null,
          },
          closed: {
            hostShadowRoot: closed.shadowRoot,
            captured: closedRoot !== null,
            adopted: closedRoot?.adoptedStyleSheets.length ?? 0,
            style: closedRoot ? styleOf(closedRoot) : null,
          },
        };
      });
      expect(pageErrors).toEqual([]);
      expect(result.sideEffects).toEqual({ runs: 1, ready: true });
      expect(result.registered).toEqual([true, true, true]);
      const expectedStyle = {
        color: 'rgb(13, 14, 15)',
        backgroundColor: 'rgb(4, 5, 6)',
        borderTopColor: 'rgb(7, 8, 9)',
      };
      expect(result.light).toMatchObject({
        shadowRoot: null,
        adopted: 2,
        style: expectedStyle,
      });
      expect(result.light.style?.text).toBe('LightWidget 0');
      expect(result.shadow).toMatchObject({
        hasRoot: true,
        adopted: 2,
        style: expectedStyle,
      });
      expect(result.shadow.style?.text).toBe('ShadowWidget 0');
      expect(result.closed).toMatchObject({
        hostShadowRoot: null,
        captured: true,
        adopted: 2,
        style: expectedStyle,
      });
      expect(result.closed.style?.text).toBe('ClosedWidget 0');
    } finally {
      await page.close();
    }
  } finally {
    await browser.close();
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);

test('standalone CSS import survives a Vite SSR build as inlined processed CSS', async () => {
  const parent = join(process.cwd(), 'www', '.openElement');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'beta3-defined-styles-ssr-'));
  try {
    await writeFile(
      join(root, 'counter.css'),
      'button { --oe-css-probe: probe-123; color: rgb(1, 2, 3); }\n',
    );
    await writeFile(
      join(root, 'widget.tsx'),
      `
import './counter.css';
import { defineElement, signal } from '@openelement/element';
function Widget() {
  const count = signal(0);
  return <button type="button" onClick={() => { count.value += 1; }}>Count {count.value}</button>;
}
export default defineElement(Widget, { tag: 'ssr-style-widget', shadow: true });
`,
    );
    await writeFile(
      join(root, 'entry.ts'),
      "export { default as WidgetElement, Widget__ssrHost } from './widget.tsx';\n",
    );
    const output = await build({
      configFile: false,
      root,
      logLevel: 'silent',
      plugins: [element()],
      build: {
        write: false,
        minify: false,
        ssr: join(root, 'entry.ts'),
        rollupOptions: { input: join(root, 'entry.ts') },
      },
    });
    const built = Array.isArray(output) ? output[0] : output;
    const entries = built && 'output' in built ? built.output : [];
    const code = entries
      .filter((entry) => entry.type === 'chunk')
      .map((entry) => entry.code)
      .join('\n');
    expect(entries.filter((entry) => entry.type === 'asset')).toEqual([]);
    expect(code).toContain('probe-123');
    expect(code).toContain('replaceSync');
    expect(code).toContain('Widget__ssrHost');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);

test('mixed defineElement module keeps its page default and non-CSS side effect while adopting CSS', async () => {
  const parent = join(process.cwd(), 'www', '.openElement');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'beta3-defined-styles-mixed-'));
  const browser = await chromium.launch();
  try {
    await writeFile(
      join(root, 'widget.css'),
      'button { color: rgb(21, 22, 23); --oe-mixed-probe: probe-mixed; }\n',
    );
    await writeFile(
      join(root, 'setup.js'),
      'window.__oeMixedSideEffects = (window.__oeMixedSideEffects ?? 0) + 1;\n',
    );
    await writeFile(
      join(root, 'mixed.tsx'),
      `
import './widget.css';
import './setup.js';
import { defineElement, signal } from '@openelement/element';
export const PAGE_TITLE = 'mixed-style';
function Widget() {
  const count = signal(0);
  return <button type="button" onClick={() => { count.value += 1; }}>Mixed {count.value}</button>;
}
export const WidgetElement = defineElement(Widget, { tag: 'adv-styles-mixed', shadow: true });
export default function Page() { return <main>Hello page</main>; }
`,
    );
    await writeFile(
      join(root, 'entry.ts'),
      `import Page, { WidgetElement, PAGE_TITLE } from './mixed.tsx';
window.__mixedStyles = { Page, WidgetElement, PAGE_TITLE };`,
    );
    const output = await build({
      configFile: false,
      root,
      logLevel: 'silent',
      plugins: [element()],
      build: {
        write: false,
        minify: false,
        rollupOptions: { input: join(root, 'entry.ts'), output: { format: 'iife' } },
      },
    });
    const built = Array.isArray(output) ? output[0] : output;
    const entries = built && 'output' in built ? built.output : [];
    const code = entries
      .filter((entry) => entry.type === 'chunk')
      .map((entry) => entry.code)
      .join('\n');
    expect(
      entries.filter((entry) => entry.type === 'asset' && entry.fileName.endsWith('.css')),
    ).toEqual([]);
    expect(code).toContain('rgb(21, 22, 23)');
    expect(code).toContain('__oeMixedSideEffects');

    const page = await browser.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    try {
      await page.setContent(
        '<!doctype html><html><body><adv-styles-mixed></adv-styles-mixed></body></html>',
      );
      await page.addScriptTag({ content: code });
      const result = await page.evaluate(async () => {
        const mod = (
          window as unknown as {
            __mixedStyles: {
              Page: () => string;
              WidgetElement: CustomElementConstructor;
              PAGE_TITLE: string;
            };
          }
        ).__mixedStyles;
        await new Promise((resolve) => setTimeout(resolve, 0));
        const host = document.querySelector('adv-styles-mixed') as HTMLElement;
        const button = host.shadowRoot?.querySelector('button');
        return {
          pageHtml: mod.Page(),
          pageTitle: mod.PAGE_TITLE,
          registered: customElements.get('adv-styles-mixed') === mod.WidgetElement,
          adopted: host.shadowRoot?.adoptedStyleSheets.length ?? 0,
          color: button ? getComputedStyle(button).color : null,
          text: button?.textContent ?? null,
          sideEffects:
            (window as unknown as { __oeMixedSideEffects?: number }).__oeMixedSideEffects ?? 0,
        };
      });
      expect(pageErrors).toEqual([]);
      expect(result).toEqual({
        pageHtml: '<main>Hello page</main>',
        pageTitle: 'mixed-style',
        registered: true,
        adopted: 1,
        color: 'rgb(21, 22, 23)',
        text: 'Mixed 0',
        sideEffects: 1,
      });
    } finally {
      await page.close();
    }
  } finally {
    await browser.close();
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);
