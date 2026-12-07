/**
 * Alpha19 A2 guard — a component reference inside a CONDITION BRANCH whose
 * TARGET declares a NAMED props parameter.
 *
 * Vitest project: `compiler`. The lifecycle rows drive real Chromium through
 * the `playwright` package directly, exactly like the sibling
 * `generated-element.claimable-shapes.test.ts` in this same project, so the
 * runner itself needs no DOM.
 *
 * ## What is under test
 *
 * `structure-claimability.ts` USED TO refuse a `component-ref` that sits in a
 * `condition-leaf` chunk on two conditions that ordinary TSX trips all the
 * time:
 *
 *   - `target.propsParam !== null` — the target declares a NAMED props
 *     parameter;
 *   - `node.props.length > 0` — the call site passes props.
 *
 * The A2 slice removed EXACTLY those two predicates from the `condition-leaf`
 * arm and kept every other one (children recipes, spread props, forwarded
 * children, target resources/lifecycle/context providers and composition inside
 * the target's own roots). This file pins the admitted behaviour and pins the
 * boundary it must not move.
 *
 * ## Entry names — derived, not guessed
 *
 * `generated-leaf/emission-names.ts` fixes the three suffixes
 * (`MOUNT_SUFFIX = '__mount'`, `CLAIM_SUFFIX = '__claim'`,
 * `SSR_SUFFIX = '__ssr'`), `component-assembly.ts` writes them as
 * `function <Name>__mount(` / `function <Name>__claim(` and
 * `export function <Name>__ssr(`, and `generated-element.shell.test.ts`
 * (lines 139-160) asserts exactly that spelling against real
 * `generateLeafModule` output. The same names appear verbatim in the emitted
 * module this file compiles.
 *
 * ## What actually flips
 *
 * A component's OWN `__claim` / `__ssr` entries depend only on that component's
 * own roots, so the referenced TARGET already emits `Badge__claim` and
 * `Badge__ssr` today — those two assertions are pins, not the red signal. What
 * is refused today is the ROOT that owns the condition branch: it emits
 * `Root__mount` only, so the island emits no SSR host producer at all
 * (`ssrHostExport === null`) and the recipe has no `claim`. Those are the red
 * assertions.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { build } from 'vite';
import {
  compileGeneratedElementIfAdmitted,
  type CompiledGeneratedElement,
} from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { GENERATED_ELEMENT_SHELL_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { LEAF_RUNTIME_ENTRY } from './testlib/generated-claim-bundle.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

const SHELL_ENTRY = join(
  REPO_ROOT,
  'packages/element/src/internal/compiled/generated-element/shell.ts',
);

/** The island sidecar: property-only channels, no attribute channel. */
function sidecar(tag: string, properties: string): string {
  return (
    "import { defineIslandConfig } from '@openelement/router';\n" +
    'export const openElement = defineIslandConfig({\n' +
    `  tag: '${tag}',\n` +
    "  hydrate: 'load',\n" +
    "  root: 'shadow',\n" +
    `  properties: ${properties},\n` +
    '});\n'
  );
}

// ── shape A: named props parameter, NO props at the call site ───────────────
//
// `function Badge(props) { return <b>{props.label}</b>; }` used as
// `{props.ok ? <Badge /> : null}`. Before A2 the ONLY condition-leaf refusal
// this tripped was `target.propsParam !== null`; the call site passes no props,
// no children and no spread, so `node.props.length > 0` never fired either.
//
// The emitted call site passes an EMPTY props record (`Badge__mount(scope, {},
// host)`), so `props.label` is `undefined` and
// `displayValue(undefined) === ''` (packages/element/src/internal/compiled/
// runtime/values.ts:61-63) — the claimed text is the empty string, and that is
// exactly what the SSR producer writes between its two text-slot markers.

const PROPS_PARAM_TAG = 'oe-ccr-props-param';

const PROPS_PARAM_SOURCE =
  sidecar(
    PROPS_PARAM_TAG,
    "{ ok: { attribute: false, default: true }, label: { attribute: false, default: 'plain' } }",
  ) +
  'function Badge(props: { label: string }) {\n' +
  '  return <b class="badge">{props.label}</b>;\n' +
  '}\n' +
  'function Root(props: { ok: boolean; label: string }) {\n' +
  '  return (\n' +
  '    <div class="wrap">\n' +
  '      {props.ok ? <Badge /> : null}\n' +
  '    </div>\n' +
  '  );\n' +
  '}\nexport default Root;\n';

// ── shape B: named props parameter AND props at the call site ───────────────
//
// The same removed refusal, plus `node.props.length > 0`. This is the row that
// can carry "update a prop of the claimed child": the host property flows
// through the call site into the claimed child's props record.

const CALL_PROPS_TAG = 'oe-ccr-call-props';

const CALL_PROPS_SOURCE =
  sidecar(
    CALL_PROPS_TAG,
    "{ ok: { attribute: false, default: true }, value: { attribute: false, default: 'a' } }",
  ) +
  'function Badge(props: { value: string }) {\n' +
  '  return <b class="badge">{props.value}</b>;\n' +
  '}\n' +
  'function Root(props: { ok: boolean; value: string }) {\n' +
  '  return (\n' +
  '    <div class="wrap">\n' +
  '      {props.ok ? <Badge value={props.value} /> : null}\n' +
  '    </div>\n' +
  '  );\n' +
  '}\nexport default Root;\n';

// ── boundary: composition inside the TARGET's own roots ─────────────────────
//
// This is row set 2 — GREEN today and it MUST stay green.
//
// WHY THIS IS THE BOUNDARY. The fail-closed fixture in
// `generated-element.shell.test.ts` (`NoClaim` / `NoClaimBadge`) was blocked by
// `target.propsParam !== null` ALONE, so removing that refusal would have turned
// the fail-closed row vacuous; that fixture now wraps a module-local reference
// for the same reason this shape does. This shape pins a blocker A2 cannot
// touch: the referenced target's OWN roots contain a component reference, so
// `treeHasComposition(target.roots)` —
//
//   packages/compiler/src/internal/compiler/semantic-ir/generated-leaf/
//   structure-claimability.ts:196  →  `treeHasComposition(target.roots) ||`
//
// — refuses the condition arm. A2 removed only the two props predicates; this
// is a different predicate over a different fact (the SHAPE of the target's
// roots, not its props parameter or the call site's props), so nothing in A2
// can reach it.
//
// The shape is deliberately otherwise IDENTICAL to shape A: the target still
// declares a named props parameter and the call site still passes no props, no
// children and no spread. Composition inside the target's roots is therefore
// the ONLY difference from an admitted row, which is what makes it a boundary
// rather than a second unrelated refusal.
//
// NOTE the target itself still emits `Badge__claim` / `Badge__ssr`: a
// component's own claimability is judged with chunk `'none'`, which admits
// composition. The boundary is about the ROOT that owns the condition branch.

const BOUNDARY_TAG = 'oe-ccr-composition-boundary';

const BOUNDARY_SOURCE =
  sidecar(BOUNDARY_TAG, '{ ok: { attribute: false, default: true } }') +
  'function Inner() {\n' +
  '  return <i class="inner">inner</i>;\n' +
  '}\n' +
  'function Badge(props: { label: string }) {\n' +
  '  return <b class="badge"><Inner /></b>;\n' +
  '}\n' +
  'function Root(props: { ok: boolean }) {\n' +
  '  return (\n' +
  '    <div class="wrap">\n' +
  '      {props.ok ? <Badge /> : null}\n' +
  '    </div>\n' +
  '  );\n' +
  '}\nexport default Root;\n';

// ── compile + bundle ────────────────────────────────────────────────────────

function compile(tag: string, source: string): CompiledGeneratedElement {
  const compiled = compileGeneratedElementIfAdmitted(source, `/proj/${tag}.tsx`, {
    site: { tag, root: 'shadow' },
  });
  if (compiled === null) throw new Error(`the lane did not own /proj/${tag}.tsx`);
  return compiled;
}

/**
 * The generated module's runtime import is aliased to a thin counting wrapper
 * so "teardown releases the child" is an OBSERVED fact rather than an inference
 * from a clean reconnect. The wrapper re-exports the real runtime unchanged and
 * only counts the three retention calls the emitted code makes:
 *
 *   - `retainChildInstance` — one retained logical child instance per
 *     mount/claim of the condition-leaf reference;
 *   - `releaseUnderStructuralScope` — the branch owner's teardown when the
 *     condition flips away;
 *   - `releaseRetainedChildren` (through the shell's ledger feature) — the
 *     explicit element teardown.
 */
const LEAF_RUNTIME_WRAPPER = (): string =>
  [
    `export * from ${JSON.stringify(LEAF_RUNTIME_ENTRY)};`,
    `import { retainChildInstance as __retain, releaseChildInstance as __releaseChild, releaseUnderStructuralScope as __releaseStructural } from ${JSON.stringify(LEAF_RUNTIME_ENTRY)};`,
    'const __ledger = (globalThis.__oeLedger ??= { retain: 0, releaseChild: 0, releaseStructural: 0, releaseRetained: 0 });',
    'export function retainChildInstance(...args) { __ledger.retain += 1; return __retain(...args); }',
    'export function releaseChildInstance(...args) { __ledger.releaseChild += 1; return __releaseChild(...args); }',
    'export function releaseUnderStructuralScope(...args) { __ledger.releaseStructural += 1; return __releaseStructural(...args); }',
    '',
  ].join('\n');

const SHELL_WRAPPER = (): string =>
  [
    `export * from ${JSON.stringify(SHELL_ENTRY)};`,
    `import { generatedElementLedger as __realLedger } from ${JSON.stringify(SHELL_ENTRY)};`,
    'const __ledger = (globalThis.__oeLedger ??= { retain: 0, releaseChild: 0, releaseStructural: 0, releaseRetained: 0 });',
    'export const generatedElementLedger = {',
    '  abortInstancePass: (...args) => __realLedger.abortInstancePass(...args),',
    '  releaseRetainedChildren: (...args) => { __ledger.releaseRetained += 1; return __realLedger.releaseRetainedChildren(...args); },',
    '};',
    '',
  ].join('\n');

/**
 * Bundle the compiled island with the REAL element runtime and the REAL shell,
 * as an IIFE the page can load with a script tag.
 */
async function bundle(compiled: CompiledGeneratedElement): Promise<string> {
  expect(compiled.ssrHostExport, 'the island must emit an SSR host producer').toEqual(
    expect.any(String),
  );
  const dir = mkdtempSync(join(tmpdir(), 'oe-ccr-props-'));
  try {
    writeFileSync(join(dir, 'island.js'), compiled.code);
    writeFileSync(join(dir, 'leaf-runtime-wrap.js'), LEAF_RUNTIME_WRAPPER());
    writeFileSync(join(dir, 'shell-wrap.js'), SHELL_WRAPPER());
    const entry = join(dir, 'entry.js');
    writeFileSync(
      entry,
      `export { default as Element, ${compiled.ssrHostExport} as ssrHost } from './island.js';`,
    );
    const result = await build({
      root: dir,
      configFile: false,
      logLevel: 'silent',
      resolve: {
        alias: {
          [GENERATED_LEAF_RUNTIME_SPECIFIER]: join(dir, 'leaf-runtime-wrap.js'),
          [GENERATED_ELEMENT_SHELL_SPECIFIER]: join(dir, 'shell-wrap.js'),
        },
      },
      build: {
        write: false,
        minify: false,
        lib: { entry, formats: ['iife'], name: '__oeConditionRefProps', fileName: () => 'mod.js' },
      },
    });
    const built = Array.isArray(result) ? result[0]! : result;
    if (!('output' in built))
      throw new Error('condition-component-ref-props build started a watcher');
    const chunk = built.output.find((item) => item.type === 'chunk');
    if (chunk?.type !== 'chunk')
      throw new Error('condition-component-ref-props bundle produced no JavaScript');
    return chunk.code;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ── real-Chromium lifecycle harness ─────────────────────────────────────────

/** One prop assignment applied to the live host element. */
type Update = { readonly kind: 'update'; readonly props: Record<string, unknown> };
/** Take the host out of the document (the retained-DOM disconnect path). */
type Disconnect = { readonly kind: 'disconnect' };
/** Put the same host back (the reconnect claim path). */
type Reconnect = { readonly kind: 'reconnect' };
/** Explicit element teardown (`dispose()`), which releases retained children. */
type Teardown = { readonly kind: 'teardown' };
type Step = Update | Disconnect | Reconnect | Teardown;

interface Dom {
  /** Element tags in document order, each with its class when it has one. */
  readonly structure: string;
  /** The shadow root's concatenated text; comment markers contribute nothing. */
  readonly text: string;
  /** How many `b` elements exist anywhere under the shadow root. */
  readonly badges: number;
  /** Direct element children of the shadow root. */
  readonly rootChildren: number;
  /** Every node under the shadow root, comments and text included. */
  readonly nodes: number;
}

interface Stage {
  readonly kind: Step['kind'];
  readonly attached: boolean;
  readonly dom: Dom;
  /**
   * Whether the `b` element adopted by the claim is still attached. A flip that
   * leaves it in the tree is a ghost; a flip back that re-inserts it would be a
   * resurrection rather than a fresh branch.
   */
  readonly claimedBadgeAttached: boolean;
  /** Whether the current `b` (if any) is the node the claim adopted. */
  readonly badgeIsClaimedNode: boolean;
  /** The retention counters read after this step. */
  readonly ledger: {
    retain: number;
    releaseChild: number;
    releaseStructural: number;
    releaseRetained: number;
  };
}

interface Drive {
  readonly pageErrors: readonly string[];
  readonly errors: readonly { message: string; code: string | null }[];
  readonly server: Dom;
  readonly claimed: Dom;
  /** The claim adopted every server node instead of re-mounting the region. */
  readonly sameNodes: boolean;
  readonly claimMutations: number;
  readonly stages: readonly Stage[];
}

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(() => browser?.close());

/**
 * SSR bytes → claim → the supplied lifecycle steps, in real Chromium, with
 * every page error captured.
 */
async function drive(
  code: string,
  tag: string,
  ssrProps: Record<string, unknown>,
  steps: readonly Step[],
): Promise<Drive> {
  const page = await browser.newPage();
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  try {
    await page.addScriptTag({ content: code });
    const result = await page.evaluate(
      async ({ tag, ssrProps, steps }) => {
        const api = (
          window as unknown as {
            __oeConditionRefProps: {
              Element: CustomElementConstructor;
              ssrHost(props: unknown): string;
            };
          }
        ).__oeConditionRefProps;
        // Custom-element reaction exceptions arrive as queued tasks, so two
        // macrotasks make the capture settle.
        const settle = async (): Promise<void> => {
          for (let i = 0; i < 2; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
        };
        const errors: Array<{ message: string; code: string | null }> = [];
        const onError = (event: Event): void => {
          const failure = (event as ErrorEvent).error as
            | { message?: string; code?: string }
            | undefined;
          errors.push({
            message: failure?.message ?? (event as ErrorEvent).message,
            code: failure?.code ?? null,
          });
        };
        window.addEventListener('error', onError);

        const allNodes = (root: Node): Node[] => {
          const found: Node[] = [];
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
          for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
            found.push(node);
          }
          return found;
        };
        const describeDom = (root: ShadowRoot | null) => {
          if (root === null) {
            return { structure: 'NO_SHADOW_ROOT', text: '', badges: 0, rootChildren: 0, nodes: 0 };
          }
          const parts: string[] = [];
          let badges = 0;
          const walk = (node: ParentNode): void => {
            for (const child of node.children) {
              parts.push(
                child.tagName.toLowerCase() + (child.className === '' ? '' : `.${child.className}`),
              );
              if (child.tagName.toLowerCase() === 'b') badges += 1;
              walk(child);
            }
          };
          walk(root);
          return {
            structure: parts.join(' '),
            text: root.textContent ?? '',
            badges,
            rootChildren: root.children.length,
            nodes: allNodes(root).length,
          };
        };

        // 1. SSR bytes, parsed by the real browser parser.
        const frame = document.createElement('div');
        frame.setHTMLUnsafe(api.ssrHost(ssrProps));
        const host = frame.firstElementChild as HTMLElement &
          Record<string, unknown> & {
            dispose?: (detachOwnedNodes?: boolean) => void;
          };
        const serverRoot = host.shadowRoot;
        const serverNodes = serverRoot === null ? [] : allNodes(serverRoot);
        const server = describeDom(serverRoot);

        const mutations: string[] = [];
        const observer = new MutationObserver((records) => {
          mutations.push(...records.map((record) => record.type));
        });
        if (serverRoot !== null) {
          observer.observe(serverRoot, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
          });
        }

        // 2. Claim: define the element and connect the server-rendered host.
        for (const [name, value] of Object.entries(ssrProps)) host[name] = value;
        customElements.define(tag, api.Element);
        document.body.append(frame);
        await settle();
        mutations.push(...observer.takeRecords().map((record) => record.type));
        observer.disconnect();

        const root = host.shadowRoot;
        const claimedNodes = root === null ? [] : allNodes(root);
        const sameNodes =
          serverRoot !== null &&
          root === serverRoot &&
          serverNodes.length > 0 &&
          serverNodes.length === claimedNodes.length &&
          serverNodes.every((node, index) => node === claimedNodes[index]);
        const claimed = describeDom(root);
        const claimedBadge = root === null ? null : root.querySelector('b');

        const readLedger = () => ({
          retain: (window as unknown as { __oeLedger: Record<string, number> }).__oeLedger.retain,
          releaseChild: (window as unknown as { __oeLedger: Record<string, number> }).__oeLedger
            .releaseChild,
          releaseStructural: (window as unknown as { __oeLedger: Record<string, number> })
            .__oeLedger.releaseStructural,
          releaseRetained: (window as unknown as { __oeLedger: Record<string, number> }).__oeLedger
            .releaseRetained,
        });

        // 3. The lifecycle steps.
        const stages: Array<Record<string, unknown>> = [];
        for (const step of steps) {
          if (step.kind === 'update') {
            for (const [name, value] of Object.entries(step.props)) host[name] = value;
            await settle();
          } else if (step.kind === 'disconnect') {
            frame.remove();
            await settle();
          } else if (step.kind === 'reconnect') {
            document.body.append(frame);
            await settle();
          } else {
            host.dispose?.();
            await settle();
          }
          const current = host.shadowRoot;
          const badge = current === null ? null : current.querySelector('b');
          stages.push({
            kind: step.kind,
            attached: host.isConnected,
            dom: describeDom(current),
            claimedBadgeAttached: claimedBadge !== null && claimedBadge.isConnected,
            badgeIsClaimedNode: claimedBadge !== null && badge === claimedBadge,
            ledger: readLedger(),
          });
        }

        window.removeEventListener('error', onError);
        return {
          errors,
          server,
          claimed,
          sameNodes,
          claimMutations: mutations.length,
          stages,
        };
      },
      { tag, ssrProps, steps },
    );
    return { pageErrors, ...result };
  } finally {
    await page.close();
  }
}

// ── row set 1, shape A ──────────────────────────────────────────────────────

describe('a condition-branch component reference whose target declares a named props parameter', () => {
  describe('shape A — the call site passes no props, no children and no spread', () => {
    test('the emitted module gives the root a claim entry and an SSR entry', () => {
      const compiled = compile(PROPS_PARAM_TAG, PROPS_PARAM_SOURCE);
      const has = (entry: string): boolean => compiled.code.includes(`function ${entry}(`);

      // The referenced TARGET already claims and produces on its own roots; this
      // pin keeps the relaxation from accidentally demoting it.
      expect(has('Badge__claim'), 'the target keeps its own claim entry').toBe(true);
      expect(has('Badge__ssr'), 'the target keeps its own SSR entry').toBe(true);

      // The ROOT that owns the condition branch is what the relaxation admits.
      expect(has('Root__claim'), 'the root must emit a claim entry').toBe(true);
      expect(has('Root__ssr'), 'the root must emit an SSR entry').toBe(true);
      expect(compiled.ssrHostExport, 'the island must emit an SSR host producer').toEqual(
        expect.any(String),
      );
    }, 60_000);

    test('the claimed branch survives a condition flip, disconnect, reconnect and teardown', async () => {
      const code = await bundle(compile(PROPS_PARAM_TAG, PROPS_PARAM_SOURCE));
      const result = await drive(code, PROPS_PARAM_TAG, { ok: true, label: 'plain' }, [
        { kind: 'update', props: { ok: false } },
        { kind: 'update', props: { ok: true } },
        { kind: 'disconnect' },
        { kind: 'reconnect' },
        { kind: 'teardown' },
      ]);

      expect(result.pageErrors, 'the page must report no uncaught error').toEqual([]);
      expect(result.errors, 'the window must report no uncaught error').toEqual([]);
      // `props.label` is undefined at the call site, so the text slot is empty.
      expect(result.server, 'the SSR bytes must render the condition branch').toEqual({
        structure: 'div.wrap b.badge',
        text: '',
        badges: 1,
        rootChildren: 1,
        nodes: expect.any(Number),
      });
      expect(result.claimed, 'the claim must keep the server DOM').toEqual({
        structure: 'div.wrap b.badge',
        text: '',
        badges: 1,
        rootChildren: 1,
        nodes: expect.any(Number),
      });
      expect(result.sameNodes, 'the claim must adopt every server node').toBe(true);
      expect(result.claimMutations, 'the claim must not write matching server DOM').toBe(0);

      const [flippedOff, flippedOn, disconnected, reconnected, tornDown] = result.stages;

      // Flip away: the branch leaves no ghost behind.
      expect(flippedOff?.dom.structure, 'the branch must be gone').toBe('div.wrap');
      expect(flippedOff?.dom.badges, 'no badge element may survive the flip').toBe(0);
      expect(flippedOff?.dom.rootChildren, 'the shadow root keeps exactly one child').toBe(1);
      expect(flippedOff?.claimedBadgeAttached, 'the claimed badge must be detached').toBe(false);
      expect(
        flippedOff?.ledger.releaseStructural,
        'flipping the branch away must release the retained child',
      ).toBeGreaterThan(0);

      // Flip back: exactly one fresh branch, not a resurrection of the old node.
      expect(flippedOn?.dom.structure, 'the branch must come back exactly once').toBe(
        'div.wrap b.badge',
      );
      expect(flippedOn?.dom.badges, 'the branch must not duplicate').toBe(1);
      expect(flippedOn?.dom.rootChildren, 'the shadow root keeps exactly one child').toBe(1);
      expect(flippedOn?.badgeIsClaimedNode, 'the re-created branch must be a fresh node').toBe(
        false,
      );
      expect(flippedOn?.attached, 'the host stays connected across the flip').toBe(true);

      // Disconnect keeps the DOM; reconnect claims it again.
      expect(disconnected?.attached, 'the host is disconnected').toBe(false);
      expect(disconnected?.dom.structure, 'a disconnect retains the generated DOM').toBe(
        'div.wrap b.badge',
      );
      expect(reconnected?.attached, 'the host is reconnected').toBe(true);
      expect(reconnected?.dom.structure, 'the reconnect keeps exactly one branch').toBe(
        'div.wrap b.badge',
      );
      expect(reconnected?.dom.badges, 'the reconnect must not duplicate the branch').toBe(1);
      expect(
        reconnected?.ledger.retain,
        'the reconnect must retain a child instance again',
      ).toBeGreaterThan(flippedOn?.ledger.retain ?? 0);

      // Explicit teardown releases the retained child and detaches the region.
      expect(
        tornDown?.ledger.releaseRetained,
        'explicit teardown must release the retained children',
      ).toBeGreaterThan(0);
      expect(tornDown?.dom.badges, 'teardown must release the claimed child').toBe(0);
      expect(tornDown?.dom.structure, 'teardown detaches the owned region').toBe('');
    }, 180_000);
  });

  // ── row set 1, shape B ────────────────────────────────────────────────────

  describe('shape B — the call site passes props into the target', () => {
    test('the emitted module gives the root a claim entry and an SSR entry', () => {
      const compiled = compile(CALL_PROPS_TAG, CALL_PROPS_SOURCE);
      const has = (entry: string): boolean => compiled.code.includes(`function ${entry}(`);

      expect(has('Badge__claim'), 'the target keeps its own claim entry').toBe(true);
      expect(has('Badge__ssr'), 'the target keeps its own SSR entry').toBe(true);
      expect(has('Root__claim'), 'the root must emit a claim entry').toBe(true);
      expect(has('Root__ssr'), 'the root must emit an SSR entry').toBe(true);
      expect(compiled.ssrHostExport, 'the island must emit an SSR host producer').toEqual(
        expect.any(String),
      );
    }, 60_000);

    test('the claimed child keeps updating across a flip, disconnect, reconnect and teardown', async () => {
      const code = await bundle(compile(CALL_PROPS_TAG, CALL_PROPS_SOURCE));
      const result = await drive(code, CALL_PROPS_TAG, { ok: true, value: 'alpha' }, [
        { kind: 'update', props: { value: 'beta' } },
        { kind: 'update', props: { ok: false } },
        { kind: 'update', props: { ok: true } },
        { kind: 'disconnect' },
        { kind: 'reconnect' },
        { kind: 'update', props: { value: 'gamma' } },
        { kind: 'teardown' },
      ]);

      expect(result.pageErrors, 'the page must report no uncaught error').toEqual([]);
      expect(result.errors, 'the window must report no uncaught error').toEqual([]);
      expect(result.server, 'the SSR bytes must render the condition branch').toEqual({
        structure: 'div.wrap b.badge',
        text: 'alpha',
        badges: 1,
        rootChildren: 1,
        nodes: expect.any(Number),
      });
      expect(result.claimed, 'the claim must keep the server DOM').toEqual({
        structure: 'div.wrap b.badge',
        text: 'alpha',
        badges: 1,
        rootChildren: 1,
        nodes: expect.any(Number),
      });
      expect(result.sameNodes, 'the claim must adopt every server node').toBe(true);
      expect(result.claimMutations, 'the claim must not write matching server DOM').toBe(0);

      const [propUpdate, flippedOff, flippedOn, disconnected, reconnected, secondProp, tornDown] =
        result.stages;

      // A prop of the CLAIMED CHILD updates in place.
      expect(propUpdate?.dom.structure, 'the claimed child stays in place').toBe(
        'div.wrap b.badge',
      );
      expect(propUpdate?.dom.text, 'the claimed child must render the new prop').toBe('beta');
      expect(propUpdate?.badgeIsClaimedNode, 'the prop update must not re-create the child').toBe(
        true,
      );

      // Flip away / back.
      expect(flippedOff?.dom.structure, 'the branch must be gone').toBe('div.wrap');
      expect(flippedOff?.dom.badges, 'no badge element may survive the flip').toBe(0);
      expect(flippedOff?.claimedBadgeAttached, 'the claimed badge must be detached').toBe(false);
      expect(
        flippedOff?.ledger.releaseStructural,
        'flipping the branch away must release the retained child',
      ).toBeGreaterThan(0);
      expect(flippedOn?.dom.structure, 'the branch must come back exactly once').toBe(
        'div.wrap b.badge',
      );
      expect(flippedOn?.dom.badges, 'the branch must not duplicate').toBe(1);
      expect(flippedOn?.dom.text, 'the re-created branch renders the current prop').toBe('beta');
      expect(flippedOn?.badgeIsClaimedNode, 'the re-created branch must be a fresh node').toBe(
        false,
      );

      // Disconnect / reconnect.
      expect(disconnected?.attached, 'the host is disconnected').toBe(false);
      expect(disconnected?.dom.structure, 'a disconnect retains the generated DOM').toBe(
        'div.wrap b.badge',
      );
      expect(reconnected?.attached, 'the host is reconnected').toBe(true);
      expect(reconnected?.dom.structure, 'the reconnect keeps exactly one branch').toBe(
        'div.wrap b.badge',
      );
      expect(reconnected?.dom.badges, 'the reconnect must not duplicate the branch').toBe(1);
      expect(
        reconnected?.ledger.retain,
        'the reconnect must retain a child instance again',
      ).toBeGreaterThan(flippedOn?.ledger.retain ?? 0);

      // The claimed child is still live after the reconnect.
      expect(secondProp?.dom.text, 'the reconnected child must still update').toBe('gamma');
      expect(secondProp?.dom.badges, 'no duplicate after the reconnect update').toBe(1);

      // Explicit teardown releases the retained child.
      expect(
        tornDown?.ledger.releaseRetained,
        'explicit teardown must release the retained children',
      ).toBeGreaterThan(0);
      expect(tornDown?.dom.badges, 'teardown must release the claimed child').toBe(0);
      expect(tornDown?.dom.structure, 'teardown detaches the owned region').toBe('');
    }, 180_000);
  });
});

// ── row set 2: the boundary the relaxation must not move ────────────────────

describe('a condition-branch reference whose target has composition inside its own roots stays mount-only', () => {
  test('the emitted module carries a mount entry only — no claim entry, no SSR entry', () => {
    const compiled = compile(BOUNDARY_TAG, BOUNDARY_SOURCE);
    const has = (entry: string): boolean => compiled.code.includes(`function ${entry}(`);

    expect(has('Root__mount'), 'the root must still emit its mount entry').toBe(true);
    expect(has('Root__claim'), 'the root must NOT emit a claim entry').toBe(false);
    expect(has('Root__ssr'), 'the root must NOT emit an SSR entry').toBe(false);
    expect(
      compiled.ssrHostExport,
      'the island must emit no SSR host producer for a non-claimable root',
    ).toBeNull();

    // The target itself is unaffected: its own roots are judged with chunk
    // `'none'`, which admits composition. Only the CONDITION ARM refuses it
    // (`treeHasComposition(target.roots)`, structure-claimability.ts:196), so
    // these two stay present and must not be read as the boundary failing.
    expect(has('Badge__claim'), 'the target keeps its own claim entry').toBe(true);
    expect(has('Badge__ssr'), 'the target keeps its own SSR entry').toBe(true);
  }, 60_000);
});
