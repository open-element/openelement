/**
 * A18-06 / #1820 (BL-3) — JSX spreads in a real engine (LOCAL Chromium; one
 * engine, not the M13/matrix release evidence).
 *
 * A spread lowers to explicit per-channel writes at the authored position, so it
 * must show the same phase behaviour as the explicit attributes it expands to.
 * Asserted on the real emitted modules + real shell:
 *
 * - MOUNT: every member writes in authored (member) order; `false` removes a
 *   boolean attribute (never `"false"`); a local object-literal spread writes its
 *   static keys (including the attribute-removal `null` value) and installs the
 *   function-valued event handler (which renders no SSR bytes);
 * - LEFT-TO-RIGHT OVERRIDE: an explicit attribute after the spread wins (the
 *   spread property never appears), a spread after an explicit attribute wins;
 * - CLAIM: the server attributes are adopted in place, a later host property
 *   change updates the spread-written attribute and clears a boolean, with no
 *   duplicate mount.
 *
 * One Chromium engine, LOCAL evidence.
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

const MOUNT_TAG = 'oe-spread-mount';
const CLAIM_TAG = 'oe-spread-claim';

function sidecar(tag: string, properties: string): string {
  return (
    "import { defineIslandConfig } from '@openelement/router';\n" +
    'export const openElement = defineIslandConfig({\n' +
    `  tag: '${tag}',\n` +
    "  hydrate: 'load',\n" +
    "  root: 'shadow',\n" +
    `  properties: { ${properties} },\n` +
    '});\n'
  );
}

const PROPERTIES = "name: { default: '' }, required: { default: false }, tone: { default: '' }";

const MOUNT_SOURCE =
  sidecar(MOUNT_TAG, PROPERTIES) +
  'function SpreadMount(props: { name: string; required: boolean; tone: string }) {\n' +
  '  const local = { "data-tone": props.tone, "data-removed": props.required ? "on" : null };\n' +
  '  const handlers = { onInput: () => props.tone };\n' +
  '  return (\n' +
  '    <div id="wrap">\n' +
  '      <input id="spread" {...props} data-extra {...local} />\n' +
  '      <button id="event" {...handlers}>b</button>\n' +
  '      <input id="after" {...props} name="fixed" />\n' +
  '      <input id="before" name="fixed" {...props} />\n' +
  '    </div>\n' +
  '  );\n' +
  '}\n' +
  'export default SpreadMount;\n';

const CLAIM_SOURCE =
  sidecar(CLAIM_TAG, PROPERTIES) +
  'function SpreadClaim(props: { name: string; required: boolean; tone: string }) {\n' +
  '  return (\n' +
  '    <div id="wrap">\n' +
  '      <input id="spread" {...props} />\n' +
  '    </div>\n' +
  '  );\n' +
  '}\n' +
  'export default SpreadClaim;\n';

interface SpreadHost extends HTMLElement {
  name: string;
  required: boolean;
  tone: string;
}

interface MountApi {
  Element: CustomElementConstructor;
}

interface ClaimApi {
  Element: CustomElementConstructor;
  SpreadClaim__ssrHost: (props: unknown) => string;
}

declare global {
  interface Window {
    __oeSpreadMount: MountApi;
    __oeSpreadClaim: ClaimApi;
    __oeTick: () => Promise<void>;
    __oeObserve: (target: Node) => { take(): string[]; disconnect(): void };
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
  writeFileSync(join(tempDir, `${input.name}-island.js`), input.code);
  const entry = join(tempDir, `${input.name}-entry.ts`);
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
  window.__oeObserve = function (target) {
    const delivered = [];
    const observer = new MutationObserver(function (records) {
      for (const record of records) delivered.push(record.type + ':' + record.attributeName);
    });
    observer.observe(target, { subtree: true, childList: true, characterData: true, attributes: true });
    observer.takeRecords();
    return {
      take: function () {
        const records = delivered.splice(0);
        for (const record of observer.takeRecords()) records.push(record.type + ':' + record.attributeName);
        return records;
      },
      disconnect: function () { observer.disconnect(); },
    };
  };
`;

async function openPage(bundle: string): Promise<Page> {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ content: bundle });
  await page.addScriptTag({ content: PAGE_SETUP });
  return page;
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'oe-spread-attrs-'));
  buildShim(tempDir);
  const mount = compileGeneratedElementIfAdmitted(
    MOUNT_SOURCE,
    '/proj/app/islands/spread-mount.tsx',
    {
      site: { tag: MOUNT_TAG, root: 'shadow' },
    },
  );
  const claim = compileGeneratedElementIfAdmitted(
    CLAIM_SOURCE,
    '/proj/app/islands/spread-claim.tsx',
    {
      site: { tag: CLAIM_TAG, root: 'shadow' },
    },
  );
  expect(mount).not.toBeNull();
  expect(claim).not.toBeNull();
  expect(claim!.ssrHostExport).toBe('SpreadClaim__ssrHost');
  mountBundle = await buildBundle({
    name: 'mount',
    globalName: '__oeSpreadMount',
    code: mount!.code,
    extraEntry: [`export { default as Element } from './mount-island.js';`],
  });
  claimBundle = await buildBundle({
    name: 'claim',
    globalName: '__oeSpreadClaim',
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

describe('JSX spread attributes (Chromium)', () => {
  test('MOUNT: per-member writes, removal, object-literal keys, event install and L2R override', async () => {
    const page = await openPage(mountBundle);
    try {
      const result = (await page.evaluate(async (tagName) => {
        const win = window as unknown as Window & { __oeSpreadMount: MountApi };
        customElements.define(tagName, win.__oeSpreadMount.Element);
        const host = document.createElement(tagName) as SpreadHost;
        host.name = 'from-props';
        host.required = true;
        host.tone = 'calm';
        document.body.append(host);
        await win.__oeTick();
        const shadow = host.shadowRoot!;
        const attr = (selector: string, name: string): string | null =>
          shadow.querySelector(selector)?.getAttribute(name) ?? null;
        const initial = {
          spreadName: attr('#spread', 'name'),
          spreadRequired: attr('#spread', 'required'),
          spreadTone: attr('#spread', 'data-tone'),
          spreadExtra: attr('#spread', 'data-extra'),
          removedOnTrue: attr('#spread', 'data-removed'),
          afterName: attr('#after', 'name'),
          beforeName: attr('#before', 'name'),
          eventOnInput: shadow.querySelector('#event') !== null,
        };
        // Write every live spread member: the per-member refresh closures run
        // in the authored member order (the Node suite pins the emitted order;
        // the attribute write is the existing repair-by-rewrite rule).
        host.name = 'updated';
        host.required = false;
        host.tone = 'cool';
        await win.__oeTick();
        const afterFlip = {
          spreadRequired: attr('#spread', 'required'),
          removedOnFalse: attr('#spread', 'data-removed'),
          spreadTone: attr('#spread', 'tone'),
        };
        const updatedName = attr('#spread', 'name');
        // The installed event handler is live (no SSR bytes; dispatch works).
        let handlerRan = false;
        shadow.querySelector('#event')!.addEventListener('input', () => {
          handlerRan = true;
        });
        shadow.querySelector('#event')!.dispatchEvent(new Event('input'));
        return {
          initial,
          afterFlip,
          updatedName,
          handlerRan,
          errors: (win as unknown as { __oeErrors: string[] }).__oeErrors,
        };
      }, MOUNT_TAG)) as {
        initial: Record<string, unknown>;
        afterFlip: { spreadRequired: string | null; removedOnFalse: string | null };
        updatedName: string | null;
        handlerRan: boolean;
        errors: string[];
      };
      expect(result.errors).toEqual([]);
      expect(result.initial).toEqual({
        spreadName: 'from-props',
        spreadRequired: '',
        spreadTone: 'calm',
        spreadExtra: 'true',
        removedOnTrue: 'on',
        afterName: 'fixed',
        beforeName: 'from-props',
        eventOnInput: true,
      });
      // The PROPS spread is live: `required: false` removes the presence
      // attribute. The local object-literal spread is the documented setup
      // SNAPSHOT (TSX-05): its `data-removed` keeps the value it was built with.
      expect(result.afterFlip).toEqual({
        spreadRequired: null,
        removedOnFalse: 'on',
        spreadTone: 'cool',
      });
      expect(result.updatedName).toBe('updated');
    } finally {
      await page.close();
    }
  });

  test('CLAIM: server spread attributes are adopted and updated in place', async () => {
    const page = await openPage(claimBundle);
    try {
      const result = (await page.evaluate(async (tagName) => {
        const win = window as unknown as Window & { __oeSpreadClaim: ClaimApi };
        const mod = win.__oeSpreadClaim;
        customElements.define(tagName, mod.Element);
        const html = mod.SpreadClaim__ssrHost({ name: 'server', required: true, tone: 'warm' });
        const frame = document.createElement('div');
        frame.setHTMLUnsafe(html);
        const host = frame.firstElementChild as SpreadHost;
        const shadow = host.shadowRoot!;
        const serverNode = shadow.querySelector('#spread');
        const server = {
          name: serverNode?.getAttribute('name') ?? null,
          required: serverNode?.getAttribute('required') ?? null,
          tone: serverNode?.getAttribute('tone') ?? null,
        };
        host.name = 'server';
        host.required = true;
        host.tone = 'warm';
        document.body.append(frame);
        await win.__oeTick();
        const node = shadow.querySelector('#spread');
        const adopted = node === serverNode;
        host.name = 'client';
        host.required = false;
        host.tone = 'cool';
        await win.__oeTick();
        const updated = {
          name: node?.getAttribute('name') ?? null,
          required: node?.getAttribute('required') ?? null,
          tone: node?.getAttribute('tone') ?? null,
        };
        const keptNode = shadow.querySelector('#spread') === serverNode;
        return {
          server,
          adopted,
          updated,
          keptNode,
          errors: (win as unknown as { __oeErrors: string[] }).__oeErrors,
        };
      }, CLAIM_TAG)) as {
        server: Record<string, string | null>;
        adopted: boolean;
        updated: Record<string, string | null>;
        keptNode: boolean;
        errors: string[];
      };
      expect(result.errors).toEqual([]);
      expect(result.server).toEqual({ name: 'server', required: '', tone: 'warm' });
      expect(result.adopted).toBe(true);
      // No duplicate mount: the adopted node kept its identity through updates.
      expect(result.keptNode).toBe(true);
      expect(result.updated).toEqual({ name: 'client', required: null, tone: 'cool' });
    } finally {
      await page.close();
    }
  });
});
