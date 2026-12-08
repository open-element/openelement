/**
 * A18-06 / #1820 (BL-2) — the reactive `class` channel in a real engine
 * (LOCAL Chromium; one engine, not the M13/matrix release evidence).
 *
 * Issue #1820: a shared TextField must update its CSS class on validation /
 * selection changes. The lane now admits `class={expr}` on intrinsic elements
 * of generated elements (islands/page roots) and of shared B2 recipe children,
 * lowering it to the SAME compare-write every other attribute uses, through the
 * shipped `classValueOf` coercion. Asserted on the real emitted modules + real
 * runtime:
 *
 * - MOUNT: the conditional string, array and record value shapes render their
 *   canonical token strings; every flip updates the attribute; a value that
 *   coerces to empty REMOVES the attribute (never `class=""`); a refresh with an
 *   unchanged class performs no attribute write (compare-write);
 * - CLAIM: the server class is adopted in place (node identity kept, no class
 *   churn at claim), a later prop change updates it, and the empty value removes
 *   it after claim exactly as at mount;
 * - SHARED CHILD (cross-module recipe lane): the imported child's class channel
 *   renders in the parent's SSR bytes, the claim adopts it, and a parent signal
 *   write refreshes the child's class through `host.propDeps`.
 *
 * One Chromium engine, LOCAL evidence.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { build } from 'vite';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { compileGeneratedElementCrossModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { compileGeneratedRecipeModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/recipe-module.ts';
import { GENERATED_ELEMENT_SHELL_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

const MOUNT_TAG = 'oe-class-mount';
const CLAIM_TAG = 'oe-class-claim';
const PARENT_TAG = 'oe-class-parent';
const CHILD_MODULE_ID = 'app/components/class-badge.tsx';
const CHILD_FILE = '/proj/app/components/class-badge.tsx';
const PARENT_FILE = '/proj/app/islands/page-class-parent.tsx';

const PROPERTIES = "active: { default: false }, tone: { default: '' }";

function sidecar(tag: string, properties: string, root = 'shadow'): string {
  return (
    "import { defineIslandConfig } from '@openelement/router';\n" +
    'export const openElement = defineIslandConfig({\n' +
    `  tag: '${tag}',\n` +
    "  hydrate: 'load',\n" +
    `  root: '${root}',\n` +
    `  properties: { ${properties} },\n` +
    '});\n'
  );
}

function body(componentName: string): string {
  return (
    `function ${componentName}(props: { active: boolean; tone: string }) {\n` +
    '  return (\n' +
    '    <div id="wrap">\n' +
    '      <p id="conditional" class={props.active ? "card card-active" : "card"}>\n' +
    '        {props.tone}\n' +
    '      </p>\n' +
    '      <span id="tokens" class={[props.tone, props.active && "is-active"]}>t</span>\n' +
    '      <i id="record" class={{ base: true, hidden: !props.active }}>r</i>\n' +
    '    </div>\n' +
    '  );\n' +
    '}\n' +
    `export default ${componentName};\n`
  );
}

const MOUNT_SOURCE = sidecar(MOUNT_TAG, PROPERTIES) + body('ClassMount');
const CLAIM_SOURCE = sidecar(CLAIM_TAG, PROPERTIES) + body('ClassClaim');

/* ── cross-module: a shared child whose intrinsic element carries a class ── */

const CHILD_SOURCE =
  'export function ClassBadge(props: { label: string; active: boolean }) {\n' +
  '  return (\n' +
  '    <b id="badge" class={props.active ? "badge badge-active" : "badge"}>\n' +
  '      {props.label}\n' +
  '    </b>\n' +
  '  );\n' +
  '}\n';

/**
 * The parent owns the root signal (the `bindings` channel the harness passes),
 * so the child's `active` class prop lives on that signal: writing it must
 * refresh the SHARED CHILD's class through `host.propDeps`.
 */
const PARENT_SOURCE =
  sidecar(PARENT_TAG, '') +
  "import { ClassBadge } from './class-badge.tsx';\n" +
  "import { signal } from '@openelement/element';\n" +
  'function ClassParent() {\n' +
  '  const label = signal("a");\n' +
  '  return (\n' +
  '    <div id="parent">\n' +
  '      <ClassBadge label={label.value} active={label.value === "active"} />\n' +
  '    </div>\n' +
  '  );\n' +
  '}\n' +
  'export default ClassParent;\n';

interface ClassHost extends HTMLElement {
  active: boolean;
  tone: string;
}

interface MountApi {
  Element: CustomElementConstructor;
  ClassMount__ssrHost: (props: unknown) => string;
}

interface ClaimApi {
  Element: CustomElementConstructor;
  ClassClaim__ssrHost: (props: unknown) => string;
}

interface ParentApi {
  readonly createClassParentRecipe: (owner: unknown, host: unknown) => unknown;
  readonly claimRecipe: (
    scope: unknown,
    recipe: unknown,
    parent: Node,
  ) => { readonly nodes: readonly Node[]; dispose(detach?: boolean): void };
  readonly LifetimeScope: new () => { dispose(detach?: boolean): void };
  readonly signal: <T>(value: T) => { value: T };
  readonly childEntry: unknown;
}

declare global {
  interface Window {
    __oeClassMount: MountApi;
    __oeClassClaim: ClaimApi;
    __oeClassParent: ParentApi;
    __oeTick: () => Promise<void>;
    __oeObserve: (target: Node) => { take(): string[]; disconnect(): void };
    __oeErrors: string[];
  }
}

let browser: Browser;
let tempDir = '';
let mountBundle = '';
let claimBundle = '';
let parentBundle = '';
let parentWire = '';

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

function firstChunk(built: unknown): string {
  const output = (
    Array.isArray(built) ? built[0]!.output : (built as { output: unknown[] }).output
  ) as Array<{ type: string; code?: string }>;
  const chunk = output.find((item) => item.type === 'chunk');
  if (chunk?.code === undefined) throw new Error('the fixture build produced no chunk');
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
  tempDir = mkdtempSync(join(tmpdir(), 'oe-class-channel-'));
  buildShim(tempDir);
  const mount = compileGeneratedElementIfAdmitted(
    MOUNT_SOURCE,
    '/proj/app/islands/class-mount.tsx',
    {
      site: { tag: MOUNT_TAG, root: 'shadow' },
    },
  );
  const claim = compileGeneratedElementIfAdmitted(
    CLAIM_SOURCE,
    '/proj/app/islands/class-claim.tsx',
    {
      site: { tag: CLAIM_TAG, root: 'shadow' },
    },
  );
  expect(mount).not.toBeNull();
  expect(claim).not.toBeNull();
  expect(claim!.ssrHostExport).toBe('ClassClaim__ssrHost');

  const element = join(REPO_ROOT, 'packages/element/src/internal');
  const bundle = async (input: {
    readonly name: string;
    readonly globalName: string;
    readonly code: string;
    readonly extraEntry: readonly string[];
    readonly format?: 'iife' | 'es';
  }): Promise<string> => {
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
          formats: [input.format ?? 'iife'],
          name: input.globalName,
          fileName: () => `${input.name}.js`,
        },
      },
    });
    return firstChunk(result);
  };

  mountBundle = await bundle({
    name: 'mount',
    globalName: '__oeClassMount',
    code: mount!.code,
    extraEntry: [`export { default as Element } from './mount-island.js';`],
  });
  claimBundle = await bundle({
    name: 'claim',
    globalName: '__oeClassClaim',
    code: claim!.code,
    extraEntry: [
      `export { default as Element } from './claim-island.js';`,
      `export { ${claim!.ssrHostExport} } from './claim-island.js';`,
    ],
  });

  // Cross-module: the real Vite graph resolves the parent's authored import to
  // the emitted child recipe module, exactly like the router build does.
  const child = compileGeneratedRecipeModuleIfAdmitted(CHILD_SOURCE, CHILD_FILE, {
    recipeModule: { components: ['ClassBadge'] },
  });
  expect(child).not.toBeNull();
  const componentModules = (specifier: string) =>
    specifier === './class-badge.tsx'
      ? { moduleId: CHILD_MODULE_ID, components: ['ClassBadge'] }
      : null;
  const parent = compileGeneratedElementCrossModuleIfAdmitted(PARENT_SOURCE, PARENT_FILE, {
    site: { tag: PARENT_TAG, root: 'shadow' },
    componentModules,
  });
  expect(parent).not.toBeNull();
  const dir = join(tempDir, 'cross');
  const { mkdirSync } = await import('node:fs');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'class-badge.tsx'), child!.code);
  writeFileSync(
    join(dir, 'parent.js'),
    parent!.code.split('\n// ---- generated native element (M09-1) ----')[0]!,
  );
  writeFileSync(
    join(dir, 'entry.ts'),
    [
      `export { createClassParentRecipe, ClassParent__ssr } from './parent.js';`,
      `export { __oe_component_ClassBadge as childEntry } from './class-badge.tsx';`,
      `export { claimRecipe, createRecipe, insertRecipe } from ${JSON.stringify(join(element, 'compiled/runtime/recipe.ts'))};`,
      `export { LifetimeScope } from ${JSON.stringify(join(element, 'compiled/lifetime-scope.ts'))};`,
      `export { signal } from ${JSON.stringify(join(element, 'signal/framework.ts'))};`,
      '',
    ].join('\n'),
  );
  const crossResult = await build({
    configFile: false,
    root: dir,
    logLevel: 'silent',
    resolve: { alias: { [GENERATED_LEAF_RUNTIME_SPECIFIER]: join(tempDir, 'runtime-shim.ts') } },
    build: {
      write: false,
      minify: false,
      lib: {
        entry: join(dir, 'entry.ts'),
        formats: ['iife'],
        name: '__oeClassParent',
        fileName: () => 'parent-bundle.js',
      },
    },
  });
  parentBundle = firstChunk(crossResult);
  writeFileSync(
    join(dir, 'ssr.ts'),
    [
      `export { ClassParent__ssr } from './parent.js';`,
      `export { __oe_component_ClassBadge } from './class-badge.tsx';`,
      `export { claimRecipe, createRecipe, insertRecipe } from ${JSON.stringify(join(element, 'compiled/runtime/recipe.ts'))};`,
      `export { LifetimeScope } from ${JSON.stringify(join(element, 'compiled/lifetime-scope.ts'))};`,
      `export { signal } from ${JSON.stringify(join(element, 'signal/framework.ts'))};`,
      '',
    ].join('\n'),
  );
  const nodeResult = await build({
    configFile: false,
    root: dir,
    logLevel: 'silent',
    resolve: { alias: { [GENERATED_LEAF_RUNTIME_SPECIFIER]: join(tempDir, 'runtime-shim.ts') } },
    build: {
      write: false,
      minify: false,
      lib: { entry: join(dir, 'ssr.ts'), formats: ['es'], fileName: () => 'ssr.js' },
    },
  });
  const ssrPath = join(dir, 'ssr.mjs');
  writeFileSync(ssrPath, firstChunk(nodeResult));
  const ssrModule = (await import(/* @vite-ignore */ pathToFileURL(ssrPath).href)) as {
    ClassParent__ssr: (props: Record<string, unknown>, host: unknown) => string;
  };
  parentWire = ssrModule.ClassParent__ssr({}, { bindings: {} });
  expect(parentWire).toContain('class="badge"');
  browser = await chromium.launch();
}, 240_000);

afterAll(async () => {
  await browser?.close();
  if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true });
});

describe('reactive class channel (Chromium)', () => {
  test('MOUNT: value shapes, compare-write updates and removal-when-empty', async () => {
    const page = await openPage(mountBundle);
    try {
      const result = (await page.evaluate(async (tagName) => {
        const win = window as unknown as Window & { __oeClassMount: MountApi };
        customElements.define(tagName, win.__oeClassMount.Element);
        const host = document.createElement(tagName) as ClassHost;
        host.active = true;
        host.tone = 'accent';
        document.body.append(host);
        await win.__oeTick();
        const shadow = host.shadowRoot!;
        const read = (): {
          conditional: string | null;
          tokens: string | null;
          record: string | null;
        } => ({
          conditional: shadow.querySelector('#conditional')?.getAttribute('class') ?? null,
          tokens: shadow.querySelector('#tokens')?.getAttribute('class') ?? null,
          record: shadow.querySelector('#record')?.getAttribute('class') ?? null,
        });
        const observer = win.__oeObserve(shadow);
        observer.take();
        const initial = read();
        // Flip the boolean: conditional switches, tokens/record re-evaluate.
        host.active = false;
        await win.__oeTick();
        const flipped = read();
        const flipMutations = observer.take();
        // Re-assign an unchanged value: the compare-write must not touch the DOM.
        host.active = false;
        host.tone = 'accent';
        await win.__oeTick();
        const unchangedMutations = observer.take();
        // Empty tone + inactive: the tokens class coerces to '' and is REMOVED.
        host.tone = '';
        await win.__oeTick();
        const removed = read();
        const removedHasAttribute = shadow.querySelector('#tokens')!.hasAttribute('class');
        observer.disconnect();
        return {
          initial,
          flipped,
          removed,
          removedHasAttribute,
          flipMutations: flipMutations.filter((entry) => entry.startsWith('attributes:class')),
          unchangedMutations: unchangedMutations.filter((entry) =>
            entry.startsWith('attributes:class'),
          ),
          errors: win.__oeErrors,
        };
      }, MOUNT_TAG)) as {
        initial: { conditional: string | null; tokens: string | null; record: string | null };
        flipped: { conditional: string | null; tokens: string | null; record: string | null };
        removed: { conditional: string | null; tokens: string | null; record: string | null };
        removedHasAttribute: boolean;
        flipMutations: string[];
        unchangedMutations: string[];
        errors: string[];
      };
      expect(result.errors).toEqual([]);
      expect(result.initial).toEqual({
        conditional: 'card card-active',
        tokens: 'accent is-active',
        record: 'base',
      });
      expect(result.flipped).toEqual({
        conditional: 'card',
        tokens: 'accent',
        record: 'base hidden',
      });
      // Exactly the three class channels wrote on the flip; nothing else.
      expect(result.flipMutations).toHaveLength(3);
      // The props-change channel fired, but every class value compared equal: no
      // attribute write at all.
      expect(result.unchangedMutations).toEqual([]);
      expect(result.removed.tokens).toBeNull();
      expect(result.removedHasAttribute).toBe(false);
    } finally {
      await page.close();
    }
  });

  test('CLAIM: server class is adopted in place, then updated/removed like mount', async () => {
    const page = await openPage(claimBundle);
    try {
      const result = (await page.evaluate(async (tagName) => {
        const win = window as unknown as Window & { __oeClassClaim: ClaimApi };
        const mod = win.__oeClassClaim;
        customElements.define(tagName, mod.Element);
        const html = mod.ClassClaim__ssrHost({ active: true, tone: 'accent' });
        const frame = document.createElement('div');
        frame.setHTMLUnsafe(html);
        const host = frame.firstElementChild as ClassHost;
        const shadow = host.shadowRoot!;
        const serverNodes = {
          conditional: shadow.querySelector('#conditional'),
          tokens: shadow.querySelector('#tokens'),
          record: shadow.querySelector('#record'),
        };
        const classOf = (selector: string): string | null =>
          shadow.querySelector(selector)?.getAttribute('class') ?? null;
        const server = {
          conditional: classOf('#conditional'),
          tokens: classOf('#tokens'),
          record: classOf('#record'),
        };
        host.active = true;
        host.tone = 'accent';
        document.body.append(frame);
        await win.__oeTick();
        const observer = win.__oeObserve(shadow);
        observer.take();
        const claimed = {
          conditional: classOf('#conditional'),
          tokens: classOf('#tokens'),
          record: classOf('#record'),
        };
        const claimMutations = observer
          .take()
          .filter((entry) => entry.startsWith('attributes:class'));
        const adoption = {
          conditional: shadow.querySelector('#conditional') === serverNodes.conditional,
          tokens: shadow.querySelector('#tokens') === serverNodes.tokens,
          record: shadow.querySelector('#record') === serverNodes.record,
        };
        host.active = false;
        await win.__oeTick();
        const updated = {
          conditional: classOf('#conditional'),
          tokens: classOf('#tokens'),
          record: classOf('#record'),
        };
        host.tone = '';
        await win.__oeTick();
        const emptied = {
          conditional: classOf('#conditional'),
          tokens: classOf('#tokens'),
          record: classOf('#record'),
        };
        const removedHasAttribute = shadow.querySelector('#tokens')!.hasAttribute('class');
        observer.disconnect();
        return {
          server,
          claimed,
          claimMutations,
          adoption,
          updated,
          emptied,
          removedHasAttribute,
          errors: win.__oeErrors,
        };
      }, CLAIM_TAG)) as {
        server: Record<string, string | null>;
        claimed: Record<string, string | null>;
        claimMutations: string[];
        adoption: Record<string, boolean>;
        updated: Record<string, string | null>;
        emptied: Record<string, string | null>;
        removedHasAttribute: boolean;
        errors: string[];
      };
      expect(result.errors).toEqual([]);
      expect(result.server).toEqual({
        conditional: 'card card-active',
        tokens: 'accent is-active',
        record: 'base',
      });
      // Claim adopts the authored server class: same values, no class writes.
      expect(result.claimed).toEqual(result.server);
      expect(result.claimMutations).toEqual([]);
      expect(result.adoption).toEqual({ conditional: true, tokens: true, record: true });
      expect(result.updated).toEqual({
        conditional: 'card',
        tokens: 'accent',
        record: 'base hidden',
      });
      expect(result.emptied).toEqual({
        conditional: 'card',
        tokens: null,
        record: 'base hidden',
      });
      expect(result.removedHasAttribute).toBe(false);
    } finally {
      await page.close();
    }
  });

  test('SHARED CHILD: the imported recipe child class comes from the parent SSR and updates', async () => {
    // Build the parent's SSR producer from the emitted module (the same bytes the
    // parent server render uses) and serve them to the claim path below.
    const page = await openPage(parentBundle);
    try {
      const result = (await page.evaluate(async (serverHtml: string) => {
        interface Runtime {
          readonly claimRecipe: ParentApi['claimRecipe'];
          readonly LifetimeScope: ParentApi['LifetimeScope'];
          readonly createClassParentRecipe: ParentApi['createClassParentRecipe'];
          readonly signal: ParentApi['signal'];
        }
        void serverHtml;
        const api = (window as unknown as Window & { __oeClassParent: Runtime }).__oeClassParent;
        const win = window as unknown as Window & { __oeTick: () => Promise<void> };
        void serverHtml;
        const label = api.signal('a');
        const scope = new api.LifetimeScope();
        const recipe = api.createClassParentRecipe(scope, { props: {}, bindings: { label } });
        const host = document.createElement('div');
        host.innerHTML = serverHtml;
        document.body.append(host);
        const serverBadge = host.querySelector('#badge');
        const serverClass = serverBadge?.getAttribute('class') ?? null;
        const projection = api.claimRecipe(scope, recipe, host);
        await win.__oeTick();
        const badge = host.querySelector('#badge')!;
        const claimedClass = badge.getAttribute('class');
        const claimedSameNode = badge === serverBadge;
        label.value = 'active';
        await win.__oeTick();
        const updatedClass = badge.getAttribute('class');
        const updatedText = badge.textContent?.trim() ?? null;
        projection.dispose(true);
        return { serverClass, claimedClass, claimedSameNode, updatedClass, updatedText };
      }, parentWire)) as {
        serverClass: string | null;
        claimedClass: string | null;
        claimedSameNode: boolean;
        updatedClass: string | null;
        updatedText: string | null;
      };
      expect(result.serverClass).toBe('badge');
      expect(result.claimedClass).toBe('badge');
      expect(result.claimedSameNode).toBe(true);
      // The parent signal refreshes the shared child's class through propDeps.
      expect(result.updatedClass).toBe('badge badge-active');
      expect(result.updatedText).toBe('active');
    } finally {
      await page.close();
    }
  });
});
