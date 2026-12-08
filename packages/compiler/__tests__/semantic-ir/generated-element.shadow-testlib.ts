/**
 * Shared helpers for the M09-shadow generated-element suites.
 *
 * Split out of `generated-element.shadow.test.ts` (Alpha18 wave 3b): the
 * local Vite bundle builder, the page/DOM probes, the canonical DSD spelling
 * helpers and the shadow-host builders live here once; the four suites
 * (`generated-element.shadow.test.ts`, `.dsd-takeover`, `.root-failure-dispose`,
 * `.directory-brand-mismatch`) own the assertions. Extracted verbatim.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { build } from 'vite';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import {
  GENERATED_LEAF_RUNTIME_SPECIFIER,
  generateLeafModule,
} from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import {
  serializeShadowTemplate,
  type CompiledDsdOptions,
} from '../../../element/src/internal/compiled/dsd.ts';
import { ELEMENT_CLASSIFIER as CLASSIFIER, REPO_ROOT } from './testlib/element-classifier.ts';

export const FILE = '/proj/src/generated-shadow.tsx';

export const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';

export const FORBIDDEN_MODULE_SUFFIXES = [
  '/internal/compiled/facade-host.ts',
  '/internal/compiled/runtime-program.ts',
  '/internal/compiled/runtime.ts',
  '/internal/compiled/runtime/kernel.ts',
  '/internal/compiled/runtime/program-kernel.ts',
  '/internal/compiled/runtime/parts.ts',
  '/internal/compiled/runtime/hydrate.ts',
  '/internal/compiled/runtime/fresh-dom.ts',
  // `runtime/props.ts` is deliberately NOT listed: ADR-0183 D-5 makes it the
  // ONE props record, and the shell (props owner) consults it. It is a neutral
  // primitive (its only import is the signal framework), not part of the old
  // Part Program backend this list exists to keep out.
  '/internal/compiled/runtime/blocks.ts',
  '/internal/compiled/runtime/revive.ts',
  '/internal/compiled/runtime/error-boundary.ts',
  '/internal/compiled/runtime/pre-upgrade-events.ts',
  '/internal/compiled/runtime/hydrate-recovery.ts',
  '/internal/compiled/runtime/blocks-seam.ts',
  '/internal/compiled/runtime/hydrate-seam.ts',
  '/internal/compiled/server/index.ts',
  '/internal/compiled/server/shared.ts',
  '/internal/compiled/serializer/serialize-program.ts',
] as const;

export const SOURCE = `
function ShadowPanel(props) {
  return <section><slot name="title"></slot><input id="field" /><p id="panel" title={props.label}>{props.label}</p></section>;
}
function ShadowStatic() {
  return <><slot name="title"></slot><p id="static">static</p></>;
}
`;

export interface PageRuntime {
  defineGeneratedElement: (descriptor: unknown) => CustomElementConstructor;
  createGeneratedElementClass: (descriptor: unknown) => CustomElementConstructor;
  createShadowPanelRecipe: (owner: unknown, host: unknown) => unknown;
  createShadowStaticRecipe: (owner: unknown, host: unknown) => unknown;
  createRecipe: (options: unknown) => unknown;
  ShadowPanel__ssr: (props: unknown, host: unknown) => string;
  ShadowStatic__ssr: () => string;
  assertElementInHtmlNamespace: (node: Node, where: string) => void;
  isClaimParentShadowRoot: (node: Node | null) => boolean;
  openStaticSiblingDirectory: (
    parent: Node,
    declaration: readonly unknown[],
    source?: string,
  ) => { readonly parent: Node };
  LEAF_CLAIM_MISMATCH: string;
  runtimeProbe: { snapshot(): Record<string, number> };
}

export interface ClaimProbe {
  claims: number;
  mounts: number;
  mutations: number;
  parents: Node[];
  nodes: Node[][];
  before: Node[][];
  mountNodes: Node[][];
  error: string | null;
  errorCode: string | null;
}

export interface SetupHelpers {
  fill(template: string, content: string): string;
  parse(html: string): HTMLElement;
  tick(): Promise<void>;
  errors(): {
    list: Array<{ code: string | null; message: string }>;
    stop(): void;
  };
  probe(key: string): ClaimProbe;
}

declare global {
  interface Window {
    __oeM09: PageRuntime;
    __oeProbe: Record<string, ClaimProbe>;
    __oeSetup: SetupHelpers;
  }
}

export let browser: Browser;

export let bundleDir = '';

export let bundleFile = '';

export let bundleModuleIds: string[] = [];

export let bundleParsedModuleIds: string[] = [];

export function generatedModule(): string {
  const front = compileFunctionModule(SOURCE, FILE, { importClassifier: CLASSIFIER });
  expect(front.diagnostics, front.diagnostics.map((item) => item.code).join(', ')).toEqual([]);
  const generated = generateLeafModule(front.module!);
  expect(
    generated.diagnostics,
    generated.diagnostics.map((item) => item.message).join('\n'),
  ).toEqual([]);
  const module = generated.module!;
  expect(module).toContain('function ShadowPanel__claim');
  expect(module).toContain('function ShadowPanel__ssr');
  expect(module).toContain('function ShadowStatic__claim');
  expect(module).toContain('function ShadowStatic__ssr');
  return module;
}

export interface BundleResult {
  readonly file: string;
  readonly moduleIds: readonly string[];
  readonly parsedModuleIds: readonly string[];
}

export async function buildBundle(module: string, dir: string): Promise<BundleResult> {
  const element = join(REPO_ROOT, 'packages/element/src/internal');
  const runtime = join(element, 'compiled/runtime');
  const leaf = join(dir, 'leaf.js');
  const shim = join(dir, 'runtime-shim.ts');
  const entry = join(dir, 'entry.ts');
  writeFileSync(leaf, module);
  writeFileSync(
    shim,
    [
      `export { claimRecipe, createRecipe, insertRecipe } from ${JSON.stringify(join(runtime, 'recipe.ts'))};`,
      `export { reconcileEachEntries } from ${JSON.stringify(join(runtime, 'each-reconcile.ts'))};`,
      `export { bindSignalWrites, runUntracked } from ${JSON.stringify(join(runtime, 'bindings.ts'))};`,
      `export { runtimeProbe } from ${JSON.stringify(join(runtime, 'observability.ts'))};`,
      `export { attributeValueOf, assertSafeUrlAttribute, displayValue, removeNodes } from ${JSON.stringify(join(runtime, 'values.ts'))};`,
      `import * as claimInvariants from ${JSON.stringify(join(runtime, 'claim-invariants.ts'))};`,
      `export const { assertElementInHtmlNamespace, assertStaticAttributeSeed, assertTextSlotMarker, leafClaimMismatch } = claimInvariants;`,
      `import * as markers from ${JSON.stringify(join(runtime, 'markers.ts'))};`,
      `export const { emitComment, MARKERS, markerText, rangeMarker, textSlotMarker } = markers;`,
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
      `export { createShadowPanelRecipe, createShadowStaticRecipe, ShadowPanel__ssr, ShadowStatic__ssr } from './leaf.js';`,
      `export { createGeneratedElementClass, defineGeneratedElement } from ${JSON.stringify(join(element, 'compiled/generated-element/shell.ts'))};`,
      `export { createRecipe } from ${JSON.stringify(join(runtime, 'recipe.ts'))};`,
      `export { runtimeProbe } from ${JSON.stringify(join(runtime, 'observability.ts'))};`,
      `export { assertElementInHtmlNamespace, isClaimParentShadowRoot, LEAF_CLAIM_MISMATCH } from ${JSON.stringify(join(runtime, 'claim-invariants.ts'))};`,
      `export { claimStaticSiblingRange, openStaticSiblingDirectory } from ${JSON.stringify(join(runtime, 'static-sibling-ranges.ts'))};`,
      '',
    ].join('\n'),
  );
  const parsedModuleIds = new Set<string>();
  const result = await build({
    configFile: false,
    root: dir,
    logLevel: 'silent',
    resolve: { alias: { [GENERATED_LEAF_RUNTIME_SPECIFIER]: shim } },
    plugins: [
      {
        name: 'oe-m09-shadow-module-graph',
        moduleParsed(info) {
          parsedModuleIds.add(info.id);
        },
      },
    ],
    build: {
      write: false,
      minify: false,
      lib: {
        entry,
        formats: ['iife'],
        name: '__oeM09',
        fileName: () => 'generated-shadow.js',
      },
    },
  });
  const output = Array.isArray(result)
    ? result[0]!.output
    : (result as { output: unknown[] }).output;
  const chunk = (
    output as Array<{
      type: string;
      code?: string;
      moduleIds?: readonly string[];
    }>
  ).find((item) => item.type === 'chunk');
  if (chunk?.code === undefined) throw new Error('generated shadow bundle produced no chunk');
  if (chunk.moduleIds === undefined || chunk.moduleIds.length === 0) {
    throw new Error('generated shadow bundle carried no Vite output module IDs');
  }
  const out = join(dir, 'generated-shadow.js');
  writeFileSync(out, chunk.code);
  return {
    file: out,
    moduleIds: chunk.moduleIds.map((id) => id.replaceAll('\\', '/')),
    parsedModuleIds: [...parsedModuleIds].map((id) => id.replaceAll('\\', '/')),
  };
}

export const PAGE_SETUP = `
  const mod = window.__oeM09;
  function makeProbe() {
    return { claims: 0, mounts: 0, mutations: 0, parents: [], nodes: [], before: [], mountNodes: [], error: null, errorCode: null };
  }
  window.__oeProbe = {
    panel: makeProbe(),
    static: makeProbe(),
    light: makeProbe(),
    focus: makeProbe(),
    closed: makeProbe(),
    preinternals: makeProbe(),
  };
  function wrapRecipe(base, key) {
    return (owner, host) => {
      const recipe = base(owner, host);
      const probe = window.__oeProbe[key];
      return {
        ...recipe,
        mount(scope, props) {
          probe.mounts += 1;
          const nodes = recipe.mount(scope, props);
          probe.mountNodes.push(nodes);
          return nodes;
        },
        claim(scope, props, parent) {
          probe.claims += 1;
          probe.parents.push(parent);
          const before = [...parent.childNodes];
          const records = [];
          const observer = new MutationObserver((list) => records.push(...list));
          observer.observe(parent, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
          });
          let nodes;
          try {
            nodes = recipe.claim(scope, props, parent);
          } catch (error) {
            probe.error = String(error);
            probe.errorCode = error?.code ?? null;
            throw error;
          } finally {
            records.push(...observer.takeRecords());
            observer.disconnect();
          }
          probe.mutations += records.length;
          probe.before.push(before);
          probe.nodes.push(nodes);
          return nodes;
        },
      };
    };
  }
  const panelProperties = [{ name: 'label', attribute: 'label', type: 'string' }];
  const panel = (tag, root, delegatesFocus, key) =>
    mod.defineGeneratedElement({
      tag,
      root,
      delegatesFocus,
      properties: panelProperties,
      createRecipe: wrapRecipe(mod.createShadowPanelRecipe, key),
    });
  panel('oe-m09-shadow-open', 'shadow-open', false, 'panel');
  panel('oe-m09-shadow-open-focus', 'shadow-open', true, 'focus');
  panel('oe-m09-shadow-closed', 'shadow-closed', false, 'closed');
  panel('oe-m09-shadow-closed-focus', 'shadow-closed', true, 'closed');
  panel('oe-m09-shadow-light', 'light', false, 'light');
  mod.defineGeneratedElement({
    tag: 'oe-m09-shadow-static',
    root: 'shadow-open',
    properties: [],
    createRecipe: wrapRecipe(mod.createShadowStaticRecipe, 'static'),
  });
  window.__oeSetup = {
    fill(template, content) {
      return template.split('__OE_SSR_CONTENT__').join(content);
    },
    parse(html) {
      const frame = document.createElement('div');
      frame.setHTMLUnsafe(html);
      return frame.firstElementChild;
    },
    tick() {
      return new Promise((resolve) => setTimeout(resolve, 0));
    },
    errors() {
      const list = [];
      const handler = (event) => list.push({
        code: event.error?.code ?? null,
        message: event.error?.message ?? event.message ?? '',
      });
      window.addEventListener('error', handler);
      return { list, stop: () => window.removeEventListener('error', handler) };
    },
    probe(key) {
      return window.__oeProbe[key];
    },
  };
`;

export async function openPage(): Promise<Page> {
  const page = await browser.newPage();
  await page.addScriptTag({ path: bundleFile });
  await page.addScriptTag({ content: PAGE_SETUP });
  return page;
}

export async function setupSuite(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'oe-m09-shadow-'));
  bundleDir = dir;
  const built = await buildBundle(generatedModule(), dir);
  bundleFile = built.file;
  bundleModuleIds = [...built.moduleIds];
  bundleParsedModuleIds = [...built.parsedModuleIds];
  browser = await chromium.launch();
}
export const SETUPSUITE_TIMEOUT = 120_000;

export async function teardownSuite(): Promise<void> {
  await browser?.close();
  if (bundleDir !== '') rmSync(bundleDir, { recursive: true, force: true });
}

export const CONTENT_SLOT = '__OE_SSR_CONTENT__';

export function openPanelHost(
  tag = 'oe-m09-shadow-open',
  options: { delegatesFocus?: boolean } = {},
  light = '<span slot="title">light-title</span><b>foreign-light</b>',
): string {
  return `<${tag} label="server">${serializeShadowTemplate('open', CONTENT_SLOT, options)}${light}</${tag}>`;
}

export function closedPanelHost(
  tag = 'oe-m09-shadow-closed',
  light = '<span slot="title">light-title</span><b>foreign-light</b>',
): string {
  return `<${tag} label="server">${serializeShadowTemplate('closed', CONTENT_SLOT)}${light}</${tag}>`;
}

export function staticHost(): string {
  return `<oe-m09-shadow-static>${serializeShadowTemplate('open', CONTENT_SLOT)}<span slot="title">static-title</span></oe-m09-shadow-static>`;
}

export const DSD_BOOLEAN_KEYS = [
  'delegatesFocus',
  'clonable',
  'serializable',
  'customElementRegistry',
] as const;

export const DSD_SLOT_ASSIGNMENTS = [undefined, 'named', 'manual'] as const;

export function legalDsdOptions(): CompiledDsdOptions[] {
  const options: CompiledDsdOptions[] = [];
  for (let mask = 0; mask < 1 << DSD_BOOLEAN_KEYS.length; mask += 1) {
    for (const slotAssignment of DSD_SLOT_ASSIGNMENTS) {
      const candidate: Record<string, unknown> = {};
      DSD_BOOLEAN_KEYS.forEach((key, index) => {
        if ((mask & (1 << index)) !== 0) candidate[key] = true;
      });
      if (slotAssignment !== undefined) candidate.slotAssignment = slotAssignment;
      options.push(candidate as CompiledDsdOptions);
    }
  }
  return options;
}

export interface CapturedError {
  readonly name: string;
  readonly code: string | null;
  readonly path: string | null;
  readonly message: string;
}

export function captureError(run: () => unknown): CapturedError | null {
  try {
    run();
    return null;
  } catch (error) {
    const captured = error as {
      name?: string;
      code?: string;
      path?: string;
      message?: string;
    };
    return {
      name: captured.name ?? '',
      code: captured.code ?? null,
      path: captured.path ?? null,
      message: captured.message ?? String(error),
    };
  }
}
