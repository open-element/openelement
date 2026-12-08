/**
 * A18-06 / #1820 (BL-4) — destructured props parameter semantics in a real
 * engine (LOCAL Chromium; one engine, not the M13/matrix release evidence).
 *
 * The parameter is lowered onto the named props record: every read of a
 * destructured name is a LIVE `props.<member>` read (per-read getter semantics),
 * while an ordinary derived local stays the documented setup snapshot. Asserted
 * on the real emitted module + real shell:
 *
 * - MOUNT: a destructured read and a derived local initialised FROM it render
 *   together; changing the host property updates the destructured read but NOT
 *   the snapshot (the TSX-03/TSX-05 contrast, now on the parameter spelling);
 * - CLAIM: the server-rendered text is adopted in place (node identity), a
 *   property change after claim performs one characterData write and keeps the
 *   adopted node, and the snapshot stays at its setup value;
 * - the emitted phases are the same producer surface as the named spelling
 *   (`__ssrHost` + `__claim`), pinned at the Node level too.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { build } from 'vite';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { GENERATED_ELEMENT_SHELL_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

const MOUNT_TAG = 'oe-destructured-mount';
const CLAIM_TAG = 'oe-destructured-claim';

function sidecar(tag: string): string {
  return (
    "import { defineIslandConfig } from '@openelement/router';\n" +
    'export const openElement = defineIslandConfig({\n' +
    `  tag: '${tag}',\n` +
    "  hydrate: 'load',\n" +
    "  root: 'shadow',\n" +
    "  properties: { label: { default: '' }, count: { default: 0 } },\n" +
    '});\n'
  );
}

function body(componentName: string, labelBinding = 'label'): string {
  const pattern = labelBinding === 'label' ? 'label' : `label: ${labelBinding}`;
  return (
    `function ${componentName}({ ${pattern}, count }: { label: string; count: number }) {\n` +
    '  const initial = count;\n' +
    '  return (\n' +
    '    <p id="probe">\n' +
    `      {${labelBinding}}:{count}:{initial}\n` +
    '    </p>\n' +
    '  );\n' +
    '}\n' +
    `export default ${componentName};\n`
  );
}

const MOUNT_SOURCE = sidecar(MOUNT_TAG) + body('DestructuredMount', 'document');
const CLAIM_SOURCE = sidecar(CLAIM_TAG) + body('DestructuredClaim');

interface DestructuredHost extends HTMLElement {
  label: string;
  count: number;
}

interface MountApi {
  Element: CustomElementConstructor;
}

interface ClaimApi {
  Element: CustomElementConstructor;
  DestructuredClaim__ssrHost: (props: unknown) => string;
}

declare global {
  interface Window {
    __oeDestructuredMount: MountApi;
    __oeDestructuredClaim: ClaimApi;
    __oeTick: () => Promise<void>;
  }
}

let browser: Browser;
let tempDir = '';
let mountBundle = '';
let claimBundle = '';

function buildShim(dir: string): void {
  const element = join(REPO_ROOT, 'packages/element/src/internal');
  const runtime = join(element, 'compiled/runtime');
  writeFileSync(
    join(dir, 'runtime-shim.ts'),
    [
      `export { claimRecipe, createRecipe, insertRecipe } from ${JSON.stringify(join(runtime, 'recipe.ts'))};`,
      `export { reconcileEachEntries } from ${JSON.stringify(join(runtime, 'each-reconcile.ts'))};`,
      `export { bindSignalWrites, runUntracked } from ${JSON.stringify(join(runtime, 'bindings.ts'))};`,
      `export { runtimeProbe } from ${JSON.stringify(join(runtime, 'observability.ts'))};`,
      `export { signal } from ${JSON.stringify(join(element, 'signal/framework.ts'))};`,
      `export { attributeValueOf, classValueOf, assertSafeUrlAttribute, displayValue, removeNodes } from ${JSON.stringify(join(runtime, 'values.ts'))};`,
      `import * as claimInvariants from ${JSON.stringify(join(runtime, 'claim-invariants.ts'))};`,
      `export const { assertEachAnchor, assertEachEndMarker, assertElementInHtmlNamespace, assertStaticAttributeSeed, assertTextSlotMarker, assertWhenAnchor, assertWhenEndMarker, entrySeedMismatch, isEachEndMarker, isWhenEndMarker, leafClaimMismatch, leafRuntimeError, readEntryKeyMarker } = claimInvariants;`,
      `import * as markers from ${JSON.stringify(join(runtime, 'markers.ts'))};`,
      `export const { emitComment, entryKeyMarker, MARKERS, markerText, parseEntryKeyMarker, rangeMarker, slotAnchorMarker, textSlotMarker } = markers;`,
      `export { encodeListKey, tryEncodeListKey } from ${JSON.stringify(join(runtime, 'list-key.ts'))};`,
      `export { claimStaticSiblingRange, openStaticSiblingDirectory } from ${JSON.stringify(join(runtime, 'static-sibling-ranges.ts'))};`,
      `export { beginInstancePass, endInstancePass, joinInstancePass, releaseChildInstance, releaseUnderStructuralScope, retainChildInstance } from ${JSON.stringify(join(runtime, 'instance-ledger.ts'))};`,
      `export { escapeText } from ${JSON.stringify(join(element, 'compiled/escape-text.ts'))};`,
      `export { escapeAttrValue } from ${JSON.stringify(join(element, 'core/html-escape.ts'))};`,
      `export { isMarkedStyleLinkNode } from ${JSON.stringify(join(element, 'compiled/style-link-tags.ts'))};`,
      '',
    ].join('\n'),
  );
}

async function buildBundle(input: {
  readonly name: string;
  readonly globalName: string;
  readonly code: string;
  readonly extraEntry: readonly string[];
}): Promise<string> {
  const element = join(REPO_ROOT, 'packages/element/src/internal');
  const island = join(tempDir, `${input.name}-island.js`);
  const entry = join(tempDir, `${input.name}-entry.ts`);
  writeFileSync(island, input.code);
  writeFileSync(
    entry,
    [
      ...input.extraEntry,
      `export { createGeneratedElementClass } from ${JSON.stringify(join(element, 'compiled/generated-element/shell.ts'))};`,
      `export { runtimeProbe } from ${JSON.stringify(join(element, 'compiled/runtime/observability.ts'))};`,
      '',
    ].join('\n'),
  );
  const result = await build({
    configFile: false,
    root: tempDir,
    logLevel: 'silent',
    resolve: {
      alias: {
        [GENERATED_LEAF_RUNTIME_SPECIFIER]: join(tempDir, 'runtime-shim.ts'),
        [GENERATED_ELEMENT_SHELL_SPECIFIER]: join(element, 'compiled/generated-element/shell.ts'),
      },
    },
    build: {
      write: false,
      minify: false,
      lib: {
        entry,
        formats: ['iife'],
        name: input.globalName,
        fileName: () => `${input.name}.js`,
      },
    },
  });
  const output = (
    Array.isArray(result) ? result[0]!.output : (result as { output: unknown[] }).output
  ) as Array<{ type: string; code?: string }>;
  const chunk = output.find((item) => item.type === 'chunk');
  if (chunk?.code === undefined) throw new Error(`the ${input.name} build produced no chunk`);
  return chunk.code;
}

const PAGE_SETUP = `
  window.__oeTick = () => new Promise((resolve) => setTimeout(resolve, 0));
  window.__oeErrors = [];
  window.addEventListener('error', (event) => {
    window.__oeErrors.push(event.error && event.error.message ? event.error.message : event.message);
  });
`;

async function openPage(bundle: string): Promise<Page> {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ content: bundle });
  await page.addScriptTag({ content: PAGE_SETUP });
  return page;
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'oe-destructured-props-'));
  buildShim(tempDir);
  const mount = compileGeneratedElementIfAdmitted(
    MOUNT_SOURCE,
    '/proj/app/islands/destructured-mount.tsx',
    { site: { tag: MOUNT_TAG, root: 'shadow' } },
  );
  const claim = compileGeneratedElementIfAdmitted(
    CLAIM_SOURCE,
    '/proj/app/islands/destructured-claim.tsx',
    { site: { tag: CLAIM_TAG, root: 'shadow' } },
  );
  expect(mount).not.toBeNull();
  expect(claim).not.toBeNull();
  expect(claim!.ssrHostExport).toBe('DestructuredClaim__ssrHost');
  mountBundle = await buildBundle({
    name: 'mount',
    globalName: '__oeDestructuredMount',
    code: mount!.code,
    extraEntry: [`export { default as Element } from './mount-island.js';`],
  });
  claimBundle = await buildBundle({
    name: 'claim',
    globalName: '__oeDestructuredClaim',
    code: claim!.code,
    extraEntry: [
      `export { default as Element } from './claim-island.js';`,
      `export { ${claim!.ssrHostExport} } from './claim-island.js';`,
    ],
  });
  browser = await chromium.launch();
}, 240_000);

afterAll(async () => {
  await browser?.close();
  if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true });
});

describe('destructured props parameter (Chromium)', () => {
  test('MOUNT: an aliased destructured read is live, and a derived local stays a snapshot', async () => {
    const page = await openPage(mountBundle);
    try {
      const result = (await page.evaluate(async (tagName) => {
        const win = window as unknown as Window & { __oeDestructuredMount: MountApi };
        customElements.define(tagName, win.__oeDestructuredMount.Element);
        const host = document.createElement(tagName) as DestructuredHost;
        host.label = 'a';
        host.count = 1;
        document.body.append(host);
        await win.__oeTick();
        const shadow = host.shadowRoot!;
        const text = (): string => shadow.querySelector('#probe')!.textContent!.replace(/\s+/g, '');
        const initial = text();
        host.count = 2;
        await win.__oeTick();
        const countWrite = text();
        host.label = 'b';
        host.count = 3;
        await win.__oeTick();
        const bothWrites = text();
        return {
          initial,
          countWrite,
          bothWrites,
          errors: (win as unknown as { __oeErrors: string[] }).__oeErrors,
        };
      }, MOUNT_TAG)) as {
        initial: string;
        countWrite: string;
        bothWrites: string;
        errors: string[];
      };
      expect(result.errors).toEqual([]);
      expect(result.initial).toBe('a:1:1');
      // Live destructured read updates; the snapshot local keeps its setup value.
      expect(result.countWrite).toBe('a:2:1');
      expect(result.bothWrites).toBe('b:3:1');
    } finally {
      await page.close();
    }
  });

  test('CLAIM: server text is adopted in place and later reads are live', async () => {
    const page = await openPage(claimBundle);
    try {
      const result = (await page.evaluate(async (tagName) => {
        const win = window as unknown as Window & { __oeDestructuredClaim: ClaimApi };
        const mod = win.__oeDestructuredClaim;
        customElements.define(tagName, mod.Element);
        const html = mod.DestructuredClaim__ssrHost({ label: 'a', count: 1 });
        const frame = document.createElement('div');
        frame.setHTMLUnsafe(html);
        const host = frame.firstElementChild as DestructuredHost;
        const shadow = host.shadowRoot!;
        const serverNode = shadow.querySelector('#probe');
        const serverText = (serverNode?.textContent ?? '').replace(/\s+/g, '');
        host.label = 'a';
        host.count = 1;
        document.body.append(frame);
        await win.__oeTick();
        const node = shadow.querySelector('#probe');
        const adopted = node === serverNode;
        const claimedText = (node?.textContent ?? '').replace(/\s+/g, '');
        host.count = 5;
        await win.__oeTick();
        const updatedText = (node?.textContent ?? '').replace(/\s+/g, '');
        const keptNode = shadow.querySelector('#probe') === serverNode;
        return {
          serverText,
          claimedText,
          adopted,
          updatedText,
          keptNode,
          errors: (win as unknown as { __oeErrors: string[] }).__oeErrors,
        };
      }, CLAIM_TAG)) as {
        serverText: string;
        claimedText: string;
        adopted: boolean;
        updatedText: string;
        keptNode: boolean;
        errors: string[];
      };
      expect(result.errors).toEqual([]);
      expect(result.serverText).toBe('a:1:1');
      expect(result.adopted).toBe(true);
      expect(result.claimedText).toBe('a:1:1');
      // A claimed projection keeps the adopted node and updates the live read;
      // the snapshot stays at its claim-time value.
      expect(result.keptNode).toBe(true);
      expect(result.updatedText).toBe('a:5:1');
    } finally {
      await page.close();
    }
  });
});

test('a rest parameter observes native reads and stays a snapshot after mount and claim', async () => {
  const tag = 'oe-rest-snapshot';
  const source =
    sidecar(tag) +
    `export default function Rest({ label: name, ...rest }: { label: string; count: number }) {
      const text = name + ':' + rest.count + ':' + Object.hasOwn(rest, 'label');
      return <p id="probe">{text}</p>;
    }`;
  const compiled = compileGeneratedElementIfAdmitted(source, '/proj/app/islands/rest.tsx', {
    site: { tag, root: 'shadow' },
  });
  expect(compiled).not.toBeNull();
  const bundle = await buildBundle({
    name: 'rest',
    globalName: '__oeRest',
    code: compiled!.code,
    extraEntry: [
      "export { default as Element, Rest__ssr, Rest__ssrHost } from './rest-island.js';",
    ],
  });
  const page = await openPage(bundle);
  try {
    const result = await page.evaluate(async (tagName) => {
      const { __oeRest: api } = window as unknown as {
        __oeRest: {
          Element: CustomElementConstructor;
          Rest__ssr: (input: DestructuredHost) => string;
          Rest__ssrHost: (input: { label: string; count: number }) => string;
        };
      };
      const reads: string[] = [];
      const input = {
        get count() {
          reads.push('count');
          return 1;
        },
        get label() {
          reads.push('label');
          return 'a';
        },
      };
      const native = ({ label: name, ...rest }: { label: string; count: number }): string =>
        name + ':' + rest.count + ':' + Object.hasOwn(rest, 'label');
      const plain = native(input);
      const nativeReads = reads.splice(0);
      const rendered = api.Rest__ssr(input as DestructuredHost);
      const producerReads = reads.splice(0);

      const frame = document.createElement('div');
      frame.setHTMLUnsafe(api.Rest__ssrHost({ label: 'a', count: 1 }));
      const claimed = frame.firstElementChild as DestructuredHost;
      const serverNode = claimed.shadowRoot!.querySelector('#probe');
      customElements.define(tagName, api.Element);
      document.body.append(frame);

      const mounted = document.createElement(tagName) as DestructuredHost;
      mounted.label = 'a';
      mounted.count = 1;
      document.body.append(mounted);
      await window.__oeTick();
      const claimedNode = claimed.shadowRoot!.querySelector('#probe');
      const mountedNode = mounted.shadowRoot!.querySelector('#probe');
      const initial = [claimedNode?.textContent, mountedNode?.textContent];

      claimed.count = 4;
      mounted.label = 'b';
      await window.__oeTick();
      return {
        plain,
        nativeReads,
        producerReads,
        renderedMatches: rendered.includes(plain),
        initial,
        after: [claimedNode?.textContent, mountedNode?.textContent],
        adopted: claimedNode === serverNode,
        errors: (window as unknown as { __oeErrors: string[] }).__oeErrors,
      };
    }, tag);
    expect(result).toEqual({
      plain: 'a:1:false',
      nativeReads: ['label', 'count'],
      producerReads: ['label', 'count'],
      renderedMatches: true,
      initial: ['a:1:false', 'a:1:false'],
      after: ['a:1:false', 'a:1:false'],
      adopted: true,
      errors: [],
    });
  } finally {
    await page.close();
  }
});

test.each([
  ['required', 'label: string', '{}', 'ready', 'label'],
  ['optional', 'label?: string', '{}', 'ready', 'label'],
  ['explicit host', 'label?: string', "{ default: 'host' }", 'host', 'label'],
  ['keyed list', 'label?: string', '{}', 'ready', 'Math'],
  ['setup local', 'label: string', "{ default: 'ready' }", 'ready', 'Math'],
])(
  '%s string default agrees across native setup, SSR, mount and claim',
  async (name, annotation, row, expected, binding) => {
    const key = name.replace(' ', '-');
    const tag = 'oe-default-' + key;
    const setupLocal = name === 'setup local';
    const parameter = setupLocal
      ? `props: { ${annotation} }`
      : `{ label: ${binding} = 'ready' }: { ${annotation} }`;
    const source = `
    import { signal } from '@openelement/element';
    export const openElement = {
      tag: '${tag}', root: 'shadow', hydrate: 'load', properties: { label: ${row} }
    };
    export default function Defaulted(${parameter}) {
      ${setupLocal ? 'const Math = props.label;' : ''}
      const items = signal(['A']);
      return <section>
        <button onClick={() => { items.value = ['A', 'B']; }}>{${binding}}</button>
        <ul>{items.value.map(item => <li key={item}>{item}</li>)}</ul>
      </section>;
    }
  `;
    const compiled = compileGeneratedElementIfAdmitted(source, 'defaulted.tsx', {
      site: { tag, root: 'shadow' },
    });
    expect(compiled?.ssrHostExport).toBe('Defaulted__ssrHost');
    const bundle = await buildBundle({
      name: key,
      globalName: '__oeDefault',
      code: compiled!.code,
      extraEntry: [`export { default as Element, Defaulted__ssrHost } from './${key}-island.js';`],
    });
    const page = await openPage(bundle);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    try {
      const result = await page.evaluate(
        async ({ tagName, hostDefault }) => {
          const { __oeDefault: api } = window as unknown as {
            __oeDefault: {
              Element: CustomElementConstructor;
              Defaulted__ssrHost: (input: { label?: string | undefined }) => string;
            };
          };
          const plain = ({ label = 'ready' }: { label?: string | undefined }) => label;
          const control = [undefined, '', 'given'].map((label) =>
            plain({ label: label ?? hostDefault }),
          );
          const inputs = [{}, { label: undefined }, { label: '' }, { label: 'given' }];
          const frame = document.createElement('div');
          frame.setHTMLUnsafe(inputs.map((input) => api.Defaulted__ssrHost(input)).join(''));
          const hosts = [...frame.children] as HTMLElement[];
          const original = hosts.map((host) => host.shadowRoot!.querySelector('button')!);
          const originalItems = hosts.map((host) => host.shadowRoot!.querySelector('li')!);
          const serverValues = original.map((node) => node.textContent);
          customElements.define(tagName, api.Element);
          document.body.append(frame);
          const mounted = inputs.map((input) => {
            const host = Object.assign(document.createElement(tagName), input);
            document.body.append(host);
            return host;
          });
          await window.__oeTick();
          const claimedRoot = hosts[0]!.shadowRoot!;
          claimedRoot.querySelector('button')!.click();
          await window.__oeTick();
          return {
            control,
            serverValues,
            claimed: hosts.map(
              (host, index) => host.shadowRoot!.querySelector('button') === original[index],
            ),
            claimValues: hosts.map((host) => host.shadowRoot!.querySelector('button')!.textContent),
            mountValues: mounted.map(
              (host) => host.shadowRoot!.querySelector('button')!.textContent,
            ),
            claimedItems: hosts.map(
              (host, index) => host.shadowRoot!.querySelector('li') === originalItems[index],
            ),
            mountedItems: mounted.map((host) => host.shadowRoot!.querySelector('li')?.textContent),
            updatedItems: [...claimedRoot.querySelectorAll('li')].map((node) => node.textContent),
          };
        },
        { tagName: tag, hostDefault: name === 'explicit host' ? 'host' : undefined },
      );
      expect(result.control).toEqual([expected, '', 'given']);
      expect(result.serverValues).toEqual([expected, expected, '', 'given']);
      expect(result.claimed).toEqual([true, true, true, true]);
      expect(result.claimValues).toEqual(result.serverValues);
      expect(result.mountValues).toEqual(result.serverValues);
      expect(result.claimedItems).toEqual([true, true, true, true]);
      expect(result.mountedItems).toEqual(['A', 'A', 'A', 'A']);
      expect(result.updatedItems).toEqual(['A', 'B']);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  },
);
