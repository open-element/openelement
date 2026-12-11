import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, firefox, webkit } from 'playwright';
import ts from 'typescript';
import { build } from 'vite';
import { expect, test } from 'vitest';
import { element } from '../../src/vite.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { GENERATED_ELEMENT_SHELL_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';
import { useBrowserPages } from './testlib/generated-element-browser.ts';

const MODEL = `
import { signal, computed } from '@openelement/element';
export function createQuoteModel(unitPrice: number, initialQuantity: number) {
  const quantity = signal(initialQuantity);
  const total = computed(() => quantity.value * unitPrice);
  return { quantity, total };
}
`;

const QUOTE = `
import { createQuoteModel } from './quote-model.ts';
export const openElement = { tag: 'order-quote', root: 'shadow' };
export default function OrderQuote() {
  const model = createQuoteModel(20, 1);
  const priceSnapshot = model.total.value;
  const getLiveTotal = () => model.total.value;
  const add = () => { model.quantity.value += 1; };
  return <>
    <output id="snapshot">{priceSnapshot}</output>
    <output id="live">{getLiveTotal()}</output>
    <output id="inline">{model.total.value}</output>
    <button onClick={add}>Add</button>
  </>;
}
`;

interface QuoteBundle {
  readonly Quote: CustomElementConstructor;
  readonly OrderQuote__ssrHost: (props?: { tax: number }) => string;
  readonly calls: string[];
  readonly models: Array<{ quantity: { value: number } }>;
  readonly runBatched: <T>(callback: () => T) => T;
}

declare global {
  interface Window {
    quoteBundle: QuoteBundle;
  }
}

const engines = process.env.OE_BROWSER_MATRIX === 'full' ? [chromium, firefox, webkit] : [chromium];

const newPage = useBrowserPages();

test.each(engines.map((engine) => [engine.name(), engine] as const))(
  '%s tracks ordinary JSX reads of an imported per-instance signal model',
  async (_name, engine) => {
    const project = realpathSync(mkdtempSync(join(tmpdir(), 'oe-quote-model-')));
    try {
      await buildQuote(project, QUOTE);
      const ssr = (await import(pathToFileURL(join(project, 'dist/ssr.mjs')).href)) as QuoteBundle;
      const markup = ssr.OrderQuote__ssrHost();
      const page = await newPage(engine);
      try {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.addScriptTag({ path: join(project, 'dist/browser.js') });
        const rendered = await page.evaluate((markup) => {
          const frame = document.createElement('div');
          frame.setHTMLUnsafe(markup);
          const claimed = frame.firstElementChild as HTMLElement;
          const before = claimed.shadowRoot!.querySelector('#inline');
          customElements.define('order-quote', window.quoteBundle.Quote);
          document.body.append(frame);
          const fresh = document.createElement('order-quote');
          document.body.append(fresh);
          const sample = (host: HTMLElement) =>
            ['snapshot', 'live', 'inline'].map(
              (id) => host.shadowRoot!.querySelector('#' + id)?.textContent,
            );
          const initial = [sample(claimed), sample(fresh)];
          const click = (host: HTMLElement) =>
            host.shadowRoot!.querySelector<HTMLButtonElement>('button')!.click();
          click(claimed);
          const afterClaimed = [sample(claimed), sample(fresh)];
          click(fresh);
          const afterFresh = [sample(claimed), sample(fresh)];
          return {
            initial,
            afterClaimed,
            afterFresh,
            sameInline: claimed.shadowRoot!.querySelector('#inline') === before,
          };
        }, markup);
        expect(errors).toEqual([]);
        const initial = ['20', '20', '20'];
        const updated = ['20', '40', '40'];
        expect(rendered).toEqual({
          initial: [initial, initial],
          afterClaimed: [updated, initial],
          afterFresh: [updated, updated],
          sameInline: true,
        });
      } finally {
        await page.close();
      }
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  },
  45_000,
);

async function buildQuote(project: string, source: string): Promise<void> {
  const elementPackage = join(REPO_ROOT, 'packages/element/src');
  const quote = join(project, 'quote.tsx');
  const model = join(project, 'quote-model.ts');
  writeFileSync(quote, source);
  writeFileSync(model, MODEL);
  const probe = join(project, 'probe.ts');
  writeFileSync(probe, PROBE);
  writeFileSync(
    join(project, 'entry.js'),
    "export { default as Quote, OrderQuote__ssrHost } from './quote.tsx';\n" +
      "export { calls, models } from './probe.ts';\n" +
      `export { runBatched } from ${JSON.stringify(join(elementPackage, 'internal/signal/preact-engine.ts'))};\n`,
  );
  const program = ts.createProgram([quote, model, probe], {
    strict: true,
    noEmit: true,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX,
    jsxImportSource: '@openelement/element',
    types: [],
    skipLibCheck: true,
    paths: {
      '@openelement/element': [join(elementPackage, 'index.ts')],
      '@openelement/element/jsx-runtime': [join(elementPackage, 'jsx-runtime.ts')],
    },
  });
  expect(
    ts
      .getPreEmitDiagnostics(program)
      .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')),
  ).toEqual([]);
  await build({
    configFile: false,
    root: project,
    logLevel: 'silent',
    plugins: [
      element({
        generatedElementSite: (file) =>
          file === 'quote.tsx' ? { tag: 'order-quote', root: 'shadow' } : null,
      }),
    ],
    resolve: {
      alias: {
        [GENERATED_LEAF_RUNTIME_SPECIFIER]: join(
          elementPackage,
          'internal/compiled/leaf-runtime.ts',
        ),
        [GENERATED_ELEMENT_SHELL_SPECIFIER]: join(
          elementPackage,
          'internal/compiled/generated-element/shell.ts',
        ),
        '@openelement/element': join(elementPackage, 'index.ts'),
      },
    },
    build: {
      lib: {
        entry: 'entry.js',
        name: 'quoteBundle',
        formats: ['es', 'iife'],
        fileName: (format) => (format === 'es' ? 'ssr.mjs' : 'browser.js'),
      },
    },
  });
}

const PROBE = `
import type { createQuoteModel } from './quote-model.ts';
export const calls: string[] = [];
export const models: ReturnType<typeof createQuoteModel>[] = [];
export function registerModel(model: ReturnType<typeof createQuoteModel>) {
  models.push(model);
  return model;
}
export function mark(label: string) { calls.push(label); }
export function mixed(total: number, tax: number) {
  const value = total + tax;
  mark('mixed:' + value);
  return value;
}
`;

const WITH_PROPS_AND_ERROR = `
import { onError } from '@openelement/element';
import { createQuoteModel } from './quote-model.ts';
import { registerModel, mark, mixed } from './probe.ts';
export const openElement = {
  tag: 'order-quote', root: 'shadow', properties: { tax: { default: 10 } },
};
export default function OrderQuote(props: { tax: number }) {
  const model = registerModel(createQuoteModel(20, 1));
  const priceSnapshot = model.total.value;
  onError(({ error }) => mark(String(error)));
  const getLiveTotal = (kind: string) => {
    const total = model.total.value;
    const value = total + props.tax;
    mark(kind + ':' + value);
    if (total === 60) throw new Error(kind);
    return value;
  };
  return <>
    <output id="snapshot">{priceSnapshot}</output>
    <output id="live" title={getLiveTotal('title')}>{getLiveTotal('text')}</output>
    <output id="mixed">{mixed(model.total.value, props.tax)}</output>
  </>;
}
`;

test.each(engines.map((engine) => [engine.name(), engine] as const))(
  '%s batches opaque reads with props and disposes slot subscriptions',
  async (_name, engine) => {
    const project = realpathSync(mkdtempSync(join(tmpdir(), 'oe-quote-slot-batch-')));
    try {
      await buildQuote(project, WITH_PROPS_AND_ERROR);
      const ssr = (await import(pathToFileURL(join(project, 'dist/ssr.mjs')).href)) as QuoteBundle;
      const markup = ssr.OrderQuote__ssrHost({ tax: 10 });
      expect(ssr.models).toHaveLength(1);
      expect(ssr.calls).toEqual(['title:30', 'text:30', 'mixed:30']);
      const page = await newPage(engine);
      try {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.addScriptTag({ path: join(project, 'dist/browser.js') });
        const result = await page.evaluate((markup) => {
          const frame = document.createElement('div');
          frame.setHTMLUnsafe(markup);
          const host = frame.firstElementChild as HTMLElement & { tax: number };
          const output = () => host.shadowRoot!.querySelector('#live')!;
          const mixed = () => host.shadowRoot!.querySelector('#mixed')!;
          const first = output();
          const bundle = window.quoteBundle;
          const take = () => bundle.calls.splice(0).sort();
          const observe = () => ({
            text: output().textContent,
            title: output().getAttribute('title'),
            mixed: mixed().textContent,
            snapshot: host.shadowRoot!.querySelector('#snapshot')?.textContent,
            same: first === output(),
            calls: take(),
          });

          customElements.define('order-quote', bundle.Quote);
          document.body.append(frame);
          const claim = observe();
          host.tax = 15;
          const propsOnly = observe();
          const quantity = bundle.models[0]!.quantity;
          bundle.runBatched(() => {
            host.tax = 20;
            quantity.value = 2;
          });
          const batch = observe();
          quantity.value = 3;
          const failed = observe();
          quantity.value = 4;
          const recovered = observe();

          host.remove();
          quantity.value = 5;
          host.tax = 25;
          const detached = take();
          document.body.append(host);
          const reconnected = observe();
          return {
            claim,
            propsOnly,
            batch,
            failed,
            recovered,
            detached,
            reconnected,
            models: bundle.models.length,
          };
        }, markup);
        const normal = (value: string) => ({
          text: value,
          title: value,
          mixed: value,
          snapshot: '20',
          same: true,
          calls: ['mixed:' + value, 'text:' + value, 'title:' + value],
        });
        expect(result).toEqual({
          claim: normal('30'),
          propsOnly: normal('35'),
          batch: normal('60'),
          failed: {
            ...normal('60'),
            mixed: '80',
            calls: ['Error: text', 'Error: title', 'mixed:80', 'text:80', 'title:80'],
          },
          recovered: normal('100'),
          detached: [],
          // The shell replays its last committed props before publishing offline writes.
          // Retained setup callbacks already read the live props record on this pass.
          reconnected: {
            ...normal('125'),
            calls: ['mixed:120', 'mixed:125', 'text:125', 'text:125', 'title:125', 'title:125'],
          },
          models: 1,
        });
        expect(errors).toEqual([]);
      } finally {
        await page.close();
      }
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  },
  45_000,
);

test('a direct signal and a prop named value keep their static subscriptions', () => {
  const generated = compileGeneratedElementIfAdmitted(
    `import { signal } from '@openelement/element';
export const openElement = { tag: 'order-quote', properties: { value: { default: 'a' } } };
export default function OrderQuote(props: { value: string }) {
  const count = signal(0);
  return <output title={props.value}>{props.value}{count.value}</output>;
}`,
    'quote.tsx',
    { site: { tag: 'order-quote' } },
  );
  expect(generated?.code).toContain('bindSignalWrites');
  expect(generated?.code).not.toContain('trackedSlot');
});
