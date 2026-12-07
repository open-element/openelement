/**
 * Alpha19 close-out RED — a props-parameter DEFAULT silently demotes every
 * sink-direct destructured read to a setup snapshot, so a post-mount property
 * write never re-renders.
 *
 * ## What is pinned
 *
 * Three of the packed-consumer measurement's "no re-render" inputs are real
 * defects, and they share ONE root cause: the authored parameter default
 * (`{ label = "ready" }`) makes the WHOLE props parameter classify as
 * `snapshot`, so its bindings stop being live props members. The compiled
 * module then declares the read as a host binding
 * (`__oe_requireRootSetup("label")`), never sets `requiresPropsChanged`, and
 * emits `propDeps: []` — the recipe subscribes to nothing, so no property write
 * can refresh the DOM. A parameter WITHOUT a default keeps the live
 * `props.<member>` lowering and DOES re-render; that contrast is the isolating
 * control.
 *
 * ## Why only three of the seven
 *
 * The other four measured inputs (`booltext`, `guardelse`, `guardnested`,
 * `guard-after`) bind `props.label` to a COMPONENT-LOCAL first
 * (`const text = props.label ? … : …`, `let s = props.label; …`). That is the
 * documented setup-snapshot contract, pinned by the accepted browser suite
 * `generated-element.destructured-props.browser.test.ts` ("an ordinary derived
 * local stays the documented setup snapshot", asserted in real Chromium) and by
 * the task-list §2.1 `boolreq` row ("keep plain local snapshot semantics"). They
 * are covered here by CONTRACT PINS that pass today, so this file cannot be
 * satisfied by a fix that makes every props read reactive.
 *
 * ## Method
 *
 * Every expectation is derived from the authored TSX's native-JavaScript
 * semantics and stated next to the assertion. The island is compiled with
 * `compileGeneratedElementIfAdmitted`, bundled with a real Vite production
 * build (bundling is the load step — an emitted module that is not valid
 * JavaScript fails there), and driven in real Chromium. No assertion reads the
 * emitted text, the function model, a diagnostic list or a byte golden.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { build } from 'vite';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { GENERATED_ELEMENT_SHELL_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { LEAF_RUNTIME_ENTRY } from './testlib/generated-claim-bundle.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

const SHELL_ENTRY = join(
  REPO_ROOT,
  'packages/element/src/internal/compiled/generated-element/shell.ts',
);

/** One authored island, in the exact shape the packed consumer measured. */
interface Case {
  /** Stable key; also the temp-module name and the custom-element tag suffix. */
  readonly key: string;
  /** The component's props parameter, verbatim. */
  readonly parameter: string;
  /** The component body, verbatim. */
  readonly body: string;
  /** The sidecar `properties` table entry for `label`. */
  readonly properties: string;
  /** The property value assigned BEFORE connection; `undefined` leaves it unset. */
  readonly initial: unknown;
  /** The property value written AFTER mount. */
  readonly next: unknown;
  /** The shadow-root text native JavaScript renders for `initial`. */
  readonly mounted: string;
  /** The shadow-root text native JavaScript renders for `next`. */
  readonly updated: string;
  /** The native-JavaScript derivation of `mounted`/`updated`. */
  readonly derivation: string;
}

/**
 * The three DEFAULTED destructured parameters.
 *
 * `string` — `Counter({ label: "updated" })` evaluates `const { label = "ready" }
 * = { label: "updated" }`, so `label` is `"updated"` and `<button>{label}</button>`
 * renders `updated`. `Counter({})` renders the parameter default, `ready`.
 */
const LIVE_CASES: readonly Case[] = [
  {
    key: 'string',
    parameter: '{ label = "ready" }: { label?: string }',
    body: 'return <button>{label}</button>;',
    properties: 'label: {}',
    initial: undefined,
    next: 'updated',
    mounted: 'ready',
    updated: 'updated',
    derivation:
      'native JS: const { label = "ready" } = {} renders "ready"; ' +
      'const { label = "ready" } = { label: "updated" } renders "updated"',
  },
  {
    key: 'number',
    parameter: '{ label = 0 }: { label?: number }',
    body: 'return <button>{label}</button>;',
    properties: 'label: {}',
    initial: undefined,
    next: 9,
    mounted: '0',
    updated: '9',
    derivation:
      'native JS: const { label = 0 } = {} renders "0"; ' +
      'const { label = 0 } = { label: 9 } renders "9"',
  },
  {
    key: 'bool',
    parameter: '{ label = false }: { label?: boolean }',
    body: 'return <button>{String(label)}</button>;',
    properties: 'label: {}',
    initial: undefined,
    next: true,
    mounted: 'false',
    updated: 'true',
    derivation:
      'native JS: String(false) === "false"; String(true) === "true" — ' +
      'so an unset label renders "false" and a written `true` renders "true"',
  },
];

/**
 * The isolating control: the SAME shape with NO parameter default. The
 * destructured-parameter contract lowers this to the live `props.label` read,
 * so it re-renders today. If this ever goes red, the defect has moved and the
 * three rows above are no longer attributable to the default.
 */
const NO_DEFAULT_CASE: Case = {
  key: 'no-default',
  parameter: '{ label }: { label: string }',
  body: 'return <button>{label}</button>;',
  properties: 'label: {}',
  initial: 'a',
  next: 'b',
  mounted: 'a',
  updated: 'b',
  derivation: 'native JS: const { label } = { label: "a" } renders "a"; { label: "b" } renders "b"',
};

/**
 * The four component-local rows. `props.label` is read ONCE, into a local, so
 * the JSX sink's dependency is that local and the DOM must keep the setup
 * value. These pass today and must keep passing.
 */
const SNAPSHOT_CASES: readonly Case[] = [
  {
    key: 'booltext',
    parameter: 'props: { label: boolean }',
    body: 'const text = props.label ? "yes" : "no"; return <button>{text}</button>;',
    properties: 'label: {}',
    initial: true,
    next: false,
    mounted: 'yes',
    updated: 'yes',
    derivation:
      'native JS: setup runs ONCE — `const text = true ? "yes" : "no"` is "yes", and the ' +
      'sink reads `text`, never `props.label`, so a later `label = false` cannot change it',
  },
  {
    key: 'guardelse',
    parameter: 'props: { label: string }',
    body: 'let s = props.label; if (s === "x") s = "y"; else s = "z"; return <button>{s}</button>;',
    properties: 'label: {}',
    initial: 'x',
    next: 'q',
    mounted: 'y',
    updated: 'y',
    derivation:
      'native JS: setup runs ONCE — `let s = "x"` then `s = "y"`, and the sink reads `s`, ' +
      'so a later `label = "q"` cannot reach it (a fresh call would render "z")',
  },
  {
    key: 'guardnested',
    parameter: 'props: { label: string }',
    body: 'let s = props.label; if (s === "x") { if (s.length > 0) s = "y"; } return <button>{s}</button>;',
    properties: 'label: {}',
    initial: 'x',
    next: 'q',
    mounted: 'y',
    updated: 'y',
    derivation:
      'native JS: setup runs ONCE — `s = "x"`, `s.length > 0` is true so `s = "y"`, and the ' +
      'sink reads `s`, so a later `label = "q"` cannot reach it',
  },
  {
    key: 'guard-after',
    parameter: 'props: { label: string }',
    body: 'let s = props.label; if (s === "x") s = "y"; const text = s.toUpperCase(); return <button>{text}</button>;',
    properties: 'label: {}',
    initial: 'x',
    next: 'q',
    mounted: 'Y',
    updated: 'Y',
    derivation:
      'native JS: setup runs ONCE — `s = "y"` then `text = "Y"`, and the sink reads `text`, ' +
      'so a later `label = "q"` cannot reach it (a fresh call would render "Q")',
  },
];

const ALL_CASES: readonly Case[] = [...LIVE_CASES, NO_DEFAULT_CASE, ...SNAPSHOT_CASES];

/** The authored module: the plain-object island sidecar plus the component. */
function islandSource(entry: Case): string {
  return (
    `export const openElement = { tag: "proof-${entry.key}", root: "shadow", hydrate: "only", ` +
    `properties: { ${entry.properties} } };\n` +
    `export default function Counter(${entry.parameter}) { ${entry.body} }\n`
  );
}

const PAGE_SETUP = `
  window.__oeErrors = [];
  window.addEventListener('error', (event) => {
    window.__oeErrors.push(event.error && event.error.message ? event.error.message : event.message);
  });
`;

let browser: Browser;
let tempDir = '';
const bundles = new Map<string, string>();

/** Compile one island and bundle it with a real Vite production build. */
async function bundleCase(entry: Case): Promise<string> {
  const compiled = compileGeneratedElementIfAdmitted(
    islandSource(entry),
    `/proj/${entry.key}/counter.tsx`,
    { site: { tag: `proof-${entry.key}`, root: 'shadow' } },
  );
  expect(compiled, `${entry.key}: the generated-element lane must own the module`).not.toBeNull();
  const island = join(tempDir, `${entry.key}-island.js`);
  const entryFile = join(tempDir, `${entry.key}-entry.js`);
  writeFileSync(island, compiled!.code);
  writeFileSync(entryFile, `export { default as Element } from './${entry.key}-island.js';`);
  const result = await build({
    configFile: false,
    root: tempDir,
    logLevel: 'silent',
    resolve: {
      alias: {
        [GENERATED_LEAF_RUNTIME_SPECIFIER]: LEAF_RUNTIME_ENTRY,
        [GENERATED_ELEMENT_SHELL_SPECIFIER]: SHELL_ENTRY,
      },
    },
    build: {
      write: false,
      minify: false,
      lib: {
        entry: entryFile,
        formats: ['iife'],
        name: '__oeApi',
        fileName: () => `${entry.key}.js`,
      },
    },
  });
  const output = (
    Array.isArray(result) ? result[0]!.output : (result as { output: unknown[] }).output
  ) as Array<{ type: string; code?: string }>;
  const chunk = output.find((item) => item.type === 'chunk');
  if (chunk?.code === undefined) throw new Error(`the ${entry.key} build produced no chunk`);
  return chunk.code;
}

interface Observation {
  readonly mounted: string;
  readonly afterMacrotask: string;
  readonly afterFrames: string;
  readonly afterDelay: string;
  readonly readback: string;
  readonly fresh: string;
  readonly errors: readonly string[];
}

/** Mount one element, write the property, and record what the shadow root shows. */
async function observe(entry: Case, useAttribute: boolean): Promise<Observation> {
  const code = bundles.get(entry.key);
  if (code === undefined) throw new Error(`no bundle for ${entry.key}`);
  const page = await browser.newPage();
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  try {
    await page.setContent('<!doctype html><html><body></body></html>');
    await page.addScriptTag({ content: code });
    await page.addScriptTag({ content: PAGE_SETUP });
    const result = (await page.evaluate(
      async ({ tag, initial, hasInitial, next, useAttribute }) => {
        const api = (window as unknown as { __oeApi: { Element: CustomElementConstructor } })
          .__oeApi;
        customElements.define(tag, api.Element);
        const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
        const frames = (): Promise<void> =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          );
        const text = (host: HTMLElement): string => host.shadowRoot?.textContent ?? '';

        const host = document.createElement(tag) as HTMLElement & { label: unknown };
        if (hasInitial) host.label = initial;
        document.body.append(host);
        await tick();
        const mounted = text(host);

        if (useAttribute) host.setAttribute('label', String(next));
        else host.label = next;
        await tick();
        const afterMacrotask = text(host);
        await frames();
        const afterFrames = text(host);
        await new Promise((resolve) => setTimeout(resolve, 250));
        const afterDelay = text(host);
        const readback = JSON.stringify(host.label) ?? 'undefined';

        // Control: a FRESH element with the property preset before connection.
        const fresh = document.createElement(tag) as HTMLElement & { label: unknown };
        fresh.label = next;
        document.body.append(fresh);
        await tick();
        await frames();
        return {
          mounted,
          afterMacrotask,
          afterFrames,
          afterDelay,
          readback,
          fresh: text(fresh),
          errors: (window as unknown as { __oeErrors: string[] }).__oeErrors,
        };
      },
      {
        tag: `proof-${entry.key}`,
        initial: entry.initial === undefined ? null : entry.initial,
        hasInitial: entry.initial !== undefined,
        next: entry.next,
        useAttribute,
      },
    )) as Observation;
    return { ...result, errors: [...result.errors, ...pageErrors] };
  } finally {
    await page.close();
  }
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'oe-param-default-reactivity-'));
  for (const entry of ALL_CASES) {
    bundles.set(entry.key, await bundleCase(entry));
  }
  browser = await chromium.launch();
}, 300_000);

afterAll(async () => {
  await browser?.close();
  if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true });
});

describe('a defaulted destructured props parameter keeps its sink-direct read live', () => {
  test.each(LIVE_CASES)(
    '$key: a post-mount property write re-renders the shadow root',
    async (entry) => {
      const seen = await observe(entry, false);
      // The mount render proves the harness loaded and ran the real element.
      expect(seen.mounted, `${entry.key}: the mount render — ${entry.derivation}`).toBe(
        entry.mounted,
      );
      // The property channel itself works: the write is accepted and readable.
      expect(seen.readback, `${entry.key}: the property write must be readable`).toBe(
        JSON.stringify(entry.next),
      );
      // THE DEFECT: the DOM must follow the property.
      expect(seen.afterMacrotask, `${entry.key}: after one macrotask — ${entry.derivation}`).toBe(
        entry.updated,
      );
      expect(seen.afterFrames, `${entry.key}: after two animation frames`).toBe(entry.updated);
      expect(seen.afterDelay, `${entry.key}: after 250ms`).toBe(entry.updated);
      expect(seen.errors, `${entry.key}: no page errors`).toEqual([]);
    },
    120_000,
  );

  test.each(LIVE_CASES)(
    '$key: a FRESH element with the property preset before connection renders the new value',
    async (entry) => {
      const seen = await observe(entry, false);
      expect(seen.fresh, `${entry.key}: fresh preset — ${entry.derivation}`).toBe(entry.updated);
      expect(seen.errors, `${entry.key}: no page errors`).toEqual([]);
    },
    120_000,
  );

  test('string: the ATTRIBUTE channel does not re-render either', async () => {
    const entry = LIVE_CASES[0]!;
    const seen = await observe(entry, true);
    expect(seen.mounted, 'the mount render').toBe(entry.mounted);
    expect(seen.afterDelay, `attribute write — ${entry.derivation}`).toBe(entry.updated);
    expect(seen.errors, 'no page errors').toEqual([]);
  }, 120_000);

  test('a destructured parameter with NO default stays live (isolating control)', async () => {
    const seen = await observe(NO_DEFAULT_CASE, false);
    expect(seen.mounted, NO_DEFAULT_CASE.derivation).toBe(NO_DEFAULT_CASE.mounted);
    expect(seen.afterDelay, NO_DEFAULT_CASE.derivation).toBe(NO_DEFAULT_CASE.updated);
    expect(seen.errors, 'no page errors').toEqual([]);
  }, 120_000);
});

describe('a props read bound to a component-local keeps its setup snapshot', () => {
  test.each(SNAPSHOT_CASES)(
    '$key: a post-mount property write must NOT change the shadow root',
    async (entry) => {
      const seen = await observe(entry, false);
      expect(seen.mounted, `${entry.key}: the mount render — ${entry.derivation}`).toBe(
        entry.mounted,
      );
      expect(seen.afterDelay, `${entry.key}: the setup snapshot — ${entry.derivation}`).toBe(
        entry.updated,
      );
      // The setup snapshot is not a broken property channel: the value IS stored.
      expect(seen.readback, `${entry.key}: the property write must be readable`).toBe(
        JSON.stringify(entry.next),
      );
      // …and a fresh element re-runs setup, so it shows the new value.
      expect(seen.fresh, `${entry.key}: a fresh element re-runs setup`).not.toBe(entry.mounted);
      expect(seen.errors, `${entry.key}: no page errors`).toEqual([]);
    },
    120_000,
  );
});
