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
  GuardLocals__ssr: (props: Props) => string;
  GuardLocals__ssrHost: (props: Props) => string;
  trace: string[];
}

declare global {
  interface Window {
    guardLocals: BuiltCounter;
  }
}

async function buildFixture(dir: string, source: string): Promise<void> {
  const island = join(dir, 'island.tsx');
  const capture = join(dir, 'capture.ts');
  writeFileSync(island, source);
  writeFileSync(capture, CAPTURE);
  expect(
    typeCheckEmittedModule(source, island, {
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
    "export { default as Element, GuardLocals__ssr, GuardLocals__ssrHost } from './island.tsx';\n" +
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
      await buildFixture(dir, AUTHORED);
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

const FALLTHROUGH = `
function defineIslandConfig<T>(config: T): T { return config; }
export const openElement = defineIslandConfig({
  tag: 'oe-guard-locals',
  hydrate: 'load',
  root: 'shadow',
  properties: {
    a: { default: false },
    flags: { attribute: false, default: { b: false } },
  },
});

export default function GuardLocals(props: { a: boolean; flags: { b: boolean } }) {
  if (props.a) {
    if (props.flags.b) return <p id="early">both</p>;
  }
  return <span id="continuation">fallback</span>;
}
`;

test.each(engines.map((engine) => [engine.name(), engine] as const))(
  '%s nested fallthrough keeps its continuation and short-circuits the second guard',
  async (_name, engine) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'oe-guard-fallthrough-')));
    try {
      await buildFixture(dir, FALLTHROUGH);
      const server = (await import(pathToFileURL(join(dir, 'dist/ssr.mjs')).href)) as {
        GuardLocals__ssr: (props: { a: boolean; flags: { b: boolean } }) => string;
        GuardLocals__ssrHost: (props: { a: boolean; flags: { b: boolean } }) => string;
      };
      const skipped = {
        get b(): boolean {
          throw new Error('right guard read despite false left guard');
        },
      };
      expect(server.GuardLocals__ssr({ a: false, flags: skipped })).toContain('id="continuation"');
      const markup = server.GuardLocals__ssrHost({ a: false, flags: { b: false } });
      expect(markup).toContain('id="continuation"');
      expect(server.GuardLocals__ssrHost({ a: true, flags: { b: true } })).toContain('id="early"');

      const browser = await engine.launch();
      try {
        const page = await browser.newPage();
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.addScriptTag({ path: join(dir, 'dist/browser.js') });
        const seen = await page.evaluate(
          async ({ tag, markup }) => {
            const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
            let reads = 0;
            const flags = (b: boolean) => ({
              get b() {
                reads++;
                return b;
              },
            });
            const frame = document.createElement('div');
            frame.setHTMLUnsafe(markup);
            const claimed = frame.firstElementChild as HTMLElement & {
              a: boolean;
              flags: { b: boolean };
            };
            const adopted = claimed.shadowRoot!.querySelector('#continuation')!;
            customElements.define(tag, window.guardLocals.Element);
            claimed.flags = flags(false);
            claimed.a = true;
            document.body.append(frame);
            await tick();
            const sameOnClaim = claimed.shadowRoot!.querySelector('#continuation') === adopted;
            const claimReads = reads;
            claimed.a = false;
            await tick();
            const sameAfterShortCircuit =
              claimed.shadowRoot!.querySelector('#continuation') === adopted;
            const shortCircuitReads = reads;
            claimed.a = true;
            await tick();
            const sameAfterInnerFalse =
              claimed.shadowRoot!.querySelector('#continuation') === adopted;
            const innerFalseReads = reads;
            claimed.flags = flags(true);
            await tick();
            return {
              sameOnClaim,
              sameAfterShortCircuit,
              sameAfterInnerFalse,
              claimReads,
              shortCircuitReads,
              innerFalseReads,
              finalReads: reads,
              text: claimed.shadowRoot!.textContent,
            };
          },
          { tag: TAG, markup },
        );
        expect(errors).toEqual([]);
        expect(seen).toEqual({
          sameOnClaim: true,
          sameAfterShortCircuit: true,
          sameAfterInnerFalse: true,
          claimReads: 1,
          shortCircuitReads: 1,
          innerFalseReads: 2,
          finalReads: 3,
          text: 'both',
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

const TEMPLATE_RETURN = `
export const openElement = {
  tag: 'oe-guard-locals', hydrate: 'load', root: 'shadow',
  properties: { mode: { default: 'A' } },
};

export default function GuardLocals(props: {mode: string}) {
  if (props.mode === 'A') return \`prefix-\${props.mode}\`;
  return <p>{props.mode}</p>;
}
`;

test.each(engines.map((engine) => [engine.name(), engine] as const))(
  '%s renders an untagged template return in SSR, mount and claim',
  async (_name, engine) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'oe-template-return-')));
    try {
      await buildFixture(dir, TEMPLATE_RETURN);
      const server = (await import(pathToFileURL(join(dir, 'dist/ssr.mjs')).href)) as BuiltCounter;
      const reads: string[] = [];
      const props = {
        get mode() {
          reads.push('mode');
          return reads.length === 1 ? 'A' : '<interpolated>';
        },
        label: '',
        empty: false,
      };
      expect(server.GuardLocals__ssr(props)).toContain('prefix-&lt;interpolated&gt;');
      expect(reads).toEqual(['mode', 'mode']);
      const markup = server.GuardLocals__ssrHost({ mode: 'A', label: '', empty: false });
      expect(markup).toContain('prefix-A');

      const browser = await engine.launch();
      try {
        const page = await browser.newPage();
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.addScriptTag({ path: join(dir, 'dist/browser.js') });
        const result = await page.evaluate(
          async ({ markup, tag }) => {
            const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
            const frame = document.createElement('div');
            frame.setHTMLUnsafe(markup);
            const claimed = frame.firstElementChild as HTMLElement & { mode: string };
            const root = claimed.shadowRoot!;
            const textNode = () =>
              [...root.childNodes].find((node) => node.nodeType === Node.TEXT_NODE);
            const original = textNode();
            customElements.define(tag, window.guardLocals.Element);
            document.body.append(frame);
            const fresh = document.createElement(tag);
            document.body.append(fresh);
            await tick();
            const initial = [root.textContent, fresh.shadowRoot!.textContent];
            const adopted = original !== undefined && textNode() === original;
            claimed.mode = '<other>';
            await tick();
            const changed = [root.textContent, root.innerHTML];
            claimed.mode = 'A';
            await tick();
            return { initial, adopted, changed, returned: root.textContent };
          },
          { markup, tag: TAG },
        );
        expect(result.initial).toEqual(['prefix-A', 'prefix-A']);
        expect(result.adopted).toBe(true);
        expect(result.changed[0]).toBe('<other>');
        expect(result.changed[1]).toContain('<p>');
        expect(result.changed[1]).toContain('&lt;other&gt;');
        expect(result.returned).toBe('prefix-A');
        expect(errors).toEqual([]);
      } finally {
        await browser.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  45_000,
);

const assignmentSource = (body: string) => `
import { capture } from './capture.ts';
export const openElement = {
  tag: 'oe-guard-locals', hydrate: 'load', root: 'shadow',
  properties: { active: { default: '' }, fallback: { default: 'waiting' } },
};

export default function GuardLocals(props: { active: string; fallback: string }) {
  ${body}
}
`;

const assignments = `let label = capture('initialize', String('re')).value;
    label += capture('assign', 'ady').value;
    label ||= capture('skip', 'skipped').value;
    return <button>{capture('return', label).value}:{props.fallback}</button>;`;
const assignmentBodies = [
  {
    location: 'returning block',
    body: `const label = 'outer';
  if (props.active) {
    ${assignments}
  }
  return <p>{label}:{props.fallback}</p>;`,
  },
  {
    location: 'top-level continuation',
    body: `if (!props.active) return <p>outer:{props.fallback}</p>;
  ${assignments}`,
  },
];

test.each(
  engines.flatMap((engine) =>
    assignmentBodies.map(({ body, location }) => [engine.name(), location, engine, body] as const),
  ),
)(
  '%s runs assignments in a %s during SSR, mount, claim and branch changes',
  async (_name, _location, engine, body) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'oe-guard-assignment-')));
    const sequence = [
      'initialize:call',
      'initialize:get:re',
      'assign:call',
      'assign:get:ady',
      'return:call',
      'return:get:ready',
    ];
    try {
      await buildFixture(dir, assignmentSource(body));
      const server = (await import(pathToFileURL(join(dir, 'dist/ssr.mjs')).href)) as {
        GuardLocals__ssrHost: (props: { active: string; fallback: string }) => string;
        trace: string[];
      };
      const markup = server.GuardLocals__ssrHost({ active: 'initial', fallback: 'waiting' });
      expect(markup).toContain('ready');
      expect(server.trace.splice(0)).toEqual(sequence);
      expect(server.GuardLocals__ssrHost({ active: '', fallback: 'waiting' })).toContain('outer');
      expect(server.trace.splice(0)).toEqual([]);

      const browser = await engine.launch();
      try {
        const page = await browser.newPage();
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.addScriptTag({ path: join(dir, 'dist/browser.js') });
        const result = await page.evaluate(
          ({ tag, markup }) => {
            type Host = HTMLElement & { active: string; fallback: string };
            const { Element, trace } = window.guardLocals;
            const wrapper = document.createElement('div');
            wrapper.setHTMLUnsafe(markup);
            document.body.append(wrapper);
            const claimed = wrapper.firstElementChild as Host;
            const existing = claimed.shadowRoot!.querySelector('button');
            customElements.define(tag, Element);
            const claim = trace.splice(0);
            const adopted =
              existing !== null && existing === claimed.shadowRoot!.querySelector('button');

            const mounted = document.createElement(tag) as Host;
            mounted.active = 'initial';
            wrapper.append(mounted);
            const mount = trace.splice(0);

            function exercise(host: Host) {
              const root = host.shadowRoot!;
              const first = root.querySelector('button');
              host.active = 'still-active';
              host.fallback = 'changed';
              const updated = root.textContent;
              const retained = first !== null && root.querySelector('button') === first;
              host.active = '';
              const fallback = root.textContent;
              const inactive = trace.splice(0);
              host.active = 'reentered';
              return {
                retained,
                updated,
                fallback,
                inactive,
                text: root.textContent,
                reentry: trace.splice(0),
              };
            }

            return { adopted, claim, mount, updates: [exercise(claimed), exercise(mounted)] };
          },
          { tag: TAG, markup },
        );
        expect(errors).toEqual([]);
        expect(result.adopted).toBe(true);
        expect(result.claim).toEqual(sequence);
        expect(result.mount).toEqual(sequence);
        for (const update of result.updates) {
          expect(update).toEqual({
            retained: true,
            updated: 'ready:changed',
            fallback: 'outer:changed',
            inactive: [],
            text: 'ready:changed',
            reentry: sequence,
          });
        }
      } finally {
        await browser.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  45_000,
);

test.each(engines.map((engine) => [engine.name(), engine] as const))(
  '%s mutable setup preserves ordered reads, short-circuiting, and claim identity',
  async (_name, engine) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'oe-setup-condition-')));
    const authored =
      AUTHORED.slice(0, AUTHORED.indexOf('export default function')) +
      `
export default function GuardLocals(props: { mode: string; label: string; empty: boolean }) {
  let label = capture('start', props.label).value;
  const before = capture('before', label).value;
  if (props.mode === 'discount' && capture('gate', label).value === 'x') {
    if (props.empty) label = capture('adjust', 'y').value;
  } else {
    label = capture('full', before).value;
  }
  const read = () => label;
  return <button id="result">{before}:{read()}</button>;
}`;
    const traceFor = (...pairs: [string, string][]) =>
      pairs.flatMap(([name, value]) => [name + ':call', name + ':get:' + value]);
    const adjusted = traceFor(['start', 'x'], ['before', 'x'], ['gate', 'x'], ['adjust', 'y']);
    const full = traceFor(['start', 'x'], ['before', 'x'], ['full', 'x']);
    try {
      await buildFixture(dir, authored);
      const server = (await import(pathToFileURL(join(dir, 'dist/ssr.mjs')).href)) as BuiltCounter;
      const props = { mode: 'discount', label: 'x', empty: true };
      const markup = server.GuardLocals__ssrHost(props);
      expect(server.trace.splice(0)).toEqual(adjusted);
      server.GuardLocals__ssr({ ...props, mode: 'normal' });
      expect(server.trace.splice(0)).toEqual(full);

      const browser = await engine.launch();
      try {
        const page = await browser.newPage();
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.addScriptTag({ path: join(dir, 'dist/browser.js') });
        const result = await page.evaluate(
          async ({ tag, markup, props }) => {
            const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
            const api = window.guardLocals;
            const frame = document.createElement('div');
            frame.setHTMLUnsafe(markup);
            const claim = frame.firstElementChild as HTMLElement & Props;
            const adopted = claim.shadowRoot!.querySelector('#result')!;
            const serverText = adopted.textContent;
            customElements.define(tag, api.Element);
            document.body.append(frame);
            await tick();
            const claimTrace = api.trace.splice(0);
            const claimedText = adopted.textContent;
            const sameNode = claim.shadowRoot!.querySelector('#result') === adopted;

            const mount = Object.assign(document.createElement(tag), { ...props, mode: 'normal' });
            document.body.append(mount);
            await tick();
            const mountTrace = api.trace.splice(0);
            const node = mount.shadowRoot!.querySelector('#result')!;
            const mountedText = node.textContent;
            claim.label = 'new';
            mount.mode = 'discount';
            await tick();
            return {
              serverText,
              claimedText,
              sameNode,
              claimTrace,
              mountedText,
              mountTrace,
              afterText: [adopted.textContent, node.textContent],
              afterTrace: api.trace,
            };
          },
          { tag: TAG, markup, props },
        );
        expect(errors).toEqual([]);
        expect(result).toEqual({
          serverText: 'x:y',
          claimedText: 'x:y',
          sameNode: true,
          claimTrace: adjusted,
          mountedText: 'x:x',
          mountTrace: full,
          afterText: ['x:y', 'x:x'],
          afterTrace: [],
        });
      } finally {
        await browser.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  60_000,
);
