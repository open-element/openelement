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
import { compileGeneratedElementIfAdmitted } from '../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { isValidTagName } from '@openelement/protocol/island';
import { generatedSiteRootIsShadow } from '../src/internal/compiler/plugin.ts';

test('closed shadow site roots are classified as shadow for candidate scoping', () => {
  expect(generatedSiteRootIsShadow({ root: 'shadow' })).toBe(true);
  expect(generatedSiteRootIsShadow({ root: 'closed' })).toBe(true);
  expect(generatedSiteRootIsShadow({ root: 'light' })).toBe(false);
  expect(generatedSiteRootIsShadow(null)).toBe(false);
  expect(generatedSiteRootIsShadow(undefined)).toBe(false);
});

test('declarations retain explicit root and property options', () => {
  const result = normalizeDefinedElement(
    "import { defineElement as declare } from '@openelement/element'; " +
      'function Widget(props: { label: string }) { return <p>{props.label}</p> } ' +
      "export const WidgetElement = declare(Widget, {tag:'test-widget', root:'closed', props:{label:{reflect:true}}});",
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

test('defineElement preserves an authored destructured parameter default unless props overrides it', () => {
  const source = (options: string): string => `
import { defineElement, signal } from '@openelement/element';
function Counter({ count = 5 }: { count?: number }) {
  const value = signal(count);
  return <button onClick={() => value.value++}>{value.value}</button>;
}
export default defineElement(Counter, { tag: 'oe-default-counter', root: 'shadow'${options} });
`;
  const normalized = normalizeDefinedElement(source(''), 'app/components/default-counter.tsx');
  expect(normalized).not.toBeNull();
  expect(normalized!.source).not.toContain('"count":{"default":0}');
  const compiled = compileGeneratedElementIfAdmitted(
    normalized!.source,
    'app/components/default-counter.tsx',
    { site: { tag: normalized!.tag, root: normalized!.root } },
  );
  expect(compiled).not.toBeNull();
  expect(compiled!.code).toContain(
    '{ name: "count", attribute: "count", type: "number", reflect: false, default: 5 },',
  );

  const overridden = normalizeDefinedElement(
    source(', props: { count: { reflect: true } }'),
    'app/components/default-counter.tsx',
  );
  expect(overridden).not.toBeNull();
  const overriddenCompiled = compileGeneratedElementIfAdmitted(
    overridden!.source,
    'app/components/default-counter.tsx',
    { site: { tag: overridden!.tag, root: overridden!.root } },
  );
  expect(overriddenCompiled).not.toBeNull();
  expect(overriddenCompiled!.code).toContain(
    '{ name: "count", attribute: "count", type: "number", reflect: true, default: 5 },',
  );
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
export default defineElement(Counter, { tag: 'beta3-direct-counter', root: 'shadow' });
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

const widgetSource = (
  body: string,
) => `import { defineElement, signal } from '@openelement/element';
${body}
`;

test('defineElement preserves a component function that is default, named, default-identifier or referenced', async () => {
  const parent = join(process.cwd(), 'www', '.openElement');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'beta3-defined-exports-'));
  const browser = await chromium.launch();
  type Form = {
    readonly name: string;
    readonly tag: string;
    readonly widget: string;
    readonly entry: string;
    readonly constructors: readonly string[];
    readonly values?: Readonly<Record<string, unknown>>;
  };
  const component = `function Widget() {
  const count = signal(0);
  return <button type="button" onClick={() => { count.value += 1; }}>{count.value}</button>;
}`;
  const forms: readonly Form[] = [
    {
      name: 'export default function + named defineElement',
      tag: 'zz-default-fn',
      widget: widgetSource(`export default function Widget() {
  const count = signal(0);
  return <button type="button" onClick={() => { count.value += 1; }}>{count.value}</button>;
}
export const WidgetElement = defineElement(Widget, { tag: 'zz-default-fn' });`),
      entry: `import WidgetDefault, { WidgetElement } from './widget.tsx';
window.__review = { Default: WidgetDefault, WidgetElement };`,
      constructors: ['Default', 'WidgetElement'],
    },
    {
      name: 'export default function + helper + named defineElement',
      tag: 'zz-default-fn-helper',
      widget: widgetSource(`export const HELPER = 'h';
export default function Widget() {
  const count = signal(0);
  return <button type="button" onClick={() => { count.value += 1; }}>{count.value}</button>;
}
export const WidgetElement = defineElement(Widget, { tag: 'zz-default-fn-helper' });`),
      entry: `import WidgetDefault, { WidgetElement, HELPER } from './widget.tsx';
window.__review = { Default: WidgetDefault, WidgetElement, HELPER };`,
      constructors: ['Default', 'WidgetElement'],
      values: { HELPER: 'h' },
    },
    {
      name: 'export function + named defineElement',
      tag: 'zz-exported-fn',
      widget: widgetSource(`export function Widget() {
  const count = signal(0);
  return <button type="button" onClick={() => { count.value += 1; }}>{count.value}</button>;
}
export const WidgetElement = defineElement(Widget, { tag: 'zz-exported-fn' });`),
      entry: `import { Widget, WidgetElement } from './widget.tsx';
window.__review = { Widget, WidgetElement };`,
      constructors: ['Widget', 'WidgetElement'],
    },
    {
      name: 'function + export default identifier + named defineElement',
      tag: 'zz-default-ident',
      widget: widgetSource(`${component}
export default Widget;
export const WidgetElement = defineElement(Widget, { tag: 'zz-default-ident' });`),
      entry: `import WidgetDefault, { WidgetElement } from './widget.tsx';
window.__review = { Default: WidgetDefault, WidgetElement };`,
      constructors: ['Default', 'WidgetElement'],
    },
    {
      name: 'function + export const alias = Widget + named defineElement',
      tag: 'zz-alias-ref',
      widget: widgetSource(`${component}
export const alias = Widget;
export const WidgetElement = defineElement(Widget, { tag: 'zz-alias-ref' });`),
      entry: `import { alias, WidgetElement } from './widget.tsx';
window.__review = { alias, WidgetElement };`,
      constructors: ['alias', 'WidgetElement'],
    },
    {
      name: 'const binding + export default binding',
      tag: 'zz-const-default',
      widget: widgetSource(`${component}
const WidgetElement = defineElement(Widget, { tag: 'zz-const-default' });
export default WidgetElement;`),
      entry: `import WidgetDefault from './widget.tsx';
window.__review = { Default: WidgetDefault };`,
      constructors: ['Default'],
    },
    {
      name: 'multi-declarator export with defineElement',
      tag: 'zz-multi-declarator',
      widget: widgetSource(`${component}
export const OTHER = 1, WidgetElement = defineElement(Widget, { tag: 'zz-multi-declarator' });`),
      entry: `import { OTHER, WidgetElement } from './widget.tsx';
window.__review = { OTHER, WidgetElement };`,
      constructors: ['WidgetElement'],
      values: { OTHER: 1 },
    },
    {
      name: 'export clause with default binding and helper',
      tag: 'zz-clause-default-helper',
      widget: widgetSource(`${component}
const WidgetElement = defineElement(Widget, { tag: 'zz-clause-default-helper' });
const HELPER = 'h';
export { WidgetElement as default, HELPER };`),
      entry: `import WidgetDefault, { HELPER } from './widget.tsx';
window.__review = { Default: WidgetDefault, HELPER };`,
      constructors: ['Default'],
      values: { HELPER: 'h' },
    },
    {
      name: 'export clause with default component and named component',
      tag: 'zz-clause-default-named',
      widget: widgetSource(`${component}
export { Widget as default, Widget as Named };
export const WidgetElement = defineElement(Widget, { tag: 'zz-clause-default-named' });`),
      entry: `import WidgetDefault, { Named } from './widget.tsx';
window.__review = { Default: WidgetDefault, Named };`,
      constructors: ['Default', 'Named'],
    },
  ];
  try {
    for (const form of forms) {
      const dir = join(root, form.name.replaceAll(/[^a-z0-9]+/g, '-'));
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'widget.tsx'), form.widget);
      await writeFile(join(dir, 'entry.ts'), form.entry);
      const output = await build({
        configFile: false,
        root: dir,
        logLevel: 'silent',
        plugins: [element()],
        build: {
          write: false,
          minify: false,
          rollupOptions: { input: join(dir, 'entry.ts'), output: { format: 'iife' } },
        },
      });
      const code = (Array.isArray(output) ? output : [output])
        .flatMap((item) => item.output)
        .filter((item) => item.type === 'chunk')
        .map((item) => item.code)
        .join('\n');
      expect(code, form.name).not.toContain('requires the OpenElement Vite plugin');
      const page = await browser.newPage();
      const pageErrors: string[] = [];
      page.on('pageerror', (error) => pageErrors.push(error.message));
      try {
        await page.setContent(
          `<!doctype html><html><body><${form.tag}></${form.tag}></body></html>`,
        );
        await page.addScriptTag({ content: code });
        await expect
          .poll(
            () =>
              page.evaluate(
                (tag) => document.querySelector(`${tag} button`)?.textContent ?? null,
                form.tag,
              ),
            { message: form.name },
          )
          .toBe('0');
        const result = await page.evaluate(async (tag) => {
          const mod = (window as { __review?: Record<string, unknown> }).__review ?? {};
          const defined = customElements.get(tag);
          const bindings: Record<string, unknown> = {};
          for (const [key, value] of Object.entries(mod)) {
            bindings[key] = typeof value === 'function' ? { ctor: value === defined } : { value };
          }
          const button = document.querySelector(`${tag} button`) as HTMLButtonElement;
          button.click();
          await new Promise((resolve) => setTimeout(resolve, 0));
          return { bindings, before: '0', after: button.textContent };
        }, form.tag);
        expect(result.bindings, form.name).toEqual({
          ...Object.fromEntries(form.constructors.map((key) => [key, { ctor: true }])),
          ...Object.fromEntries(
            Object.entries(form.values ?? {}).map(([key, value]) => [key, { value }]),
          ),
        });
        expect(result.after, form.name).toBe('1');
        expect(pageErrors, form.name).toEqual([]);
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);

test('standalone defineElement rejects any explicit styles option at build time with a located diagnostic', () => {
  // `styles` is not part of the standalone public type and has no asset
  // resolver; even an empty array is rejected rather than treated as "nothing
  // declared", because the option itself is unsupported. Router sidecar
  // `styles` remains the supported stylesheet-asset path.
  const cases = [
    { root: 'shadow', styles: "['./widget.css']" },
    { root: 'light', styles: "['./widget.css']" },
    { root: 'light', styles: '[]' },
    { root: 'shadow', styles: '[]' },
    { root: 'shadow', styles: 'null' },
    { root: 'light', styles: "'./widget.css'" },
  ] as const;
  for (const { root, styles } of cases) {
    let thrown: unknown;
    try {
      normalizeDefinedElement(
        `
import { defineElement } from '@openelement/element';
function Widget() { return <p>hi</p>; }
export default defineElement(Widget, { tag: 'style-widget', root: '${root}', styles: ${styles} });
`,
        'app/components/style-widget.tsx',
      );
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(CompiledElementError);
    const error = thrown as CompiledElementError;
    expect(error.code).toBe('OE_COMPILER_DIAGNOSTICS');
    expect(error.diagnostics[0]).toMatchObject({
      code: DEFINED_ELEMENT_DIAGNOSTIC.STYLES_UNSUPPORTED,
      file: 'app/components/style-widget.tsx',
    });
    expect(error.diagnostics[0]!.line).toBeGreaterThan(0);
    expect(error.diagnostics[0]!.character).toBeGreaterThan(0);
    expect(error.message).toContain('defineElement styles are not supported');
    expect(error.message).toContain('not part of the standalone public type');
    expect(error.message).toContain('openElement');
  }
});

test('defineElement tag validation uses the canonical platform predicate and sanitizes default tags', () => {
  let thrown: unknown;
  try {
    normalizeDefinedElement(
      `
import { defineElement } from '@openelement/element';
function Widget() { return <p>hi</p>; }
export default defineElement(Widget, { tag: 'font-face' });
`,
      'app/components/reserved.tsx',
    );
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(CompiledElementError);
  const reserved = thrown as CompiledElementError;
  expect(reserved.diagnostics[0]).toMatchObject({
    code: DEFINED_ELEMENT_DIAGNOSTIC.TAG_INVALID,
    file: 'app/components/reserved.tsx',
  });
  expect(reserved.message).toContain('font-face');

  // Valid platform names (dots/underscores allowed) compile through the same
  // canonical predicate, including the compiler's generated-element admission.
  const dotted = normalizeDefinedElement(
    `
import { defineElement } from '@openelement/element';
function Widget() { return <p>hi</p>; }
export default defineElement(Widget, { tag: 'my-panel.v2' });
`,
    'app/components/panel.tsx',
  );
  expect(dotted?.tag).toBe('my-panel.v2');
  expect(() =>
    compileGeneratedElementIfAdmitted(dotted!.source, 'app/components/panel.tsx', {
      site: { tag: dotted!.tag, root: dotted!.root },
    }),
  ).not.toThrow();

  // A filename starting with a separator used to synthesize `oe--foo-...`,
  // which the compiler's own tag predicate rejected.
  const defaultTag = normalizeDefinedElement(
    `
import { defineElement } from '@openelement/element';
function Widget() { return <p>hi</p>; }
export default defineElement(Widget, {});
`,
    'app/components/_foo.tsx',
  );
  expect(defaultTag?.tag).toMatch(/^oe-foo-[0-9a-f]{8}$/);
  expect(isValidTagName(defaultTag!.tag)).toBe(true);
  expect(() =>
    compileGeneratedElementIfAdmitted(defaultTag!.source, 'app/components/_foo.tsx', {
      site: { tag: defaultTag!.tag, root: defaultTag!.root },
    }),
  ).not.toThrow();
});

test('unsupported defineElement call shapes fail closed with a located diagnostic', () => {
  let thrown: unknown;
  try {
    normalizeDefinedElement(
      `
import { defineElement } from '@openelement/element';
function Widget() { return <p>hi</p>; }
export default makeComponent(defineElement(Widget, { tag: 'wrapped-widget' }));
`,
      'app/components/wrapped.tsx',
    );
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(CompiledElementError);
  const error = thrown as CompiledElementError;
  expect(error.code).toBe('OE_COMPILER_DIAGNOSTICS');
  expect(error.diagnostics[0]).toMatchObject({
    code: DEFINED_ELEMENT_DIAGNOSTIC.COMPONENT_INVALID,
    file: 'app/components/wrapped.tsx',
  });
  expect(error.diagnostics[0]!.line).toBeGreaterThan(0);
  expect(error.message).toContain('module top level');
});

test('JSX reference to a defineElement component fails closed with tag guidance', () => {
  let thrown: unknown;
  try {
    normalizeDefinedElement(
      `
import { defineElement } from '@openelement/element';
function Widget() { return <p>hi</p>; }
export const WidgetElement = defineElement(Widget, { tag: 'jsx-ref-widget' });
export default function Page() { return <main><Widget /></main>; }
`,
      'app/routes/index.tsx',
    );
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(CompiledElementError);
  const error = thrown as CompiledElementError;
  expect(error.code).toBe('OE_COMPILER_DIAGNOSTICS');
  expect(error.diagnostics[0]).toMatchObject({
    code: DEFINED_ELEMENT_DIAGNOSTIC.COMPONENT_INVALID,
    file: 'app/routes/index.tsx',
  });
  expect(error.message).toContain('<jsx-ref-widget>');
  expect(error.message).toContain('instead of a JSX component reference');
  expect(error.diagnostics[0]!.line).toBeGreaterThan(0);
});
