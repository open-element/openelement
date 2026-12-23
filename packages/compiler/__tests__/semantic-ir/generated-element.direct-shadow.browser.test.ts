import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { build } from 'vite';
import {
  compileGeneratedElementIfAdmitted,
  compileGeneratedElementCrossModuleIfAdmitted,
} from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { GENERATED_ELEMENT_SHELL_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';
import { recipeBackedDirectElementOutput } from './testlib/generated-element-baseline.ts';

const DIRECT = 'createDirectShadowElementClassWithProjection as __oe_createElementClass';
const GENERIC = 'createGeneratedElementClassWithFeatures as __oe_createElementClass';

function compile(tag: string, source: string): string {
  const result = compileGeneratedElementIfAdmitted(source, `app/islands/${tag}.tsx`, {
    site: { tag },
  });
  if (!result) throw new Error(`fixture ${tag} was not admitted`);
  return result.code;
}

function starter(tag: string, clientBundle = false): string {
  const source = readFileSync(
    join(REPO_ROOT, 'packages/create/templates/app/islands', `${tag}.tsx.tmpl`),
    'utf8',
  );
  return compileGeneratedElementCrossModuleIfAdmitted(source, `app/islands/${tag}.tsx`, {
    site: { tag },
    componentModules: null,
    clientBundle,
  })!.code;
}

const genericSource = `
import { defineIslandConfig } from '@openelement/router';
import { signal } from '@openelement/element';
export const openElement = defineIslandConfig({
  root: 'shadow', properties: { label: { default: 'default' } },
});
export default function MixedGeneric(props: { label: string }) {
  const count = signal(0);
  return <button id="generic" onClick={() => count.value++}>{props.label}:{count.value}</button>;
}
`;

const retainedChildSource = `
import { defineIslandConfig } from '@openelement/router';
import { signal } from '@openelement/element';
export const openElement = defineIslandConfig({ root: 'shadow' });
function Child() {
  return <button id="child" onClick={({ currentTarget }: Event) => {
    (currentTarget as HTMLElement).title = 'hit';
  }}>hit</button>;
}
export default function RetainedParent() {
  const count = signal(0);
  return <section>
    <Child />
    <button id="plain">plain</button>
    <button id="own" onClick={() => count.value++}>own:{count.value}</button>
    <output>{count.value}</output>
  </section>;
}
`;

interface Bundle {
  readonly file: string;
  readonly code: string;
  readonly modules: readonly string[];
}

declare global {
  interface Window {
    __oeDirect: {
      Counter: CustomElementConstructor;
      Timer: CustomElementConstructor;
      Generic: CustomElementConstructor;
      RetainedParent: CustomElementConstructor;
      Reentrant: CustomElementConstructor;
      reentrantSsr: () => string;
      counterRecipe: (
        owner: import('../../../element/src/internal/compiled/lifetime-scope.ts').LifetimeScope,
        host: {
          bindings: Readonly<Record<string, unknown>>;
          props: Readonly<Record<string, unknown>>;
        },
      ) => import('../../../element/src/internal/compiled/runtime/recipe.ts').Recipe;
      Owner: typeof import('../../../element/src/internal/compiled/lifetime-scope.ts').LifetimeScope;

      counterSsr: (
        props: undefined,
        children: undefined,
        attrs: [string, string][],
        styles: string[],
      ) => string;
      genericSsr: () => string;
      retainedSsr: () => string;
      installCapture: typeof import('../../../element/src/document-services.ts').ensurePreHydrationClickCapture;
    };
  }
}

let browser: Browser;
let dir = '';
let direct: Bundle;
let mixed: Bundle;
let reentrantDirect: Bundle;
let reentrantRecipe: Bundle;

async function bundle(name: string, exports: string[]): Promise<Bundle> {
  const element = join(REPO_ROOT, 'packages/element/src');
  const entry = join(dir, `${name}.ts`);
  writeFileSync(entry, exports.join('\n'));
  const result = await build({
    configFile: false,
    root: dir,
    logLevel: 'silent',
    plugins: [
      {
        name: 'count-style-scopes',
        transform(code, id) {
          if (!id.endsWith('/open-element-styles.ts')) return;
          return code.replace(
            'export class CompiledStyleScope {',
            `export class CompiledStyleScope {
          constructor() { globalThis.__oeStyleScopeAllocations = (globalThis.__oeStyleScopeAllocations || 0) + 1; }
        `,
          );
        },
      },
    ],
    resolve: {
      alias: {
        [GENERATED_ELEMENT_SHELL_SPECIFIER]: join(
          element,
          'internal/compiled/generated-element/shell.ts',
        ),
        [GENERATED_LEAF_RUNTIME_SPECIFIER]: join(element, 'internal/compiled/leaf-runtime.ts'),
        './live-timer.css': join(dir, 'timer-sheet.ts'),
      },
    },
    build: { write: false, minify: false, lib: { entry, name: '__oeDirect', formats: ['iife'] } },
  });
  const built = Array.isArray(result) ? result[0] : result;
  if (!built || !('output' in built)) throw new Error(`no build output for ${name}`);
  const chunk = built.output.find((item) => item.type === 'chunk');
  if (chunk?.type !== 'chunk') throw new Error(`missing ${name} bundle`);
  const file = join(dir, `${name}.js`);
  writeFileSync(file, chunk.code);
  return { file, code: chunk.code, modules: Object.keys(chunk.modules) };
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'oe-direct-shadow-'));
  const counter = starter('my-counter');
  const timer = starter('live-timer');
  const generic = compile('oe-mixed-generic', genericSource);
  const retainedChild = compile('oe-retained-parent', retainedChildSource);
  expect(counter).toContain(DIRECT);
  expect(timer).toContain(DIRECT);
  expect(counter).toContain('  mount: MyCounter__mount,');
  expect(counter).toContain('  claim: MyCounter__claim,');
  expect(timer).toContain('  mount: LiveTimer__mount,');
  expect(timer).toContain('  claim: LiveTimer__claim,');
  expect(generic).toContain(GENERIC);
  writeFileSync(join(dir, 'counter.js'), counter);
  writeFileSync(join(dir, 'timer.js'), timer);
  writeFileSync(join(dir, 'generic.js'), generic);
  writeFileSync(join(dir, 'retained-child.js'), retainedChild);
  writeFileSync(
    join(dir, 'timer-sheet.ts'),
    `
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('#elapsed { color: rgb(7, 8, 9) }');
    export default sheet;
  `,
  );
  const element = join(REPO_ROOT, 'packages/element/src/document-services.ts');
  const shared = [
    "export { default as Counter, MyCounter__ssrHost as counterSsr } from './counter.js';",
    "export { default as Timer } from './timer.js';",
    `export { ensurePreHydrationClickCapture as installCapture } from ${JSON.stringify(element)};`,
  ];
  direct = await bundle('only-direct', shared);
  const lifetime = join(REPO_ROOT, 'packages/element/src/internal/compiled/lifetime-scope.ts');
  mixed = await bundle('mixed', [
    ...shared,
    "export { default as Generic, MixedGeneric__ssrHost as genericSsr } from './generic.js';",
    "export { default as RetainedParent, RetainedParent__ssrHost as retainedSsr } from './retained-child.js';",
    "export { createMyCounterRecipe as counterRecipe } from './counter.js';",
    `export { LifetimeScope as Owner } from ${JSON.stringify(lifetime)};`,
  ]);
  const reentrant = compile(
    'oe-reentrant',
    `
import { defineIslandConfig } from '@openelement/router';
import { signal, onConnect } from '@openelement/element';
import { interruptFirstConnect } from './reenter.ts';
export const openElement = defineIslandConfig({ root: 'shadow' });
export default function Reentrant() {
  const count = signal(0);
  onConnect(() => interruptFirstConnect());
  return <button id="retry" onClick={() => count.value++}>{count.value}</button>;
}
`,
  );
  expect(reentrant).toContain(DIRECT);
  writeFileSync(
    join(dir, 'reenter.ts'),
    `
    let attempts = 0;
    export function interruptFirstConnect() {
      if (++attempts !== 1) return;
      document.querySelector('oe-reentrant').dispose(false);
      throw new Error('reentered during projection');
    }
  `,
  );
  writeFileSync(join(dir, 'reentrant-own.js'), reentrant);
  writeFileSync(join(dir, 'reentrant-recipe.js'), recipeBackedDirectElementOutput(reentrant));
  reentrantDirect = await bundle('reentrant-own-entry', [
    "export { default as Reentrant, Reentrant__ssrHost as reentrantSsr } from './reentrant-own.js';",
  ]);
  reentrantRecipe = await bundle('reentrant-recipe-entry', [
    "export { default as Reentrant, Reentrant__ssrHost as reentrantSsr } from './reentrant-recipe.js';",
  ]);
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  if (dir !== '') rmSync(dir, { recursive: true, force: true });
});

test('the two real starter leaves omit tracked host props, while a mixed graph retains them', () => {
  const trackedProps = (value: Bundle): boolean =>
    value.modules.some((id) => id.endsWith('/compiled/runtime/props.ts'));
  expect(trackedProps(direct)).toBe(false);
  expect(trackedProps(mixed)).toBe(true);
});

test('the direct-only graph removes recipe construction and cross-owner lineage', () => {
  expect(direct.code).not.toContain('function createRecipe(');
  expect(direct.code).not.toContain('function assertProjectionAllowed(');
  expect(direct.code).toContain('function projectOwnGeneratedLeaf(');
  expect(mixed.code).toContain('function createRecipe(');
  expect(mixed.code).toContain('function assertProjectionAllowed(');
});

test.each(['mount', 'claim'] as const)(
  'reentrant disposal during %s preserves rollback and retry',
  async (mode) => {
    for (const variant of [reentrantDirect, reentrantRecipe]) {
      await using page = await browser.newPage();
      await page.addScriptTag({ path: variant.file });
      const evidence = await page.evaluate((path) => {
        const { Reentrant, reentrantSsr } = window.__oeDirect;
        const errors: string[] = [];
        window.addEventListener('error', (event) => {
          errors.push(event.error.message);
          event.preventDefault();
        });
        const frame = document.createElement('div');
        frame.setHTMLUnsafe(path === 'claim' ? reentrantSsr() : '<oe-reentrant></oe-reentrant>');
        const host = frame.firstElementChild!;
        const borrowed = host.shadowRoot?.querySelector('#retry');
        customElements.define('oe-reentrant', Reentrant);
        document.body.append(frame);
        const afterFailure = host.shadowRoot!.querySelector('#retry')?.textContent ?? null;
        frame.remove();
        document.body.append(frame);
        const restored = host.shadowRoot!.querySelector('#retry') as HTMLElement;
        restored.click();
        return {
          errors,
          afterFailure,
          afterRetry: restored.textContent,
          preservedBorrowedNode: path === 'claim' ? restored === borrowed : null,
        };
      }, mode);
      expect(evidence).toEqual({
        errors: ['reentered during projection'],
        afterFailure: mode === 'claim' ? '0' : null,
        afterRetry: '1',
        preservedBorrowedNode: mode === 'claim' ? true : null,
      });
    }
  },
);

test('an explicit empty table with an authored props parameter retains the generic host', () => {
  const source = `
import { defineIslandConfig } from '@openelement/router';
import { onConnect } from '@openelement/element/lifecycle';
import { publish } from './observer.ts';
export const openElement = defineIslandConfig({ root: 'shadow', properties: {} });
export default function Handoff(props: {}) {
  onConnect(() => publish(props));
  return <p>handoff</p>;
}
`;
  const code = compile('oe-handoff', source);
  expect(code).toContain(GENERIC);
  expect(code).not.toContain(DIRECT);
});

test('an ordinary JSX ref and an env lifecycle keep the generic driver', () => {
  const sidecar =
    "import { defineIslandConfig } from '@openelement/router'; export const openElement = defineIslandConfig({ root: 'shadow' });";
  const withRef = `${sidecar}
export default function WithRef() {
  return <button ref={(node) => { if (node !== null) node.tabIndex = 0; }}>a</button>;
}`;
  const withEnv = `${sidecar}
import { onConnect } from '@openelement/element/lifecycle';
export default function WithEnv() {
  onConnect((env) => { env.states.add('ready'); });
  return <button>b</button>;
}`;
  for (const source of [withRef, withEnv])
    expect(compile('oe-generic-fallback', source)).toContain(GENERIC);
});

test('a direct counter and generic property host claim and replay from the same capture owner', async () => {
  await using page = await browser.newPage();
  await page.route('https://oe-direct.test/**', (route) => route.fulfill({ body: '' }));
  await page.goto('https://oe-direct.test/');
  await page.addScriptTag({ path: mixed.file });
  const result = await page.evaluate(() => {
    const { Counter, Generic, counterSsr, genericSsr, installCapture } = window.__oeDirect;
    const owner = new window.__oeDirect.Owner();
    const namedRecipe = window.__oeDirect.counterRecipe(owner, { bindings: {}, props: {} });
    const recipeAbi =
      namedRecipe.definitionOwner === owner &&
      Object.isFrozen(namedRecipe) &&
      typeof namedRecipe.mount === 'function' &&
      typeof namedRecipe.claim === 'function';
    owner.dispose();

    installCapture(document, ['my-counter', 'oe-mixed-generic']);
    const frame = document.createElement('div');
    frame.setHTMLUnsafe(
      counterSsr(
        undefined,
        undefined,
        [['data-oe-prop-seed', 'older malformed transport']],
        ['/counter.css'],
      ) + genericSsr(),
    );
    document.body.append(frame);
    const counter = frame.querySelector('my-counter')!;
    const generic = frame.querySelector('oe-mixed-generic')!;
    const count = counter.shadowRoot!.querySelector('#count')!;
    const button = generic.shadowRoot!.querySelector('#generic') as HTMLElement;
    const increment = counter.shadowRoot!.querySelectorAll('button')[1]!;
    increment.click();
    button.click();
    customElements.define('my-counter', Counter);
    const counterOnly = { count: count.textContent, generic: button.textContent };
    customElements.define('oe-mixed-generic', Generic);
    const both = { count: count.textContent, generic: button.textContent };
    generic.setAttribute('label', 'converted');
    const changed = button.textContent;
    frame.remove();
    document.body.append(frame);
    return {
      recipeAbi,
      counterOnly,
      both,
      changed,
      retained:
        count === counter.shadowRoot!.querySelector('#count') &&
        button === generic.shadowRoot!.querySelector('#generic'),
      afterReconnect: [count.textContent, button.textContent],
      seed: counter.getAttribute('data-oe-prop-seed'),
    };
  });
  expect(result).toEqual({
    recipeAbi: true,
    counterOnly: { count: '1', generic: 'default:0' },
    both: { count: '1', generic: 'default:1' },
    changed: 'converted:1',
    retained: true,
    afterReconnect: ['1', 'converted:1'],
    seed: 'older malformed transport',
  });
});

test.each(['before', 'after'] as const)(
  'capture installed %s activation skips live targets but replays a nested pending host',
  async (captureOrder) => {
    await using page = await browser.newPage();
    await page.route('https://oe-direct.test/**', (route) => route.fulfill({ body: '' }));
    await page.goto('https://oe-direct.test/');
    await page.addScriptTag({ path: mixed.file });
    const result = await page.evaluate((timing) => {
      const { Counter, Generic, counterSsr, genericSsr, installCapture } = window.__oeDirect;
      const frame = document.createElement('main');
      frame.setHTMLUnsafe(counterSsr(undefined, undefined, [], ['/counter.css']) + genericSsr());
      document.body.append(frame);
      const counter = frame.querySelector('my-counter')!;
      const generic = frame.querySelector('oe-mixed-generic')!;
      const [live, delayed] = timing === 'before' ? [generic, counter] : [counter, generic];
      const install = () => installCapture(document, ['my-counter', 'oe-mixed-generic']);
      if (timing === 'before') install();
      const define = (host: Element) => {
        customElements.define(host.localName, host === counter ? Counter : Generic);
      };
      define(live);
      if (timing === 'after') install();
      live.shadowRoot!.append(delayed);

      // Keep every target attached so the detached-target sweep cannot free
      // a slot. No unsettled island is on the path of these 64 clicks.
      for (let index = 0; index < 64; index++) {
        const button = document.createElement('button');
        live.shadowRoot!.append(button);
        button.click();
      }

      const delayedRoot = delayed.shadowRoot!;
      const button = delayedRoot.querySelectorAll('button')[delayed === counter ? 1 : 0]!;
      const readCount = () =>
        delayedRoot.querySelector(delayed === counter ? '#count' : '#generic')!.textContent;
      button.click();
      const before = readCount();
      define(delayed);
      const after = readCount();
      frame.append(delayed);
      const reconnected = readCount();
      button.click();
      return { before, after, reconnected, next: readCount() };
    }, captureOrder);
    const count = (value: number) =>
      captureOrder === 'before' ? String(value) : `default:${value}`;
    expect(result).toEqual({
      before: count(0),
      after: count(1),
      reconnected: count(1),
      next: count(2),
    });
  },
);

test('production direct shadow claims linked CSS without bundling stylesheet adoption', async () => {
  const counter = starter('my-counter', true);
  expect(counter).toContain('createDirectShadowClient as __oe_createElementClass');
  expect(starter('live-timer', true)).toContain(DIRECT);
  writeFileSync(join(dir, 'client.js'), counter);
  const client = await bundle('client-only-counter', [
    "export { default as Counter } from './client.js';",
  ]);
  expect(client.code).not.toContain('adoptedStyleSheets');
  await using page = await browser.newPage();
  await page.route('https://oe-direct.test/counter.css', (route) =>
    route.fulfill({ contentType: 'text/css', body: '#count {color: rgb(17, 24, 38)}' }),
  );
  await page.addScriptTag({ path: direct.file });
  await page.evaluate(() => {
    document.body.setHTMLUnsafe(
      window.__oeDirect.counterSsr(
        undefined,
        undefined,
        [],
        ['https://oe-direct.test/counter.css'],
      ),
    );
  });
  await page.waitForFunction(
    () => !!document.querySelector('my-counter')?.shadowRoot?.querySelector('link')?.sheet,
  );
  await page.addScriptTag({ path: client.file });
  expect(
    await page.evaluate(async () => {
      const host = document.querySelector('my-counter')!;
      const root = host.shadowRoot!;
      const link = root.querySelector('link');
      const button = root.querySelector<HTMLButtonElement>('#increment')!;
      customElements.define('my-counter', window.__oeDirect.Counter);
      button.click();
      host.remove();
      document.body.append(host);
      document.documentElement.dataset.theme = 'dark';
      await Promise.resolve();
      return [
        !!link && link === root.querySelector('link'),
        button === root.querySelector('#increment'),
        root.querySelector('#count')!.textContent,
        host.getAttribute('data-theme'),
      ];
    }),
  ).toEqual([true, true, '1', 'dark']);
  await page.waitForFunction(
    () =>
      getComputedStyle(document.querySelector('my-counter')!.shadowRoot!.querySelector('#count')!)
        .color === 'rgb(17, 24, 38)',
  );
});

test('styleless direct hosts allocate no style scope and still follow theme changes', async () => {
  await using page = await browser.newPage();
  await page.addScriptTag({ path: direct.file });
  const result = await page.evaluate(async () => {
    const { Counter, Timer, counterSsr } = window.__oeDirect;
    const counts = () =>
      (window as unknown as { __oeStyleScopeAllocations?: number }).__oeStyleScopeAllocations ?? 0;
    document.documentElement.dataset.theme = 'light';
    const frame = document.createElement('div');
    frame.setHTMLUnsafe(counterSsr(undefined, undefined, [], ['/counter.css']));
    customElements.define('my-counter', Counter);
    document.body.append(frame);
    const host = frame.firstElementChild!;
    const mounted = [counts(), host.getAttribute('data-theme')];
    document.documentElement.dataset.theme = 'dark';
    await Promise.resolve();
    const themed = host.getAttribute('data-theme');
    frame.remove();
    const live = new CSSStyleSheet();
    live.replaceSync('#count { color: rgb(1, 2, 3) }');
    (Counter as unknown as { __oeDevLiveStyles: CSSStyleSheet[] }).__oeDevLiveStyles = [live];
    document.body.append(frame);
    const reconnected = [counts(), host.shadowRoot!.adoptedStyleSheets.length];
    frame.remove();
    const disconnected = host.shadowRoot!.adoptedStyleSheets.length;
    customElements.define('live-timer', Timer);
    const timer = document.createElement('live-timer');
    document.body.append(timer);
    const clientOnly = [counts(), timer.shadowRoot!.adoptedStyleSheets.length];
    timer.remove();
    const timerDisconnected = timer.shadowRoot!.adoptedStyleSheets.length;
    return { mounted, themed, reconnected, disconnected, clientOnly, timerDisconnected };
  });
  expect(result).toEqual({
    mounted: [0, 'light'],
    themed: 'dark',
    reconnected: [1, 1],
    disconnected: 0,
    clientOnly: [2, 1],
    timerDisconnected: 0,
  });
});

test('the client-only timer retains its nodes and one interval through reconnect', async () => {
  await using page = await browser.newPage();
  await page.addScriptTag({ path: direct.file });
  const result = await page.evaluate(() => {
    const { Timer } = window.__oeDirect;
    let starts = 0;
    let stops = 0;
    const timers: Window = window;
    const set = timers.setInterval.bind(timers);
    const clear = timers.clearInterval.bind(timers);
    timers.setInterval = (handler, timeout, ...args) => {
      starts++;
      return set(handler, timeout, ...args);
    };
    timers.clearInterval = (id) => {
      stops++;
      clear(id);
    };
    customElements.define('live-timer', Timer);
    const host = document.createElement('live-timer');
    document.body.append(host);
    const shadow = host.shadowRoot!;
    const first = shadow.querySelector('#elapsed')!;
    const color = getComputedStyle(first).color;
    const before = [starts, stops, shadow.adoptedStyleSheets.length];
    host.remove();
    const disconnected = [starts, stops, shadow.adoptedStyleSheets.length];
    document.body.append(host);
    const after = [starts, stops, shadow.adoptedStyleSheets.length];
    return {
      before,
      disconnected,
      after,
      retained: first === shadow.querySelector('#elapsed'),
      color,
    };
  });
  expect(result).toEqual({
    before: [1, 0, 1],
    disconnected: [1, 1, 0],
    after: [2, 1, 1],
    retained: true,
    color: 'rgb(7, 8, 9)',
  });
});

test('a malformed native static claim marker fails with no shadow-region writes and can retry', async () => {
  await using page = await browser.newPage();
  await page.addScriptTag({ path: direct.file });
  const result = await page.evaluate(() => {
    const { Counter, counterSsr } = window.__oeDirect;
    const frame = document.createElement('div');
    frame.setHTMLUnsafe(counterSsr(undefined, undefined, [], ['/counter.css']));
    const host = frame.firstElementChild!;
    const root = host.shadowRoot!;
    const node = root.querySelector('#count')!;
    node.id = 'broken';
    const errors: string[] = [];
    window.addEventListener('error', (event) => {
      errors.push(event.error?.code ?? event.message);
      event.preventDefault();
    });
    const observer = new MutationObserver(() => {});
    observer.observe(root, {
      subtree: true,
      attributes: true,
      childList: true,
      characterData: true,
    });
    customElements.define('my-counter', Counter);
    document.body.append(frame);
    const writes = observer.takeRecords().length;
    observer.disconnect();
    frame.remove();
    node.id = 'count';
    document.body.append(frame);
    root.querySelectorAll('button')[1]!.click();
    return {
      errors,
      writes,
      retained: node === root.querySelector('#count'),
      count: node.textContent,
    };
  });
  expect(result).toEqual({
    errors: ['OEIR_LEAF_CLAIM_MISMATCH'],
    writes: 0,
    retained: true,
    count: '1',
  });
});

test('direct shadow lists replay once, reorder keyed rows and reconnect in place', async () => {
  const code = compile(
    'oe-rows',
    `
import { defineIslandConfig } from '@openelement/router';
import { signal } from '@openelement/element';
export const openElement = defineIslandConfig({ root: 'shadow', delegatesFocus: true });
export default function Rows(){
  const rows = signal([1,2]);
  return <section><button onClick={() => rows.value = [rows.value[1], rows.value[0]]}>swap</button>
    <table>{rows.value.map(n => <tr key={n}><td>{n}</td></tr>)}</table></section>;
}`,
  );
  expect(code).toContain(DIRECT);
  writeFileSync(join(dir, 'rows.js'), code);
  const graph = await bundle('direct-list', [
    "export { default as Rows, Rows__ssrHost as ssr } from './rows.js';",
    `export { ensurePreHydrationClickCapture as capture } from ${JSON.stringify(join(REPO_ROOT, 'packages/element/src/document-services.ts'))};`,
  ]);
  expect(graph.modules.some((id) => id.endsWith('/generated-element/shell-class.ts'))).toBe(false);
  await using page = await browser.newPage();
  await page.addScriptTag({ path: graph.file });
  const result = await page.evaluate(() => {
    const { Rows, ssr, capture } = window.__oeDirect as unknown as {
      Rows: CustomElementConstructor;
      ssr: () => string;
      capture: typeof window.__oeDirect.installCapture;
    };
    capture(document, ['oe-rows']);
    document.body.setHTMLUnsafe(ssr());
    const host = document.querySelector('oe-rows')!;
    const root = host.shadowRoot!;
    const button = root.querySelector('button')!;
    const rows = () => [...root.querySelectorAll('tr')];
    const initial = rows();
    const order = () => rows().map((row) => initial.indexOf(row));
    button.click();
    customElements.define('oe-rows', Rows);
    const replay = order();
    host.remove();
    button.click();
    document.body.append(host);
    const reconnect = order();
    button.click();
    return { replay, reconnect, live: order(), same: button === root.querySelector('button') };
  });
  expect(result).toEqual({ replay: [1, 0], reconnect: [1, 0], live: [0, 1], same: true });
});

test('reconnect preserves appended attributes on retained controls while first claim stays strict', async () => {
  await using page = await browser.newPage();
  await page.route('https://oe-direct.test/**', (route) => route.fulfill({ body: '' }));
  await page.goto('https://oe-direct.test/');
  await page.addScriptTag({ path: mixed.file });
  const result = await page.evaluate(() => {
    const { Counter, Generic, counterSsr, genericSsr } = window.__oeDirect;
    const errors: string[] = [];
    window.addEventListener('error', (event) => {
      errors.push(event.message);
      event.preventDefault();
    });
    const frame = document.createElement('div');
    frame.setHTMLUnsafe(
      counterSsr(undefined, undefined, undefined, ['/counter.css']) + genericSsr(),
    );
    const hosts = Array.from(frame.children);
    const buttons = hosts.map(
      (host, i) => host.shadowRoot!.querySelectorAll('button')[i === 0 ? 1 : 0]!,
    );
    buttons.forEach((button) => (button.title = 'unexpected'));
    customElements.define('my-counter', Counter);
    customElements.define('oe-mixed-generic', Generic);
    document.body.append(frame);
    const rejected = errors.splice(0).map((message) => message.includes('static attribute seed'));
    frame.remove();
    for (const button of buttons) {
      button.removeAttribute('title');
      button.addEventListener('click', () => (button.title = 'hit'));
    }
    document.body.append(frame);
    buttons.forEach((button) => button.click());
    frame.remove();
    buttons.forEach((button) => button.click());
    document.body.append(frame);
    buttons.forEach((button) => button.click());
    const successful = errors.splice(0);
    frame.remove();
    const counterRoot = hosts[0]!.shadowRoot!;
    for (const node of Array.from(counterRoot.childNodes)) node.replaceWith(node.cloneNode(true));
    buttons[1]!.id = 'changed';
    document.body.append(frame);
    return {
      rejected,
      errors: successful,
      refused: errors.map((message) => message.includes('static attribute')),
      titles: buttons.map((button) => button.title),
      count: hosts[0]!.shadowRoot!.querySelector('#count')!.textContent,
      label: buttons[1]!.textContent,
    };
  });
  expect(result).toEqual({
    rejected: [true, true],
    refused: [true, true],
    errors: [],
    titles: ['hit', 'hit'],
    count: '2',
    label: 'default:2',
  });
});

test('reconnect preserves listener-appended attributes on a child component claim', async () => {
  await using page = await browser.newPage();
  await page.route('https://oe-direct.test/**', (route) => route.fulfill({ body: '' }));
  await page.goto('https://oe-direct.test/');
  await page.addScriptTag({ path: mixed.file });
  const result = await page.evaluate(() => {
    const { RetainedParent, retainedSsr } = window.__oeDirect;
    const errors: string[] = [];
    window.addEventListener('error', (event) => {
      errors.push(event.message);
      event.preventDefault();
    });
    const frame = document.createElement('div');
    frame.setHTMLUnsafe(retainedSsr());
    customElements.define('oe-retained-parent', RetainedParent);
    document.body.append(frame);
    const host = frame.querySelector('oe-retained-parent')!;
    const root = host.shadowRoot!;
    const child = root.querySelector('#child') as HTMLButtonElement;
    const plain = root.querySelector('#plain') as HTMLButtonElement;
    const own = root.querySelector('#own') as HTMLButtonElement;
    const output = root.querySelector('output')!;
    plain.addEventListener('click', () => {
      plain.title = 'imperative';
    });
    const snapshot = () => ({
      childTitle: child.title,
      plainTitle: plain.title,
      ownText: own.textContent,
      output: output.textContent,
      errors: errors.splice(0),
    });
    child.click();
    plain.click();
    own.click();
    const first = snapshot();
    frame.remove();
    document.body.append(frame);
    const afterReconnect = snapshot();
    child.click();
    plain.click();
    own.click();
    const live = snapshot();
    frame.remove();
    return {
      first,
      afterReconnect,
      live,
      sameChild: root.querySelector('#child') === child,
      samePlain: root.querySelector('#plain') === plain,
    };
  });
  expect(result).toEqual({
    first: {
      childTitle: 'hit',
      plainTitle: 'imperative',
      ownText: 'own:1',
      output: '1',
      errors: [],
    },
    afterReconnect: {
      childTitle: 'hit',
      plainTitle: 'imperative',
      ownText: 'own:1',
      output: '1',
      errors: [],
    },
    live: {
      childTitle: 'hit',
      plainTitle: 'imperative',
      ownText: 'own:2',
      output: '2',
      errors: [],
    },
    sameChild: true,
    samePlain: true,
  });
});
