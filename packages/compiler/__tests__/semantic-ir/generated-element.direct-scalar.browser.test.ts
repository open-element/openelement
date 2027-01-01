import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { build } from 'vite';
import { compileGeneratedElementCrossModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { GENERATED_ELEMENT_SHELL_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

const TAG_SCALAR = 'oe-direct-scalar';
const TAG_LIGHT = 'oe-direct-scalar-light';
const TAG_ENV = 'oe-direct-env-lean';
const TAG_SYNC = 'oe-direct-sync';
const ORIGIN = 'https://oe-direct-scalar.test';

const SCALAR_SOURCE = `
import { signal } from '@openelement/element';
export const openElement = ({
  tag: '${TAG_SCALAR}',
  root: 'shadow',
  properties: {
    label: { default: 'Start' },
    active: { default: false },
    count: { default: 0 },
  },
});
export default function Scalar(props: { label: string; active: boolean; count: number }) {
  const open = signal(true);
  const rows = signal([{ id: 'a', v: 'A' }]);
  return (
    <section data-active={props.active ? 'yes' : 'no'} aria-label={props.label}>
      <span class="label">{props.label}</span>
      <button
        id="btn"
        type="button"
        onClick={() => {
          open.value = !open.value;
          rows.value = [...rows.value, { id: String(rows.value.length), v: 'B' }];
        }}
      >toggle {props.count}</button>
      {open.value ? <em class="when">on</em> : <i class="off">off</i>}
      <ul>{rows.value.map((row) => <li key={row.id}>{row.v}</li>)}</ul>
      <slot name="extra"></slot>
    </section>
  );
}
`;

const LIGHT_SOURCE = `
import { signal } from '@openelement/element';
export const openElement = ({
  tag: '${TAG_LIGHT}',
  root: 'light',
  properties: {
    label: { default: 'Start' },
    count: { default: 0 },
  },
});
export default function Light(props: { label: string; count: number }) {
  const count = signal(0);
  return (
    <header>
      <span class="label">{props.label}</span>
      <button id="btn" type="button" onClick={() => { count.value += 1; }}>{count.value}:{props.count}</button>
    </header>
  );
}
`;

const ENV_SOURCE = `
import { onConnect } from '@openelement/element';
export const openElement = ({ tag: '${TAG_ENV}', root: 'shadow' });
export default function Env() {
  onConnect((env) => {
    const world = globalThis as unknown as {
      __envConnects?: number;
      __envCleanups?: number;
      __envHost?: unknown;
    };
    world.__envConnects = (world.__envConnects ?? 0) + 1;
    world.__envHost = env.host;
    return () => {
      world.__envCleanups = (world.__envCleanups ?? 0) + 1;
    };
  });
  return <section><span class="env">env</span></section>;
}
`;

const SYNC_SOURCE = `
import { signal } from '@openelement/element';
export const openElement = ({ tag: '${TAG_SYNC}', root: 'shadow' });
export default function Sync() {
  const count = signal(0);
  return <section><button id="btn" type="button" onClick={() => { count.value += 1; }}>Save {count.value}</button><output id="out">{count.value}</output></section>;
}
`;

interface ChunkLike {
  readonly type: string;
  readonly fileName: string;
  readonly code: string;
  readonly isDynamicEntry?: boolean;
  readonly modules: Record<string, unknown>;
}

interface ClientBuild {
  readonly files: ReadonlyMap<string, string>;
  readonly entryModules: readonly string[];
  readonly entryCode: string;
  readonly claimChunkPath: string;
}

interface SyncBuild {
  readonly code: string;
  readonly modules: readonly string[];
}

let tempDir = '';
let browser: Browser;
let client: ClientBuild;
let ssrCode = '';
let syncBundle: SyncBuild;
let syncCode = '';

function alias() {
  const element = join(REPO_ROOT, 'packages/element/src');
  return {
    [GENERATED_ELEMENT_SHELL_SPECIFIER]: join(
      element,
      'internal/compiled/generated-element/shell.ts',
    ),
    [GENERATED_LEAF_RUNTIME_SPECIFIER]: join(element, 'internal/compiled/leaf-runtime.ts'),
  };
}

async function buildClient(): Promise<ClientBuild> {
  const compiled = [
    [TAG_SCALAR, 'scalar', 'shadow', SCALAR_SOURCE],
    [TAG_LIGHT, 'light', 'light', LIGHT_SOURCE],
    [TAG_ENV, 'env', 'shadow', ENV_SOURCE],
  ] as const;
  for (const [tag, name, root, source] of compiled) {
    const result = compileGeneratedElementCrossModuleIfAdmitted(
      source,
      `app/components/${name}.tsx`,
      { site: { tag, root }, componentModules: null, clientBundle: true },
    );
    if (result === null) throw new Error(`${name} was not admitted`);
    writeFileSync(join(tempDir, `${name}.js`), result.code);
  }
  const entry = join(tempDir, 'client-entry.js');
  writeFileSync(
    entry,
    [
      `import Scalar from './scalar.js';`,
      `import Light from './light.js';`,
      `import Env from './env.js';`,
      `globalThis.__oeDirectClient = { Scalar, Light, Env };`,
      `export { Scalar, Light, Env };`,
      '',
    ].join('\n'),
  );
  const result = await build({
    configFile: false,
    root: tempDir,
    logLevel: 'silent',
    define: { OE_RUNTIME_MESSAGES: 'false', OE_RUNTIME_PROBE: 'false' },
    resolve: { alias: alias() },
    build: {
      write: false,
      minify: false,
      target: 'es2022',
      lib: { entry, formats: ['es'], fileName: () => 'entry.js' },
    },
  });
  const built = Array.isArray(result) ? result[0] : result;
  if (built === undefined || !('output' in built)) throw new Error('client build failed');
  const chunks = built.output.filter(
    (item): item is ChunkLike => item.type === 'chunk',
  ) as ChunkLike[];
  const entryChunk = chunks.find((chunk) => chunk.fileName === 'entry.js');
  const dynamic = chunks.filter((chunk) => chunk.isDynamicEntry === true);
  if (entryChunk === undefined || dynamic.length !== 1) {
    throw new Error(
      `unexpected direct client chunks: ${chunks.map((chunk) => chunk.fileName).join(', ')}`,
    );
  }
  const files = new Map<string, string>();
  for (const chunk of chunks) files.set(`/${chunk.fileName}`, chunk.code);
  return {
    files,
    entryModules: Object.keys(entryChunk.modules),
    entryCode: entryChunk.code,
    claimChunkPath: `/${dynamic[0]!.fileName}`,
  };
}

async function buildSsr(): Promise<string> {
  const shadow = compileGeneratedElementCrossModuleIfAdmitted(
    SCALAR_SOURCE,
    'app/components/scalar.tsx',
    { site: { tag: TAG_SCALAR, root: 'shadow' }, componentModules: null },
  );
  const light = compileGeneratedElementCrossModuleIfAdmitted(
    LIGHT_SOURCE,
    'app/components/light.tsx',
    { site: { tag: TAG_LIGHT, root: 'light' }, componentModules: null },
  );
  if (shadow === null || shadow.ssrHostExport === null || light === null || !light.lightSsr) {
    throw new Error('SSR fixtures were not admitted');
  }
  writeFileSync(join(tempDir, 'scalar-ssr.js'), shadow.code);
  writeFileSync(join(tempDir, 'light-ssr.js'), light.code);
  const entry = join(tempDir, 'ssr-entry.js');
  writeFileSync(
    entry,
    [
      `export { ${shadow.ssrHostExport} as scalarSsrHost } from './scalar-ssr.js';`,
      `export { Light__ssr as lightSsr } from './light-ssr.js';`,
      '',
    ].join('\n'),
  );
  const result = await build({
    configFile: false,
    root: tempDir,
    logLevel: 'silent',
    resolve: { alias: alias() },
    build: {
      write: false,
      minify: false,
      lib: { entry, formats: ['iife'], name: '__oeDirectSsr', fileName: () => 'ssr.js' },
    },
  });
  const built = Array.isArray(result) ? result[0] : result;
  if (built === undefined || !('output' in built)) throw new Error('SSR build failed');
  const chunk = built.output.find((item): item is ChunkLike => item.type === 'chunk');
  if (chunk === undefined) throw new Error('SSR build produced no chunk');
  return chunk.code;
}

async function buildSync(): Promise<{ sync: SyncBuild; code: string }> {
  const compiled = compileGeneratedElementCrossModuleIfAdmitted(
    SYNC_SOURCE,
    'app/components/sync.tsx',
    { site: { tag: TAG_SYNC, root: 'shadow' }, componentModules: null },
  );
  if (compiled === null || compiled.ssrHostExport === null) {
    throw new Error('sync fixture was not admitted');
  }
  expect(compiled.code).toContain(
    'createDirectShadowElementClassWithProjection as __oe_createElementClass',
  );
  expect(compiled.code).not.toContain('createDirectScalar');
  writeFileSync(join(tempDir, 'sync.js'), compiled.code);
  const entry = join(tempDir, 'sync-entry.js');
  writeFileSync(
    entry,
    [
      `import Element, { ${compiled.ssrHostExport} as ssrHost } from './sync.js';`,
      `import { setErrorTelemetryHook } from ${JSON.stringify(join(REPO_ROOT, 'packages/element/src/internal/core/errors.ts'))};`,
      `export { Element, ssrHost, setErrorTelemetryHook };`,
      '',
    ].join('\n'),
  );
  const result = await build({
    configFile: false,
    root: tempDir,
    logLevel: 'silent',
    resolve: { alias: alias() },
    build: {
      write: false,
      minify: false,
      lib: { entry, formats: ['iife'], name: '__oeSync', fileName: () => 'sync.js' },
    },
  });
  const built = Array.isArray(result) ? result[0] : result;
  if (built === undefined || !('output' in built)) throw new Error('sync build failed');
  const chunks = built.output.filter(
    (item): item is ChunkLike => item.type === 'chunk',
  ) as ChunkLike[];
  expect(chunks).toHaveLength(1);
  const chunk = chunks[0]!;
  expect(chunk.code).not.toContain('import(');
  expect(
    Object.keys(chunk.modules).some((id) => id.endsWith('/generated-element/client-recovery.ts')),
  ).toBe(false);
  expect(
    Object.keys(chunk.modules).some((id) => id.endsWith('/generated-element/claim-recovery.ts')),
  ).toBe(true);
  return {
    sync: { code: chunk.code, modules: Object.keys(chunk.modules) },
    code: chunk.code,
  };
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'oe-direct-scalar-'));
  const [clientBuild, ssrBuild, syncBuild] = await Promise.all([
    buildClient(),
    buildSsr(),
    buildSync(),
  ]);
  client = clientBuild;
  ssrCode = ssrBuild;
  syncBundle = syncBuild.sync;
  syncCode = syncBuild.code;
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true });
});

declare global {
  interface Window {
    __oeDirectSsr: {
      scalarSsrHost(props: object): string;
      lightSsr(props: object): string;
    };
    __oeDirectClient: {
      Scalar: CustomElementConstructor;
      Light: CustomElementConstructor;
      Env: CustomElementConstructor;
    };
    __oeSync: {
      Element: CustomElementConstructor;
      ssrHost(): string;
      setErrorTelemetryHook(hook: (event: Record<string, unknown>) => void): () => void;
    };
    __envConnects?: number;
    __envCleanups?: number;
    __envHost?: unknown;
  }
}

interface PageHarness {
  readonly page: Page;
  readonly requests: string[];
}

async function openProductionPage(): Promise<PageHarness> {
  const page = await browser.newPage();
  const requests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin === ORIGIN) requests.push(url.pathname);
  });
  await page.route(`${ORIGIN}/**`, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/') {
      return route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><html><body></body></html>',
      });
    }
    const code = client.files.get(url.pathname);
    if (code === undefined) return route.fulfill({ status: 404, body: 'missing' });
    return route.fulfill({ status: 200, contentType: 'text/javascript', body: code });
  });
  await page.goto(`${ORIGIN}/`);
  await page.addScriptTag({ content: ssrCode });
  await page.addScriptTag({ type: 'module', url: `${ORIGIN}/entry.js` });
  await page.waitForFunction(() => '__oeDirectClient' in window);
  return { page, requests };
}

test('production direct graph omits the shell class and tracked-properties runtime', () => {
  const modules = client.entryModules;
  expect(modules.some((id) => id.endsWith('/generated-element/shell-class.ts'))).toBe(false);
  expect(modules.some((id) => id.endsWith('/runtime/props.ts'))).toBe(false);
  expect(modules.some((id) => id.endsWith('/generated-element/direct-scalar.ts'))).toBe(true);
  expect(modules.some((id) => id.endsWith('/generated-element/direct-leaf-driver.ts'))).toBe(true);
  expect(client.entryCode).toContain('createDirectScalarShadowClient');
  expect(client.entryCode).toContain('createDirectShadowClientLean');
  expect(client.entryCode).not.toContain('shell-class');
});

test('production scalar shadow claims SSR, updates props/attributes and reconciles when/each', async () => {
  const { page, requests } = await openProductionPage();
  try {
    const result = await page.evaluate(async (tag) => {
      const mod = window.__oeDirectClient;
      const frame = document.createElement('div');
      frame.setHTMLUnsafe(
        window.__oeDirectSsr.scalarSsrHost({ label: 'Server', active: true, count: 3 }),
      );
      document.body.append(frame);
      const host = frame.firstElementChild as HTMLElement & {
        label?: string;
        active?: boolean;
        count?: number | string;
      };
      const shadow = host.shadowRoot!;
      const section = shadow.querySelector('section')!;
      const label = shadow.querySelector('.label')!;
      const button = shadow.querySelector<HTMLButtonElement>('#btn')!;
      const when = shadow.querySelector('em.when')!;
      const firstRow = shadow.querySelector('li')!;
      // Pre-upgrade own properties must reconcile into the scalar backing store.
      host.label = 'Server';
      host.active = true;
      host.count = 3;
      customElements.define(tag, mod.Scalar);
      await new Promise((resolve) => setTimeout(resolve, 0));
      const initial = {
        sameSection: shadow.querySelector('section') === section,
        sameLabel: shadow.querySelector('.label') === label,
        sameButton: shadow.querySelector('#btn') === button,
        sameWhen: shadow.querySelector('em.when') === when,
        sameRow: shadow.querySelector('li') === firstRow,
        text: `${label.textContent}|${button.textContent}|${when.textContent}`,
        rows: [...shadow.querySelectorAll('li')].map((row) => row.textContent),
        aria: section.getAttribute('aria-label'),
        active: section.getAttribute('data-active'),
      };
      button.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      const toggled = {
        whenGone: shadow.querySelector('em.when') === null,
        off: shadow.querySelector('i.off')?.textContent,
        rows: [...shadow.querySelectorAll('li')].map((row) => row.textContent),
        button: button.textContent,
        active: section.getAttribute('data-active'),
      };
      host.label = 'Updated';
      host.active = false;
      host.count = 7;
      host.setAttribute('label', 'AttrLabel');
      await new Promise((resolve) => setTimeout(resolve, 0));
      const updated = {
        label: label.textContent,
        aria: section.getAttribute('aria-label'),
        active: section.getAttribute('data-active'),
        button: button.textContent,
        count: host.count,
      };
      host.count = '9';
      await new Promise((resolve) => setTimeout(resolve, 0));
      const coerced = { count: host.count, button: button.textContent };
      host.remove();
      document.body.append(host);
      await new Promise((resolve) => setTimeout(resolve, 0));
      return { initial, toggled, updated, coerced, reconnected: host.shadowRoot === shadow };
    }, TAG_SCALAR);
    expect(result.initial).toEqual({
      sameSection: true,
      sameLabel: true,
      sameButton: true,
      sameWhen: true,
      sameRow: true,
      text: 'Server|toggle 3|on',
      rows: ['A'],
      aria: 'Server',
      active: 'yes',
    });
    expect(result.toggled).toEqual({
      whenGone: true,
      off: 'off',
      rows: ['A', 'B'],
      button: 'toggle 3',
      active: 'yes',
    });
    expect(result.updated).toEqual({
      label: 'AttrLabel',
      aria: 'AttrLabel',
      active: 'no',
      button: 'toggle 7',
      count: 7,
    });
    expect(result.coerced).toEqual({ count: 9, button: 'toggle 9' });
    expect(result.reconnected).toBe(true);
    expect(requests).not.toContain(client.claimChunkPath);
  } finally {
    await page.close();
  }
});

test('production scalar light claims SSR and reacts to property and attribute writes', async () => {
  const { page } = await openProductionPage();
  try {
    const result = await page.evaluate(async (tag) => {
      const mod = window.__oeDirectClient;
      const host = document.createElement(tag) as HTMLElement & {
        label?: string;
        count?: number | string;
      };
      host.setAttribute('label', 'LightServer');
      host.setAttribute('count', '4');
      host.setHTMLUnsafe(window.__oeDirectSsr.lightSsr({ label: 'LightServer', count: 4 }));
      document.body.append(host);
      const header = host.querySelector('header')!;
      const label = host.querySelector('.label')!;
      const button = host.querySelector<HTMLButtonElement>('#btn')!;
      customElements.define(tag, mod.Light);
      await new Promise((resolve) => setTimeout(resolve, 0));
      const initial = {
        shadow: host.shadowRoot,
        sameHeader: host.querySelector('header') === header,
        sameLabel: host.querySelector('.label') === label,
        sameButton: host.querySelector('#btn') === button,
        label: label.textContent,
        button: button.textContent,
        count: host.count,
      };
      button.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      const clicked = { button: button.textContent };
      host.label = 'Updated';
      host.setAttribute('count', '6');
      await new Promise((resolve) => setTimeout(resolve, 0));
      const updated = { label: label.textContent, button: button.textContent };
      host.remove();
      document.body.append(host);
      await new Promise((resolve) => setTimeout(resolve, 0));
      return {
        initial,
        clicked,
        updated,
        reconnected: host.querySelector('header') === header,
      };
    }, TAG_LIGHT);
    expect(result.initial).toEqual({
      shadow: null,
      sameHeader: true,
      sameLabel: true,
      sameButton: true,
      label: 'LightServer',
      button: '0:4',
      count: 4,
    });
    expect(result.clicked).toEqual({ button: '1:4' });
    expect(result.updated).toEqual({ label: 'Updated', button: '1:6' });
    expect(result.reconnected).toBe(true);
  } finally {
    await page.close();
  }
});

test('env-lifecycle production shadow uses the lean direct factory and runs connect cleanup', async () => {
  const { page } = await openProductionPage();
  try {
    const result = await page.evaluate(async (tag) => {
      const mod = window.__oeDirectClient;
      document.body.innerHTML = '';
      window.__envConnects = 0;
      window.__envCleanups = 0;
      const host = document.createElement(tag);
      customElements.define(tag, mod.Env);
      document.body.append(host);
      const shadow = host.shadowRoot!;
      const env = shadow.querySelector('.env');
      const afterConnect = {
        connects: window.__envConnects,
        hostSame: window.__envHost === host,
        text: env?.textContent,
      };
      host.remove();
      await new Promise((resolve) => setTimeout(resolve, 0));
      const afterDisconnect = { cleanups: window.__envCleanups };
      document.body.append(host);
      await new Promise((resolve) => setTimeout(resolve, 0));
      const afterReconnect = {
        connects: window.__envConnects,
        sameRoot: host.shadowRoot === shadow,
        sameEnv: shadow.querySelector('.env') === env,
      };
      host.remove();
      await new Promise((resolve) => setTimeout(resolve, 0));
      return { afterConnect, afterDisconnect, afterReconnect, finalCleanups: window.__envCleanups };
    }, TAG_ENV);
    expect(result).toEqual({
      afterConnect: { connects: 1, hostSame: true, text: 'env' },
      afterDisconnect: { cleanups: 1 },
      afterReconnect: { connects: 2, sameRoot: true, sameEnv: true },
      finalCleanups: 2,
    });
  } finally {
    await page.close();
  }
});

test('dev/non-clientBundle direct shadow recovers mismatches synchronously without a lazy chunk', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent('<!doctype html><html><body></body></html>');
    await page.addScriptTag({ content: syncCode });
    const result = await page.evaluate((tag) => {
      const mod = window.__oeSync;
      const events: Array<Record<string, unknown>> = [];
      const errors: Array<Record<string, unknown>> = [];
      const onError = (event: ErrorEvent) => {
        event.preventDefault();
        const value = event.error as { code?: string; message?: string } | null;
        errors.push({ code: value?.code, message: value?.message });
      };
      window.addEventListener('error', onError);
      const unhook = mod.setErrorTelemetryHook((event) => {
        events.push({ code: event.code, phase: event.phase, recoverable: event.recoverable });
      });
      const frame = document.createElement('div');
      frame.setHTMLUnsafe(mod.ssrHost());
      document.body.append(frame);
      const host = frame.firstElementChild as HTMLElement;
      const shadow = host.shadowRoot!;
      const button = shadow.querySelector('#btn')!;
      const output = shadow.querySelector('#out')!;
      const foreign = document.createElement('span');
      foreign.setAttribute('data-foreign', '1');
      button.after(foreign);
      customElements.define(tag, mod.Element);
      // No await: synchronous recovery must have completed during define.
      button.click();
      const sync = {
        foreignLeft: shadow.querySelectorAll('[data-foreign]').length,
        retained:
          shadow.querySelector('#btn') === button && shadow.querySelector('#out') === output,
        events: [...events],
        errors,
        output: output.textContent,
        button: button.textContent,
      };
      window.removeEventListener('error', onError);
      unhook();
      return sync;
    }, TAG_SYNC);
    expect(result).toEqual({
      foreignLeft: 0,
      retained: true,
      events: [{ code: 'OE_RUNTIME_CLAIM_RECOVERED', phase: 'claim', recoverable: true }],
      errors: [],
      output: '1',
      button: 'Save 1',
    });
    expect(syncBundle.modules.some((id) => id.endsWith('/generated-element/direct-sync.ts'))).toBe(
      true,
    );
    expect(
      syncBundle.modules.some((id) => id.endsWith('/generated-element/claim-recovery.ts')),
    ).toBe(true);
  } finally {
    await page.close();
  }
});
