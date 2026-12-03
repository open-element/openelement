import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, firefox, webkit } from 'playwright';
import ts from 'typescript';
import { build } from 'vite';
import { expect, test } from 'vitest';
import { element } from '../../src/vite.ts';
import { typeCheckEmittedModule } from '../../src/internal/compiler/semantic-core/type-check.ts';
import { GENERATED_ELEMENT_SHELL_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

const TAG = 'oe-child-spread';
const AUTHORED = `
import type { JSX } from '@openelement/element/jsx-runtime';
import { note, collect } from './record.ts';

function defineIslandConfig<T>(config: T): T { return config; }
export const openElement = defineIslandConfig({
  tag: 'oe-child-spread', hydrate: 'load', root: 'shadow',
  properties: { mode: { default: 'A' } },
});

function Child(props: {
  before: string;
  after: string;
  optional?: string;
  onPick?: () => void;
  children?: JSX.Element;
}) {
  const pick = () => props.onPick?.();
  return <section>
    <p id="values">{props.before}/{props.after}/{props.optional ?? '-'}</p>
    <p id="keys">{Object.keys(props).join(',')}</p>
    <button id="pick" onClick={pick}>Pick</button>
    <div id="children">{props.children}</div>
  </section>;
}

export default function SpreadRoot(props: {mode: string}) {
  const record = (mode: string) => collect(mode);
  const trace = (kind: string, mode: string) => note(kind, mode);
  return <main>
    <Child before={trace('before', props.mode)}
      {...record(props.mode)} after={trace('after', props.mode)}>
      <b>{props.mode}</b>
    </Child>
  </main>;
}
`;

const RECORD = `
export const log: string[] = [];
export function note(kind: string, mode: string) {
  log.push(kind + ':' + mode);
  return kind + '-' + mode;
}
export function collect(mode: string): {
  before?: string; after?: string; optional?: string; onPick?: () => void;
} {
  log.push('spread:' + mode);
  const common = {
    get before() { return note('get-before', mode); },
    get after() { return note('get-after', mode); },
    get onPick() { log.push('get-event:' + mode); return () => note('pick', mode); },
  };
  if (mode === 'B') return common;
  return Object.defineProperty(common, 'optional', {
    enumerable: true,
    get() { return note('get-optional', mode); },
  });
}
`;

const JSX_ROOT = `
import { Child } from './child.jsx';
import { note, collect } from './record.ts';

/** @template T @param {T} config */
function defineIslandConfig(config) { return config; }
export const openElement = defineIslandConfig({
  tag: 'oe-child-spread', hydrate: 'load', root: 'shadow',
  properties: { mode: { default: 'A' } },
});

/** @param {{mode: string}} props */
export default function SpreadRoot(props) {
  /** @param {string} mode */
  const record = (mode) => collect(mode);
  /** @param {string} kind @param {string} mode */
  const trace = (kind, mode) => note(kind, mode);
  return <main>
    <Child before={trace('before', props.mode)}
      {...record(props.mode)} after={trace('after', props.mode)}>
      <b>{props.mode}</b>
    </Child>
  </main>;
}
`;

const JSX_CHILD = `
/** @param {{
 * before: string, after: string, optional?: string, onPick?: () => void,
 * children?: import('@openelement/element/jsx-runtime').JSX.Element
 * }} props
 */
export function Child(props) {
  const pick = () => props.onPick?.();
  return <section>
    <p id="values">{props.before}/{props.after}/{props.optional ?? '-'}</p>
    <p id="keys">{Object.keys(props).join(',')}</p>
    <button id="pick" onClick={pick}>Pick</button>
    <div id="children">{props.children}</div>
  </section>;
}
`;

interface Bundle {
  Element: CustomElementConstructor;
  SpreadRoot__ssrHost: (props: { mode: string }) => string;
  log: string[];
}

declare global {
  interface Window {
    childSpread: Bundle;
  }
}

const engines = process.env.OE_BROWSER_MATRIX === 'full' ? [chromium, firefox, webkit] : [chromium];

const builds = engines.flatMap((engine) => [
  [engine.name(), 'TSX', engine, false] as const,
  [engine.name(), 'JSX named import', engine, true] as const,
]);

test.each(builds)(
  '%s %s child spread is evaluated in source order once and updates the claimed child',
  async (_engine, _name, engine, imported) => {
    const project = realpathSync(mkdtempSync(join(tmpdir(), 'oe-child-spread-')));
    try {
      const filename = imported ? 'island.jsx' : 'island.tsx';
      const source = join(project, filename);
      const record = join(project, 'record.ts');
      writeFileSync(source, imported ? JSX_ROOT : AUTHORED);
      const child = join(project, 'child.jsx');
      if (imported) writeFileSync(child, JSX_CHILD);
      writeFileSync(record, RECORD);
      writeFileSync(
        join(project, 'entry.js'),
        `export { default as Element, SpreadRoot__ssrHost } from './${filename}';\n` +
          "export { log } from './record.ts';\n",
      );
      const jsxRuntime = join(REPO_ROOT, 'packages/element/src/jsx-runtime.ts');
      const compilerOptions: ts.CompilerOptions = {
        jsx: ts.JsxEmit.ReactJSX,
        jsxImportSource: '@openelement/element',
        paths: { '@openelement/element/jsx-runtime': [jsxRuntime] },
        types: [],
      };
      if (imported) {
        const program = ts.createProgram([source, child, record], {
          ...compilerOptions,
          allowJs: true,
          checkJs: true,
          strict: true,
          noEmit: true,
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.ESNext,
          moduleResolution: ts.ModuleResolutionKind.Bundler,
          allowImportingTsExtensions: true,
          skipLibCheck: true,
        });
        expect(
          ts
            .getPreEmitDiagnostics(program)
            .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')),
        ).toEqual([]);
      } else {
        expect(
          typeCheckEmittedModule(AUTHORED, source, {
            compilerOptions,
            extraFiles: { [record]: RECORD },
          }),
        ).toEqual([]);
      }

      const compiled = join(REPO_ROOT, 'packages/element/src/internal/compiled');
      await build({
        configFile: false,
        root: project,
        logLevel: 'silent',
        plugins: [
          element({
            generatedElementSite: (file) =>
              file === filename ? { tag: TAG, root: 'shadow' } : null,
            generatedRecipeModule: (file) =>
              imported && file === 'child.jsx'
                ? { components: ['Child'], children: ['Child'], consumers: ['shadow'] }
                : null,
            generatedComponentModule: (specifier) =>
              imported && specifier === './child.jsx'
                ? { moduleId: 'child.jsx', components: ['Child'], children: ['Child'] }
                : null,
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
            name: 'childSpread',
            formats: ['es', 'iife'],
            fileName: (format) => (format === 'es' ? 'ssr.mjs' : 'browser.js'),
          },
        },
      });
      const server = (await import(pathToFileURL(join(project, 'dist/ssr.mjs')).href)) as Bundle;
      const snapshot = (m: string, optional = true) => [
        'before:' + m,
        'spread:' + m,
        'get-before:' + m,
        'get-after:' + m,
        'get-event:' + m,
        ...(optional ? ['get-optional:' + m] : []),
        'after:' + m,
      ];
      const markup = server.SpreadRoot__ssrHost({ mode: 'A' });
      expect(markup).toContain('get-before-A');
      expect(markup).toContain('children');
      expect(server.log).toEqual(snapshot('A'));

      const browser = await engine.launch();
      try {
        const page = await browser.newPage();
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.addScriptTag({ path: join(project, 'dist/browser.js') });
        const result = await page.evaluate(
          async ({ markup, tag }) => {
            const frame = document.createElement('div');
            frame.setHTMLUnsafe(markup);
            const claimed = frame.firstElementChild as HTMLElement & { mode: string };
            const select = (host: HTMLElement, id: string) =>
              host.shadowRoot!.querySelector<HTMLElement>('#' + id)!;
            const previous = select(claimed, 'values');
            const link = select(claimed, 'pick');

            customElements.define(tag, window.childSpread.Element);
            document.body.append(frame);
            const delay = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
            const observe = (host: HTMLElement) => ({
              values: select(host, 'values').textContent,
              keys: select(host, 'keys').textContent,
              children: select(host, 'children').textContent,
              log: window.childSpread.log.splice(0),
            });
            await delay();
            const initialClaim = observe(claimed);
            const adopted =
              select(claimed, 'values') === previous && select(claimed, 'pick') === link;
            claimed.mode = 'B';
            await delay();
            link.click();
            const updated = observe(claimed);
            const retained =
              select(claimed, 'values') === previous && select(claimed, 'pick') === link;
            claimed.mode = 'C';
            await delay();
            link.click();
            const restored = observe(claimed);

            claimed.remove();
            claimed.mode = 'D';
            link.click();
            await delay();
            const disposed = window.childSpread.log.splice(0);
            document.body.append(claimed);
            await delay();
            select(claimed, 'pick').click();
            const reconnected = observe(claimed);
            const fresh = document.createElement(tag);
            document.body.append(fresh);
            await delay();
            const mount = observe(fresh);
            return {
              adopted,
              retained,
              initialClaim,
              updated,
              restored,
              disposed,
              reconnected,
              mount,
            };
          },
          { tag: TAG, markup },
        );
        const initial = {
          values: 'get-before-A/after-A/get-optional-A',
          keys: 'before,after,onPick,optional,children',
          children: 'A',
          log: snapshot('A'),
        };
        expect(result).toEqual({
          adopted: true,
          retained: true,
          initialClaim: initial,
          mount: initial,
          disposed: [],
          reconnected: {
            values: 'get-before-D/after-D/get-optional-D',
            keys: initial.keys,
            children: 'D',
            log: [...snapshot('C'), ...snapshot('D'), 'pick:D'],
          },
          updated: {
            values: 'get-before-B/after-B/-',
            keys: 'before,after,onPick,children',
            children: 'B',
            log: [...snapshot('B', false), 'pick:B'],
          },
          restored: {
            values: 'get-before-C/after-C/get-optional-C',
            keys: initial.keys,
            children: 'C',
            log: [...snapshot('C'), 'pick:C'],
          },
        });
        expect(errors).toEqual([]);
      } finally {
        await browser.close();
      }
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  },
  45_000,
);
