/** Each form suite compiles and bundles only the island it mounts. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { type GeneratedElementSite } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';
import { buildGeneratedChunk } from './testlib/generated-claim-bundle.ts';

const FILE = '/proj/src/islands/form-card.tsx';

export const SITE: GeneratedElementSite = { tag: 'x-form-card' };

const ISLAND_SOURCE = `import { defineIslandConfig } from '@openelement/router';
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

const BUTTON_FILE = '/proj/src/islands/form-button.tsx';

export const BUTTON_SITE: GeneratedElementSite = { tag: 'x-form-button' };

const BUTTON_ISLAND_SOURCE = `import { defineIslandConfig } from '@openelement/router';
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

interface PageRuntime {
  FormElement: CustomElementConstructor;
  FormCard__ssr: (props?: unknown, host?: unknown) => string;
  FormCard__ssrHost: (props: unknown, lightChildren?: string) => string;
  createFormCardRecipe: (owner: unknown, host: unknown) => unknown;
  createGeneratedElementClass: (descriptor: unknown) => CustomElementConstructor;
}

interface ButtonPageRuntime {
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

let browser: Browser;

let tempDir = '';

let bundleFile = '';

interface BundleNames {
  readonly global: string;
  readonly entryExports: string;
}

const FORM_CARD_BUNDLE: BundleNames = {
  global: '__oeForms',
  entryExports:
    "export { default as FormElement, FormCard__ssr, FormCard__ssrHost, createFormCardRecipe } from './island.js';",
};

const FORM_BUTTON_BUNDLE: BundleNames = {
  global: '__oeFormsButton',
  entryExports:
    "export { default as ButtonElement, FormButton__ssrHost, createFormButtonRecipe } from './island.js';",
};

async function buildBundle(dir: string, code: string, names: BundleNames): Promise<string> {
  const element = join(REPO_ROOT, 'packages/element/src/internal');
  const entry = join(dir, 'entry.ts');
  writeFileSync(join(dir, 'island.js'), code);
  writeFileSync(
    entry,
    [
      `${names.entryExports}`,
      `export { createGeneratedElementClass } from ${JSON.stringify(join(element, 'compiled/generated-element/shell.ts'))};`,
      '',
    ].join('\n'),
  );
  const chunk = await buildGeneratedChunk(dir, entry, names.global);
  const file = join(dir, 'forms.js');
  writeFileSync(file, chunk.code);
  return file;
}

const PAGE_SETUP = `
  window.__oeTick = () => new Promise((resolve) => setTimeout(resolve, 0));
`;

export async function openPage(): Promise<Page> {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ path: bundleFile });
  await page.addScriptTag({ content: PAGE_SETUP });
  return page;
}

export async function setupSuite(): Promise<void> {
  tempDir = mkdtempSync(join(tmpdir(), 'oe-m09-forms-'));
  const compiled = compileGeneratedElementIfAdmitted(ISLAND_SOURCE, FILE, { site: SITE });
  expect(compiled).not.toBeNull();
  expect(compiled!.code).toContain('formAssociated: true,');
  expect(compiled!.code).toContain('createFormCardRecipe');
  bundleFile = await buildBundle(tempDir, compiled!.code, FORM_CARD_BUNDLE);
  browser = await chromium.launch();
}

export async function setupButtonSuite(): Promise<void> {
  tempDir = mkdtempSync(join(tmpdir(), 'oe-m09-forms-button-'));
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
  bundleFile = await buildBundle(tempDir, buttonCompiled!.code, FORM_BUTTON_BUNDLE);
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
