import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Page } from 'playwright';
import { build } from 'vite';
import { expect, test } from 'vitest';
import { element } from '../src/vite.ts';

/** Parse the SSR fragment with the browser HTML parser and drop marked static style nodes. */
function withoutMarkedStaticStyles(page: Page, html: string): Promise<string> {
  return page.evaluate((source) => {
    const parsed = new DOMParser().parseFromString(source, 'text/html');
    const removeMarkedStyles = (root: ParentNode): void => {
      for (const style of root.querySelectorAll('style[data-oe-static-styles]')) {
        style.remove();
      }
      for (const template of root.querySelectorAll('template')) {
        removeMarkedStyles(template.content);
      }
    };
    removeMarkedStyles(parsed);
    return parsed.body.innerHTML;
  }, html);
}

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
      widget('adv-styles-shadow', "root: 'shadow'", 'ShadowWidget'),
    );
    await writeFile(
      join(root, 'closed.tsx'),
      widget('adv-styles-closed', "root: 'closed'", 'ClosedWidget'),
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
    const cssText = cssAssets
      .map((entry) => (entry.type === 'asset' ? String(entry.source) : ''))
      .join('\n');
    // The light root keeps the authored native CSS import for Vite's CSS
    // pipeline; shadow/closed roots carry inlined StyleSheet objects in JS.
    expect(cssAssets).toEqual([]);
    expect(cssText).toBe('');
    expect(code).toContain('document.createElement("style")');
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
        adopted: 0,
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
export default defineElement(Widget, { tag: 'ssr-style-widget', root: 'shadow' });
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
    expect(code).toContain('inlineStyles: [');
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
export const WidgetElement = defineElement(Widget, { tag: 'adv-styles-mixed', root: 'shadow' });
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
    expect(code).toContain('document.createElement("style")');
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

test('standalone shadow and closed DSD SSR deliver marked styles and hydrate without duplicate adoption', async () => {
  const parent = join(process.cwd(), 'www', '.openElement');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'beta3-defined-dsd-hydrate-'));
  const browser = await chromium.launch();
  try {
    await writeFile(
      join(root, 'counter.css'),
      'button { color: rgb(31, 32, 33); background-color: rgb(41, 42, 43); }\n',
    );
    const fixture = (name: string, tag: string, rootOptions: string) => `
import './counter.css';
import { defineElement, signal } from '@openelement/element';
function ${name}() {
  const count = signal(0);
  return <button type="button" onClick={() => { count.value += 1; }}>${name} {count.value}</button>;
}
export default defineElement(${name}, { tag: '${tag}', ${rootOptions} });
`;
    await writeFile(
      join(root, 'open.tsx'),
      fixture('OpenCounter', 'adv-dsd-open', "root: 'shadow'"),
    );
    await writeFile(
      join(root, 'closed.tsx'),
      fixture('ClosedCounter', 'adv-dsd-closed', "root: 'closed'"),
    );
    await writeFile(
      join(root, 'ssr-entry.ts'),
      [
        "export { default as OpenElement, OpenCounter__ssrHost } from './open.tsx';",
        "export { default as ClosedElement, ClosedCounter__ssrHost } from './closed.tsx';",
        '',
      ].join('\n'),
    );
    await writeFile(
      join(root, 'client-entry.ts'),
      [
        "import OpenElement from './open.tsx';",
        "import ClosedElement from './closed.tsx';",
        'window.__dsdElements = { OpenElement, ClosedElement };',
        '',
      ].join('\n'),
    );
    await build({
      configFile: false,
      root,
      logLevel: 'silent',
      plugins: [element()],
      ssr: { noExternal: true },
      build: {
        write: true,
        minify: false,
        outDir: join(root, 'ssr-out'),
        emptyOutDir: true,
        ssr: join(root, 'ssr-entry.ts'),
        rollupOptions: {
          input: join(root, 'ssr-entry.ts'),
          output: { format: 'esm', entryFileNames: 'ssr-entry.mjs' },
        },
      },
    });
    const ssr = (await import(pathToFileURL(join(root, 'ssr-out', 'ssr-entry.mjs')).href)) as {
      OpenCounter__ssrHost(props?: unknown): string;
      ClosedCounter__ssrHost(props?: unknown): string;
    };
    const openHtml = ssr.OpenCounter__ssrHost(undefined);
    const closedHtml = ssr.ClosedCounter__ssrHost(undefined);
    expect(openHtml).toContain('<template shadowrootmode="open">');
    expect(openHtml).toContain('<style data-oe-static-styles>');
    expect(closedHtml).toContain('<template shadowrootmode="closed">');
    expect(closedHtml).toContain('<style data-oe-static-styles>');
    expect(openHtml).not.toContain('</style><style');

    const output = await build({
      configFile: false,
      root,
      logLevel: 'silent',
      plugins: [element()],
      build: {
        write: false,
        minify: false,
        rollupOptions: {
          input: join(root, 'client-entry.ts'),
          output: { format: 'iife' },
        },
      },
    });
    const built = Array.isArray(output) ? output[0] : output;
    const entries = built && 'output' in built ? built.output : [];
    const code = entries
      .filter((entry) => entry.type === 'chunk')
      .map((entry) => entry.code)
      .join('\n');

    const openPage = await browser.newPage();
    try {
      await openPage.setContent('<!doctype html><html><head></head><body></body></html>');
      const beforeJs = await openPage.evaluate((html) => {
        const frame = document.createElement('div');
        frame.setHTMLUnsafe(html);
        document.body.append(frame);
        const host = frame.firstElementChild as HTMLElement;
        const button = host.shadowRoot?.querySelector('button') ?? null;
        return {
          defined: customElements.get('adv-dsd-open') !== undefined,
          style: button === null ? null : getComputedStyle(button).color,
          backgroundColor: button === null ? null : getComputedStyle(button).backgroundColor,
          markedStyles: host.shadowRoot?.querySelectorAll('style[data-oe-static-styles]').length,
        };
      }, openHtml);
      expect(beforeJs).toEqual({
        defined: false,
        style: 'rgb(31, 32, 33)',
        backgroundColor: 'rgb(41, 42, 43)',
        markedStyles: 1,
      });
      await openPage.addScriptTag({ content: code });
      const hydrated = await openPage.evaluate(async () => {
        const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
        await tick();
        const host = document.querySelector('adv-dsd-open') as HTMLElement;
        const button = host.shadowRoot?.querySelector('button') as HTMLButtonElement;
        const before = button.textContent;
        button.click();
        await tick();
        return {
          before,
          after: button.textContent,
          adopted: host.shadowRoot?.adoptedStyleSheets.length ?? -1,
          markedStyles: host.shadowRoot?.querySelectorAll('style[data-oe-static-styles]').length,
          style: getComputedStyle(button).color,
        };
      });
      expect(hydrated).toEqual({
        before: 'OpenCounter 0',
        after: 'OpenCounter 1',
        adopted: 0,
        markedStyles: 1,
        style: 'rgb(31, 32, 33)',
      });
    } finally {
      await openPage.close();
    }

    const fallbackPage = await browser.newPage();
    try {
      await fallbackPage.setContent('<!doctype html><html><head></head><body></body></html>');
      const fallbackHtml = await withoutMarkedStaticStyles(fallbackPage, openHtml);
      await fallbackPage.evaluate((html) => {
        const frame = document.createElement('div');
        frame.setHTMLUnsafe(html);
        document.body.append(frame);
      }, fallbackHtml);
      await fallbackPage.addScriptTag({ content: code });
      const fallback = await fallbackPage.evaluate(async () => {
        const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
        await tick();
        const host = document.querySelector('adv-dsd-open') as HTMLElement;
        const button = host.shadowRoot?.querySelector('button') as HTMLButtonElement;
        return {
          text: button.textContent,
          adopted: host.shadowRoot?.adoptedStyleSheets.length ?? -1,
          markedStyles: host.shadowRoot?.querySelectorAll('style[data-oe-static-styles]').length,
          style: getComputedStyle(button).color,
        };
      });
      expect(fallback).toEqual({
        text: 'OpenCounter 0',
        adopted: 1,
        markedStyles: 0,
        style: 'rgb(31, 32, 33)',
      });
    } finally {
      await fallbackPage.close();
    }

    const closedPage = await browser.newPage();
    try {
      await closedPage.setContent('<!doctype html><html><head></head><body></body></html>');
      await closedPage.evaluate((html) => {
        const frame = document.createElement('div');
        frame.setHTMLUnsafe(html);
        document.body.append(frame);
        const desc = Object.getOwnPropertyDescriptor(ElementInternals.prototype, 'shadowRoot')!;
        let captured: ShadowRoot | null = null;
        Object.defineProperty(ElementInternals.prototype, 'shadowRoot', {
          configurable: true,
          get(this: ElementInternals) {
            const root = desc.get!.call(this) as ShadowRoot | null;
            if (root !== null && captured === null) captured = root;
            return root;
          },
        });
        (window as unknown as { __closedRoot: () => ShadowRoot | null }).__closedRoot = () =>
          captured;
      }, closedHtml);
      await closedPage.addScriptTag({ content: code });
      const closedResult = await closedPage.evaluate(async () => {
        const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
        await tick();
        const host = document.querySelector('adv-dsd-closed') as HTMLElement;
        const root = (
          window as unknown as { __closedRoot: () => ShadowRoot | null }
        ).__closedRoot();
        const button = root?.querySelector('button') as HTMLButtonElement;
        const before = button.textContent;
        button.click();
        await tick();
        return {
          hostShadowNull: host.shadowRoot === null,
          before,
          after: button.textContent,
          adopted: root?.adoptedStyleSheets.length ?? -1,
          style: getComputedStyle(button).color,
        };
      });
      expect(closedResult).toEqual({
        hostShadowNull: true,
        before: 'ClosedCounter 0',
        after: 'ClosedCounter 1',
        adopted: 0,
        style: 'rgb(31, 32, 33)',
      });
    } finally {
      await closedPage.close();
    }

    const closedFallbackPage = await browser.newPage();
    try {
      await closedFallbackPage.setContent('<!doctype html><html><head></head><body></body></html>');
      const closedFallbackHtml = await withoutMarkedStaticStyles(closedFallbackPage, closedHtml);
      await closedFallbackPage.evaluate((html) => {
        const frame = document.createElement('div');
        frame.setHTMLUnsafe(html);
        document.body.append(frame);
        const desc = Object.getOwnPropertyDescriptor(ElementInternals.prototype, 'shadowRoot')!;
        let captured: ShadowRoot | null = null;
        Object.defineProperty(ElementInternals.prototype, 'shadowRoot', {
          configurable: true,
          get(this: ElementInternals) {
            const root = desc.get!.call(this) as ShadowRoot | null;
            if (root !== null && captured === null) captured = root;
            return root;
          },
        });
        (window as unknown as { __closedRoot: () => ShadowRoot | null }).__closedRoot = () =>
          captured;
      }, closedFallbackHtml);
      await closedFallbackPage.addScriptTag({ content: code });
      const result = await closedFallbackPage.evaluate(async () => {
        const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
        await tick();
        const root = (
          window as unknown as { __closedRoot: () => ShadowRoot | null }
        ).__closedRoot();
        const button = root?.querySelector('button') as HTMLButtonElement;
        return {
          before: button.textContent,
          adopted: root?.adoptedStyleSheets.length ?? -1,
          style: getComputedStyle(button).color,
        };
      });
      expect(result).toEqual({
        before: 'ClosedCounter 0',
        adopted: 1,
        style: 'rgb(31, 32, 33)',
      });
    } finally {
      await closedFallbackPage.close();
    }
  } finally {
    await browser.close();
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);
