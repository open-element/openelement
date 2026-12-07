import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

const TAG = 'async-event-card';
const FILE = 'app/islands/async-event-card.tsx';
const SIDECAR = `import { defineIslandConfig } from '@openelement/router';
import { onError, signal } from '@openelement/element';
export const openElement = defineIslandConfig({ root: 'shadow' });`;
const HANDLER = `async (event: MouseEvent) => {
  const id = event.detail;
  globalThis.__asyncEvents.push(['start', id, event.currentTarget?.id]);
  const step = await globalThis.__asyncWait(id);
  total.value = total.value + step;
  globalThis.__asyncEvents.push(['done', id, event.currentTarget === null]);
}`;

function component(withBoundary: boolean, declaration: boolean): string {
  const named = declaration
    ? HANDLER.replace('async (event: MouseEvent) =>', 'async function named(event: MouseEvent)')
    : `const named = ${HANDLER};`;
  return `${SIDECAR}
export default function AsyncCard() {
  const total = signal(0);
  ${withBoundary ? 'onError(({ error }) => globalThis.__asyncReports.push(String(error)));' : ''}
  ${named}
  return <section>
    <button type="button" id="inline" onClick={${HANDLER}}>inline</button>
    <button type="button" id="named" onClick={named}>named</button>
    <output>{total.value}</output>
  </section>;
}
`;
}

let browser: Browser;
let dir: string;
let bundle: string;
const html = new Map<string, string>();

beforeAll(async () => {
  dir = mkdtempSync(join(REPO_ROOT, 'node_modules/.oe-async-event-'));
  for (const [filename, boundary, declaration] of [
    ['bounded', true, false],
    ['unbounded', false, false],
    ['declared', true, true],
  ] as const) {
    const compiled = compileGeneratedElementIfAdmitted(component(boundary, declaration), FILE, {
      site: { tag: TAG },
    });
    expect(compiled?.ssrHostExport).toBe('AsyncCard__ssrHost');
    const source = join(dir, `${filename}.mjs`);
    writeFileSync(source, compiled!.code);
    if (boundary) {
      const { AsyncCard__ssrHost } = await import(pathToFileURL(source).href);
      const output = AsyncCard__ssrHost();
      expect(output).toContain('<template shadowrootmode="open">');
      expect(output).not.toMatch(/onClick|asyncWait/);
      html.set(filename, output);
    }
  }

  const input = join(dir, 'entry.js');
  writeFileSync(
    input,
    "export { default as Bounded } from './bounded.mjs';\nexport { default as Unbounded } from './unbounded.mjs';\nexport { default as Declared } from './declared.mjs';",
  );
  const built = await build({
    root: dir,
    configFile: false,
    logLevel: 'silent',
    build: {
      lib: { entry: input, formats: ['iife'], name: 'asyncCard', fileName: () => 'async.js' },
    },
  });
  expect(built).toBeDefined();
  bundle = join(dir, 'dist/async.js');
  browser = await chromium.launch();
}, 40_000);

afterAll(async () => {
  await browser?.close();
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
});

interface ProbeWindow extends Window {
  readonly asyncCard: {
    Bounded: CustomElementConstructor;
    Unbounded: CustomElementConstructor;
    Declared: CustomElementConstructor;
  };
  __asyncEvents: unknown[][];
  __asyncReports: string[];
  __asyncWait: (id: number) => Promise<number>;
}

test.each([
  ['SSR claim', 'const callback'],
  ['client mount', 'const callback'],
  ['SSR claim', 'function declaration'],
  ['client mount', 'function declaration'],
])('%s preserves async event timing, ownership and rejection for a %s', async (mode, form) => {
  const page = await browser.newPage();
  try {
    const isDeclared = form === 'function declaration';
    await page.setContent(
      mode === 'SSR claim' ? html.get(isDeclared ? 'declared' : 'bounded')! : `<${TAG}></${TAG}>`,
    );
    await page.addScriptTag({ path: bundle });
    const result = await page.evaluate(
      async ({ tag, isDeclared }) => {
        const win = window as unknown as ProbeWindow;
        const pending = new Map<
          number,
          { resolve: (value: number) => void; reject: (error: Error) => void }
        >();
        const unhandled: string[] = [];
        const platformErrors: string[] = [];
        const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
        win.__asyncEvents = [];
        win.__asyncReports = [];
        win.__asyncWait = (id) =>
          new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
        window.addEventListener('unhandledrejection', (event) => {
          unhandled.push(String(event.reason));
          event.preventDefault();
        });
        window.addEventListener('error', (event) => platformErrors.push(event.message));

        const host = document.querySelector(tag)!;
        const claimed = host.shadowRoot?.querySelector('#inline');
        customElements.define(tag, isDeclared ? win.asyncCard.Declared : win.asyncCard.Bounded);
        const shadow = host.shadowRoot!;
        const inline = shadow.querySelector('#inline')!;
        const named = shadow.querySelector('#named')!;
        shadow.addEventListener('click', (event) =>
          win.__asyncEvents.push(['bubble', (event as MouseEvent).detail]),
        );
        const click = (target: Element, detail: number) =>
          target.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
        const initial = { events: [...win.__asyncEvents], reused: claimed === inline };
        click(inline, 1);
        click(named, 2);
        const firstFrame = [...win.__asyncEvents];
        pending.get(2)!.resolve(2);
        await tick();

        host.remove();
        click(inline, 3);
        await tick();
        document.body.append(host);
        click(named, 4);
        pending.get(1)!.resolve(1);
        pending.get(4)!.reject(new Error('reject named click'));
        await tick();
        click(inline, 5);
        host.remove();
        pending.get(5)!.reject(new Error('reject detached click'));
        await tick();
        document.body.append(host);
        click(named, 6);
        pending.get(6)!.resolve(6);
        await tick();
        return {
          initial,
          firstFrame,
          events: win.__asyncEvents.filter(([phase]) => phase !== 'bubble'),
          nodeAfterReconnect: shadow.querySelector('#inline') === inline,
          total: shadow.querySelector('output')?.textContent,
          unhandled,
          platformErrors,
          reports: win.__asyncReports,
        };
      },
      { tag: TAG, isDeclared },
    );
    expect(result.initial).toEqual({ events: [], reused: mode === 'SSR claim' });
    expect(result.firstFrame).toEqual([
      ['start', 1, 'inline'],
      ['bubble', 1],
      ['start', 2, 'named'],
      ['bubble', 2],
    ]);
    expect(result.events).toEqual([
      ['start', 1, 'inline'],
      ['start', 2, 'named'],
      ['done', 2, true],
      ['start', 4, 'named'],
      ['done', 1, true],
      ['start', 5, 'inline'],
      ['start', 6, 'named'],
      ['done', 6, true],
    ]);
    expect(result.nodeAfterReconnect).toBe(true);
    expect(result.total).toBe('9');
    expect(result.unhandled).toEqual([]);
    expect(result.platformErrors).toEqual([]);
    expect(result.reports).toEqual(['Error: reject named click', 'Error: reject detached click']);
  } finally {
    await page.close();
  }
});

test('without an authored boundary the browser reports one native rejection', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(`<${TAG}></${TAG}>`);
    await page.addScriptTag({ path: bundle });
    const actual = await page.evaluate(async (tag) => {
      const win = window as unknown as ProbeWindow;
      win.__asyncEvents = [];
      win.__asyncReports = [];
      win.__asyncWait = () => Promise.reject(new Error('native rejection'));
      customElements.define(tag, win.asyncCard.Unbounded);
      const errors: string[] = [];
      const rejected = new Promise<void>((resolve) => {
        window.addEventListener('unhandledrejection', (event) => {
          event.preventDefault();
          errors.push(String(event.reason));
          resolve();
        });
      });
      (
        document.querySelector(tag)?.shadowRoot?.querySelector('#named') as HTMLButtonElement
      ).click();
      await rejected;
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      return { errors, reports: win.__asyncReports };
    }, TAG);
    expect(actual).toEqual({ errors: ['Error: native rejection'], reports: [] });
  } finally {
    await page.close();
  }
});
