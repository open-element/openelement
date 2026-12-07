import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, firefox, webkit } from 'playwright';
import { build } from 'vite';
import { expect, test } from 'vitest';
import { element } from '../../src/vite.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

const TAG = 'oe-component-choice';
const source = (selection: string) => `
import { select } from './selection.js';
function A() { return <span id="a" tabindex={0}>A</span>; }
function B() { return <span id="b" tabindex={0}>B</span>; }
export const openElement = { tag: '${TAG}', hydrate: 'load', root: 'shadow', properties: { label: {} } };

export default function Counter(props: { label: string }) {
  const View = ${selection};
  return <section>
    <div id="snapshot">{props.label.length > 0
      ? <div>{props.label.length > 0 ? <View/> : null}</div>
      : null}</div>
    <div id="live">{props.label === 'a' ? <A/> : <B/>}</div>
  </section>;
}
`;
interface FixtureApi {
  Element: CustomElementConstructor;
  Counter__ssrHost: (props: { label: string }) => string;
  calls: string[];
  plain: (props: { label: string }) => string;
}
declare global {
  interface Window {
    componentChoice: FixtureApi;
  }
}

const engines = process.env.OE_BROWSER_MATRIX === 'full' ? [chromium, firefox, webkit] : [chromium];
const forms = [
  ['a conditional', 'select(props.label) ? A : B'],
  ['a finite map', "({ a: A, 'b': B } as const)[select(props.label) ? 'a' : 'b']"],
] as const;
test.each(
  engines.flatMap((engine) =>
    forms.map(([form, selection]) => [engine.name(), form, engine, selection] as const),
  ),
)(
  '%s chooses via %s once while direct JSX conditions can switch',
  async (_name, _form, engine, selection) => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'oe-component-choice-')));
    try {
      writeFileSync(join(root, 'counter.tsx'), source(selection));
      writeFileSync(
        join(root, 'selection.js'),
        `export const calls = [];
        export function select(label) { calls.push(label); return label === 'a'; }
        export function plain(props) {
          const A = () => 'A';
          const B = () => 'B';
          const select = label => label === 'a';
          const View = ${selection.replace(' as const', '')};
          return View();
        }`,
      );
      writeFileSync(
        join(root, 'entry.js'),
        "export { default as Element, Counter__ssrHost } from './counter.tsx'; export { calls, plain } from './selection.js';",
      );
      const compiled = join(REPO_ROOT, 'packages/element/src/internal/compiled');
      await build({
        root,
        configFile: false,
        logLevel: 'silent',
        plugins: [
          element({
            generatedElementSite: (id) =>
              id === 'counter.tsx' ? { tag: TAG, root: 'shadow' } : null,
          }),
        ],
        resolve: {
          alias: {
            '@openelement/element/internal/compiled/leaf-runtime': join(
              compiled,
              'leaf-runtime.ts',
            ),
            '@openelement/element/internal/compiled/generated-element/shell': join(
              compiled,
              'generated-element/shell.ts',
            ),
          },
        },
        build: {
          lib: {
            entry: 'entry.js',
            formats: ['es', 'iife'],
            fileName: (format) => (format === 'es' ? 'ssr.mjs' : 'browser.js'),
            name: 'componentChoice',
          },
        },
      });
      const server = (await import(pathToFileURL(join(root, 'dist/ssr.mjs')).href)) as FixtureApi;
      const plainA = server.plain({ label: 'a' });
      const plainB = server.plain({ label: 'b' });
      const markup = server.Counter__ssrHost({ label: 'a' });
      expect(server.calls).toEqual(['a']);

      const browser = await engine.launch();
      try {
        const page = await browser.newPage();
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.addScriptTag({ path: join(root, 'dist/browser.js') });
        const state = await page.evaluate(
          async ({ markup, tag, plainA, plainB }) => {
            const frame = document.createElement('div');
            frame.setHTMLUnsafe(markup);
            const claim = frame.firstElementChild as HTMLElement & { label: string };
            const before = claim.shadowRoot!.querySelector<HTMLElement>('#snapshot span')!;
            const initialLive = claim.shadowRoot!.querySelector('#live span');
            customElements.define(tag, window.componentChoice.Element);
            document.body.append(frame);
            const snapshot = () => claim.shadowRoot!.querySelector('#snapshot span');
            const live = () => claim.shadowRoot!.querySelector('#live span');
            const adopted = snapshot() === before && live() === initialLive;
            before.focus();
            claim.label = 'a';
            const sameArm = live() === initialLive;
            claim.label = 'b';
            await new Promise((resolve) => setTimeout(resolve, 0));
            const switched = live()?.textContent === plainB && live() !== initialLive;
            const stable = snapshot()?.textContent === plainA && snapshot() === before;
            const focused = claim.shadowRoot!.activeElement === before;
            claim.label = '';
            await new Promise((resolve) => setTimeout(resolve, 0));
            const released = !before.isConnected && snapshot() === null;
            claim.label = 'b';
            await new Promise((resolve) => setTimeout(resolve, 0));
            const reentered = snapshot()?.textContent === plainA && snapshot() !== before;
            const mount = Object.assign(document.createElement(tag), { label: 'b' });
            document.body.append(mount);
            return {
              adopted,
              sameArm,
              switched,
              stable,
              focused,
              released,
              reentered,
              freshText: mount.shadowRoot?.querySelector('#snapshot span')?.textContent,
              calls: window.componentChoice.calls,
            };
          },
          { markup, tag: TAG, plainA, plainB },
        );
        expect(errors).toEqual([]);
        expect(state).toEqual({
          adopted: true,
          sameArm: true,
          switched: true,
          stable: true,
          focused: true,
          released: true,
          reentered: true,
          freshText: plainB,
          calls: ['a', 'b'],
        });
      } finally {
        await browser.close();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  60_000,
);
