/**
 * List entry and guarded setup locals follow authored lexical initialization
 * and TDZ behavior across initial render and updates.
 */

import { visibleText } from './testlib/ssr-text.ts';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { chromium, type Browser } from 'playwright';
import type { runtimeProbe } from '../../../element/src/internal/compiled/runtime/observability.ts';
import {
  CompiledElementError,
  type ElementCompilerDiagnostic,
} from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import {
  compileGeneratedElementIfAdmitted,
  type CompiledGeneratedElement,
} from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { bundleSsrIsland } from './testlib/generated-claim-bundle.ts';
import { ELEMENT_CLASSIFIER, REPO_ROOT } from './testlib/element-classifier.ts';

const FILE = '/proj/src/islands/rows.tsx';

interface Row {
  readonly id: string;
  readonly label: string;
}

const A: Row = { id: 'a', label: 'A' };
const B: Row = { id: 'b', label: 'B' };

/** One authored island: the sidecar plus a component whose body is `body`. */
function island(
  tag: string,
  body: string,
  entries = 'items: { attribute: false, default: [] }',
): string {
  return (
    "import { defineIslandConfig } from '@openelement/router';\n" +
    "import { signal } from '@openelement/element';\n" +
    `export const openElement = defineIslandConfig({ tag: '${tag}', hydrate: 'load', root: 'shadow', properties: { ${entries} } });\n` +
    'function Rows(props: { items: Array<{ id: string; label: string; stamp?: string }> }) {\n' +
    body +
    '\n}\nexport default Rows;\n'
  );
}

/** The frontend's own admission/diagnostic surface (the A4a C-row surface). */
function frontend(source: string): {
  readonly admitted: boolean;
  readonly diagnostics: readonly ElementCompilerDiagnostic[];
} {
  const result = compileFunctionModule(source, FILE, { importClassifier: ELEMENT_CLASSIFIER });
  return { admitted: result.module !== null, diagnostics: result.diagnostics };
}

type CompileOutcome =
  | { readonly compiled: CompiledGeneratedElement }
  | { readonly diagnostics: readonly ElementCompilerDiagnostic[] };

function compile(tag: string, body: string, entries?: string): CompileOutcome {
  try {
    const compiled = compileGeneratedElementIfAdmitted(
      island(tag, body, entries),
      `/proj/${tag}.tsx`,
      { site: { tag, root: 'shadow' } },
    );
    if (compiled === null) throw new Error(`the lane did not own /proj/${tag}.tsx`);
    return { compiled };
  } catch (error) {
    if (error instanceof CompiledElementError) return { diagnostics: error.diagnostics };
    throw error;
  }
}

function describeDiagnostics(diagnostics: readonly ElementCompilerDiagnostic[]): string {
  return diagnostics
    .map((item) => `${item.code} @ ${item.line}:${item.character} ${item.message}`)
    .join(' | ');
}

function admitted(tag: string, body: string, entries?: string): CompiledGeneratedElement {
  const outcome = compile(tag, body, entries);
  if ('diagnostics' in outcome) {
    throw new Error(`${tag} was refused: ${describeDiagnostics(outcome.diagnostics)}`);
  }
  return outcome.compiled;
}

function bundle(
  compiled: CompiledGeneratedElement,
  format: 'es' | 'iife',
  observeSubscriptions = false,
): Promise<string> {
  const probe = join(REPO_ROOT, 'packages/element/src/internal/compiled/runtime/observability.ts');
  return bundleSsrIsland(
    compiled,
    '__oeEntryLocalTdz',
    format,
    observeSubscriptions ? [`export { runtimeProbe } from ${JSON.stringify(probe)};`] : [],
  );
}

/** Load the emitted module in Node and drive its SSR host once per prop set. */
async function ssrTexts(
  compiled: CompiledGeneratedElement,
  propSets: ReadonlyArray<readonly Row[]>,
): Promise<string[]> {
  const code = await bundle(compiled, 'es');
  const dir = mkdtempSync(join(tmpdir(), 'oe-entry-local-tdz-ssr-'));
  try {
    const out = join(dir, 'mod.js');
    writeFileSync(out, code);
    const loaded = (await import(pathToFileURL(out).href)) as { ssrHost(props: unknown): string };
    return propSets.map((items) => visibleText(loaded.ssrHost({ items })));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ── browser harness ─────────────────────────────────────────────────────────

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(() => browser?.close());

/** Mount the generated element in real Chromium and read what its shadow root shows. */
async function mount(
  code: string,
  tag: string,
  items: readonly Row[],
): Promise<{ readonly errors: readonly string[]; readonly text: string }> {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`${error.name}: ${error.message}`));
  try {
    await page.addScriptTag({ content: code });
    const text = await page.evaluate(
      async ({ tag, items }) => {
        const api = (
          window as unknown as {
            __oeEntryLocalTdz: {
              Element: CustomElementConstructor;
              ssrHost(props: unknown): string;
            };
          }
        ).__oeEntryLocalTdz;
        const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
        const frame = document.createElement('div');
        frame.append(document.createElement(tag));
        const host = frame.firstElementChild as HTMLElement & { items: unknown };
        host.items = items;
        customElements.define(tag, api.Element);
        document.body.append(frame);
        await tick();
        const root = host.shadowRoot;
        if (root === null) throw new Error('the generated element produced no shadow root');
        const out = [...root.querySelectorAll('li')].map((li) => li.textContent ?? '');
        frame.remove();
        return out.join('|');
      },
      { tag, items },
    );
    return { errors, text };
  } finally {
    await page.close();
  }
}

async function exerciseEntry(
  code: string,
  tag: string,
  phase: 'mount' | 'claim' | 'invalid-claim' | 'malformed-claim',
) {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.name));
  try {
    await page.addScriptTag({ content: code });
    const result = await page.evaluate(
      async ({ tag, phase }) => {
        const api = (
          window as unknown as {
            __oeEntryLocalTdz: {
              Element: CustomElementConstructor;
              ssrHost(props: unknown): string;
              runtimeProbe: typeof runtimeProbe;
            };
          }
        ).__oeEntryLocalTdz;
        const reads: string[] = [];
        const row = (label: string, id = 'a') => ({
          id,
          stamp: label,
          get label() {
            reads.push(label);
            return label;
          },
        });
        const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
        const frame = document.createElement('div');
        if (phase === 'mount') frame.append(document.createElement(tag));
        else frame.setHTMLUnsafe(api.ssrHost({ items: [{ id: 'a', label: 'prime' }] }));
        const host = frame.firstElementChild as HTMLElement & { items: unknown };
        const serverRow = host.shadowRoot?.querySelector('li span');
        if (phase === 'malformed-claim') host.shadowRoot?.querySelector('ul')?.lastChild?.remove();
        const initialLabel = phase === 'invalid-claim' ? 'bad' : 'prime';
        host.items = [row(initialLabel)];
        customElements.define(tag, api.Element);
        document.body.append(frame);
        await tick();
        const liveSubscriptions = () => {
          const { subscriptions, unsubscribed } = api.runtimeProbe.snapshot();
          return subscriptions - unsubscribed;
        };
        const rowText = host.shadowRoot?.querySelector('li span');
        const initial = rowText?.textContent;
        if (phase === 'invalid-claim' || phase === 'malformed-claim') {
          return { initial, reads, preserved: rowText === serverRow, live: liveSubscriptions() };
        }
        const liveBeforeFailure = liveSubscriptions();
        const initialReads = reads.splice(0);
        let errorName: string | undefined;
        try {
          host.items = [row('staged', 'b'), row('staged again', 'c'), row('bad')];
        } catch (error) {
          errorName = (error as Error).name;
        }
        await tick();
        const failedReads = reads.splice(0);
        const afterFailure = rowText?.textContent;
        const rowsAfterFailure = host.shadowRoot?.querySelectorAll('li').length;
        const keptAfterFailure = rowText === host.shadowRoot?.querySelector('li span');
        const liveAfterFailure = liveSubscriptions();
        host.shadowRoot?.querySelector('button')?.click();
        const oldBinding = host.shadowRoot?.querySelector('li small')?.textContent;
        host.items = [row('last')];
        await tick();
        const recovered = rowText?.textContent;
        const preserved = rowText === host.shadowRoot?.querySelector('li span');
        const recoveredReads = reads.splice(0);
        const liveAfterRetry = liveSubscriptions();
        frame.remove();
        await tick();
        const liveAfterDisconnect = liveSubscriptions();
        document.body.append(frame);
        await tick();
        const reconnected = host.shadowRoot?.querySelector('li span')?.textContent;
        const liveAfterReconnect = liveSubscriptions();
        frame.remove();
        await tick();
        return {
          initial,
          initialReads,
          errorName,
          failedReads,
          afterFailure,
          rowsAfterFailure,
          keptAfterFailure,
          oldBinding,
          recovered,
          recoveredReads,
          preserved,
          liveBeforeFailure,
          liveAfterFailure,
          liveAfterRetry,
          liveAfterDisconnect,
          reconnected,
          liveAfterReconnect,
          liveAfterRemoval: liveSubscriptions(),
        };
      },
      { tag, phase },
    );
    return { ...result, errors };
  } finally {
    await page.close();
  }
}

// ── authored bodies ─────────────────────────────────────────────────────────

/** The suspicion verbatim: an entry local that reads a LATER entry local. */
const ENTRY_TDZ_BODY = `  return (
    <ul>
      {props.items.map((item) => {
        const a = b;
        const b = 1;
        return <li key={item.id}>{a}</li>;
      })}
    </ul>
  );`;

/** The control: the declaration precedes the read, so `a === 1`. */
const ENTRY_CONTROL_BODY = `  return (
    <ul>
      {props.items.map((item) => {
        const b = 1;
        const a = b;
        return <li key={item.id}>{a}</li>;
      })}
    </ul>
  );`;

/** The same statement, a LATER declarator of the same declaration list. */
const ENTRY_SAME_STATEMENT_BODY = `  return (
    <ul>
      {props.items.map((item) => {
        const a = b, b = 1;
        return <li key={item.id}>{a}</li>;
      })}
    </ul>
  );`;

/** A read behind a TDZ BARRIER: `isTdzBarrier` stops the provable bound. */
const ENTRY_BARRIER_BODY = `  return (
    <ul>
      {props.items.map((item) => {
        const a = item.label ? b : 0;
        const b = 1;
        return <li key={item.id}>{a}</li>;
      })}
    </ul>
  );`;

function transactionBody(prebound: boolean): string {
  return `const revision = signal(0);
  return (
    <section>
      <button onClick={() => { revision.value += 1; }}>Probe</button>
      <ul>
        {props.items.map((item) => {
          const label = item.label;
          const first = label === 'bad' ? later : 0;
          const format = () => later + label.length;
          const later = 1;
          return <li key={item.id}>
            <span>{label}:{format()}{${prebound ? 'first === 0 ? <i /> : null' : 'first'}}</span>
            <small>{revision.value > 0 ? item.stamp : ''}</small>
          </li>;
        })}
      </ul>
    </section>
  );`;
}

/** The component-scope spelling of the same read-before-declaration shape. */
const SCOPE_TDZ_BODY = `  const a = b;
  const b = 1;
  return <p>{a}</p>;`;

/** The component-scope control: the declaration precedes the read. */
const SCOPE_CONTROL_BODY = `  const b = 1;
  const a = b;
  return <p>{a}</p>;`;

/** The component-scope barrier spelling. */
const SCOPE_BARRIER_BODY = `  const a = props.items.length > 0 ? b : 0;
  const b = 1;
  return <p>{a}</p>;`;

// ── inside the provable bound ───────────────────────────────────────────────

describe('a read at or before its declaration, in the same straight-line block', () => {
  test('an entry local that reads a later entry local is refused at the authored read', () => {
    const source = island('oe-entry-tdz', ENTRY_TDZ_BODY);
    const result = frontend(source);
    expect(result.admitted, describeDiagnostics(result.diagnostics)).toBe(false);

    const tdz = result.diagnostics.filter((item) => item.message.includes('OEIR_TDZ_READ'));
    expect(tdz.length, describeDiagnostics(result.diagnostics)).toBe(1);
    const diagnostic = tdz[0]!;
    // The frontend projects the resolver code onto its own expression code and
    // keeps the resolver's identity in the message.
    expect(diagnostic.code).toBe('OEC9043');
    expect(diagnostic.message).toContain("block-scoped 'b' is read before its declaration");
    expect(diagnostic.file).toBe(FILE);

    // The span is EXACTLY the authored read — the `b` of `const a = b;`, not the
    // declaration and not the module start.
    const readStart = source.indexOf('const a = b;') + 'const a = '.length;
    expect(diagnostic.start).toBe(readStart);
    expect(diagnostic.end).toBe(readStart + 1);
    expect(source.slice(diagnostic.start, diagnostic.end)).toBe('b');
    expect(diagnostic.line).toBeGreaterThan(1);
  });

  test('the generated-element lane refuses the same source with the same record', () => {
    const outcome = compile('oe-entry-tdz-lane', ENTRY_TDZ_BODY);
    if (!('diagnostics' in outcome)) {
      throw new Error('the lane admitted an entry local that reads a later entry local');
    }
    const tdz = outcome.diagnostics.filter((item) => item.message.includes('OEIR_TDZ_READ'));
    expect(tdz.length, describeDiagnostics(outcome.diagnostics)).toBe(1);
    expect(tdz[0]!.code).toBe('OEC9043');
    expect(tdz[0]!.file).toBe('/proj/oe-entry-tdz-lane.tsx');
    expect(tdz[0]!.start).toBeGreaterThan(0);
  });

  test('the control — a declaration BEFORE the read — is admitted and renders', async () => {
    const result = frontend(island('oe-entry-control', ENTRY_CONTROL_BODY));
    expect(result.admitted, describeDiagnostics(result.diagnostics)).toBe(true);
    expect(result.diagnostics).toEqual([]);

    const compiled = admitted('oe-entry-control', ENTRY_CONTROL_BODY);
    expect(await ssrTexts(compiled, [[A, B]])).toEqual(['11']);
  }, 60_000);

  test('a later declarator of the SAME statement is refused at the authored read', () => {
    const source = island('oe-entry-same-statement', ENTRY_SAME_STATEMENT_BODY);
    const result = frontend(source);
    expect(result.admitted, describeDiagnostics(result.diagnostics)).toBe(false);
    const tdz = result.diagnostics.filter((item) => item.message.includes('OEIR_TDZ_READ'));
    expect(tdz.length, describeDiagnostics(result.diagnostics)).toBe(1);
    const readStart = source.indexOf('const a = b, b = 1;') + 'const a = '.length;
    expect(tdz[0]!.start).toBe(readStart);
  });

  test('component scope: the same shape is refused at the authored read', () => {
    const source = island('oe-scope-tdz', SCOPE_TDZ_BODY, 'items: {}');
    const result = frontend(source);
    expect(result.admitted, describeDiagnostics(result.diagnostics)).toBe(false);
    const tdz = result.diagnostics.filter((item) => item.message.includes('OEIR_TDZ_READ'));
    expect(tdz.length, describeDiagnostics(result.diagnostics)).toBe(1);
    expect(tdz[0]!.code).toBe('OEC9043');
    const readStart = source.indexOf('const a = b;') + 'const a = '.length;
    expect(tdz[0]!.start).toBe(readStart);
    expect(source.slice(tdz[0]!.start, tdz[0]!.end)).toBe('b');
  });

  test('component scope: the control is admitted', () => {
    const result = frontend(island('oe-scope-control', SCOPE_CONTROL_BODY, 'items: {}'));
    expect(result.admitted, describeDiagnostics(result.diagnostics)).toBe(true);
    expect(result.diagnostics).toEqual([]);
  });
});

// ── outside the provable bound ──────────────────────────────────────────────

describe('a read behind a TDZ barrier is outside the resolver provable bound', () => {
  test('an entry local reading a later entry local through a conditional is ADMITTED', () => {
    const result = frontend(island('oe-entry-barrier', ENTRY_BARRIER_BODY));
    expect(result.admitted, describeDiagnostics(result.diagnostics)).toBe(true);
    expect(result.diagnostics).toEqual([]);
  });

  test('the SSR host of that admitted module throws the native ReferenceError', async () => {
    const compiled = admitted('oe-entry-barrier', ENTRY_BARRIER_BODY);
    const code = await bundle(compiled, 'es');
    const dir = mkdtempSync(join(tmpdir(), 'oe-entry-barrier-ssr-'));
    try {
      const out = join(dir, 'mod.js');
      writeFileSync(out, code);
      const loaded = (await import(pathToFileURL(out).href)) as { ssrHost(props: unknown): string };
      expect(() => loaded.ssrHost({ items: [A] })).toThrow(
        /Cannot access 'b' before initialization/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  test('the mounted client throws the native ReferenceError before creating a row', async () => {
    const code = await bundle(admitted('oe-entry-barrier', ENTRY_BARRIER_BODY), 'iife');
    const result = await mount(code, 'oe-entry-barrier', [A, B]);
    expect(result.errors).toEqual([expect.stringMatching(/^ReferenceError:/)]);
    expect(result.text).toBe('');
  }, 120_000);

  test.each([
    ['and', "(item.label === 'bad' && b) || 0"],
    ['or', "+(item.label !== 'bad' || b) - 1"],
    ['nullish', "(item.label === 'bad' ? null : 0) ?? b"],
  ])(
    'keeps taken and skipped reads consistent through %s',
    async (kind, initializer) => {
      const tag = `oe-entry-barrier-${kind}`;
      const body = ENTRY_BARRIER_BODY.replace('item.label ? b : 0', initializer);
      const compiled = admitted(tag, body);
      await expect(ssrTexts(compiled, [[A]])).resolves.toEqual(['0']);
      const bad = [{ ...A, label: 'bad' }];
      await expect(ssrTexts(compiled, [bad])).rejects.toBeInstanceOf(ReferenceError);
      const code = await bundle(compiled, 'iife');
      expect(await mount(code, tag, [A])).toEqual({ text: '0', errors: [] });
      expect(await mount(code, tag, bad)).toEqual({
        text: '',
        errors: [expect.stringMatching(/^ReferenceError:/)],
      });
    },
    120_000,
  );

  test.each([false, true])(
    'successful entries evaluate once and failed updates keep the old bindings (prebound=%s)',
    async (prebound) => {
      const tag = `oe-entry-transaction-${prebound ? 'structural' : 'flat'}`;
      const code = await bundle(admitted(tag, transactionBody(prebound)), 'iife', true);
      const suffix = prebound ? '' : '0';
      for (const phase of ['mount', 'claim'] as const) {
        const result = await exerciseEntry(code, tag, phase);
        expect(result).toMatchObject({
          initial: `prime:6${suffix}`,
          initialReads: ['prime'],
          errorName: 'ReferenceError',
          failedReads: ['staged', 'staged again', 'bad'],
          afterFailure: `prime:6${suffix}`,
          rowsAfterFailure: 1,
          keptAfterFailure: true,
          oldBinding: 'prime',
          recovered: `last:5${suffix}`,
          recoveredReads: ['last'],
          preserved: true,
          liveAfterDisconnect: 0,
          reconnected: `last:5${suffix}`,
          liveAfterRemoval: 0,
          errors: [],
        });
        expect(result.liveBeforeFailure).toBeGreaterThan(0);
        expect(result.liveAfterFailure).toBe(result.liveBeforeFailure);
        expect(result.liveAfterRetry).toBe(result.liveBeforeFailure);
        expect(result.liveAfterReconnect).toBe(result.liveBeforeFailure);
      }
      expect(await exerciseEntry(code, tag, 'invalid-claim')).toMatchObject({
        initial: `prime:6${suffix}`,
        reads: ['bad'],
        preserved: true,
        live: 0,
        errors: ['ReferenceError'],
      });
      if (!prebound) {
        const malformed = await exerciseEntry(code, tag, 'malformed-claim');
        expect(malformed.reads).toEqual([]);
        expect(malformed.preserved).toBe(true);
        expect(malformed.live).toBe(0);
        expect(malformed.errors).toHaveLength(1);
      }
    },
    180_000,
  );

  test('component scope keeps native const ordering, so the barrier shape throws at runtime', async () => {
    const compiled = admitted('oe-scope-barrier', SCOPE_BARRIER_BODY);
    const code = await bundle(compiled, 'es');
    const dir = mkdtempSync(join(tmpdir(), 'oe-scope-barrier-ssr-'));
    try {
      const out = join(dir, 'mod.js');
      writeFileSync(out, code);
      const loaded = (await import(pathToFileURL(out).href)) as { ssrHost(props: unknown): string };
      // Component setup locals are emitted as real `const` declarations in
      // authored order, so the barrier shape keeps the native temporal dead zone.
      expect(() => loaded.ssrHost({ items: [A] })).toThrow(
        /Cannot access 'b' before initialization/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
