import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { build } from 'vite';
import { expect, test } from 'vitest';
import { element } from '../src/vite.ts';
import { CompiledElementError } from '../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import {
  DEFINED_ELEMENT_DIAGNOSTIC,
  normalizeDefinedElement,
} from '../src/internal/compiler/defined-element.ts';

test('declarations retain explicit root and property options', () => {
  const result = normalizeDefinedElement(
    "import { defineElement as declare } from '@openelement/element'; " +
      'function Widget(props: { label: string }) { return <p>{props.label}</p> } ' +
      "export const WidgetElement = declare(Widget, {tag:'test-widget', shadow:{mode:'closed'}, props:{label:{reflect:true}}});",
    'widget.tsx',
  );
  expect(result).toMatchObject({ tag: 'test-widget', root: 'closed', named: 'WidgetElement' });
  expect(result?.source).toContain('"label":{"default":"","reflect":true}');
});

test('standalone defineElement compiles, registers and updates in a browser', async () => {
  const parent = join(process.cwd(), 'www', '.openElement');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'beta3-element-'));
  const browser = await chromium.launch();
  try {
    await writeFile(
      join(root, 'counter.tsx'),
      `
import { defineElement, signal } from '@openelement/element';
function Counter(props: { label: string }) {
  const count = signal(0);
  return <button onClick={() => count.value++}>{props.label}: {count.value}</button>;
}
export const CounterElement = defineElement(Counter, {
  tag: 'beta3-counter', props: { label: { reflect: true } }
});
`,
    );
    await writeFile(
      join(root, 'entry.ts'),
      "import { CounterElement } from './counter.tsx'; window.CounterElement = CounterElement;",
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
    const code = (Array.isArray(output) ? output : [output])
      .flatMap((item) => item.output)
      .filter((item) => item.type === 'chunk')
      .map((item) => item.code)
      .join('\n');
    const page = await browser.newPage();
    await page.setContent('<beta3-counter label="Count"></beta3-counter>');
    await page.addScriptTag({ content: code });
    const button = page.locator('beta3-counter button');
    await expect.poll(() => button.textContent()).toBe('Count: 0');
    await button.click();
    await expect.poll(() => button.textContent()).toBe('Count: 1');
    await page.locator('beta3-counter').evaluate((el) => el.setAttribute('label', 'Total'));
    await expect.poll(() => button.textContent()).toBe('Total: 1');
  } finally {
    await browser.close();
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);

test('normalizer protects an existing default export and preserves unrelated exports', () => {
  const mixed = normalizeDefinedElement(
    `
import { defineElement, signal } from '@openelement/element';
export const PAGE_TITLE = 'hello';
export function formatCount(n: number) { return '#' + n; }
function Widget() {
  const count = signal(0);
  return <button onClick={() => count.value++}>{count.value}</button>;
}
export const WidgetElement = defineElement(Widget, { tag: 'mixed-widget' });
export default function Page() { return <main>Hello page</main>; }
`,
    'app/routes/mixed.tsx',
  );
  expect(mixed?.merge).toMatchObject({
    mode: 'server',
    hadExistingDefault: true,
    defaultWasDefineElement: false,
    declaredName: 'WidgetElement',
  });
  expect(mixed?.merge?.baseSource).toContain('export default function Page');
  expect(mixed?.merge?.baseSource).toContain('export const WidgetElement = __oe_defined_element;');
  expect(mixed?.merge?.baseSource).not.toContain('function Widget()');
  expect(mixed?.source.match(/export default/g)).toHaveLength(1);
  expect(mixed?.source).toContain('export default Widget;');

  const helpers = normalizeDefinedElement(
    `
import { defineElement, signal } from '@openelement/element';
export const WIDGET_TAG = 'helper-widget';
export function formatCount(n: number) { return '#' + n; }
function Widget() {
  const count = signal(0);
  return <button onClick={() => count.value++}>{count.value}</button>;
}
export default defineElement(Widget, { tag: 'helper-widget' });
`,
    'app/components/widget.tsx',
  );
  expect(helpers?.merge).toMatchObject({
    mode: 'preserve',
    hadExistingDefault: false,
    defaultWasDefineElement: true,
  });
  expect(helpers?.merge?.baseSource).toContain("export const WIDGET_TAG = 'helper-widget'");
  expect(helpers?.merge?.baseSource).toContain('export function formatCount');
});

test('defineElement option errors carry a coded, located OpenElementError', () => {
  let thrown: unknown;
  try {
    normalizeDefinedElement(
      `
import { defineElement } from '@openelement/element';
const WIDGET_TAG = 'bad-widget';
function Widget() { return <p>hi</p>; }
export default defineElement(Widget, { tag: WIDGET_TAG });
`,
      'app/components/bad.tsx',
    );
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(CompiledElementError);
  const error = thrown as CompiledElementError;
  expect(error.code).toBe('OE_COMPILER_DIAGNOSTICS');
  expect(error.diagnostics[0]).toMatchObject({
    code: DEFINED_ELEMENT_DIAGNOSTIC.OPTIONS_INVALID,
    file: 'app/components/bad.tsx',
  });
  expect(error.diagnostics[0]!.line).toBeGreaterThan(0);
  expect(error.diagnostics[0]!.character).toBeGreaterThan(0);
  expect(error.message).toContain('defineElement options must be static literals');
});

test('docs-style defineElement shadow root uses the direct lane and recovers claim mismatches in Chromium', async () => {
  const parent = join(process.cwd(), 'www', '.openElement');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'beta3-defined-direct-'));
  const browser = await chromium.launch();
  try {
    await writeFile(
      join(root, 'counter.tsx'),
      `
import { defineElement, signal } from '@openelement/element';
function Counter() {
  const count = signal(0);
  return <section><input name="draft" value="server" /><button type="button" onClick={() => count.value++}>Save{count.value}</button><output>{count.value}</output></section>;
}
export default defineElement(Counter, { tag: 'beta3-direct-counter', shadow: true });
`,
    );
    await writeFile(
      join(root, 'entry.ts'),
      `import CounterElement, { Counter__ssrHost } from './counter.tsx';
import { setErrorTelemetryHook } from '@openelement/element';
window.__direct = { CounterElement, ssrHost: Counter__ssrHost, setErrorTelemetryHook };`,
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
    const code = (Array.isArray(output) ? output : [output])
      .flatMap((item) => item.output)
      .filter((item) => item.type === 'chunk')
      .map((item) => item.code)
      .join('\n');
    expect(code).toContain('createDirectShadowElementClassWithProjection');
    for (const scenario of ['local', 'remount'] as const) {
      const page = await browser.newPage();
      const pageErrors: string[] = [];
      page.on('pageerror', (error) => pageErrors.push(error.message));
      try {
        await page.setContent('<!doctype html><html><body></body></html>');
        await page.addScriptTag({ content: code });
        const result = await page.evaluate(
          async ({ scenario }) => {
            const mod = (
              window as unknown as {
                __direct: {
                  CounterElement: CustomElementConstructor;
                  ssrHost(props?: unknown): string;
                  setErrorTelemetryHook(hook: (event: Record<string, unknown>) => void): () => void;
                };
              }
            ).__direct;
            const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
            const events: Array<Record<string, unknown>> = [];
            const unhook = mod.setErrorTelemetryHook((event) => {
              events.push({
                code: event.code,
                phase: event.phase,
                recoverable: event.recoverable,
                message: event.message,
              });
            });
            const frame = document.createElement('div');
            frame.setHTMLUnsafe(mod.ssrHost(undefined));
            const host = frame.firstElementChild as HTMLElement;
            const shadow = host.shadowRoot!;
            const input = shadow.querySelector('input')!;
            input.value = 'draft-kept';
            input.focus();
            input.setSelectionRange(1, 4);
            if (scenario === 'local') {
              shadow.querySelector('button')!.after(document.createElement('span'));
            } else {
              shadow.querySelector('output')!.replaceWith(document.createElement('div'));
            }
            document.body.append(frame);
            await tick();
            const button = shadow.querySelector('button')!;
            button.click();
            await tick();
            unhook();
            return {
              buttonText: button.textContent,
              outputText: shadow.querySelector('output')?.textContent,
              inputValue: shadow.querySelector('input')?.value,
              events,
            };
          },
          { scenario },
        );
        expect(result).toMatchObject({
          buttonText: 'Save1',
          outputText: '1',
          inputValue: 'draft-kept',
        });
        expect(result.events).toHaveLength(1);
        expect(result.events[0]).toMatchObject({
          code: 'OE_RUNTIME_CLAIM_RECOVERED',
          phase: 'claim',
          recoverable: true,
        });
        expect(String(result.events[0]!.message)).toContain(
          scenario === 'local' ? 'local subtree repair' : 'host remount',
        );
        expect(pageErrors).toEqual([]);
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);

test('page module with a named defineElement keeps its page default and helper exports', async () => {
  const parent = join(process.cwd(), 'www', '.openElement');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'beta3-defined-mixed-'));
  const browser = await chromium.launch();
  try {
    await writeFile(
      join(root, 'mixed.tsx'),
      `
import { defineElement, signal } from '@openelement/element';
export const PAGE_TITLE = 'hello';
export function formatCount(n: number) { return '#' + n; }
function Widget() {
  const count = signal(0);
  return <button onClick={() => count.value++}>{count.value}</button>;
}
export const WidgetElement = defineElement(Widget, { tag: 'mixed-page-widget' });
export default function Page() { return <main>Hello page</main>; }
`,
    );
    await writeFile(
      join(root, 'entry.ts'),
      `import Page, { WidgetElement, PAGE_TITLE, formatCount } from './mixed.tsx';
window.__mixed = { Page, WidgetElement, PAGE_TITLE, formatCount };`,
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
    const code = (Array.isArray(output) ? output : [output])
      .flatMap((item) => item.output)
      .filter((item) => item.type === 'chunk')
      .map((item) => item.code)
      .join('\n');
    const page = await browser.newPage();
    try {
      await page.setContent(
        '<!doctype html><html><body><mixed-page-widget></mixed-page-widget></body></html>',
      );
      await page.addScriptTag({ content: code });
      const result = await page.evaluate(() => {
        const mod = (
          window as unknown as {
            __mixed: {
              Page: () => string;
              WidgetElement: CustomElementConstructor;
              PAGE_TITLE: string;
              formatCount: (n: number) => string;
            };
          }
        ).__mixed;
        const widget = document.querySelector('mixed-page-widget') as HTMLElement;
        const button = widget.querySelector('button')!;
        const before = button.textContent;
        button.click();
        return {
          pageHtml: mod.Page(),
          pageIsElement: mod.Page === (customElements.get('mixed-page-widget') as unknown),
          widgetDefined: customElements.get('mixed-page-widget') === mod.WidgetElement,
          pageTitle: mod.PAGE_TITLE,
          formatted: mod.formatCount(7),
          before,
          after: button.textContent,
        };
      });
      expect(result).toEqual({
        pageHtml: '<main>Hello page</main>',
        pageIsElement: false,
        widgetDefined: true,
        pageTitle: 'hello',
        formatted: '#7',
        before: '0',
        after: '1',
      });
    } finally {
      await page.close();
    }
  } finally {
    await browser.close();
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);
