/**
 * A19-01 (P1d) — lifecycle pins for the authored parameter-default carrier, on
 * the real emitted module + real shell in LOCAL Chromium (one engine). A carrier
 * row is a STRING descriptor row whose default is a factory returning
 * `undefined`, so it reads `undefined` until supplied and the authored fallback
 * renders. Each test pins what the runtime does TODAY, reading the live DOM,
 * property, attribute or SSR string of a carrier row — never emitted text.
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
import {
  resolveGeneratedElementProps,
  type GeneratedElementDescriptor,
  type GeneratedElementProperty,
} from '../../../element/src/internal/compiled/generated-element/shell.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

function sidecar(tag: string, properties: string): string {
  return `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ tag: '${tag}', root: 'shadow', hydrate: 'load', properties: { ${properties} } });
`;
}

const DEFAULTED_BODY = `export default function C({ label = 'ready' }: { label?: string }) {
  return <b id="text">{label}</b>;
}
`;

const ISLANDS = {
  // An authored parameter default and no sidecar default: the carrier row.
  carrier: {
    tag: 'oe-p1d-carrier',
    source: sidecar('oe-p1d-carrier', 'label: {}') + DEFAULTED_BODY,
  },
  // The same carrier row, reflecting.
  reflect: {
    tag: 'oe-p1d-reflect',
    source: sidecar('oe-p1d-reflect', 'label: { reflect: true }') + DEFAULTED_BODY,
  },
  // An optional string member with no default anywhere, beside a required one.
  optional: {
    tag: 'oe-p1d-optional',
    source:
      sidecar('oe-p1d-optional', 'label: {}, text: {}') +
      `export default function C({ label, text }: { label?: string; text: string }) {
  return <button id="read">{label === undefined ? 'absent' : label}{text}</button>;
}
`,
  },
};

type IslandApi = { Element: CustomElementConstructor; C__ssrHost: (props: unknown) => string };
interface PageWindow {
  __oeTick: () => Promise<void>;
  __oecarrier: IslandApi;
  __oeoptional: IslandApi;
  __oereflect: IslandApi;
}
type LabelHost = HTMLElement & { label: string | undefined };
type Read = string | null;
/** One read of the live host, in the order the steps record it. */
type Snapshot = readonly [text: Read, label: Read, attr: Read, absent: boolean];

let browser: Browser;
let tempDir = '';
const bundles: Partial<Record<keyof typeof ISLANDS, string>> = {};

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

/** Run a script in one page of a bundle; the script runs IN the page and closes over nothing. */
async function drive<R>(
  bundle: string,
  tag: string,
  script: (tagName: string) => Promise<R>,
): Promise<R> {
  const page = await openPage(bundle);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const seen = await page.evaluate(script, tag);
  await page.close();
  expect(errors).toEqual([]);
  return seen;
}

/** Compile one island: an admission refusal fails here, it never skips a case. */
function admittedCode(source: string, name: string, tag: string): string {
  const compiled = compileGeneratedElementIfAdmitted(source, `/proj/app/islands/${name}.tsx`, {
    site: { tag, root: 'shadow' },
  });
  expect(compiled, `${name}: the island is admitted`).not.toBeNull();
  return compiled!.code;
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'oe-p1d-lifecycle-'));
  buildShim(tempDir);
  for (const name of ['carrier', 'optional', 'reflect'] as const) {
    const island = ISLANDS[name];
    bundles[name] = await buildBundle({
      name,
      globalName: `__oe${name}`,
      code: admittedCode(island.source, name, island.tag),
      extraEntry: [
        `export { default as Element } from './${name}-island.js';`,
        ...(name === 'optional' ? [`export { C__ssrHost } from './optional-island.js';`] : []),
      ],
    });
  }
  browser = await chromium.launch();
}, 240_000);

afterAll(async () => {
  await browser?.close();
  if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true });
});

describe('T1 — an optional string member with no default anywhere (consumer form)', () => {
  test('resolves undefined until supplied; a required string reads the type zero', () => {
    const island = ISLANDS.optional;
    const code = admittedCode(island.source, 'optional', island.tag);
    const table = /\n {2}properties: \[\n([\s\S]*?)\n {2}\],/.exec(code);
    expect(table, 'no descriptor properties table').not.toBeNull();
    // The rows are the compiler's OWN emitted literal, evaluated as the module does.
    const rows = new Function(`return [\n${table![1]}\n];`)() as GeneratedElementProperty[];
    expect(rows.map((row) => row.name)).toEqual(['label', 'text']);
    // The optional member carries the same factory; a required member takes the type zero.
    expect(typeof rows[0]!.default).toBe('function');
    expect(typeof rows[1]!.default).not.toBe('function');
    const descriptor: GeneratedElementDescriptor = {
      tag: island.tag,
      properties: rows,
      createRecipe: (() => ({ mount: () => [], createProps: () => ({}) })) as never,
    };
    const resolve = (props?: Readonly<Record<string, unknown>>): Record<string, unknown> =>
      resolveGeneratedElementProps(descriptor, props);
    // `undefined` keeps the author's own `label === undefined` branch live.
    expect(resolve().label).toBeUndefined();
    expect(resolve({ label: 'x' }).label).toBe('x');
    expect(resolve().text).toBe(''); // positive control: a non-carrier row reads the type zero
  });
});

describe('T2 — attribute removal returns a carrier row to absence', () => {
  test('the authored default renders again; an empty string survives', async () => {
    const seen = await drive(bundles.carrier!, ISLANDS.carrier.tag, async (tagName) => {
      const win = window as unknown as PageWindow;
      customElements.define(tagName, win.__oecarrier.Element);
      const host = document.createElement(tagName) as LabelHost;
      const seen: Snapshot[] = [];
      const step = async (): Promise<void> => {
        await win.__oeTick();
        seen.push([
          host.shadowRoot?.querySelector('#text')?.textContent ?? null,
          host.label ?? null,
          host.getAttribute('label'),
          host.label === undefined,
        ]);
      };
      host.setAttribute('label', 'x');
      document.body.append(host);
      await step();
      host.removeAttribute('label');
      await step();
      host.setAttribute('label', '');
      await step();
      host.removeAttribute('label');
      await step();
      host.label = 'y';
      await step();
      host.label = undefined;
      await step();
      return seen;
    });
    expect(seen).toEqual([
      ['x', 'x', 'x', false], // connected with label="x"
      ['ready', null, null, true], // removed: the authored default renders again
      ['', '', '', false], // an empty string is supplied, not absent
      ['ready', null, null, true], // removed again
      ['y', 'y', null, false], // a property write
      ['ready', null, null, true], // `undefined` written: absence again
    ]);
  });
});

describe('T3 — an optional string member with no initializer reads undefined until supplied', () => {
  test('the SSR strings resolve it and a mounted host follows the attribute', async () => {
    const seen = await drive(bundles.optional!, ISLANDS.optional.tag, async (tagName) => {
      const win = window as unknown as PageWindow;
      // Each SSR string, read through the shadow root it declares.
      const server = [{}, { label: 'x' }, { label: '' }].map((props) => {
        const frame = document.createElement('div');
        frame.setHTMLUnsafe(win.__oeoptional.C__ssrHost(props));
        return frame.firstElementChild?.shadowRoot?.querySelector('#read')?.textContent ?? null;
      });
      customElements.define(tagName, win.__oeoptional.Element);
      const host = document.createElement(tagName) as LabelHost;
      const seen: Snapshot[] = [];
      const step = async (): Promise<void> => {
        await win.__oeTick();
        seen.push([
          host.shadowRoot?.querySelector('#read')?.textContent ?? null,
          host.label ?? null,
          host.getAttribute('label'),
          host.label === undefined,
        ]);
      };
      document.body.append(host);
      await step();
      host.setAttribute('label', 'x');
      await step();
      host.setAttribute('label', '');
      await step();
      host.removeAttribute('label');
      await step();
      return { server, seen };
    });
    expect(seen.server).toEqual(['absent', 'x', '']); // the last is neither word nor `x`
    expect(seen.seen).toEqual([
      ['absent', null, null, true], // mounted with no attribute
      ['x', 'x', 'x', false],
      ['', '', '', false], // present and empty
      ['absent', null, null, true],
    ]);
  });
});

describe('T4 — disconnect and reconnect with a carried default', () => {
  test('reconnect shows a detached write; a detached removal reads the default', async () => {
    const seen = await drive(bundles.carrier!, ISLANDS.carrier.tag, async (tagName) => {
      const win = window as unknown as PageWindow;
      customElements.define(tagName, win.__oecarrier.Element);
      const read = (host: LabelHost): Read =>
        host.shadowRoot?.querySelector('#text')?.textContent ?? null;
      const first = document.createElement(tagName) as LabelHost;
      first.setAttribute('label', 'a');
      document.body.append(first);
      await win.__oeTick();
      const shadow = first.shadowRoot!;
      const node = shadow.querySelector('#text');
      first.remove();
      await win.__oeTick();
      const detachedText = read(first); // the owned nodes are retained (LC-0)
      first.label = 'b';
      await win.__oeTick();
      const writtenDetached = [read(first), first.label] as const; // the scope is disposed
      document.body.append(first);
      await win.__oeTick();
      const reconnectedText = read(first);
      const second = document.createElement(tagName) as LabelHost;
      second.setAttribute('label', 'a');
      document.body.append(second);
      await win.__oeTick();
      const secondMounted = read(second);
      second.remove();
      second.removeAttribute('label');
      await win.__oeTick();
      const secondDetached = [read(second), second.label === undefined] as const;
      document.body.append(second);
      await win.__oeTick();
      return {
        detachedText,
        writtenDetached,
        reconnectedText,
        // Same root and same text node after the reconnect: setup was not repeated.
        sameRoot: first.shadowRoot === shadow,
        sameNode: shadow.querySelector('#text') === node,
        secondMounted,
        secondDetached,
        secondReconnected: read(second),
      };
    });
    expect(seen).toEqual({
      detachedText: 'a',
      writtenDetached: ['a', 'b'], // the DOM cannot change while detached
      reconnectedText: 'b', // the moved tracked value is invalidated on connect
      sameRoot: true,
      sameNode: true,
      secondMounted: 'a',
      secondDetached: ['a', true],
      secondReconnected: 'ready',
    });
  });
});

describe('T5 — a reflecting carrier row treats undefined as attribute absent', () => {
  test('nothing restores the attribute and a removal keeps it absent', async () => {
    const seen = await drive(bundles.reflect!, ISLANDS.reflect.tag, async (tagName) => {
      const win = window as unknown as PageWindow;
      customElements.define(tagName, win.__oereflect.Element);
      const host = document.createElement(tagName) as LabelHost;
      const seen: Snapshot[] = [];
      const step = async (): Promise<void> => {
        await win.__oeTick();
        seen.push([
          host.shadowRoot?.querySelector('#text')?.textContent ?? null,
          host.label ?? null,
          host.getAttribute('label'),
          host.label === undefined,
        ]);
      };
      document.body.append(host);
      await step();
      host.label = 'x';
      await step();
      host.label = undefined;
      await step();
      host.setAttribute('label', 'y');
      await step();
      host.removeAttribute('label');
      await step();
      return seen;
    });
    // A traditional row is restored after a removal; a carrier row's `undefined` serializes to nothing.
    expect(seen).toEqual([
      ['ready', null, null, true], // mounted with no attribute
      ['x', 'x', 'x', false], // the property write reflects
      ['ready', null, null, true], // `undefined` removes the attribute
      ['y', 'y', 'y', false],
      ['ready', null, null, true], // after the removal
    ]);
  });
});
