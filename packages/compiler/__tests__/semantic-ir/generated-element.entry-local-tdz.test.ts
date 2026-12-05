/**
 * Alpha19 RED slice — TDZ (temporal dead zone) in list-mapper entry locals and in
 * component-scope locals.
 *
 * The suspicion under test (recorded by an earlier read-only review, UNVERIFIED):
 * `emitEntryLocals` assigns entry locals in declaration order, so
 * `items.map(v => { const a = b; const b = 1; … })` — if the parser does not
 * refuse it — would yield `a === undefined` where native JavaScript throws a
 * `ReferenceError`.
 *
 * What this file establishes by reproducible test, at the current tree:
 *
 * 1. The PROVABLE straight-line shape IS refused, by the A1 scope resolver's
 *    `OEIR_TDZ_READ` bound, projected onto the frontend's `OEC9043` code, with a
 *    span that is exactly the authored read.
 * 2. The control — a variable declared BEFORE the read — is admitted and renders
 *    the value native JavaScript renders, so the refusal above cannot be a
 *    blanket refusal of entry-local blocks.
 * 3. The SAME read-before-declaration shape at COMPONENT scope is refused by the
 *    same mechanism (the component body is an admitted block of `const` setup
 *    declarations, so the shape is reachable there too).
 * 4. Outside the resolver's provable bound — a read behind a TDZ BARRIER
 *    (conditional expression, logical short-circuit) — the source IS admitted
 *    with zero diagnostics. The SSR host then throws the native `ReferenceError`,
 *    but the MOUNTED client does not: `emitEntryLocals` hoists `let` declarations
 *    for every entry local and assigns them in order, so the read sees
 *    `undefined`. That is the real, observable divergence from authored
 *    JavaScript, and it is an SSR/client divergence on the same module.
 *
 * Every assertion is on observable behaviour: the frontend's own diagnostic
 * record, the lane's refusal, the SSR host's rendered text / thrown error, and
 * the mounted element's shadow-root text in real Chromium. No assertion reaches
 * into the internal step model or pins emitted bytes.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { build } from 'vite';
import {
  CompiledElementError,
  type ElementCompilerDiagnostic,
} from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import {
  compileGeneratedElementIfAdmitted,
  type CompiledGeneratedElement,
} from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { GENERATED_ELEMENT_SHELL_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { LEAF_RUNTIME_ENTRY } from './testlib/generated-claim-bundle.ts';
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
    `export const openElement = defineIslandConfig({ tag: '${tag}', hydrate: 'load', root: 'shadow', properties: { ${entries} } });\n` +
    'function Rows(props: { items: Array<{ id: string; label: string }> }) {\n' +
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

async function bundle(compiled: CompiledGeneratedElement, format: 'es' | 'iife'): Promise<string> {
  expect(compiled.ssrHostExport, 'the island must emit an SSR host producer').toEqual(
    expect.any(String),
  );
  const dir = mkdtempSync(join(tmpdir(), 'oe-entry-local-tdz-'));
  try {
    writeFileSync(join(dir, 'island.js'), compiled.code);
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
          [GENERATED_LEAF_RUNTIME_SPECIFIER]: LEAF_RUNTIME_ENTRY,
          [GENERATED_ELEMENT_SHELL_SPECIFIER]: join(
            REPO_ROOT,
            'packages/element/src/internal/compiled/generated-element/shell.ts',
          ),
        },
      },
      build: {
        write: false,
        minify: false,
        lib: { entry, formats: [format], name: '__oeEntryLocalTdz', fileName: () => 'mod.js' },
      },
    });
    const built = Array.isArray(result) ? result[0]! : result;
    if (!('output' in built)) throw new Error('entry-local-tdz build started a watcher');
    const chunk = built.output.find((item) => item.type === 'chunk');
    if (chunk?.type !== 'chunk') throw new Error('entry-local-tdz bundle produced no JavaScript');
    return chunk.code;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The text a reader sees: no element tags and no claim/anchor comment markers. */
function visibleText(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, '');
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
  page.on('pageerror', (error) => errors.push(error.message));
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

  test('the MOUNTED client of the same module yields undefined where native throws', async () => {
    const code = await bundle(admitted('oe-entry-barrier', ENTRY_BARRIER_BODY), 'iife');
    const result = await mount(code, 'oe-entry-barrier', [A, B]);
    // No ReferenceError reaches the page: the entry builder declares every entry
    // local with `let` BEFORE the assignment closure runs, so the read sees the
    // hoisted `undefined` instead of the authored temporal dead zone.
    expect(result.errors).toEqual([]);
    // Native JavaScript for the same authored body throws; `displayValue(undefined)`
    // is the empty string, so each entry renders nothing at all.
    expect(result.text).toBe('|');
  }, 120_000);

  test('the SSR host and the mounted client disagree on the same admitted module', async () => {
    const compiled = admitted('oe-entry-barrier', ENTRY_BARRIER_BODY);
    const code = await bundle(compiled, 'iife');
    // SSR: throws. Client: renders. One authored module, two outcomes.
    const dir = mkdtempSync(join(tmpdir(), 'oe-entry-barrier-diverge-'));
    try {
      const out = join(dir, 'mod.js');
      writeFileSync(out, await bundle(compiled, 'es'));
      const loaded = (await import(pathToFileURL(out).href)) as { ssrHost(props: unknown): string };
      let ssrThrew = false;
      try {
        loaded.ssrHost({ items: [A] });
      } catch {
        ssrThrew = true;
      }
      const mounted = await mount(code, 'oe-entry-barrier', [A]);
      expect(ssrThrew, 'the SSR host throws the native ReferenceError').toBe(true);
      expect(mounted.errors, 'the mounted client raises no page error').toEqual([]);
      expect(mounted.text, 'the mounted client renders the empty display value').toBe('');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);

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
