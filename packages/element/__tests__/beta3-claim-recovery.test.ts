import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { build } from 'vite';
import { compileGeneratedElementIfAdmitted } from '../../compiler/src/internal/compiler/semantic-ir/generated-element/compile.ts';

const elementSrc = fileURLToPath(new URL('../src', import.meta.url));
const engines = process.env.OE_BROWSER_MATRIX === 'full' ? [chromium, firefox, webkit] : [chromium];

const PANEL_TAG = 'oe-rec-panel';
const CLOSED_TAG = 'oe-rec-closed';
const PROBE_TAG = 'oe-rec-probe';
const FRAGMENT_TAG = 'oe-rec-fragment';
const REHEARSAL_TAG = 'oe-reh-hooked';

interface RecipeLike {
  readonly definitionOwner: unknown;
}

interface ScopeLike {
  add(cleanup: () => void): void;
  dispose(all?: boolean): void;
}

interface RecModuleShape {
  PanelElement: CustomElementConstructor;
  ClosedElement: CustomElementConstructor;
  ProbeElement: CustomElementConstructor;
  FragmentElement: CustomElementConstructor;
  HookedElement: CustomElementConstructor;
  panelSsrHost(props?: unknown): string;
  closedSsrHost(props?: unknown): string;
  probeSsr(): string;
  fragmentSsrHost(props?: unknown): string;
  hookedSsr(): string;
  probeStates: WeakMap<
    object,
    {
      instance: ScopeLike | null;
      propertyChangeCallbacks: unknown[];
      errorHandlers: unknown[];
      context: unknown;
    }
  >;
  probeLedgers: WeakMap<
    ScopeLike,
    { pass: number; marks: Set<string> | null; entries: Map<string, unknown> }
  >;
  setErrorTelemetryHook(hook: (event: Record<string, unknown>) => void): () => void;
  LifetimeScope: new () => ScopeLike;
  createRecipe(definition: Record<string, unknown>): RecipeLike;
  claimRecipe(scope: ScopeLike, recipe: RecipeLike, parent: HTMLElement): unknown;
  leafClaimMismatch(detail: string): Error & { code: string };
  projectGeneratedRegion(
    state: { regionState: string },
    owner: ScopeLike,
    recipe: RecipeLike,
    parent: HTMLElement,
    options?: { allowRecovery?: boolean; instance?: ScopeLike | null },
  ): unknown;
  recoverGeneratedClaim(
    root: HTMLElement,
    cause: unknown,
    request: {
      owner: ScopeLike;
      instance: ScopeLike | null;
      ledger: unknown;
      expectedTag: string;
      claim(owner: ScopeLike, root: HTMLElement): unknown;
      mount(owner: ScopeLike, root: HTMLElement): unknown;
    },
  ): unknown;
}

function componentSource(tag: string, root: 'shadow' | 'closed'): string {
  return [
    "import { signal } from '@openelement/element';",
    'function Panel() {',
    '  const count = signal(0);',
    '  return (<section><slot name="title"></slot><input name="draft" value="server" /><button type="button" onClick={() => { count.value += 1; }}>Save{count.value}</button><output>{count.value}</output></section>);',
    '}',
    'export default Panel;',
    `export const openElement = { tag: ${JSON.stringify(tag)}, root: ${JSON.stringify(root)} };`,
    '',
  ].join('\n');
}

function probeSource(): string {
  return [
    "import { onConnect } from '@openelement/element';",
    'function Child() {',
    "  const childSnapshot = 'child';",
    '  return <i className="child">{childSnapshot}</i>;',
    '}',
    'function Probe() {',
    "  const rootSnapshot = 'root';",
    '  onConnect(() => {',
    '    const world = globalThis as unknown as { __oeProbeConnects?: number };',
    '    world.__oeProbeConnects = (world.__oeProbeConnects ?? 0) + 1;',
    '  });',
    '  return (<section><Child /><button type="button" ref={(element) => {',
    '    if (element) {',
    '      const root = element.getRootNode();',
    '      const world = globalThis as unknown as { __oeProbeRefs?: Array<{ connected: boolean; root: string }> };',
    '      (world.__oeProbeRefs ??= []).push({ connected: element.isConnected, root: root === element.ownerDocument ? "document" : "detached" });',
    '    }',
    '  }}>Probe {rootSnapshot}</button></section>);',
    '}',
    'export default Probe;',
    `export const openElement = { tag: ${JSON.stringify(PROBE_TAG)}, root: 'light' };`,
    '',
  ].join('\n');
}

function fragmentSource(): string {
  return [
    'function FragPanel() {',
    '  return (<><section><button type="button">Save</button><output>0</output></section></>);',
    '}',
    'export default FragPanel;',
    `export const openElement = { tag: ${JSON.stringify(FRAGMENT_TAG)}, root: 'shadow' };`,
    '',
  ].join('\n');
}

function hookedSource(): string {
  return [
    "import { onDispose, onError, onPropertyChange, provideContext, useContext } from '@openelement/element';",
    "import { HookToken } from './token.js';",
    'function HookedChild() {',
    '  const value = useContext(HookToken);',
    '  onPropertyChange(() => { const world = globalThis as unknown as { __oeHookChange?: number }; world.__oeHookChange = (world.__oeHookChange ?? 0) + 1; });',
    '  onError(() => { const world = globalThis as unknown as { __oeHookError?: number }; world.__oeHookError = (world.__oeHookError ?? 0) + 1; });',
    '  onDispose(() => { const world = globalThis as unknown as { __oeHookDispose?: number }; world.__oeHookDispose = (world.__oeHookDispose ?? 0) + 1; });',
    "  provideContext(HookToken, () => { const world = globalThis as unknown as { __oeHookProviderReads?: number }; world.__oeHookProviderReads = (world.__oeHookProviderReads ?? 0) + 1; return 'child-provided'; });",
    '  return <i className="hooked-child">{value.value}</i>;',
    '}',
    'function Hooked() {',
    "  provideContext(HookToken, () => 'root-provided');",
    "  const label = 'hooked';",
    '  return (<section><button type="button">First</button><HookedChild /><output>{label}</output></section>);',
    '}',
    'export default Hooked;',
    `export const openElement = { tag: ${JSON.stringify(REHEARSAL_TAG)}, root: 'light' };`,
    '',
  ].join('\n');
}

async function buildBundle(dir: string, name: string, prod: boolean): Promise<string> {
  await mkdir(dir, { recursive: true });
  const panel = compileGeneratedElementIfAdmitted(
    componentSource(PANEL_TAG, 'shadow'),
    `/proj/${PANEL_TAG}.tsx`,
    { site: { tag: PANEL_TAG, root: 'shadow' } },
  );
  const closed = compileGeneratedElementIfAdmitted(
    componentSource(CLOSED_TAG, 'closed'),
    `/proj/${CLOSED_TAG}.tsx`,
    { site: { tag: CLOSED_TAG, root: 'closed' } },
  );
  const probe = compileGeneratedElementIfAdmitted(probeSource(), `/proj/${PROBE_TAG}.tsx`, {
    site: { tag: PROBE_TAG, root: 'light' },
  });
  const fragment = compileGeneratedElementIfAdmitted(
    fragmentSource(),
    `/proj/${FRAGMENT_TAG}.tsx`,
    { site: { tag: FRAGMENT_TAG, root: 'shadow' } },
  );
  const hooked = compileGeneratedElementIfAdmitted(hookedSource(), `/proj/${REHEARSAL_TAG}.tsx`, {
    site: { tag: REHEARSAL_TAG, root: 'light' },
  });
  if (panel === null || closed === null || probe === null || fragment === null || hooked === null) {
    throw new Error('fixture compilation was not admitted');
  }
  if (!panel.code.includes('createGeneratedElementClass') || panel.code.includes('createDirect')) {
    throw new Error('fixture must compile through the full shell class factory');
  }
  await writeFile(join(dir, 'panel.js'), panel.code);
  await writeFile(join(dir, 'closed.js'), closed.code);
  await writeFile(join(dir, 'probe.js'), probe.code);
  await writeFile(join(dir, 'fragment.js'), fragment.code);
  await writeFile(
    join(dir, 'token.js'),
    "export const HookToken = Object.freeze({ key: Symbol('hook-token'), defaultValue: 'default' });\n",
  );
  await writeFile(join(dir, 'hooked.js'), hooked.code);
  const entry = join(dir, 'entry.ts');
  await writeFile(
    entry,
    [
      `export { default as PanelElement, ${panel.ssrHostExport} as panelSsrHost } from './panel.js';`,
      `export { default as ClosedElement, ${closed.ssrHostExport} as closedSsrHost } from './closed.js';`,
      `export { default as ProbeElement, Probe__ssr as probeSsr } from './probe.js';`,
      `export { default as FragmentElement, ${fragment.ssrHostExport} as fragmentSsrHost } from './fragment.js';`,
      `export { default as HookedElement, Hooked__ssr as hookedSsr } from './hooked.js';`,
      `export { states as probeStates } from ${JSON.stringify(join(elementSrc, 'internal/compiled/generated-element/shell-state.ts'))};`,
      `export { ledgers as probeLedgers } from ${JSON.stringify(join(elementSrc, 'internal/compiled/runtime/instance-ledger-core.ts'))};`,
      `export { setErrorTelemetryHook } from ${JSON.stringify(join(elementSrc, 'internal/core/errors.ts'))};`,
      `export { recoverGeneratedClaim } from ${JSON.stringify(join(elementSrc, 'internal/compiled/generated-element/claim-recovery.ts'))};`,
      `export { projectGeneratedRegion } from ${JSON.stringify(join(elementSrc, 'internal/compiled/generated-element/driver-ownership.ts'))};`,
      `export { createRecipe, claimRecipe } from ${JSON.stringify(join(elementSrc, 'internal/compiled/runtime/recipe.ts'))};`,
      `export { LifetimeScope } from ${JSON.stringify(join(elementSrc, 'internal/compiled/lifetime-scope.ts'))};`,
      `export { leafClaimMismatch } from ${JSON.stringify(join(elementSrc, 'internal/compiled/runtime/claim-invariants.ts'))};`,
      '',
    ].join('\n'),
  );
  const result = await build({
    configFile: false,
    root: dir,
    logLevel: 'silent',
    define: prod ? { OE_RUNTIME_MESSAGES: 'false' } : {},
    resolve: {
      alias: {
        '@openelement/element/internal/compiled/leaf-runtime': join(
          elementSrc,
          'internal/compiled/leaf-runtime.ts',
        ),
        '@openelement/element/internal/compiled/generated-element/shell': join(
          elementSrc,
          'internal/compiled/generated-element/shell.ts',
        ),
      },
    },
    build: {
      write: false,
      minify: false,
      lib: { entry, formats: ['iife'], name: name, fileName: () => 'mod.js' },
    },
  });
  const built = Array.isArray(result) ? result[0] : result;
  if (!built || !('output' in built)) throw new Error('fixture build produced no output');
  const chunk = built.output.find((item) => item.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('fixture build produced no chunk');
  return chunk.code;
}

let tempRoot = '';
let devCode = '';
let prodCode = '';

beforeAll(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), 'oe-claim-recovery-'));
  devCode = await buildBundle(join(tempRoot, 'dev'), '__oeRec', false);
  prodCode = await buildBundle(join(tempRoot, 'prod'), '__oeRec', true);
}, 180_000);

afterAll(async () => {
  if (tempRoot !== '') await rm(tempRoot, { recursive: true, force: true });
});

async function openPage(browser: Browser, code: string): Promise<Page> {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ content: code });
  return page;
}

describe.each(engines.map((engine) => ({ engineName: engine.name(), engine })))(
  'initial SSR claim recovery ($engineName)',
  ({ engine }) => {
    let browser: Browser;
    beforeAll(async () => {
      browser = await engine.launch();
    }, 60_000);
    afterAll(async () => {
      await browser?.close();
    });

    test('initial SSR external insertion recovers locally, keeps borrowed nodes and drafts, cleans partial listeners and emits claim telemetry', async () => {
      const page = await openPage(browser, devCode);
      try {
        const result = await page.evaluate(async (tag) => {
          const mod = (window as unknown as { __oeRec: RecModuleShape }).__oeRec;
          const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
          const events: Array<Record<string, unknown>> = [];
          const unhook = mod.setErrorTelemetryHook((event: Record<string, unknown>) => {
            events.push({
              code: event.code,
              phase: event.phase,
              recoverable: event.recoverable,
              hasMessage: typeof event.message === 'string' && event.message.length > 0,
              hasCause: 'cause' in event,
            });
          });
          const frame = document.createElement('div');
          frame.setHTMLUnsafe(mod.panelSsrHost(undefined));
          const host = frame.firstElementChild as HTMLElement;
          document.body.append(frame);
          const shadow = host.shadowRoot!;
          const input = shadow.querySelector('input')!;
          const button = shadow.querySelector('button')!;
          const section = shadow.querySelector('section')!;
          input.value = 'draft-hello';
          input.focus();
          input.setSelectionRange(1, 5);
          const span = document.createElement('span');
          span.setAttribute('data-foreign', '1');
          span.textContent = 'foreign';
          button.after(span);
          customElements.define(tag, mod.PanelElement);
          await tick();
          const clicksBefore = button.textContent;
          button.click();
          await tick();
          const firstClickText = button.textContent;
          button.click();
          await tick();
          const secondClickText = button.textContent;
          unhook();
          return {
            sameRoot: host.shadowRoot === shadow,
            sameInput: shadow.querySelector('input') === input,
            sameButton: shadow.querySelector('button') === button,
            sameSection: shadow.querySelector('section') === section,
            foreignLeft: shadow.querySelectorAll('[data-foreign]').length,
            inputCount: shadow.querySelectorAll('input').length,
            value: input.value,
            shadowActive: shadow.activeElement === input,
            selection: [input.selectionStart, input.selectionEnd],
            clicksBefore,
            firstClickText,
            secondClickText,
            outputText: shadow.querySelector('output')?.textContent,
            events,
          };
        }, PANEL_TAG);
        expect(result).toMatchObject({
          sameRoot: true,
          sameInput: true,
          sameButton: true,
          sameSection: true,
          foreignLeft: 0,
          inputCount: 1,
          value: 'draft-hello',
          shadowActive: true,
          selection: [1, 5],
          clicksBefore: 'Save0',
          firstClickText: 'Save1',
          secondClickText: 'Save2',
          outputText: '2',
        });
        expect(result.events).toHaveLength(1);
        expect(result.events[0]).toMatchObject({
          phase: 'claim',
          recoverable: true,
          hasMessage: true,
          hasCause: true,
        });
        expect(String(result.events[0]!.code)).toMatch(/^OE_[A-Z0-9_]+$/);
      } finally {
        await page.close();
      }
    });

    test('initial SSR tag replacement that local repair cannot fix remounts host while preserving drafts, focus and selection', async () => {
      const page = await openPage(browser, devCode);
      try {
        const result = await page.evaluate(async (tag) => {
          const mod = (window as unknown as { __oeRec: RecModuleShape }).__oeRec;
          const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
          const events: Array<Record<string, unknown>> = [];
          const unhook = mod.setErrorTelemetryHook((event: Record<string, unknown>) => {
            events.push({
              code: event.code,
              phase: event.phase,
              recoverable: event.recoverable,
            });
          });
          const frame = document.createElement('div');
          frame.setHTMLUnsafe(mod.panelSsrHost(undefined));
          const host = frame.firstElementChild as HTMLElement;
          document.body.append(frame);
          const shadow = host.shadowRoot!;
          const oldInput = shadow.querySelector('input')!;
          const oldOutput = shadow.querySelector('output')!;
          oldInput.value = 'remount-draft';
          oldInput.focus();
          oldInput.setSelectionRange(2, 7);
          const broken = document.createElement('div');
          broken.id = 'broken';
          broken.textContent = 'broken';
          oldOutput.replaceWith(broken);
          customElements.define(tag, mod.PanelElement);
          await tick();
          const nextInput = shadow.querySelector('input')!;
          const button = shadow.querySelector('button')!;
          button.click();
          await tick();
          unhook();
          return {
            freshInput: nextInput !== oldInput,
            brokenLeft: shadow.querySelectorAll('#broken').length,
            inputCount: shadow.querySelectorAll('input').length,
            buttonCount: shadow.querySelectorAll('button').length,
            outputCount: shadow.querySelectorAll('output').length,
            value: nextInput.value,
            shadowActive: shadow.activeElement === nextInput,
            selection: [nextInput.selectionStart, nextInput.selectionEnd],
            buttonText: button.textContent,
            outputText: shadow.querySelector('output')?.textContent,
            events,
          };
        }, PANEL_TAG);
        expect(result).toMatchObject({
          freshInput: true,
          brokenLeft: 0,
          inputCount: 1,
          buttonCount: 1,
          outputCount: 1,
          value: 'remount-draft',
          shadowActive: true,
          selection: [2, 7],
          buttonText: 'Save1',
          outputText: '1',
        });
        expect(result.events).toHaveLength(1);
        expect(result.events[0]).toMatchObject({ phase: 'claim', recoverable: true });
        expect(String(result.events[0]!.code)).toMatch(/^OE_[A-Z0-9_]+$/);
      } finally {
        await page.close();
      }
    });

    test('reconnect claim failure fails closed without clearing borrowed DOM or remounting and keeps ledger reusable', async () => {
      const page = await openPage(browser, devCode);
      try {
        const result = await page.evaluate(async (tag) => {
          const mod = (window as unknown as { __oeRec: RecModuleShape }).__oeRec;
          const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
          const errors: Array<Record<string, unknown>> = [];
          const events: Array<Record<string, unknown>> = [];
          const onError = (event: ErrorEvent) => {
            event.preventDefault();
            const value = event.error as { code?: string; recoverable?: boolean } | null;
            errors.push({ code: value?.code, recoverable: value?.recoverable });
          };
          const unhook = mod.setErrorTelemetryHook((event: Record<string, unknown>) => {
            events.push({ phase: event.phase, recoverable: event.recoverable });
          });
          window.addEventListener('error', onError);
          customElements.define(tag, mod.PanelElement);
          const frame = document.createElement('div');
          frame.setHTMLUnsafe(mod.panelSsrHost(undefined));
          const host = frame.firstElementChild as HTMLElement;
          document.body.append(frame);
          await tick();
          const shadow = host.shadowRoot!;
          const input = shadow.querySelector('input')!;
          const button = shadow.querySelector('button')!;
          button.click();
          await tick();
          const textBeforeReconnect = button.textContent;
          host.remove();
          const span = document.createElement('span');
          span.setAttribute('data-foreign', '1');
          button.after(span);
          document.body.append(host);
          await tick();
          const afterFailedReconnect = {
            sameInput: shadow.querySelector('input') === input,
            sameButton: shadow.querySelector('button') === button,
            foreignLeft: shadow.querySelectorAll('[data-foreign]').length,
            buttonText: button.textContent,
            inputCount: shadow.querySelectorAll('input').length,
            instanceKept: (host as unknown as { dispose?: unknown }).dispose !== undefined,
          };
          span.remove();
          (host as unknown as { connectedCallback(): void }).connectedCallback();
          await tick();
          const afterRetry = {
            foreignLeft: shadow.querySelectorAll('[data-foreign]').length,
            sameButton: shadow.querySelector('button') === button,
          };
          button.click();
          await tick();
          window.removeEventListener('error', onError);
          unhook();
          return {
            textBeforeReconnect,
            afterFailedReconnect,
            afterRetry,
            afterClick: button.textContent,
            errors,
            events,
          };
        }, PANEL_TAG);
        expect(result.textBeforeReconnect).toBe('Save1');
        expect(result.afterFailedReconnect).toEqual({
          sameInput: true,
          sameButton: true,
          foreignLeft: 1,
          buttonText: 'Save1',
          inputCount: 1,
          instanceKept: true,
        });
        expect(result.afterRetry).toEqual({ foreignLeft: 0, sameButton: true });
        expect(result.afterClick).toBe('Save2');
        expect(result.errors).toHaveLength(1);
        expect(result.errors[0]).toEqual({
          code: 'OEIR_LEAF_CLAIM_MISMATCH',
          recoverable: false,
        });
        expect(result.events).toEqual([]);
      } finally {
        await page.close();
      }
    });

    test('root-leading and trailing extra nodes fail closed without clearing borrowed DOM, remounting or emitting recovery telemetry', async () => {
      const page = await openPage(browser, devCode);
      try {
        const result = await page.evaluate(async (tag) => {
          const mod = (window as unknown as { __oeRec: RecModuleShape }).__oeRec;
          const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
          const errors: Array<{ code?: string; recoverable?: boolean }> = [];
          const events: Array<Record<string, unknown>> = [];
          const onError = (event: ErrorEvent) => {
            event.preventDefault();
            const value = event.error as { code?: string; recoverable?: boolean } | null;
            errors.push({ code: value?.code, recoverable: value?.recoverable });
          };
          const unhook = mod.setErrorTelemetryHook((event: Record<string, unknown>) => {
            events.push({ phase: event.phase, recoverable: event.recoverable });
          });
          window.addEventListener('error', onError);

          const makeHost = (placement: 'leading' | 'trailing') => {
            const frame = document.createElement('div');
            frame.setHTMLUnsafe(mod.panelSsrHost(undefined));
            const host = frame.firstElementChild as HTMLElement;
            const shadow = host.shadowRoot!;
            const input = shadow.querySelector('input')!;
            const button = shadow.querySelector('button')!;
            const foreign = document.createElement('span');
            foreign.setAttribute('data-foreign', placement);
            if (placement === 'leading') shadow.prepend(foreign);
            else shadow.append(foreign);
            return { frame, host, shadow, input, button, foreign };
          };
          const leading = makeHost('leading');
          const trailing = makeHost('trailing');
          document.body.append(leading.frame, trailing.frame);
          customElements.define(tag, mod.PanelElement);
          await tick();
          const snapshot = (entry: ReturnType<typeof makeHost>) => ({
            sameRoot: entry.host.shadowRoot === entry.shadow,
            sameInput: entry.shadow.querySelector('input') === entry.input,
            sameButton: entry.shadow.querySelector('button') === entry.button,
            foreignNodeKept: entry.shadow.contains(entry.foreign),
            foreignLeft: entry.shadow.querySelectorAll('[data-foreign]').length,
            outputCount: entry.shadow.querySelectorAll('output').length,
          });
          window.removeEventListener('error', onError);
          unhook();
          return {
            leading: snapshot(leading),
            trailing: snapshot(trailing),
            errors,
            events,
          };
        }, PANEL_TAG);
        const expected = {
          sameRoot: true,
          sameInput: true,
          sameButton: true,
          foreignNodeKept: true,
          foreignLeft: 1,
          outputCount: 1,
        };
        expect(result.leading).toEqual(expected);
        expect(result.trailing).toEqual(expected);
        expect(result.errors).toHaveLength(2);
        for (const error of result.errors) {
          expect(error).toEqual({ code: 'OEIR_LEAF_CLAIM_MISMATCH', recoverable: false });
        }
        expect(result.events).toEqual([]);
      } finally {
        await page.close();
      }
    });

    test('root-leading same-tag extra nodes fail closed at the root region while mid-position missing nodes still recover', async () => {
      for (const scenario of [
        'leading-same-tag',
        'leading-empty-attr',
        'leading-empty-no-attr',
        'missing-mid-node',
      ] as const) {
        const page = await openPage(browser, devCode);
        try {
          const result = await page.evaluate(
            async ({ tag, scenario }) => {
              const mod = (window as unknown as { __oeRec: RecModuleShape }).__oeRec;
              const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
              const errors: Array<{ code?: string; message?: string }> = [];
              const events: Array<Record<string, unknown>> = [];
              const onError = (event: ErrorEvent) => {
                event.preventDefault();
                const value = event.error as { code?: string; message?: string } | null;
                errors.push({ code: value?.code, message: value?.message?.slice(0, 240) });
              };
              window.addEventListener('error', onError);
              const unhook = mod.setErrorTelemetryHook((event: Record<string, unknown>) => {
                events.push({
                  code: event.code,
                  phase: event.phase,
                  recoverable: event.recoverable,
                });
              });
              const frame = document.createElement('div');
              frame.setHTMLUnsafe(mod.panelSsrHost(undefined));
              const host = frame.firstElementChild as HTMLElement;
              const shadow = host.shadowRoot!;
              const oldSection = shadow.querySelector('section')!;
              const oldInput = shadow.querySelector('input')!;
              const oldButton = shadow.querySelector('button')!;
              if (scenario === 'leading-same-tag') {
                const extra = document.createElement('section');
                extra.innerHTML = '<span data-extra="a">foreign</span>';
                shadow.prepend(extra);
              } else if (scenario === 'leading-empty-attr') {
                const extra = document.createElement('section');
                extra.setAttribute('data-extra', 'b');
                shadow.prepend(extra);
              } else if (scenario === 'leading-empty-no-attr') {
                shadow.prepend(document.createElement('section'));
              } else {
                oldButton.remove();
              }
              document.body.append(frame);
              customElements.define(tag, mod.PanelElement);
              await tick();
              window.removeEventListener('error', onError);
              unhook();
              return {
                sectionKept: shadow.contains(oldSection),
                sameInput: shadow.querySelector('input') === oldInput,
                sameButton: shadow.querySelector('button') === oldButton,
                inputCount: shadow.querySelectorAll('input').length,
                buttonCount: shadow.querySelectorAll('button').length,
                outputCount: shadow.querySelectorAll('output').length,
                sectionCount: shadow.querySelectorAll('section').length,
                extraCount: shadow.querySelectorAll('[data-extra]').length,
                foreignSpanCount: shadow.querySelectorAll('span[data-extra="a"]').length,
                errors,
                events,
              };
            },
            { tag: PANEL_TAG, scenario },
          );
          if (scenario === 'missing-mid-node') {
            expect(result.errors, scenario).toEqual([]);
            expect(result.events, scenario).toHaveLength(1);
            expect(result.events[0], scenario).toMatchObject({
              code: expect.stringMatching(/^OE_[A-Z0-9_]+$/),
              phase: 'claim',
              recoverable: true,
            });
            expect(result).toMatchObject({
              inputCount: 1,
              buttonCount: 1,
              outputCount: 1,
              sectionCount: 1,
              extraCount: 0,
            });
            continue;
          }
          // Fail closed: no recovery, no remount, borrowed DOM untouched.
          expect(result.errors, scenario).toHaveLength(1);
          expect(result.errors[0], scenario).toMatchObject({
            code: 'OEIR_LEAF_CLAIM_MISMATCH',
          });
          if (scenario === 'leading-same-tag' || scenario === 'leading-empty-no-attr') {
            expect(result.errors[0]!.message, scenario).toContain('extra node at /');
          }
          expect(result.events, scenario).toEqual([]);
          expect(result).toMatchObject({
            sectionKept: true,
            sameInput: true,
            sameButton: true,
            inputCount: 1,
            buttonCount: 1,
            outputCount: 1,
            sectionCount: 2,
          });
          expect(result.extraCount, scenario).toBe(scenario === 'leading-empty-no-attr' ? 0 : 1);
          if (scenario === 'leading-same-tag') {
            expect(result.foreignSpanCount).toBe(1);
          }
        } finally {
          await page.close();
        }
      }
    });

    test('local recovery rehearsal is pure validation: plain staging div, no duplicate CE construction, connect replay, ref callback or live ledger pass commit', async () => {
      const page = await openPage(browser, devCode);
      try {
        const result = await page.evaluate(async (tag) => {
          const mod = (window as unknown as { __oeRec: RecModuleShape }).__oeRec;
          const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
          const world = globalThis as unknown as {
            __oeProbeConnects?: number;
            __oeProbeRefs?: Array<{ connected: boolean; root: string }>;
          };
          world.__oeProbeConnects = 0;
          world.__oeProbeRefs = [];
          let constructed = 0;
          class CountingProbe extends mod.ProbeElement {
            constructor() {
              super();
              constructed += 1;
            }
          }
          const frame = document.createElement('div');
          frame.setHTMLUnsafe(`<${tag} data-oe-light>${mod.probeSsr()}</${tag}>`);
          const host = frame.firstElementChild as HTMLElement;
          document.body.append(frame);
          const section = host.querySelector('section')!;
          const foreign = document.createElement('span');
          foreign.setAttribute('data-foreign', '1');
          section.insertBefore(foreign, section.querySelector('button'));
          customElements.define(tag, CountingProbe);
          await tick();
          const state = mod.probeStates.get(host) as { instance: ScopeLike | null } | undefined;
          const ledger =
            state?.instance === null || state?.instance === undefined
              ? undefined
              : mod.probeLedgers.get(state.instance);
          const button = host.querySelector('button')!;
          return {
            constructed,
            foreignLeft: host.querySelectorAll('[data-foreign]').length,
            buttonText: button.textContent,
            connects: world.__oeProbeConnects,
            refs: world.__oeProbeRefs,
            pass: ledger?.pass,
            marks: ledger?.marks ?? null,
            entries: ledger?.entries.size,
          };
        }, PROBE_TAG);
        expect(result).toEqual({
          constructed: 1,
          foreignLeft: 0,
          buttonText: 'Probe root',
          connects: 2,
          refs: [{ connected: true, root: 'document' }],
          pass: 2,
          marks: null,
          entries: 1,
        });
      } finally {
        await page.close();
      }
    });

    test('local recovery rehearsal does not leak live lifecycle channels or run retained child onDispose early', async () => {
      const page = await openPage(browser, devCode);
      try {
        const result = await page.evaluate(async (tag) => {
          const mod = (window as unknown as { __oeRec: RecModuleShape }).__oeRec;
          const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
          const world = globalThis as unknown as {
            __oeHookChange?: number;
            __oeHookError?: number;
            __oeHookDispose?: number;
            __oeHookProviderReads?: number;
          };
          const frame = document.createElement('div');
          frame.setHTMLUnsafe(`<${tag} data-oe-light>${mod.hookedSsr()}</${tag}>`);
          // The SSR producer runs a render-scope provider registration; reset
          // the counters after it so only client-side setup is observed.
          world.__oeHookChange = 0;
          world.__oeHookError = 0;
          world.__oeHookDispose = 0;
          world.__oeHookProviderReads = 0;
          const host = frame.firstElementChild as HTMLElement;
          const section = host.querySelector('section')!;
          const foreign = document.createElement('span');
          foreign.setAttribute('data-foreign', '1');
          // The mismatch sits at the FIRST child, before the retained child
          // reference: the failed live claim never retains it, while the local
          // recovery rehearsal candidate does.
          section.insertBefore(foreign, section.querySelector('button'));
          document.body.append(frame);
          customElements.define(tag, mod.HookedElement);
          await tick();
          const state = mod.probeStates.get(host);
          const beforeDispose = {
            foreignLeft: host.querySelectorAll('[data-foreign]').length,
            buttonText: host.querySelector('button')?.textContent ?? null,
            childText: host.querySelector('i')?.textContent ?? null,
            propertyChangeCallbacks: state?.propertyChangeCallbacks.length ?? -1,
            errorHandlers: state?.errorHandlers.length ?? -1,
            providerReads: world.__oeHookProviderReads ?? 0,
            disposeRuns: world.__oeHookDispose ?? 0,
            hookChangeRuns: world.__oeHookChange ?? 0,
            hookErrorRuns: world.__oeHookError ?? 0,
          };
          (host as unknown as { dispose(): void }).dispose();
          return {
            beforeDispose,
            afterDispose: {
              disposeRuns: world.__oeHookDispose ?? 0,
            },
          };
        }, REHEARSAL_TAG);
        expect(result.beforeDispose).toEqual({
          foreignLeft: 0,
          buttonText: 'First',
          childText: 'child-provided',
          propertyChangeCallbacks: 1,
          errorHandlers: 1,
          providerReads: 1,
          disposeRuns: 0,
          hookChangeRuns: 0,
          hookErrorRuns: 0,
        });
        expect(result.afterDispose).toEqual({ disposeRuns: 1 });
      } finally {
        await page.close();
      }
    });

    test('fragment-root top-level element mismatch and root-leading extra nodes fail closed at the root position', async () => {
      for (const scenario of ['root-tag-mismatch', 'leading-same-tag'] as const) {
        const page = await openPage(browser, devCode);
        try {
          const result = await page.evaluate(
            async ({ tag, scenario }) => {
              const mod = (window as unknown as { __oeRec: RecModuleShape }).__oeRec;
              const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
              const errors: Array<{ code?: string; message?: string }> = [];
              const events: Array<Record<string, unknown>> = [];
              const onError = (event: ErrorEvent) => {
                event.preventDefault();
                const value = event.error as { code?: string; message?: string } | null;
                errors.push({ code: value?.code, message: value?.message?.slice(0, 240) });
              };
              window.addEventListener('error', onError);
              const unhook = mod.setErrorTelemetryHook((event: Record<string, unknown>) => {
                events.push({
                  code: event.code,
                  phase: event.phase,
                  recoverable: event.recoverable,
                });
              });
              const frame = document.createElement('div');
              frame.setHTMLUnsafe(mod.fragmentSsrHost(undefined));
              const host = frame.firstElementChild as HTMLElement;
              const shadow = host.shadowRoot!;
              const oldSection = shadow.querySelector('section')!;
              let insertedExtra: Element | null = null;
              if (scenario === 'root-tag-mismatch') {
                const article = document.createElement('article');
                article.textContent = 'foreign root';
                oldSection.replaceWith(article);
              } else {
                const extra = document.createElement('section');
                shadow.prepend(extra);
                insertedExtra = extra;
              }
              document.body.append(frame);
              customElements.define(tag, mod.FragmentElement);
              await tick();
              window.removeEventListener('error', onError);
              unhook();
              return {
                sameSection: shadow.contains(oldSection),
                articleCount: shadow.querySelectorAll('article').length,
                sectionCount: shadow.querySelectorAll('section').length,
                extraKept: insertedExtra !== null && shadow.contains(insertedExtra),
                outputCount: shadow.querySelectorAll('output').length,
                errors,
                events,
              };
            },
            { tag: FRAGMENT_TAG, scenario },
          );
          expect(result.errors, scenario).toHaveLength(1);
          expect(result.errors[0], scenario).toMatchObject({
            code: 'OEIR_LEAF_CLAIM_MISMATCH',
          });
          if (scenario === 'root-tag-mismatch') {
            expect(result.errors[0]!.message, scenario).toContain(
              "expected element 'section' at /0",
            );
            expect(result.errors[0]!.message, scenario).not.toContain('/0/0');
            expect(result).toMatchObject({
              sameSection: false,
              articleCount: 1,
              sectionCount: 0,
              outputCount: 0,
              events: [],
            });
          } else {
            expect(result.errors[0]!.message, scenario).toContain('extra node at /');
            expect(result).toMatchObject({
              sameSection: true,
              sectionCount: 2,
              extraKept: true,
              outputCount: 1,
              events: [],
            });
          }
        } finally {
          await page.close();
        }
      }
    });

    test('closed ShadowRoot recovers via the captured ElementInternals root while host.shadowRoot stays null', async () => {
      const page = await openPage(browser, devCode);
      try {
        const result = await page.evaluate(async (tag) => {
          const mod = (window as unknown as { __oeRec: RecModuleShape }).__oeRec;
          const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
          const events: Array<Record<string, unknown>> = [];
          const unhook = mod.setErrorTelemetryHook((event: Record<string, unknown>) => {
            events.push({ code: event.code, phase: event.phase, recoverable: event.recoverable });
          });
          const desc = Object.getOwnPropertyDescriptor(ElementInternals.prototype, 'shadowRoot')!;
          let closedRoot: ShadowRoot | null = null;
          let borrowedInput: HTMLInputElement | null = null;
          let borrowedButton: HTMLButtonElement | null = null;
          Object.defineProperty(ElementInternals.prototype, 'shadowRoot', {
            configurable: true,
            get(this: ElementInternals) {
              const root = desc.get!.call(this) as ShadowRoot | null;
              if (root !== null && closedRoot === null) {
                closedRoot = root;
                borrowedInput = root.querySelector('input')!;
                borrowedButton = root.querySelector('button')!;
                borrowedInput.value = 'closed-draft';
                borrowedInput.focus();
                borrowedInput.setSelectionRange(1, 4);
                const span = document.createElement('span');
                span.setAttribute('data-foreign', '1');
                borrowedButton!.after(span);
              }
              return root;
            },
          });
          const frame = document.createElement('div');
          frame.setHTMLUnsafe(mod.closedSsrHost(undefined));
          const host = frame.firstElementChild as HTMLElement;
          document.body.append(frame);
          customElements.define(tag, mod.ClosedElement);
          await tick();
          Object.defineProperty(ElementInternals.prototype, 'shadowRoot', desc);
          const rootRef = closedRoot as unknown as ShadowRoot;
          const input = borrowedInput as unknown as HTMLInputElement;
          const button = borrowedButton as unknown as HTMLButtonElement;
          button.click();
          await tick();
          unhook();
          return {
            hostShadowNull: host.shadowRoot === null,
            sameInput: rootRef.querySelector('input') === input,
            sameButton: rootRef.querySelector('button') === button,
            foreignLeft: rootRef.querySelectorAll('[data-foreign]').length,
            value: input.value,
            active: rootRef.activeElement === input,
            selection: [input.selectionStart, input.selectionEnd],
            buttonText: button.textContent,
            events,
          };
        }, CLOSED_TAG);
        expect(result).toMatchObject({
          hostShadowNull: true,
          sameInput: true,
          sameButton: true,
          foreignLeft: 0,
          value: 'closed-draft',
          active: true,
          selection: [1, 4],
          buttonText: 'Save1',
        });
        expect(result.events).toHaveLength(1);
        expect(result.events[0]).toMatchObject({ phase: 'claim', recoverable: true });
      } finally {
        await page.close();
      }
    });

    test('nested claim region failure fails closed even for an initial connected host and releases partial listeners', async () => {
      const page = await openPage(browser, devCode);
      try {
        const result = await page.evaluate(() => {
          const mod = (window as unknown as { __oeRec: RecModuleShape }).__oeRec;
          const host = document.createElement('div');
          host.innerHTML =
            '<section><div class="inner"><button type="button">inner</button></div><p>end</p></section>';
          document.body.append(host);
          const borrowedSection = host.firstElementChild as HTMLElement;
          const innerDiv = borrowedSection.querySelector('.inner') as HTMLElement;
          const innerButton = innerDiv.querySelector('button') as HTMLButtonElement;
          const events: Array<Record<string, unknown>> = [];
          const unhook = mod.setErrorTelemetryHook((event: Record<string, unknown>) => {
            events.push({ phase: event.phase, recoverable: event.recoverable });
          });
          let cleanups = 0;
          let outerMounts = 0;
          let clicks = 0;
          const owner = new mod.LifetimeScope();
          const innerRecipe = mod.createRecipe({
            definitionOwner: owner,
            claim(scope: ScopeLike, _props: unknown, parent: HTMLElement) {
              const button = parent.querySelector('button') as HTMLButtonElement;
              const onClick = () => {
                clicks += 1;
              };
              button.addEventListener('click', onClick);
              scope.add(() => {
                button.removeEventListener('click', onClick);
                cleanups += 1;
              });
              throw mod.leafClaimMismatch("expected element 'button' at /0/0/1");
            },
            mount() {
              outerMounts += 1;
              return [];
            },
          });
          const outerRecipe = mod.createRecipe({
            definitionOwner: owner,
            claim(scope: ScopeLike) {
              mod.claimRecipe(scope, innerRecipe, innerDiv);
              return [borrowedSection];
            },
            mount() {
              outerMounts += 1;
              return [];
            },
          });
          let code: string | null = null;
          try {
            mod.projectGeneratedRegion({ regionState: 'present' }, owner, outerRecipe, host, {
              allowRecovery: true,
              instance: null,
            });
          } catch (error) {
            code = (error as { code?: string }).code ?? null;
          }
          innerButton.click();
          const result = {
            code,
            outerMounts,
            cleanups,
            clicks,
            sameSection: host.firstElementChild === borrowedSection,
            childCount: host.children.length,
            events,
          };
          owner.dispose(true);
          host.remove();
          unhook();
          return result;
        });
        expect(result).toEqual({
          code: 'OEIR_LEAF_CLAIM_MISMATCH',
          outerMounts: 0,
          cleanups: 1,
          clicks: 0,
          sameSection: true,
          childCount: 1,
          events: [],
        });
      } finally {
        await page.close();
      }
    });

    test('when recovery remount also fails, clean snapshot clones restore without duplicate DOM and report recoverable false', async () => {
      const page = await openPage(browser, devCode);
      try {
        const result = await page.evaluate(() => {
          const mod = (window as unknown as { __oeRec: RecModuleShape }).__oeRec;
          const root = document.createElement('div');
          root.innerHTML = '<input name="draft" value="server"><button>B</button>';
          document.body.append(root);
          const originalInput = root.querySelector('input') as HTMLInputElement;
          originalInput.value = 'draft-x';
          const events: Array<Record<string, unknown>> = [];
          const unhook = mod.setErrorTelemetryHook((event: Record<string, unknown>) => {
            events.push({
              code: event.code,
              phase: event.phase,
              recoverable: event.recoverable,
              hasMessage: typeof event.message === 'string' && event.message.length > 0,
            });
          });
          const cause = mod.leafClaimMismatch("expected element 'button' at /0/1");
          const owner = new mod.LifetimeScope();
          let thrownCode: string | null = null;
          try {
            mod.recoverGeneratedClaim(root, cause, {
              owner,
              instance: null,
              ledger: undefined,
              expectedTag: 'button',
              claim() {
                throw cause;
              },
              mount(_owner, target) {
                const stray = document.createElement('input');
                stray.name = 'stray';
                target.append(stray);
                throw mod.leafClaimMismatch('forced mount failure');
              },
            });
          } catch (error) {
            thrownCode = (error as { code?: string }).code ?? null;
          }
          const liveInput = root.querySelector('input') as HTMLInputElement;
          const snapshot = {
            thrownCode,
            sameThrew: thrownCode === cause.code,
            childCount: root.children.length,
            inputCount: root.querySelectorAll('input').length,
            strayCount: root.querySelectorAll('input[name="stray"]').length,
            buttonCount: root.querySelectorAll('button').length,
            freshCloneNodes: liveInput !== originalInput,
            value: liveInput.value,
            events,
          };
          owner.dispose(true);
          root.remove();
          unhook();
          return snapshot;
        });
        expect(result).toEqual({
          thrownCode: 'OEIR_LEAF_CLAIM_MISMATCH',
          sameThrew: true,
          childCount: 2,
          inputCount: 1,
          strayCount: 0,
          buttonCount: 1,
          freshCloneNodes: true,
          value: 'draft-x',
          events: [
            {
              code: expect.stringMatching(/^OE_[A-Z0-9_]+$/),
              phase: 'claim',
              recoverable: false,
              hasMessage: true,
            },
          ],
        });
      } finally {
        await page.close();
      }
    });

    test('dev build runs full static-attribute diagnostics while root tag identity stays fail-closed', async () => {
      const page = await openPage(browser, devCode);
      try {
        const result = await page.evaluate(async (tag) => {
          const mod = (window as unknown as { __oeRec: RecModuleShape }).__oeRec;
          const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
          const errors: Array<string | undefined> = [];
          const onError = (event: ErrorEvent) => {
            event.preventDefault();
            errors.push((event.error as { code?: string } | null)?.code);
          };
          window.addEventListener('error', onError);
          const frame = document.createElement('div');
          frame.setHTMLUnsafe(mod.panelSsrHost(undefined));
          const host = frame.firstElementChild as HTMLElement;
          document.body.append(frame);
          host.shadowRoot!.querySelector('input')!.setAttribute('title', 'tampered');
          customElements.define(tag, mod.PanelElement);
          await tick();
          window.removeEventListener('error', onError);
          return { errors };
        }, PANEL_TAG);
        expect(result.errors).toEqual(['OEIR_LEAF_CLAIM_MISMATCH']);
      } finally {
        await page.close();
      }
    });

    test('inline marked DSD style delivery survives local subtree repair', async () => {
      const page = await openPage(browser, devCode);
      try {
        const result = await page.evaluate(async (tag) => {
          const mod = (window as unknown as { __oeRec: RecModuleShape }).__oeRec;
          const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
          const events: Array<Record<string, unknown>> = [];
          const unhook = mod.setErrorTelemetryHook((event: Record<string, unknown>) => {
            events.push({
              code: event.code,
              phase: event.phase,
              recoverable: event.recoverable,
              message: event.message,
            });
          });
          const inlineStyle = '<style data-oe-static-styles>section{color:rgb(1,2,3)}</style>';
          const frame = document.createElement('div');
          frame.setHTMLUnsafe(
            mod
              .panelSsrHost(undefined)
              .replace(/(<template shadowrootmode="open">)/, `$1${inlineStyle}`),
          );
          const host = frame.firstElementChild as HTMLElement;
          document.body.append(frame);
          const shadow = host.shadowRoot!;
          const input = shadow.querySelector('input')!;
          input.value = 'draft-kept';
          input.focus();
          input.setSelectionRange(1, 4);
          const styleBefore = shadow.querySelectorAll('style[data-oe-static-styles]').length;
          // An extra foreign node forces the local subtree-repair path.
          shadow.querySelector('button')!.after(document.createElement('span'));
          customElements.define(tag, mod.PanelElement);
          await tick();
          const button = shadow.querySelector('button')!;
          button.click();
          await tick();
          unhook();
          return {
            styleBefore,
            styleAfter: shadow.querySelectorAll('style[data-oe-static-styles]').length,
            outputText: shadow.querySelector('output')?.textContent,
            buttonText: button.textContent,
            inputValue: shadow.querySelector('input')?.value,
            events,
          };
        }, PANEL_TAG);
        expect(result).toMatchObject({
          styleBefore: 1,
          styleAfter: 1,
          outputText: '1',
          buttonText: 'Save1',
          inputValue: 'draft-kept',
        });
        expect(result.events).toHaveLength(1);
        expect(result.events[0]).toMatchObject({ phase: 'claim', recoverable: true });
        expect(String(result.events[0]!.message)).toContain('local subtree repair');
      } finally {
        await page.close();
      }
    });

    test('inline marked DSD style delivery survives host remount recovery without duplication', async () => {
      const page = await openPage(browser, devCode);
      try {
        const result = await page.evaluate(async (tag) => {
          const mod = (window as unknown as { __oeRec: RecModuleShape }).__oeRec;
          const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
          const events: Array<Record<string, unknown>> = [];
          const unhook = mod.setErrorTelemetryHook((event: Record<string, unknown>) => {
            events.push({
              code: event.code,
              phase: event.phase,
              recoverable: event.recoverable,
              message: event.message,
            });
          });
          const inlineStyle = '<style data-oe-static-styles>section{color:rgb(1,2,3)}</style>';
          const frame = document.createElement('div');
          frame.setHTMLUnsafe(
            mod
              .panelSsrHost(undefined)
              .replace(/(<template shadowrootmode="open">)/, `$1${inlineStyle}`),
          );
          const host = frame.firstElementChild as HTMLElement;
          document.body.append(frame);
          const shadow = host.shadowRoot!;
          const oldInput = shadow.querySelector('input')!;
          oldInput.value = 'draft-kept';
          oldInput.focus();
          oldInput.setSelectionRange(1, 4);
          const styleBefore = shadow.querySelectorAll('style[data-oe-static-styles]').length;
          // Removing the expected <output> makes local repair impossible and
          // forces the host-remount path.
          shadow.querySelector('output')!.replaceWith(document.createElement('div'));
          customElements.define(tag, mod.PanelElement);
          await tick();
          const button = shadow.querySelector('button')!;
          button.click();
          await tick();
          unhook();
          return {
            styleBefore,
            styleAfter: shadow.querySelectorAll('style[data-oe-static-styles]').length,
            outputText: shadow.querySelector('output')?.textContent,
            buttonText: button.textContent,
            inputValue: shadow.querySelector('input')?.value,
            events,
          };
        }, PANEL_TAG);
        expect(result).toMatchObject({
          styleBefore: 1,
          styleAfter: 1,
          outputText: '1',
          buttonText: 'Save1',
          inputValue: 'draft-kept',
        });
        expect(result.events).toHaveLength(1);
        expect(result.events[0]).toMatchObject({ phase: 'claim', recoverable: true });
        expect(String(result.events[0]!.message)).toContain('host remount');
      } finally {
        await page.close();
      }
    });
  },
);

describe('production minimal claim checks (OE_RUNTIME_MESSAGES=false)', () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await chromium.launch();
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
  });

  test('skips full static-attribute seed diagnostics but keeps tag identity checks on initial and reconnect claim', async () => {
    const page = await openPage(browser, prodCode);
    try {
      const result = await page.evaluate(async (tag) => {
        const mod = (window as unknown as { __oeRec: RecModuleShape }).__oeRec;
        const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
        const errors: Array<{ code?: string; message?: string }> = [];
        const onError = (event: ErrorEvent) => {
          event.preventDefault();
          const value = event.error as { code?: string; message?: string } | null;
          errors.push({ code: value?.code, message: value?.message });
        };
        window.addEventListener('error', onError);

        const frameA = document.createElement('div');
        frameA.setHTMLUnsafe(mod.panelSsrHost(undefined));
        const hostA = frameA.firstElementChild as HTMLElement;
        document.body.append(frameA);
        hostA.shadowRoot!.querySelector('input')!.setAttribute('title', 'tampered');
        customElements.define(tag, mod.PanelElement);
        await tick();
        const attributeTamperClaimed = hostA.shadowRoot!.querySelectorAll('output').length === 1;

        const frameB = document.createElement('div');
        frameB.setHTMLUnsafe(mod.panelSsrHost(undefined));
        const hostB = frameB.firstElementChild as HTMLElement;
        const sectionB = hostB.shadowRoot!.querySelector('section')!;
        sectionB.replaceWith(document.createElement('article'));
        document.body.append(frameB);
        await tick();

        hostA.remove();
        const span = document.createElement('span');
        hostA.shadowRoot!.querySelector('button')!.after(span);
        document.body.append(hostA);
        await tick();
        window.removeEventListener('error', onError);
        return {
          attributeTamperClaimed,
          hostBStillForeignRoot: hostB.shadowRoot!.querySelector('article') !== null,
          hostBOutputs: hostB.shadowRoot!.querySelectorAll('output').length,
          hostASpanLeft: hostA.shadowRoot!.querySelectorAll('span').length,
          errors,
        };
      }, PANEL_TAG);
      expect(result.attributeTamperClaimed).toBe(true);
      expect(result.hostBStillForeignRoot).toBe(true);
      expect(result.hostBOutputs).toBe(0);
      expect(result.hostASpanLeft).toBe(1);
      expect(result.errors).toHaveLength(2);
      for (const entry of result.errors) {
        expect(entry.code).toBe('OEIR_LEAF_CLAIM_MISMATCH');
        expect(entry.message).toContain('expected element');
      }
    } finally {
      await page.close();
    }
  });
});
