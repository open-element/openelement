/**
 * Shared helpers for the generated-element form-association browser suites.
 *
 * Split out of `generated-element.forms.browser.test.ts` (Alpha18 wave 3b):
 * the authored islands, the Vite bundle builders and the page bootstrap live
 * here once; the two suites own the assertions. Extracted verbatim.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { build } from 'vite';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import {
  GENERATED_ELEMENT_SHELL_SPECIFIER,
  type GeneratedElementSite,
} from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

export const FILE = '/proj/src/islands/form-card.tsx';

export const SITE: GeneratedElementSite = { tag: 'x-form-card' };

export const ISLAND_SOURCE = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  hydrate: 'idle',
  root: 'shadow',
  formAssociated: true,
  properties: {
    value: { default: '' },
    type: { default: 'email' },
    name: {},
    required: { default: false },
    disabled: { default: false },
  },
});
function FormCard(props: { value: string; type: string; name: string; required: boolean; disabled: boolean }) {
  return <p>{props.value}</p>;
}
export default FormCard;
`;

export const BUTTON_FILE = '/proj/src/islands/form-button.tsx';

export const BUTTON_SITE: GeneratedElementSite = { tag: 'x-form-button' };

export const BUTTON_ISLAND_SOURCE = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  hydrate: 'idle',
  root: 'shadow',
  formAssociated: true,
  properties: {
    label: {},
    disabled: { reflect: true, default: false },
  },
});
function FormButton(props: { label: string; disabled: boolean }) {
  return (
    <button
      class='real'
      type='button'
      disabled={props.disabled}
      onClick={(event: Event) => {
        const control = event.currentTarget as HTMLElement;
        const host = (control.getRootNode() as ShadowRoot).host as HTMLElement;
        if (host.matches(':state(disabled)')) return;
        host.dispatchEvent(
          new globalThis.CustomEvent('open-click', { bubbles: true, composed: true }),
        );
      }}
    >
      {props.label}
    </button>
  );
}
export default FormButton;
`;

export interface PageRuntime {
  FormElement: CustomElementConstructor;
  FormCard__ssr: (props?: unknown, host?: unknown) => string;
  FormCard__ssrHost: (props: unknown, lightChildren?: string) => string;
  createFormCardRecipe: (owner: unknown, host: unknown) => unknown;
  createGeneratedElementClass: (descriptor: unknown) => CustomElementConstructor;
}

export interface ButtonPageRuntime {
  ButtonElement: CustomElementConstructor;
  FormButton__ssrHost: (props: unknown, lightChildren?: string) => string;
  createFormButtonRecipe: (owner: unknown, host: unknown) => unknown;
  createGeneratedElementClass: (descriptor: unknown) => CustomElementConstructor;
}

declare global {
  interface Window {
    __oeForms: PageRuntime;
    __oeFormsButton: ButtonPageRuntime;
  }
}

export let browser: Browser;

export let tempDir = '';

export let bundleFile = '';

export let buttonBundleFile = '';

export interface BundleNames {
  readonly global: string;
  readonly entryExports: string;
}

export const FORM_CARD_BUNDLE: BundleNames = {
  global: '__oeForms',
  entryExports:
    "export { default as FormElement, FormCard__ssr, FormCard__ssrHost, createFormCardRecipe } from './island.js';",
};

export const FORM_BUTTON_BUNDLE: BundleNames = {
  global: '__oeFormsButton',
  entryExports:
    "export { default as ButtonElement, FormButton__ssrHost, createFormButtonRecipe } from './island.js';",
};

export async function buildBundle(dir: string, code: string, names: BundleNames): Promise<string> {
  const element = join(REPO_ROOT, 'packages/element/src/internal');
  const runtime = join(element, 'compiled/runtime');
  const shim = join(dir, 'runtime-shim.ts');
  const entry = join(dir, 'entry.ts');
  writeFileSync(join(dir, 'island.js'), code);
  writeFileSync(
    shim,
    [
      `export { claimRecipe, createRecipe, insertRecipe } from ${JSON.stringify(join(runtime, 'recipe.ts'))};`,
      `export { reconcileEachEntries } from ${JSON.stringify(join(runtime, 'each-reconcile.ts'))};`,
      `export { bindSignalWrites, runUntracked } from ${JSON.stringify(join(runtime, 'bindings.ts'))};`,
      `export { runtimeProbe } from ${JSON.stringify(join(runtime, 'observability.ts'))};`,
      `export { attributeValueOf, assertSafeUrlAttribute, displayValue, removeNodes } from ${JSON.stringify(join(runtime, 'values.ts'))};`,
      `import * as claimInvariants from ${JSON.stringify(join(runtime, 'claim-invariants.ts'))};`,
      `export const { assertEachAnchor, assertEachEndMarker, assertElementInHtmlNamespace, assertStaticAttributeSeed, assertTextSlotMarker, assertWhenAnchor, assertWhenEndMarker, entrySeedMismatch, isEachEndMarker, isWhenEndMarker, leafClaimMismatch, leafRuntimeError, readEntryKeyMarker } = claimInvariants;`,
      `import * as markers from ${JSON.stringify(join(runtime, 'markers.ts'))};`,
      `export const { emitComment, entryKeyMarker, MARKERS, markerText, parseEachMarker, parseEntryKeyMarker, parseRangeMarker, parseTextSlotMarker, rangeMarker, textSlotMarker } = markers;`,
      `export { encodeListKey, tryEncodeListKey } from ${JSON.stringify(join(runtime, 'list-key.ts'))};`,
      `export { claimStaticSiblingRange, openStaticSiblingDirectory } from ${JSON.stringify(join(runtime, 'static-sibling-ranges.ts'))};`,
      `export { escapeText } from ${JSON.stringify(join(element, 'compiled/escape-text.ts'))};`,
      `export { escapeAttrValue } from ${JSON.stringify(join(element, 'core/html-escape.ts'))};`,
      `export { isMarkedStyleLinkNode } from ${JSON.stringify(join(element, 'compiled/style-link-tags.ts'))};`,
      '',
    ].join('\n'),
  );
  writeFileSync(
    entry,
    [
      `${names.entryExports}`,
      `export { createGeneratedElementClass } from ${JSON.stringify(join(element, 'compiled/generated-element/shell.ts'))};`,
      '',
    ].join('\n'),
  );
  const result = await build({
    configFile: false,
    root: dir,
    logLevel: 'silent',
    resolve: {
      alias: {
        [GENERATED_LEAF_RUNTIME_SPECIFIER]: shim,
        [GENERATED_ELEMENT_SHELL_SPECIFIER]: join(element, 'compiled/generated-element/shell.ts'),
      },
    },
    build: {
      write: false,
      minify: false,
      lib: { entry, formats: ['iife'], name: names.global, fileName: () => 'forms.js' },
    },
  });
  const output = Array.isArray(result)
    ? result[0]!.output
    : (result as { output: unknown[] }).output;
  const chunk = (
    output as Array<{ type: string; code?: string; moduleIds?: readonly string[] }>
  ).find((item) => item.type === 'chunk');
  if (chunk?.code === undefined) throw new Error('the forms vertical produced no chunk');
  const file = join(dir, 'forms.js');
  writeFileSync(file, chunk.code);
  return file;
}

export const PAGE_SETUP = `
  window.__oeTick = () => new Promise((resolve) => setTimeout(resolve, 0));
`;

export async function openPage(bundle: string = bundleFile): Promise<Page> {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ path: bundle });
  await page.addScriptTag({ content: PAGE_SETUP });
  return page;
}

export async function setupSuite(): Promise<void> {
  tempDir = mkdtempSync(join(tmpdir(), 'oe-m09-forms-'));
  const compiled = compileGeneratedElementIfAdmitted(ISLAND_SOURCE, FILE, { site: SITE });
  expect(compiled).not.toBeNull();
  expect(compiled!.code).toContain('formAssociated: true,');
  expect(compiled!.code).toContain('createFormCardRecipe');
  // Each bundle gets its own directory: buildBundle writes island.js/entry.ts
  // alongside the bundle, so two builds sharing one dir would overwrite each
  // other's inputs.
  bundleFile = await buildBundle(
    mkdtempSync(join(tempDir, 'card-')),
    compiled!.code,
    FORM_CARD_BUNDLE,
  );
  const buttonCompiled = compileGeneratedElementIfAdmitted(BUTTON_ISLAND_SOURCE, BUTTON_FILE, {
    site: BUTTON_SITE,
  });
  expect(buttonCompiled).not.toBeNull();
  // The button shape keeps the descriptor's formAssociated row and the normal
  // (reflecting) disabled row; no value row exists to publish.
  expect(buttonCompiled!.code).toContain('formAssociated: true,');
  expect(buttonCompiled!.code).toContain(
    '    { name: "disabled", attribute: "disabled", type: "boolean", reflect: true, default: false },',
  );
  expect(buttonCompiled!.code.match(/\{ name: "value"/)).toBeNull();
  buttonBundleFile = await buildBundle(
    mkdtempSync(join(tempDir, 'button-')),
    buttonCompiled!.code,
    FORM_BUTTON_BUNDLE,
  );
  browser = await chromium.launch();
}
export const SETUPSUITE_TIMEOUT = 180_000;

export async function teardownSuite(): Promise<void> {
  await browser?.close();
  if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true });
}

export type FormHost = HTMLElement & {
  value: string;
  disabled: boolean;
  required: boolean;
  formResetCallback(): void;
  formStateRestoreCallback(state: File | string | FormData | null, mode: string): void;
};

export type ButtonHost = HTMLElement & {
  disabled: boolean;
  formResetCallback(): void;
  formStateRestoreCallback(state: File | string | FormData | null, mode: string): void;
};
