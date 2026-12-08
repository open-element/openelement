/**
 * Shared helpers for the generated-element event/ref browser suite.
 *
 * Split out of `generated-element.event-ref.browser.test.ts` (Alpha18 wave 3b):
 * the authored island sources, module builders and page bootstrap live here
 * once. Extracted verbatim.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { build } from 'vite';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import {
  GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  GENERATED_ELEMENT_SHELL_SPECIFIER,
  type GeneratedElementSite,
} from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { generateElementModule } from '../../src/internal/compiler/semantic-ir/generated-element/emit.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

export const FILE = '/proj/src/islands/event-ref-card.tsx';

export const FAILURE_FILE = '/proj/src/islands/failure-card.tsx';

export const SITE: GeneratedElementSite = { tag: 'event-ref-card' };

export const FAILURE_SITE: GeneratedElementSite = { tag: 'failure-card' };

export const SIDECAR =
  "import { defineIslandConfig } from '@openelement/router';\n" +
  "export const openElement = defineIslandConfig({ hydrate: 'idle', root: 'shadow' });\n";

export const ISLAND_SOURCE = `${SIDECAR}
function EventRefCard() {
  return (
    <section>
      <button
        id="hit"
        onClick={() => (globalThis.__hits = (globalThis.__hits ?? 0) + 1)}
      >
        hit
      </button>
      <input
        id="field"
        ref={(el) =>
          el === null
            ? undefined
            : ((globalThis.__refSeen = true), () => (globalThis.__refCleaned = true))}
      />
    </section>
  );
}
export default EventRefCard;
`;

export const FAILURE_SOURCE = `${SIDECAR}import { badHandler } from './bad-handler';
function FailureCard() {
  return (
    <div>
      <button id="ok" onClick={() => (globalThis.__okHits = (globalThis.__okHits ?? 0) + 1)}>ok</button>
      <input id="bad" ref={badHandler} />
    </div>
  );
}
export default FailureCard;
`;

export interface PageRuntime {
  EventRefElement: CustomElementConstructor;
  EventRefCard__ssr: (props?: unknown, host?: unknown) => string;
  EventRefCard__ssrHost: (props: unknown, lightChildren?: string) => string;
  createEventRefCardRecipe: (owner: unknown, host: unknown) => unknown;
  FailureCard__ssr: (props?: unknown, host?: unknown) => string;
  createFailureCardRecipe: (owner: unknown, host: unknown) => unknown;
  EventFailureCard__ssr: (props?: unknown, host?: unknown) => string;
  createEventFailureCardRecipe: (owner: unknown, host: unknown) => unknown;
  ConditionalElement: CustomElementConstructor;
  ConditionalCard__ssr: (props?: unknown, host?: unknown) => string;
  ConditionalCard__ssrHost: (props: unknown, lightChildren?: string) => string;
  createConditionalCardRecipe: (owner: unknown, host: unknown) => unknown;
  UpdateElement: CustomElementConstructor;
  UpdateCard__ssr: (props?: unknown, host?: unknown) => string;
  UpdateCard__ssrHost: (props: unknown, lightChildren?: string) => string;
  createUpdateCardRecipe: (owner: unknown, host: unknown) => unknown;
  PruneElement: CustomElementConstructor;
  PruneCard__ssr: (props?: unknown, host?: unknown) => string;
  PruneCard__ssrHost: (props: unknown, lightChildren?: string) => string;
  createPruneCardRecipe: (owner: unknown, host: unknown) => unknown;
  createGeneratedElementClass: (descriptor: unknown) => CustomElementConstructor;
  serializeGeneratedElementHtml: (input: unknown) => string;
}

declare global {
  interface Window {
    __oeEventRef: PageRuntime;
    __okHits?: number;
  }
}

export const EVENT_FAILURE_SOURCE = `${SIDECAR}import { badHandler } from './bad-event-handler';
function EventFailureCard() {
  return (
    <div>
      <button id="event-bad" onClick={badHandler}>bad</button>
    </div>
  );
}
export default EventFailureCard;
`;

export const CONDITIONAL_SOURCE =
  "import { defineIslandConfig } from '@openelement/router';\n" +
  "export const openElement = defineIslandConfig({ hydrate: 'idle', root: 'shadow', " +
  'properties: { flag: { attribute: false, default: false } } });\n' +
  `
function ConditionalCard(props: { flag: boolean }) {
  return (
    <div>
      {props.flag ? (
        <button
          id="branch"
          onClick={() => (globalThis.__condHits = (globalThis.__condHits ?? 0) + 1)}
          ref={(el) =>
            el === null
              ? undefined
              : ((globalThis.__condRefSeen = (globalThis.__condRefSeen ?? 0) + 1),
                () => (globalThis.__condRefNull = (globalThis.__condRefNull ?? 0) + 1))}
        >
          on
        </button>
      ) : (
        <b>off</b>
      )}
    </div>
  );
}
export default ConditionalCard;
`;

export const UPDATE_SOURCE =
  "import { defineIslandConfig } from '@openelement/router';\n" +
  "export const openElement = defineIslandConfig({ hydrate: 'idle', root: 'shadow', " +
  "properties: { label: { attribute: false, default: 'seed' }, tick: { attribute: false, default: 0 } } });\n" +
  `
function UpdateCard(props: { label: string; tick: number }) {
  return (
    <div>
      <button id="hit" onClick={() => (globalThis.__updHits = (globalThis.__updHits ?? 0) + 1)}>hit</button>
      <input id="field" title={props.label} ref={(el) =>
        el === null
          ? undefined
          : ((globalThis.__updSeen = (globalThis.__updSeen ?? 0) + 1),
            () => (globalThis.__updClean = (globalThis.__updClean ?? 0) + 1))}
      />
      <span id="tick">{props.tick}</span>
    </div>
  );
}
export default UpdateCard;
`;

export const PRUNE_SOURCE =
  "import { defineIslandConfig } from '@openelement/router';\n" +
  "export const openElement = defineIslandConfig({ hydrate: 'idle', root: 'shadow', " +
  "properties: { label: { attribute: false, default: 'seed' } } });\n" +
  `
function PruneCard(props: { label: string }) {
  const token = (globalThis.__setupCalls = (globalThis.__setupCalls ?? 0) + 1, props.label);
  const firstUsed = (globalThis.__order = [...(globalThis.__order ?? []), 'first'], props.label);
  const dead = (globalThis.__deadCalls = (globalThis.__deadCalls ?? 0) + 1, props.label);
  const secondUsed = (globalThis.__order = [...(globalThis.__order ?? []), 'second'], props.label);
  return (
    <div onClick={() => (globalThis.__token = token)}>
      {firstUsed}
      {secondUsed}
    </div>
  );
}
export default PruneCard;
`;

export let browser: Browser;

export let tempDir = '';

export let bundleFile = '';

export function frontModule(source: string, id: string): FunctionModelModule {
  const front = compileFunctionModule(source, id, {
    importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  });
  expect(front.diagnostics, front.diagnostics.map((item) => item.message).join('\n')).toEqual([]);
  return front.module!;
}

export interface BundleModule {
  readonly file: string;
  readonly code: string;
  readonly exports: readonly string[];
}

export async function buildBundle(dir: string, modules: readonly BundleModule[]): Promise<string> {
  const element = join(REPO_ROOT, 'packages/element/src/internal');
  const runtime = join(element, 'compiled/runtime');
  const shim = join(dir, 'runtime-shim.ts');
  const entry = join(dir, 'entry.ts');
  const entryLines: string[] = [];
  for (const module of modules) {
    writeFileSync(join(dir, module.file), module.code);
    entryLines.push(`export { ${module.exports.join(', ')} } from './${module.file}';`);
  }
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
  entryLines.push(
    `export { createGeneratedElementClass, serializeGeneratedElementHtml } from ${JSON.stringify(join(element, 'compiled/generated-element/shell.ts'))};`,
  );
  writeFileSync(entry, entryLines.join('\n'));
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
      lib: { entry, formats: ['iife'], name: '__oeEventRef', fileName: () => 'event-ref.js' },
    },
  });
  const output = Array.isArray(result)
    ? result[0]!.output
    : (result as { output: unknown[] }).output;
  const chunk = (
    output as Array<{ type: string; code?: string; moduleIds?: readonly string[] }>
  ).find((item) => item.type === 'chunk');
  if (chunk?.code === undefined) throw new Error('the event/ref vertical produced no chunk');
  const file = join(dir, 'event-ref.js');
  writeFileSync(file, chunk.code);
  return file;
}

export const PAGE_SETUP = `
  window.__oeProbe = { attachShadowCalls: 0 };
  const originalAttach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (init) {
    window.__oeProbe.attachShadowCalls += 1;
    return originalAttach.call(this, init);
  };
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
  tempDir = mkdtempSync(join(tmpdir(), 'oe-m09-event-ref-'));
  const compiled = compileGeneratedElementIfAdmitted(ISLAND_SOURCE, FILE, { site: SITE });
  expect(compiled).not.toBeNull();
  expect(compiled!.code).toContain('addEventListener("click"');
  expect(compiled!.code).toContain('leafRuntimeError("OEIR_LEAF_REF_HANDLER_INVALID"');

  const conditional = compileGeneratedElementIfAdmitted(CONDITIONAL_SOURCE, FILE, {
    site: { tag: 'conditional-card' },
  });
  expect(conditional).not.toBeNull();
  expect(conditional!.code).toContain('addEventListener("click"');

  const prune = compileGeneratedElementIfAdmitted(PRUNE_SOURCE, FILE, {
    site: { tag: 'prune-card' },
  });
  expect(prune).not.toBeNull();

  const update = compileGeneratedElementIfAdmitted(UPDATE_SOURCE, FILE, {
    site: { tag: 'update-card' },
  });
  expect(update).not.toBeNull();

  // The two failure islands read non-callable statics through the binding
  // import channel; the modules are emitted through the same emitter for the
  // runtime precondition tests only (no production wiring claim).
  const failure = generateElementModule(frontModule(FAILURE_SOURCE, FAILURE_FILE), FAILURE_SITE, {
    rootComponent: 'FailureCard',
    root: 'shadow-open',
  });
  expect(failure.diagnostics, failure.diagnostics.map((item) => item.message).join('\n')).toEqual(
    [],
  );
  expect(failure.module).toContain('leafRuntimeError("OEIR_LEAF_REF_HANDLER_INVALID"');
  const eventFailure = generateElementModule(
    frontModule(EVENT_FAILURE_SOURCE, FAILURE_FILE),
    { tag: 'event-failure-card' },
    { rootComponent: 'EventFailureCard', root: 'shadow-open' },
  );
  expect(
    eventFailure.diagnostics,
    eventFailure.diagnostics.map((item) => item.message).join('\n'),
  ).toEqual([]);
  expect(eventFailure.module).toContain('leafRuntimeError("OEIR_LEAF_EVENT_HANDLER_INVALID"');

  // The failure fixtures import a non-callable handler. The generated module
  // now keeps that static import (binding import channel), so the module the
  // bundle resolves must exist and export the non-callable value the runtime
  // precondition expects.
  writeFileSync(join(tempDir, 'bad-handler.js'), 'export const badHandler = "not-a-function";\n');
  writeFileSync(
    join(tempDir, 'bad-event-handler.js'),
    'export const badHandler = "not-a-function";\n',
  );

  bundleFile = await buildBundle(tempDir, [
    {
      file: 'island.js',
      code: compiled!.code,
      exports: [
        'default as EventRefElement',
        'EventRefCard__ssr',
        'EventRefCard__ssrHost',
        'createEventRefCardRecipe',
      ],
    },
    {
      file: 'failure.js',
      code: failure.module!,
      exports: ['FailureCard__ssr', 'createFailureCardRecipe'],
    },
    {
      file: 'event-failure.js',
      code: eventFailure.module!,
      exports: ['EventFailureCard__ssr', 'createEventFailureCardRecipe'],
    },
    {
      file: 'conditional.js',
      code: conditional!.code,
      exports: [
        'default as ConditionalElement',
        'ConditionalCard__ssr',
        'ConditionalCard__ssrHost',
        'createConditionalCardRecipe',
      ],
    },
    {
      file: 'prune.js',
      code: prune!.code,
      exports: [
        'default as PruneElement',
        'PruneCard__ssr',
        'PruneCard__ssrHost',
        'createPruneCardRecipe',
      ],
    },
    {
      file: 'update.js',
      code: update!.code,
      exports: ['default as UpdateElement', 'UpdateCard__ssrHost', 'createUpdateCardRecipe'],
    },
  ]);
  browser = await chromium.launch();
}
export const SETUPSUITE_TIMEOUT = 180_000;

export async function teardownSuite(): Promise<void> {
  await browser?.close();
  if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true });
}
