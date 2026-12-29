import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { build } from 'vite';
import { compileGeneratedElementCrossModuleIfAdmitted } from '../../compiler/src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { bundleGeneratedIsland } from '../../compiler/__tests__/semantic-ir/testlib/generated-claim-bundle.ts';

const elementSrc = fileURLToPath(new URL('../src', import.meta.url));
const TAG = 'oe-rec-async';
const ORIGIN = 'https://oe-rec-async.test';

const SOURCE = `import { signal } from '@openelement/element';
export const openElement = ({
  tag: '${TAG}',
  root: 'shadow',
  properties: { label: { default: 'Start' }, count: { default: 0 } },
});
export default function Panel(props: { label: string; count: number }) {
  const count = signal(0);
  return (
    <section>
      <span class="label">{props.label}</span>
      <button id="btn" type="button" onClick={() => { count.value += 1; }}>Save {count.value}</button>
      <output id="out">{count.value}:{props.count}</output>
    </section>
  );
}`;

interface ClientBuild {
  readonly entryCode: string;
  readonly claimChunkPath: string;
  readonly files: ReadonlyMap<string, string>;
}

let tempDir = '';
let browser: Browser;
let client: ClientBuild;
let ssrCode = '';

function chunksOf(result: Awaited<ReturnType<typeof build>>) {
  const built = Array.isArray(result) ? result[0] : result;
  if (built === undefined || !('output' in built))
    throw new Error('fixture build produced no output');
  return built.output;
}

async function buildClient(): Promise<ClientBuild> {
  const panel = compileGeneratedElementCrossModuleIfAdmitted(SOURCE, `app/components/${TAG}.tsx`, {
    site: { tag: TAG, root: 'shadow' },
    componentModules: null,
    clientBundle: true,
  });
  if (panel === null) throw new Error('production fixture was not admitted');
  if (panel.code.includes('createDirectShadowClient as __oe_createElementClass')) {
    throw new Error('fixture must compile through the production scalar direct client');
  }
  expect(panel.code).toContain('createDirectScalarShadowClient as __oe_createElementClass');
  writeFileSync(join(tempDir, 'panel.js'), panel.code);
  const entry = join(tempDir, 'client-entry.ts');
  writeFileSync(
    entry,
    [
      `import Element from './panel.js';`,
      `import { setErrorTelemetryHook } from ${JSON.stringify(join(elementSrc, 'internal/core/errors.ts'))};`,
      `globalThis.__oeClient = { Element, setErrorTelemetryHook };`,
      `export { Element, setErrorTelemetryHook };`,
      '',
    ].join('\n'),
  );
  const result = await build({
    configFile: false,
    root: tempDir,
    logLevel: 'silent',
    define: { OE_RUNTIME_MESSAGES: 'false', OE_RUNTIME_PROBE: 'false' },
    resolve: {
      alias: {
        '@openelement/element/internal/compiled/leaf-runtime': join(
          elementSrc,
          'internal/compiled/leaf-runtime.ts',
        ),
        '@openelement/element/internal/compiled/generated-element/shell': join(
          elementSrc,
          'internal/compiled/generated-element/shell.ts',
        ),
      },
    },
    build: {
      write: false,
      minify: false,
      target: 'es2022',
      lib: { entry, formats: ['es'], fileName: () => 'entry.js' },
    },
  });
  const output = chunksOf(result);
  const chunks = output.filter(
    (item): item is Extract<(typeof output)[number], { type: 'chunk' }> => item.type === 'chunk',
  );
  const entryChunk = chunks.find((chunk) => chunk.fileName === 'entry.js');
  const dynamicChunks = chunks.filter((chunk) => chunk.isDynamicEntry);
  expect(entryChunk).toBeDefined();
  expect(dynamicChunks).toHaveLength(1);
  const claimChunk = dynamicChunks[0]!;
  expect(claimChunk.fileName).toMatch(/claim-recovery/);
  expect(entryChunk!.code).not.toContain('tryLocalRecovery');
  expect(entryChunk!.code).not.toContain('localCandidatePaths');
  expect(claimChunk.code).toContain('function recoverGeneratedClaim');
  const files = new Map<string, string>();
  for (const chunk of chunks) files.set(`/${chunk.fileName}`, chunk.code);
  return {
    entryCode: entryChunk!.code,
    claimChunkPath: `/${claimChunk.fileName}`,
    files,
  };
}

function buildSsr(): string {
  const compiled = compileGeneratedElementCrossModuleIfAdmitted(
    SOURCE,
    `app/components/${TAG}.tsx`,
    { site: { tag: TAG, root: 'shadow' }, componentModules: null },
  );
  if (compiled === null || compiled.ssrHostExport === null) {
    throw new Error('SSR fixture was not admitted');
  }
  expect(compiled.code).toContain('generatedElementClaimRecovery');
  return bundleGeneratedIsland(compiled, '__oeSsr');
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'oe-claim-async-'));
  [client, ssrCode] = await Promise.all([buildClient(), buildSsr()]);
  browser = await chromium.launch();
}, 120_000);

afterAll(async () => {
  await browser?.close();
  if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true });
});

interface PageHarness {
  readonly page: Page;
  readonly requests: string[];
}

async function openHarness(): Promise<PageHarness> {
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
  await page.waitForFunction(() => '__oeClient' in window);
  return { page, requests };
}

declare global {
  interface Window {
    __oeSsr: { ssrHost(props: object): string };
    __oeClient: {
      Element: CustomElementConstructor;
      setErrorTelemetryHook(hook: (event: Record<string, unknown>) => void): () => void;
    };
  }
}

test('normal production hydration never requests the recovery chunk', async () => {
  const { page, requests } = await openHarness();
  try {
    const result = await page.evaluate(async (tag) => {
      const mod = window.__oeClient;
      const events: Array<Record<string, unknown>> = [];
      const unhook = mod.setErrorTelemetryHook((event) => {
        events.push({ code: event.code, phase: event.phase, recoverable: event.recoverable });
      });
      const frame = document.createElement('div');
      frame.setHTMLUnsafe(window.__oeSsr.ssrHost({ label: 'Server', count: 3 }));
      document.body.append(frame);
      const host = frame.firstElementChild as HTMLElement;
      const shadow = host.shadowRoot!;
      const section = shadow.querySelector('section')!;
      const label = shadow.querySelector('.label')!;
      const button = shadow.querySelector<HTMLButtonElement>('#btn')!;
      const output = shadow.querySelector('#out')!;
      customElements.define(tag, mod.Element);
      await new Promise((resolve) => setTimeout(resolve, 0));
      const beforeClick = output.textContent;
      button.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      unhook();
      return {
        sameSection: shadow.querySelector('section') === section,
        sameLabel: shadow.querySelector('.label') === label,
        sameButton: shadow.querySelector('#btn') === button,
        sameOutput: shadow.querySelector('#out') === output,
        labelText: label.textContent,
        beforeClick,
        afterClick: output.textContent,
        buttonText: button.textContent,
        events,
      };
    }, TAG);
    expect(result).toMatchObject({
      sameSection: true,
      sameLabel: true,
      sameButton: true,
      sameOutput: true,
      labelText: 'Server',
      beforeClick: '0:3',
      afterClick: '1:3',
      buttonText: 'Save 1',
      events: [],
    });
    expect(requests).toContain('/entry.js');
    expect(requests).not.toContain(client.claimChunkPath);
  } finally {
    await page.close();
  }
});

test('a recoverable mid-position mismatch lazily loads recovery, preserves nodes and reports telemetry', async () => {
  const { page, requests } = await openHarness();
  try {
    const result = await page.evaluate(async (tag) => {
      const mod = window.__oeClient;
      const events: Array<Record<string, unknown>> = [];
      const unhook = mod.setErrorTelemetryHook((event) => {
        events.push({
          code: event.code,
          phase: event.phase,
          recoverable: event.recoverable,
          hasMessage: typeof event.message === 'string' && event.message.length > 0,
          hasCause: 'cause' in event,
        });
      });
      const frame = document.createElement('div');
      frame.setHTMLUnsafe(window.__oeSsr.ssrHost({ label: 'Server', count: 3 }));
      document.body.append(frame);
      const host = frame.firstElementChild as HTMLElement;
      const shadow = host.shadowRoot!;
      const section = shadow.querySelector('section')!;
      const button = shadow.querySelector<HTMLButtonElement>('#btn')!;
      const output = shadow.querySelector('#out')!;
      const foreign = document.createElement('span');
      foreign.setAttribute('data-foreign', '1');
      button.after(foreign);
      customElements.define(tag, mod.Element);
      const deadline = Date.now() + 3000;
      while (
        Date.now() < deadline &&
        (shadow.querySelectorAll('[data-foreign]').length > 0 || events.length === 0)
      ) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const foreignLeft = shadow.querySelectorAll('[data-foreign]').length;
      button.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      unhook();
      return {
        sameSection: shadow.querySelector('section') === section,
        sameButton: shadow.querySelector('#btn') === button,
        sameOutput: shadow.querySelector('#out') === output,
        foreignLeft,
        afterClick: output.textContent,
        buttonText: button.textContent,
        events,
      };
    }, TAG);
    expect(result).toMatchObject({
      sameSection: true,
      sameButton: true,
      sameOutput: true,
      foreignLeft: 0,
      afterClick: '1:3',
      buttonText: 'Save 1',
    });
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({
      code: 'OE_RUNTIME_CLAIM_RECOVERED',
      phase: 'claim',
      recoverable: true,
      hasMessage: true,
      hasCause: true,
    });
    expect(requests.filter((path) => path === client.claimChunkPath)).toHaveLength(1);
  } finally {
    await page.close();
  }
});

async function failClosedScenario(
  mode: 'root-tag' | 'leading',
): Promise<{ result: Record<string, unknown>; requests: string[] }> {
  const { page, requests } = await openHarness();
  try {
    const result = await page.evaluate(
      async ({ tag, mode }) => {
        const mod = window.__oeClient;
        const events: Array<Record<string, unknown>> = [];
        const errors: Array<{ code?: string; message?: string }> = [];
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
        frame.setHTMLUnsafe(window.__oeSsr.ssrHost({ label: 'Server', count: 3 }));
        document.body.append(frame);
        const host = frame.firstElementChild as HTMLElement;
        const shadow = host.shadowRoot!;
        if (mode === 'root-tag') {
          shadow.querySelector('section')!.replaceWith(document.createElement('article'));
        } else {
          shadow.prepend(document.createElement('span'));
        }
        customElements.define(tag, mod.Element);
        await new Promise((resolve) => setTimeout(resolve, 40));
        window.removeEventListener('error', onError);
        unhook();
        return {
          errors,
          events,
          article: shadow.querySelector('article') !== null,
          leadingSpan: shadow.firstElementChild?.localName === 'span',
          outputCount: shadow.querySelectorAll('output').length,
        };
      },
      { tag: TAG, mode },
    );
    return { result, requests };
  } finally {
    await page.close();
  }
}

test('root tag mismatch fails closed synchronously without loading the recovery chunk', async () => {
  const { result, requests } = await failClosedScenario('root-tag');
  expect(result.article).toBe(true);
  expect(result.outputCount).toBe(0);
  expect(result.errors).toHaveLength(1);
  expect(result.errors[0]).toMatchObject({ code: 'OEIR_LEAF_CLAIM_MISMATCH' });
  expect(result.events).toEqual([]);
  expect(requests).not.toContain(client.claimChunkPath);
});

test('a root-leading extra node fails closed without loading the recovery chunk', async () => {
  const { result, requests } = await failClosedScenario('leading');
  expect(result.leadingSpan).toBe(true);
  expect(result.outputCount).toBe(1);
  expect(result.errors).toHaveLength(1);
  expect(result.errors[0]).toMatchObject({ code: 'OEIR_LEAF_CLAIM_MISMATCH' });
  expect(result.events).toEqual([]);
  expect(requests).not.toContain(client.claimChunkPath);
});
