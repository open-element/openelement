/**
 * Build-time advisory warnings for setup-time reactive snapshots (`OEC9045`).
 *
 * Ordinary setup locals capture a prop or signal once during setup and never
 * refresh when the source updates. Reading such a local in a tracked JSX or
 * `computed` slot silently renders the initial SSR value and stops updating
 * on the client. Reading it only during setup or inside handlers is valid and
 * must not warn.
 */
import { expect, test } from 'vitest';
import {
  compilerDiagnosticsToEnvelopes,
  diagnosticReport,
} from '@openelement/protocol/diagnostics';
import {
  clearCompilerDiagnostics,
  compiledElementPlugin,
  takeCompilerDiagnostics,
} from '../../src/compiler.ts';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { GENERATED_ELEMENT_IMPORT_CLASSIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';

const FILE = '/project/app/islands/snapshot-probe.tsx';

function compile(source: string) {
  return compileFunctionModule(source, FILE, {
    importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
    lifecycleAdmission: { admission: 'module' },
  });
}

test('warns with OEC9045 when a setup local captures a prop and is read in JSX', () => {
  const result = compile(`
    export default function InputField(props: { error: string; label: string }) {
      const noError = props.error === '';
      return (
        <div>
          <span>{props.label}</span>
          <small hidden={noError} data-empty={noError}>{props.error}</small>
        </div>
      );
    }
  `);

  expect(result.module).not.toBeNull();
  expect(result.diagnostics).toEqual([]);
  expect(result.warnings).toHaveLength(1);
  const [warning] = result.warnings!;
  expect(warning).toMatchObject({
    code: 'OEC9045',
    severity: 'warning',
    file: FILE,
    line: 3,
  });
  expect(warning!.message).toContain("local 'noError'");
  expect(warning!.message).toContain("'props.error'");
  expect(warning!.message).toContain('computed(() => ...)');
});

test('warns when a setup local captures a signal or flows through a local chain', () => {
  const result = compile(`
    import { signal, computed } from '@openelement/element';
    export default function Counter(props: { base: number }) {
      const count = signal(0);
      const doubled = count.value * 2;
      const baseCopy = props.base;
      const offset = baseCopy + 1;
      const derived = computed(() => doubled + 1);
      return (
        <div>
          <span>{offset}</span>
          <span>{derived.value}</span>
        </div>
      );
    }
  `);

  expect(result.module).not.toBeNull();
  expect(result.diagnostics).toEqual([]);
  expect(result.warnings?.map((w) => w.code)).toEqual(['OEC9045', 'OEC9045']);
  const messages = result.warnings!.map((w) => w.message);
  expect(messages.some((m) => m.includes("local 'offset'") && m.includes("'props.base'"))).toBe(
    true,
  );
  expect(messages.some((m) => m.includes("local 'doubled'") && m.includes("'count'"))).toBe(true);
});

test('does not warn for inline reactive reads, computed, setup seeds, handlers or static locals', () => {
  const result = compile(`
    import { signal, computed } from '@openelement/element';
    import { onConnect } from '@openelement/element/lifecycle';

    export default function CleanComponent(props: { initial: number; error: string }) {
      const staticLabel = 'status';
      const initial = props.initial;
      const count = signal(initial);
      const isEmpty = computed(() => props.error === '');
      const readError = () => props.error;
      onConnect(() => {
        void initial;
        void readError();
      });
      return (
        <div>
          <span>{staticLabel}</span>
          <span>{count.value}</span>
          <small hidden={props.error === '' || isEmpty.value}>{props.error}</small>
          <button type="button" onClick={() => void initial}>Log</button>
        </div>
      );
    }
  `);

  expect(result.module).not.toBeNull();
  expect(result.diagnostics).toEqual([]);
  expect(result.warnings).toBeUndefined();
});

test('does not warn for reactive store factories read via opaque .value members', () => {
  const result = compile(`
    import { createQuote } from './quote.ts';
    export default function QuoteEditor(props: { price: number }) {
      const model = createQuote(props.price);
      return (
        <div>
          <span>{model.initialTotal}</span>
          <output>{model.total.value}</output>
        </div>
      );
    }
  `);

  expect(result.module).not.toBeNull();
  expect(result.diagnostics).toEqual([]);
  expect(result.warnings).toBeUndefined();
});

test('still warns on a stale snapshot local mixed with an opaque .value read in the same expression', () => {
  const result = compile(`
    import { createQuote } from './quote.ts';
    export default function MixedQuote(props: { price: number }) {
      const stale = props.price * 2;
      const model = createQuote(props.price);
      return <output>{stale + model.total.value}</output>;
    }
  `);

  expect(result.module).not.toBeNull();
  expect(result.diagnostics).toEqual([]);
  expect(result.warnings).toHaveLength(1);
  expect(result.warnings![0]!.code).toBe('OEC9045');
  expect(result.warnings![0]!.message).toContain("local 'stale'");
});

test('does not warn for live destructured props read directly in JSX', () => {
  const result = compile(`
    export default function Destructured({ error, label }: { error: string; label: string }) {
      return <small hidden={error === ''}>{label}</small>;
    }
  `);

  expect(result.module).not.toBeNull();
  expect(result.diagnostics).toEqual([]);
  expect(result.warnings).toBeUndefined();
});

test('projects OEC9045 onto the protocol diagnostic envelope with warning severity and ok: true', () => {
  const result = compile(`
    export default function WarnMe(props: { title: string }) {
      const heading = props.title;
      return <h1>{heading}</h1>;
    }
  `);

  const envelopes = compilerDiagnosticsToEnvelopes(result.warnings ?? []);
  expect(envelopes).toHaveLength(1);
  expect(envelopes[0]).toMatchObject({
    code: 'OEC9045',
    severity: 'warning',
    phase: 'build',
    file: FILE,
    line: 3,
  });
  const report = diagnosticReport(envelopes);
  expect(report.ok).toBe(true);
});

test('compiledElementPlugin forwards OEC9045 to Vite this.warn and records it for build diagnostics', async () => {
  clearCompilerDiagnostics();
  const warnings: unknown[] = [];
  const plugin = compiledElementPlugin({
    generatedElementSite: () => ({
      tag: 'snapshot-probe',
      root: 'light',
      styles: [],
    }),
  });
  const transform =
    typeof plugin.transform === 'function' ? plugin.transform : plugin.transform?.handler;
  expect(transform).toBeTypeOf('function');

  const source = `
    export const openElement = { root: 'light', properties: { label: { default: '' } } };
    export default function SnapshotProbe(props: { label: string }) {
      const title = props.label;
      return <p>{title}</p>;
    }
  `;
  const emitted = await transform!.call(
    {
      addWatchFile() {},
      warn(entry: unknown) {
        warnings.push(entry);
      },
      error(entry: unknown) {
        throw new Error(`unexpected error: ${String(entry)}`);
      },
    } as never,
    source,
    FILE,
  );

  expect(emitted).not.toBeNull();
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toMatchObject({
    id: FILE,
    loc: { file: FILE, line: 4 },
  });
  expect((warnings[0] as { message: string }).message).toContain('OEC9045');

  const recorded = takeCompilerDiagnostics();
  expect(recorded).toHaveLength(1);
  expect(recorded[0]).toMatchObject({ code: 'OEC9045', severity: 'warning', phase: 'build' });
});

test('suppresses OEC9045 for server-only generated elements declaring hydrate: "none"', async () => {
  clearCompilerDiagnostics();
  const warnings: unknown[] = [];
  const plugin = compiledElementPlugin({
    generatedElementSite: () => ({
      tag: 'static-layout',
      root: 'light',
      styles: [],
    }),
  });
  const transform =
    typeof plugin.transform === 'function' ? plugin.transform : plugin.transform?.handler;
  expect(transform).toBeTypeOf('function');

  const source = `
    export const openElement = {
      tag: 'static-layout',
      hydrate: 'none',
      properties: { locale: { default: 'en' } },
    };
    export default function StaticLayout(props: { locale: string }) {
      const heading = props.locale === 'zh' ? '首页' : 'Home';
      return <header>{heading}</header>;
    }
  `;
  const emitted = await transform!.call(
    {
      addWatchFile() {},
      warn(entry: unknown) {
        warnings.push(entry);
      },
      error(entry: unknown) {
        throw new Error(`unexpected error: ${String(entry)}`);
      },
    } as never,
    source,
    '/project/app/layout.tsx',
  );

  expect(emitted).not.toBeNull();
  expect(warnings).toEqual([]);
  expect(takeCompilerDiagnostics()).toEqual([]);
});
