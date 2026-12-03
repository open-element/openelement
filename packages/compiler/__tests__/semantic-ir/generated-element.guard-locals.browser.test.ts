import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, firefox, webkit } from 'playwright';
import { build } from 'vite';
import { expect, test } from 'vitest';
import ts from 'typescript';
import { element } from '../../src/vite.ts';
import { typeCheckEmittedModule } from '../../src/internal/compiler/semantic-core/type-check.ts';
import { GENERATED_ELEMENT_SHELL_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

const TAG = 'oe-guard-locals';
const AUTHORED = `
import { capture } from './capture.ts';

function defineIslandConfig<T>(config: T): T { return config; }
export const openElement = defineIslandConfig({
  tag: 'oe-guard-locals',
  hydrate: 'load',
  root: 'shadow',
  properties: {
    mode: { default: 'blocked' },
    label: { default: 'A' },
    empty: { default: false },
  },
});

export default function GuardLocals(props: { mode: string; label: string; empty: boolean }) {
  if (props.mode === 'blocked') return <p id="blocked">{props.label}</p>;
  const first = capture('first', props.label).value;
  if (props.mode === 'empty') {
    if (props.empty && first.length > 0) return 'No results';
    const alternate = capture('alternate', first).value;
    return <p id="alternate">{alternate}</p>;
  }
  const second = capture('second', first).value;
  return <p id="selected">{second}/{props.label}</p>;
}
`;

const CAPTURE = `
export const trace: string[] = [];
export function capture(name: string, input: string) {
  trace.push(name + ':call');
  return {
    get value() {
      trace.push(name + ':get:' + input);
      return input;
    },
  };
}
`;

interface Props {
  mode: string;
  label: string;
  empty: boolean;
}

interface BuiltCounter {
  Element: CustomElementConstructor;
  GuardLocals__ssrHost: (props: Props) => string;
  trace: string[];
}

declare global {
  interface Window {
    guardLocals: BuiltCounter;
  }
}

const browsers = { chromium, firefox, webkit };
const matrix = process.env.OE_BROWSER_MATRIX;
const engines =
  matrix === 'full'
    ? Object.values(browsers)
    : [matrix === 'firefox' || matrix === 'webkit' ? browsers[matrix] : chromium];

test.each(engines.map((engine) => [engine.name(), engine] as const))(
  '%s guard continuation takes ordered local snapshots when entered in SSR, mount and claim',
  async (_name, engine) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'oe-guard-locals-')));
    try {
      const island = join(dir, 'island.tsx');
      const capture = join(dir, 'capture.ts');
      writeFileSync(island, AUTHORED);
      writeFileSync(capture, CAPTURE);
      expect(
        typeCheckEmittedModule(AUTHORED, island, {
          paths: {
            '@openelement/element/jsx-runtime': [
              join(REPO_ROOT, 'packages/element/src/jsx-runtime.ts'),
            ],
          },
          compilerOptions: {
            jsx: ts.JsxEmit.ReactJSX,
            jsxImportSource: '@openelement/element',
            types: [],
          },
          extraFiles: { [capture]: CAPTURE },
        }),
      ).toEqual([]);
      writeFileSync(
        join(dir, 'entry.js'),
        "export { default as Element, GuardLocals__ssrHost } from './island.tsx';\n" +
          "export { trace } from './capture.ts';\n",
      );
      const compiled = join(REPO_ROOT, 'packages/element/src/internal/compiled');
      await build({
        configFile: false,
        root: dir,
        logLevel: 'silent',
        plugins: [
          element({
            generatedElementSite: (file) =>
              file === 'island.tsx' ? { tag: TAG, root: 'shadow' } : null,
          }),
        ],
        resolve: {
          alias: {
            [GENERATED_LEAF_RUNTIME_SPECIFIER]: join(compiled, 'leaf-runtime.ts'),
            [GENERATED_ELEMENT_SHELL_SPECIFIER]: join(compiled, 'generated-element/shell.ts'),
          },
        },
        build: {
          lib: {
            entry: 'entry.js',
            name: 'guardLocals',
            formats: ['es', 'iife'],
            fileName: (format) => (format === 'es' ? 'ssr.mjs' : 'browser.js'),
          },
        },
      });
      const server = (await import(pathToFileURL(join(dir, 'dist/ssr.mjs')).href)) as BuiltCounter;
      expect(
        server.GuardLocals__ssrHost({ mode: 'blocked', empty: false, label: 'SSR' }),
      ).toContain('id="blocked"');
      expect(server.trace.splice(0)).toEqual([]);
      const markup = server.GuardLocals__ssrHost({ mode: 'selected', empty: false, label: 'SSR' });
      expect(markup).toContain('id="selected"');
      expect(server.trace.splice(0)).toEqual([
        'first:call',
        'first:get:SSR',
        'second:call',
        'second:get:SSR',
      ]);
      expect(server.GuardLocals__ssrHost({ mode: 'empty', empty: true, label: 'SSR' })).toContain(
        'No results',
      );
      expect(server.trace.splice(0)).toEqual(['first:call', 'first:get:SSR']);
      expect(server.GuardLocals__ssrHost({ mode: 'empty', empty: false, label: 'SSR' })).toContain(
        'id="alternate"',
      );
      expect(server.trace.splice(0)).toEqual([
        'first:call',
        'first:get:SSR',
        'alternate:call',
        'alternate:get:SSR',
      ]);

      const browser = await engine.launch();
      try {
        const page = await browser.newPage();
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.addScriptTag({ path: join(dir, 'dist/browser.js') });
        const phases = await page.evaluate(
          async ({ tag, markup }) => {
            const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
            const mount = document.createElement(tag) as HTMLElement & Props;
            document.body.append(mount);

            const frame = document.createElement('div');
            frame.setHTMLUnsafe(markup);
            const claim = frame.firstElementChild as HTMLElement & Props;
            const adopted = claim.shadowRoot!.querySelector('#selected')!;
            customElements.define(tag, window.guardLocals.Element);
            claim.mode = 'selected';
            claim.label = 'SSR';
            document.body.append(frame);
            await tick();

            const trace = window.guardLocals.trace;
            const record = (host: HTMLElement) => ({
              text: host.shadowRoot!.textContent,
              trace: trace.splice(0),
            });
            const claimed = record(claim);
            const identical = claim.shadowRoot!.querySelector('#selected') === adopted;
            const skipped = record(mount);

            mount.mode = 'selected';
            await tick();
            const selected = record(mount);
            const firstNode = mount.shadowRoot!.querySelector('#selected');
            mount.label = 'B';
            await tick();
            const updated = record(mount);
            const retained = mount.shadowRoot!.querySelector('#selected') === firstNode;

            mount.mode = 'blocked';
            await tick();
            const left = record(mount);
            mount.mode = 'selected';
            await tick();
            const reentered = record(mount);
            const recreated = mount.shadowRoot!.querySelector('#selected') !== firstNode;

            claim.label = 'updated';
            await tick();
            const claimedUpdate = record(claim);
            return {
              claimed,
              identical,
              skipped,
              selected,
              updated,
              retained,
              left,
              reentered,
              recreated,
              claimedUpdate,
            };
          },
          { tag: TAG, markup },
        );
        expect(errors).toEqual([]);
        expect(phases).toEqual({
          claimed: {
            text: 'SSR/SSR',
            trace: ['first:call', 'first:get:SSR', 'second:call', 'second:get:SSR'],
          },
          identical: true,
          skipped: { text: 'A', trace: [] },
          selected: {
            text: 'A/A',
            trace: ['first:call', 'first:get:A', 'second:call', 'second:get:A'],
          },
          updated: { text: 'A/B', trace: [] },
          retained: true,
          left: { text: 'B', trace: [] },
          reentered: {
            text: 'B/B',
            trace: ['first:call', 'first:get:B', 'second:call', 'second:get:B'],
          },
          recreated: true,
          claimedUpdate: { text: 'SSR/updated', trace: [] },
        });
      } finally {
        await browser.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  45_000,
);
