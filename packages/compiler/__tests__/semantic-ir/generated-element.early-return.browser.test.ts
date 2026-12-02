/**
 * `16b-ER` — early-return guard branches in generated business components
 * (LOCAL Chromium).
 *
 * Issue #1819 / BL-1. The authored shape is the one the real packed-consumer
 * CRM app had to work around:
 *
 *   const label = props.label;
 *   if (props.denied) return <p class="denied">…</p>;
 *   if (props.empty) return <p class="empty">none</p>;
 *   return <ul>{props.rows.map(…)}</ul>;
 *
 * The frontend lowers the guards to nested `condition` roots, so the generator
 * must keep the component on the SAME `when` machinery every conditional in JSX
 * already uses. Asserted here on the real compiled module + real runtime:
 *
 * - MOUNT: the initial branch and every flip render the authored branch, the
 *   previous branch's DOM is removed, a keyed list inside a guard branch mounts
 *   and is replaced, the live subscription count is stable across flips and
 *   drops to zero on disconnect (the branch owners release both branch
 *   subscriptions);
 * - CLAIM: the host producer (`<Name>__ssrHost`) emits the authored branch for
 *   each prop combination, the claim adopts the server branch in place (node
 *   identity preserved), a flip switches branches and cleans the previous one,
 *   and flipping back re-creates the branch;
 * - else-if/else chains (a terminal guard chain with no trailing return) mount,
 *   flip and claim; the derived local is the same snapshot the pre-slice grammar
 *   already admitted.
 *
 * One engine, LOCAL; not M09/M13 exit.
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

const MOUNT_TAG = 'oe-early-return-mount';
const CLAIM_TAG = 'oe-early-return-claim';
const CHAIN_MOUNT_TAG = 'oe-guard-chain-mount';
const CHAIN_CLAIM_TAG = 'oe-guard-chain-claim';
const MOUNT_FILE = 'app/islands/early-return-mount.tsx';
const CLAIM_FILE = 'app/islands/early-return-claim.tsx';
const CHAIN_MOUNT_FILE = 'app/islands/guard-chain-mount.tsx';
const CHAIN_CLAIM_FILE = 'app/islands/guard-chain-claim.tsx';

const GUARD_PROPERTIES = [
  'denied: { default: false }',
  'empty: { default: false }',
  "label: { default: '' }",
  'rows: { attribute: false, default: [] }',
].join(', ');

function sidecar(tag: string, properties: string): string {
  return (
    "import { defineIslandConfig } from '@openelement/router';\n" +
    "import { signal } from '@openelement/element';\n" +
    'export const openElement = defineIslandConfig({\n' +
    `  tag: '${tag}',\n` +
    "  hydrate: 'load',\n" +
    "  root: 'shadow',\n" +
    `  properties: { ${properties} },\n` +
    '});\n'
  );
}

/** The three-guard shape: permission → empty → populated list. */
function guardBody(componentName: string): string {
  return (
    `function ${componentName}(props: {\n` +
    '  denied: boolean;\n' +
    '  empty: boolean;\n' +
    '  label: string;\n' +
    '  rows: Array<{ id: string; label: string }>;\n' +
    '}) {\n' +
    '  const label = props.label;\n' +
    '  const clicks = signal(0);\n' +
    '  if (props.denied) return <p id="denied" class="denied">denied:{label}:{clicks.value}</p>;\n' +
    '  if (props.empty) return <p id="empty" class="empty">none</p>;\n' +
    '  return (\n' +
    '    <ul id="rows">\n' +
    '      {props.rows.map((row) => <li key={row.id} data-id={row.id}>{row.label}</li>)}\n' +
    '      <li id="label">{label}:{clicks.value}</li>\n' +
    '    </ul>\n' +
    '  );\n' +
    '}\n' +
    `export default ${componentName};\n`
  );
}

const MOUNT_SOURCE = sidecar(MOUNT_TAG, GUARD_PROPERTIES) + guardBody('EarlyReturnMount');
const CLAIM_SOURCE = sidecar(CLAIM_TAG, GUARD_PROPERTIES) + guardBody('EarlyReturnClaim');

/** The else-if/else chain (terminal guard chain, no trailing return). */
function chainBody(componentName: string): string {
  return (
    `function ${componentName}(props: { mode: string; label: string }) {\n` +
    '  const label = props.label;\n' +
    '  if (props.mode === "a") return <p id="mode-a">a:{label}</p>;\n' +
    '  else if (props.mode === "b") return <p id="mode-b">b:{label}</p>;\n' +
    '  else return <p id="mode-c">c:{label}</p>;\n' +
    '}\n' +
    `export default ${componentName};\n`
  );
}

const CHAIN_PROPERTIES = "mode: { default: 'a' }, label: { default: '' }";
const CHAIN_MOUNT_SOURCE =
  sidecar(CHAIN_MOUNT_TAG, CHAIN_PROPERTIES) + chainBody('GuardChainMount');
const CHAIN_CLAIM_SOURCE =
  sidecar(CHAIN_CLAIM_TAG, CHAIN_PROPERTIES) + chainBody('GuardChainClaim');

interface GuardHost extends HTMLElement {
  denied: boolean;
  empty: boolean;
  label: string;
  rows: Array<{ id: string; label: string }>;
}

interface ChainHost extends HTMLElement {
  mode: string;
  label: string;
}

interface PageWindow {
  __oeMount: {
    Element: CustomElementConstructor;
    EarlyReturnMount__ssrHost?: (props: unknown, lightChildren?: string) => string;
  };
  __oeClaim: {
    Element: CustomElementConstructor;
    EarlyReturnClaim__ssrHost: (props: unknown, lightChildren?: string) => string;
  };
  __oeChainMount: { Element: CustomElementConstructor };
  __oeChainClaim: {
    Element: CustomElementConstructor;
    GuardChainClaim__ssrHost: (props: unknown, lightChildren?: string) => string;
  };
  __oeTick: () => Promise<void>;
  __oeErrors: string[];
}
declare global {
  interface Window extends PageWindow {}
}

let browser: Browser;
let tempDir = '';
let mountBundle = '';
let claimBundle = '';
let chainMountBundle = '';
let chainClaimBundle = '';

function buildShim(dir: string): string {
  const element = join(REPO_ROOT, 'packages/element/src/internal');
  const runtime = join(element, 'compiled/runtime');
  const shim = join(dir, 'runtime-shim.ts');
  writeFileSync(
    shim,
    [
      `export { claimRecipe, createRecipe, insertRecipe } from ${JSON.stringify(join(runtime, 'recipe.ts'))};`,
      `export { reconcileEachEntries } from ${JSON.stringify(join(runtime, 'each-reconcile.ts'))};`,
      `export { bindSignalWrites, runUntracked } from ${JSON.stringify(join(runtime, 'bindings.ts'))};`,
      `export { runtimeProbe } from ${JSON.stringify(join(runtime, 'observability.ts'))};`,
      `export { signal } from ${JSON.stringify(join(element, 'signal/framework.ts'))};`,
      `export { attributeValueOf, assertSafeUrlAttribute, displayValue, removeNodes } from ${JSON.stringify(join(runtime, 'values.ts'))};`,
      `import * as claimInvariants from ${JSON.stringify(join(runtime, 'claim-invariants.ts'))};`,
      `export const { assertEachAnchor, assertEachEndMarker, assertElementInHtmlNamespace, assertStaticAttributeSeed, assertTextSlotMarker, assertWhenAnchor, assertWhenEndMarker, entrySeedMismatch, isEachEndMarker, isWhenEndMarker, leafClaimMismatch, leafRuntimeError, readEntryKeyMarker } = claimInvariants;`,
      `import * as markers from ${JSON.stringify(join(runtime, 'markers.ts'))};`,
      `export const { emitComment, entryKeyMarker, MARKERS, markerText, parseEachMarker, parseEntryKeyMarker, parseRangeMarker, parseTextSlotMarker, rangeMarker, textSlotMarker } = markers;`,
      `export { encodeListKey, tryEncodeListKey } from ${JSON.stringify(join(runtime, 'list-key.ts'))};`,
      `export { claimStaticSiblingRange, openStaticSiblingDirectory } from ${JSON.stringify(join(runtime, 'static-sibling-ranges.ts'))};`,
      `export { abortInstancePass, beginInstancePass, endInstancePass, joinInstancePass, releaseChildInstance, releaseRetainedChildren, releaseUnderStructuralScope, retainChildInstance } from ${JSON.stringify(join(runtime, 'instance-ledger.ts'))};`,
      `export { escapeText } from ${JSON.stringify(join(element, 'compiled/escape-text.ts'))};`,
      `export { escapeAttrValue } from ${JSON.stringify(join(element, 'core/html-escape.ts'))};`,
      '',
    ].join('\n'),
  );
  return shim;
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
      `export { default as Element } from './${input.name}-island.js';`,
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
  const output = Array.isArray(result)
    ? result[0]!.output
    : (result as { output: unknown[] }).output;
  const chunk = (output as Array<{ type: string; code?: string }>).find(
    (item) => item.type === 'chunk',
  );
  if (chunk?.code === undefined) throw new Error(`the ${input.name} bundle produced no chunk`);
  const file = join(tempDir, `${input.name}.js`);
  writeFileSync(file, chunk.code);
  return file;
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
  await page.addScriptTag({ path: bundle });
  await page.addScriptTag({ content: PAGE_SETUP });
  return page;
}

interface ProbeSnapshot {
  readonly subscriptions: number;
  readonly unsubscribed: number;
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'oe-early-return-'));
  buildShim(tempDir);
  const mount = compileGeneratedElementIfAdmitted(MOUNT_SOURCE, MOUNT_FILE, {
    site: { tag: MOUNT_TAG, root: 'shadow' },
  });
  expect(mount).not.toBeNull();
  const claim = compileGeneratedElementIfAdmitted(CLAIM_SOURCE, CLAIM_FILE, {
    site: { tag: CLAIM_TAG, root: 'shadow' },
  });
  expect(claim).not.toBeNull();
  const chainMount = compileGeneratedElementIfAdmitted(CHAIN_MOUNT_SOURCE, CHAIN_MOUNT_FILE, {
    site: { tag: CHAIN_MOUNT_TAG, root: 'shadow' },
  });
  expect(chainMount).not.toBeNull();
  const chainClaim = compileGeneratedElementIfAdmitted(CHAIN_CLAIM_SOURCE, CHAIN_CLAIM_FILE, {
    site: { tag: CHAIN_CLAIM_TAG, root: 'shadow' },
  });
  expect(chainClaim).not.toBeNull();
  // The guard shape must keep the SAME emission surface as any other claimable
  // conditional: SSR host producer + claim. A mount-only fallback would drop
  // both and silently regress hydration for the whole island.
  expect(claim!.ssrHostExport).toBe('EarlyReturnClaim__ssrHost');
  expect(chainClaim!.ssrHostExport).toBe('GuardChainClaim__ssrHost');
  mountBundle = await buildBundle({
    name: 'mount',
    globalName: '__oeMount',
    code: mount!.code,
    extraEntry: [],
  });
  claimBundle = await buildBundle({
    name: 'claim',
    globalName: '__oeClaim',
    code: claim!.code,
    extraEntry: [`export { ${claim!.ssrHostExport} } from './claim-island.js';`],
  });
  chainMountBundle = await buildBundle({
    name: 'chain-mount',
    globalName: '__oeChainMount',
    code: chainMount!.code,
    extraEntry: [],
  });
  chainClaimBundle = await buildBundle({
    name: 'chain-claim',
    globalName: '__oeChainClaim',
    code: chainClaim!.code,
    extraEntry: [`export { ${chainClaim!.ssrHostExport} } from './chain-claim-island.js';`],
  });
  browser = await chromium.launch();
}, 240_000);

afterAll(async () => {
  await browser?.close();
  if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true });
});

/** Strip SSR comment markers so branch text can be asserted verbatim. */
function plain(html: string): string {
  // codeql[js/incomplete-multi-character-sanitization, js/bad-tag-filter] Test-only removal of single-line, compiler-owned SSR markers before text assertions; never rendered as HTML and not an HTML sanitizer.
  return html.replace(/<!--.*?-->/g, '');
}

interface BranchState {
  denied: boolean;
  empty: boolean;
  rowCount: number;
  rowIds: string[];
  emptyText: string | null;
  deniedText: string | null;
  labelText: string | null;
}

function readBranchState(
  shadow: ShadowRoot,
  probe: () => ProbeSnapshot,
): BranchState & { live: number } {
  const rows = shadow.querySelectorAll('#rows li[data-id]');
  const snapshot = probe();
  return {
    denied: shadow.querySelector('#denied') !== null,
    empty: shadow.querySelector('#empty') !== null,
    rowCount: rows.length,
    rowIds: [...rows].map((row) => row.getAttribute('data-id') ?? ''),
    emptyText: shadow.querySelector('#empty')?.textContent ?? null,
    deniedText: shadow.querySelector('#denied')?.textContent ?? null,
    labelText: shadow.querySelector('#label')?.textContent ?? null,
    live: snapshot.subscriptions - snapshot.unsubscribed,
  };
}

describe('generated-element early-return guards (Chromium)', () => {
  test('MOUNT: every guard branch renders, flips clean the previous branch and subscriptions stay balanced', async () => {
    const page = await openPage(mountBundle);
    try {
      const result = await page.evaluate(async (tagName) => {
        const win = window as unknown as PageWindow;
        customElements.define(tagName, win.__oeMount.Element);
        const probe = (
          win as unknown as { __oeMount: { runtimeProbe: { snapshot(): ProbeSnapshot } } }
        ).__oeMount.runtimeProbe.snapshot;
        const host = document.createElement(tagName) as GuardHost;
        host.denied = false;
        host.empty = true;
        host.label = 'A';
        host.rows = [];
        document.body.append(host);
        await win.__oeTick();
        const shadow = host.shadowRoot!;
        const state = (): BranchState & { live: number } => {
          const rows = shadow.querySelectorAll('#rows li[data-id]');
          const snapshot = probe();
          return {
            denied: shadow.querySelector('#denied') !== null,
            empty: shadow.querySelector('#empty') !== null,
            rowCount: rows.length,
            rowIds: [...rows].map((row) => row.getAttribute('data-id') ?? ''),
            emptyText: shadow.querySelector('#empty')?.textContent ?? null,
            deniedText: shadow.querySelector('#denied')?.textContent ?? null,
            labelText: shadow.querySelector('#label')?.textContent ?? null,
            live: snapshot.subscriptions - snapshot.unsubscribed,
          };
        };
        const states: Array<BranchState & { live: number }> = [state()];
        const identities: Array<{ present: boolean; connected: boolean }> = [];
        const flip = async (label: string, write: () => void): Promise<void> => {
          const before = shadow.querySelector('#empty, #denied, #rows');
          write();
          await win.__oeTick();
          states.push(state());
          identities.push({
            present: before !== null && shadow.contains(before),
            connected: before !== null && before.isConnected,
          });
          void label;
        };
        // empty -> populated (the populated branch mounts a keyed list)
        await flip('populated', () => {
          host.rows = [
            { id: 'r1', label: 'One' },
            { id: 'r2', label: 'Two' },
          ];
          host.empty = false;
        });
        // populated -> denied
        await flip('denied', () => {
          host.denied = true;
        });
        // denied -> populated again (multiple flips, both directions)
        await flip('populated-again', () => {
          host.denied = false;
        });
        // populated -> empty again
        await flip('empty-again', () => {
          host.rows = [];
          host.empty = true;
        });
        // empty -> denied directly
        await flip('denied-again', () => {
          host.denied = true;
        });
        // denied -> empty directly
        await flip('empty-third', () => {
          host.denied = false;
        });
        const beforeDisconnect = probe();
        host.remove();
        await win.__oeTick();
        const afterDisconnect = probe();
        return {
          states,
          identities,
          errors: win.__oeErrors,
          disconnected: {
            liveBefore: beforeDisconnect.subscriptions - beforeDisconnect.unsubscribed,
            liveAfter: afterDisconnect.subscriptions - afterDisconnect.unsubscribed,
          },
        };
      }, MOUNT_TAG);
      expect(result.errors).toEqual([]);
      const [initial, populated, denied, populatedAgain, emptyAgain, deniedAgain, emptyThird] =
        result.states;
      // Initial: authored `empty` branch, derived local and signal text absent.
      expect(initial).toMatchObject({
        denied: false,
        empty: true,
        rowCount: 0,
        emptyText: 'none',
        deniedText: null,
        labelText: null,
      });
      expect(initial!.live).toBeGreaterThan(0);
      // Populated: the keyed list inside the final guard branch, plus the
      // derived local + signal text of the same branch.
      expect(populated).toMatchObject({
        denied: false,
        empty: false,
        rowCount: 2,
        rowIds: ['r1', 'r2'],
        labelText: 'A:0',
        emptyText: null,
      });
      // Each branch owns a different subscription count (the populated branch
      // holds the keyed list's own props binding; the denied/empty branches do
      // not), so the invariant is that RE-ENTERING a branch restores its count
      // exactly — no leak across flips.
      expect(populated!.live).toBeGreaterThan(initial!.live);
      // Permission branch.
      expect(denied).toMatchObject({
        denied: true,
        empty: false,
        rowCount: 0,
        deniedText: 'denied:A:0',
      });
      const deniedLive = denied!.live;
      // Flips back and forth keep the branch state correct and the live
      // subscription count stable (each branch owner released its own).
      expect(populatedAgain).toMatchObject({ rowCount: 2, rowIds: ['r1', 'r2'], labelText: 'A:0' });
      expect(populatedAgain!.live).toBe(populated!.live);
      expect(emptyAgain).toMatchObject({ empty: true, emptyText: 'none', rowCount: 0 });
      expect(emptyAgain!.live).toBe(initial!.live);
      expect(deniedAgain).toMatchObject({ denied: true, deniedText: 'denied:A:0' });
      expect(deniedAgain!.live).toBe(deniedLive);
      expect(emptyThird).toMatchObject({ empty: true, emptyText: 'none' });
      expect(emptyThird!.live).toBe(initial!.live);
      // Each flip removed the previous branch's DOM (identity captured before
      // the write): no stale branch stayed connected.
      for (const identity of result.identities) {
        expect(identity).toEqual({ present: false, connected: false });
      }
      // Disconnect releases every branch-owned subscription: the live count
      // returns to zero (the retained DOM stays, the subscriptions do not).
      expect(result.disconnected.liveBefore).toBe(emptyThird!.live);
      expect(result.disconnected.liveAfter).toBe(0);
    } finally {
      await page.close();
    }
  });

  test('CLAIM: the host producer renders each guard branch and the claim adopts it in place', async () => {
    const page = await openPage(claimBundle);
    try {
      const result = await page.evaluate(async (tagName) => {
        const win = window as unknown as PageWindow;
        const mod = win.__oeClaim;
        const probe = (
          win as unknown as { __oeClaim: { runtimeProbe: { snapshot(): ProbeSnapshot } } }
        ).__oeClaim.runtimeProbe.snapshot;
        customElements.define(tagName, mod.Element);
        const htmlFor = (props: {
          denied: boolean;
          empty: boolean;
          label: string;
          rows: Array<{ id: string; label: string }>;
        }): string => mod.EarlyReturnClaim__ssrHost(props);
        const populatedRows = [
          { id: 'r1', label: 'One' },
          { id: 'r2', label: 'Two' },
        ];
        const emptyHtml = htmlFor({ denied: false, empty: true, label: 'A', rows: [] });
        const populatedHtml = htmlFor({
          denied: false,
          empty: false,
          label: 'A',
          rows: populatedRows,
        });
        const deniedHtml = htmlFor({ denied: true, empty: false, label: 'A', rows: [] });
        const claim = async (
          html: string,
          props: {
            denied: boolean;
            empty: boolean;
            label: string;
            rows: Array<{ id: string; label: string }>;
          },
        ): Promise<{ host: GuardHost; serverNodes: Record<string, Node | null> }> => {
          const frame = document.createElement('div');
          frame.setHTMLUnsafe(html);
          const host = frame.firstElementChild as GuardHost;
          // Capture the authored server nodes from the declarative shadow root
          // BEFORE the upgrade, so the claim can be asserted to ADOPT them
          // (identity), not re-mount an equivalent tree. `setHTMLUnsafe` runs DSD
          // parsing immediately, so the nodes already live in `host.shadowRoot`
          // (the platform attached it for the still-unupgraded host).
          const serverContent = host.shadowRoot;
          const serverNodes = {
            empty: serverContent?.querySelector('#empty') ?? null,
            denied: serverContent?.querySelector('#denied') ?? null,
            list: serverContent?.querySelector('#rows') ?? null,
            entry: serverContent?.querySelector('#rows li[data-id]') ?? null,
          };
          host.denied = props.denied;
          host.empty = props.empty;
          host.label = props.label;
          host.rows = props.rows;
          document.body.append(frame);
          await win.__oeTick();
          return { host, serverNodes };
        };
        const state = (host: GuardHost): BranchState & { live: number } => {
          const shadow = host.shadowRoot!;
          const rows = shadow.querySelectorAll('#rows li[data-id]');
          const snapshot = probe();
          return {
            denied: shadow.querySelector('#denied') !== null,
            empty: shadow.querySelector('#empty') !== null,
            rowCount: rows.length,
            rowIds: [...rows].map((row) => row.getAttribute('data-id') ?? ''),
            emptyText: shadow.querySelector('#empty')?.textContent ?? null,
            deniedText: shadow.querySelector('#denied')?.textContent ?? null,
            labelText: shadow.querySelector('#label')?.textContent ?? null,
            live: snapshot.subscriptions - snapshot.unsubscribed,
          };
        };

        // 1. Empty server branch claims by adopting the authored `<p>` in place.
        const emptyClaim = await claim(emptyHtml, {
          denied: false,
          empty: true,
          label: 'A',
          rows: [],
        });
        const emptyHost = emptyClaim.host;
        const emptyState = state(emptyHost);
        const emptyAdoption = {
          sameNode: emptyHost.shadowRoot!.querySelector('#empty') === emptyClaim.serverNodes.empty,
          connected:
            emptyClaim.serverNodes.empty !== null &&
            emptyHost.shadowRoot!.contains(emptyClaim.serverNodes.empty),
        };
        // 2. Populated server branch claims the keyed list entries in place.
        const populatedClaim = await claim(populatedHtml, {
          denied: false,
          empty: false,
          label: 'A',
          rows: populatedRows,
        });
        const populatedHost = populatedClaim.host;
        const populatedState = state(populatedHost);
        const populatedShadow = populatedHost.shadowRoot!;
        const serverList = populatedShadow.querySelector('#rows');
        const serverEntry = populatedShadow.querySelector('#rows li[data-id]');
        const populatedAdoption = {
          listSame: serverList === populatedClaim.serverNodes.list,
          entrySame: serverEntry === populatedClaim.serverNodes.entry,
          listConnected:
            populatedClaim.serverNodes.list !== null &&
            populatedShadow.contains(populatedClaim.serverNodes.list),
          entryConnected:
            populatedClaim.serverNodes.entry !== null &&
            populatedShadow.contains(populatedClaim.serverNodes.entry),
        };
        // 3. Permission server branch.
        const deniedClaim = await claim(deniedHtml, {
          denied: true,
          empty: false,
          label: 'A',
          rows: [],
        });
        const deniedHost = deniedClaim.host;
        const deniedState = state(deniedHost);
        const deniedAdoption = {
          sameNode:
            deniedHost.shadowRoot!.querySelector('#denied') === deniedClaim.serverNodes.denied,
        };

        // 4. Claim → flip populated -> denied -> populated -> empty on the
        //    populated host, tracking branch identity and live subscriptions.
        const liveBeforeFlips = probe().subscriptions - probe().unsubscribed;
        const flips: Array<BranchState & { live: number }> = [];
        const flip = async (write: () => void): Promise<void> => {
          write();
          await win.__oeTick();
          flips.push(state(populatedHost));
        };
        await flip(() => {
          populatedHost.denied = true;
        });
        await flip(() => {
          populatedHost.denied = false;
        });
        await flip(() => {
          populatedHost.empty = true;
        });
        const afterPopulatedFlips = state(populatedHost);
        const serverListStillConnected =
          serverList !== null && populatedShadow.contains(serverList);
        const serverEntryStillConnected =
          serverEntry !== null && populatedShadow.contains(serverEntry);

        // 5. Flip the claimed-empty host to the populated branch and back.
        const emptyHostFlip: Array<BranchState & { live: number }> = [];
        const liveBeforeEmptyHostFlip = probe().subscriptions - probe().unsubscribed;
        emptyHost.rows = populatedRows;
        emptyHost.empty = false;
        await win.__oeTick();
        emptyHostFlip.push(state(emptyHost));
        emptyHost.empty = true;
        emptyHost.rows = [];
        await win.__oeTick();
        const emptyHostFlipBack = state(emptyHost);

        return {
          errors: win.__oeErrors,
          html: { emptyHtml, populatedHtml, deniedHtml },
          states: {
            empty: emptyState,
            populated: populatedState,
            denied: deniedState,
          },
          adoption: {
            empty: emptyAdoption,
            populated: populatedAdoption,
            denied: deniedAdoption,
          },
          flips,
          liveBeforeFlips,
          afterPopulatedFlips,
          serverListStillConnected,
          serverEntryStillConnected,
          liveBeforeEmptyHostFlip,
          emptyHostFlip,
          emptyHostFlipBack,
        };
      }, CLAIM_TAG);
      expect(result.errors).toEqual([]);
      // The server producer emits exactly the authored branch (SSR per branch).
      const emptyHtml = plain(result.html.emptyHtml);
      const populatedHtml = plain(result.html.populatedHtml);
      const deniedHtml = plain(result.html.deniedHtml);
      expect(emptyHtml).toContain('<p');
      expect(emptyHtml).toContain('none');
      expect(emptyHtml).not.toContain('denied:A');
      expect(emptyHtml).not.toContain('data-id');
      expect(populatedHtml).toContain('data-id="r1"');
      expect(populatedHtml).toContain('data-id="r2"');
      expect(populatedHtml).toContain('>One<');
      expect(populatedHtml).toContain('>Two<');
      expect(populatedHtml).not.toContain('none');
      expect(deniedHtml).toContain('denied:A:0');
      expect(deniedHtml).not.toContain('data-id');
      // The claim ADOPTS the authored server nodes by identity (in-place
      // adoption), not by re-mounting an equivalent tree.
      expect(result.adoption).toEqual({
        empty: { sameNode: true, connected: true },
        populated: {
          listSame: true,
          entrySame: true,
          listConnected: true,
          entryConnected: true,
        },
        denied: { sameNode: true },
      });
      // The claim adopts the authored server branch, not a re-mount.
      expect(result.states.empty).toMatchObject({
        denied: false,
        empty: true,
        rowCount: 0,
        emptyText: 'none',
      });
      expect(result.states.populated).toMatchObject({
        denied: false,
        empty: false,
        rowCount: 2,
        rowIds: ['r1', 'r2'],
        labelText: 'A:0',
      });
      expect(result.states.denied).toMatchObject({
        denied: true,
        rowCount: 0,
        deniedText: 'denied:A:0',
      });
      // Flips after claim switch branches and clean the server branch DOM.
      expect(result.flips[0]).toMatchObject({
        denied: true,
        rowCount: 0,
        deniedText: 'denied:A:0',
      });
      expect(result.flips[1]).toMatchObject({ denied: false, rowCount: 2, rowIds: ['r1', 'r2'] });
      expect(result.flips[2]).toMatchObject({ empty: true, rowCount: 0, emptyText: 'none' });
      expect(result.afterPopulatedFlips).toMatchObject({
        empty: true,
        emptyText: 'none',
        rowCount: 0,
      });
      // The claimed server list and entry were removed from the DOM, not left
      // behind under the new branch.
      expect(result.serverListStillConnected).toBe(false);
      expect(result.serverEntryStillConnected).toBe(false);
      // Re-entering the populated branch after claim restores exactly the
      // pre-flip subscription count: the disposed branch owners released their
      // subscriptions and the rebuilt branch opened the same ones again.
      expect(result.flips[1]!.live).toBe(result.liveBeforeFlips);
      expect(result.afterPopulatedFlips!.live).toBe(result.flips[2]!.live);
      // The flipped empty host reaches the populated branch and returns to the
      // exact pre-flip subscription count when back on the empty branch.
      expect(result.emptyHostFlip[0]).toMatchObject({ rowCount: 2, rowIds: ['r1', 'r2'] });
      expect(result.emptyHostFlipBack).toMatchObject({ empty: true, emptyText: 'none' });
      expect(result.emptyHostFlipBack!.live).toBe(result.liveBeforeEmptyHostFlip);
    } finally {
      await page.close();
    }
  });

  test('MOUNT + CLAIM: an else-if/else chain (terminal guard chain) renders and flips every mode', async () => {
    const mountPage = await openPage(chainMountBundle);
    try {
      const mounted = await mountPage.evaluate(async (tagName) => {
        const win = window as unknown as PageWindow;
        customElements.define(tagName, win.__oeChainMount.Element);
        const host = document.createElement(tagName) as ChainHost;
        host.mode = 'a';
        host.label = 'L';
        document.body.append(host);
        await win.__oeTick();
        const shadow = host.shadowRoot!;
        const seen = (): string[] =>
          ['a', 'b', 'c'].filter((mode) => shadow.querySelector(`#mode-${mode}`) !== null);
        const text = (mode: string): string | null =>
          shadow.querySelector(`#mode-${mode}`)?.textContent ?? null;
        const states = [{ seen: seen(), a: text('a'), b: text('b'), c: text('c') }];
        const step = async (mode: string): Promise<void> => {
          host.mode = mode;
          await win.__oeTick();
          states.push({ seen: seen(), a: text('a'), b: text('b'), c: text('c') });
        };
        await step('b');
        await step('c');
        await step('a');
        return { states, errors: win.__oeErrors };
      }, CHAIN_MOUNT_TAG);
      expect(mounted.errors).toEqual([]);
      expect(mounted.states).toEqual([
        { seen: ['a'], a: 'a:L', b: null, c: null },
        { seen: ['b'], a: null, b: 'b:L', c: null },
        { seen: ['c'], a: null, b: null, c: 'c:L' },
        { seen: ['a'], a: 'a:L', b: null, c: null },
      ]);
    } finally {
      await mountPage.close();
    }

    const claimPage = await openPage(chainClaimBundle);
    try {
      const claimed = await claimPage.evaluate(async (tagName) => {
        const win = window as unknown as PageWindow;
        const mod = win.__oeChainClaim;
        customElements.define(tagName, mod.Element);
        const htmlFor = (mode: string): string =>
          mod.GuardChainClaim__ssrHost({ mode, label: 'L' });
        const claim = async (mode: string): Promise<ChainHost> => {
          const frame = document.createElement('div');
          frame.setHTMLUnsafe(htmlFor(mode));
          const host = frame.firstElementChild as ChainHost;
          host.mode = mode;
          host.label = 'L';
          document.body.append(frame);
          await win.__oeTick();
          return host;
        };
        const read = (host: ChainHost): Record<string, string | null> => {
          const shadow = host.shadowRoot!;
          return {
            a: shadow.querySelector('#mode-a')?.textContent ?? null,
            b: shadow.querySelector('#mode-b')?.textContent ?? null,
            c: shadow.querySelector('#mode-c')?.textContent ?? null,
          };
        };
        const aHost = await claim('a');
        const aState = read(aHost);
        aHost.mode = 'b';
        await win.__oeTick();
        const aToB = read(aHost);
        const cHost = await claim('c');
        const cState = read(cHost);
        cHost.mode = 'a';
        await win.__oeTick();
        const cToA = read(cHost);
        return {
          errors: win.__oeErrors,
          html: { a: htmlFor('a'), b: htmlFor('b'), c: htmlFor('c') },
          aState,
          aToB,
          cState,
          cToA,
        };
      }, CHAIN_CLAIM_TAG);
      expect(claimed.errors).toEqual([]);
      expect(plain(claimed.html.a)).toContain('a:L');
      expect(plain(claimed.html.b)).toContain('b:L');
      expect(plain(claimed.html.c)).toContain('c:L');
      expect(plain(claimed.html.a)).not.toContain('b:L');
      expect(claimed.aState).toEqual({ a: 'a:L', b: null, c: null });
      expect(claimed.aToB).toEqual({ a: null, b: 'b:L', c: null });
      expect(claimed.cState).toEqual({ a: null, b: null, c: 'c:L' });
      expect(claimed.cToA).toEqual({ a: 'a:L', b: null, c: null });
    } finally {
      await claimPage.close();
    }
  });
});

void readBranchState;
