/**
 * Alpha19 final close — text that depends on a props member: which shapes
 * re-render after mount, and which are documented setup snapshots.
 *
 * ## What is pinned
 *
 * The seven authored shapes, exactly as the packed-consumer measurement wrote
 * them, do NOT share one contract:
 *
 * - the three DEFAULTED destructured parameters (`string`, `number`, `bool`)
 *   read their member directly in the JSX sink, so a post-mount property write
 *   MUST re-render the shadow root. A parameter default used to demote the
 *   whole parameter to a setup snapshot, which emitted `propDeps: []` and no
 *   `__oe_bindPropWrites(host, scope, ["label"], …)`, so the recipe subscribed
 *   to nothing;
 * - the four COMPONENT-LOCAL shapes (`booltext`, `guardelse`, `guardnested`,
 *   `guard-after`) bind `props.label` to a local during setup, so the sink
 *   depends on that local and a post-mount write must NOT change the DOM. That
 *   is the documented setup-snapshot contract, pinned by the accepted suite
 *   `generated-element.destructured-props.browser.test.ts` ("an ordinary
 *   derived local stays the documented setup snapshot") and by the task-list
 *   §2.1 `boolreq` row, and it is what the frozen packed receipt records for
 *   `booltext` ("component-local snapshot", DOM changed: false).
 *
 * A FRESH element with the property preset before connection re-runs setup, so
 * it renders the new value in all seven. That control proves the property
 * channel works and isolates each row to its own contract rather than to a
 * broken channel.
 *
 * ## Method
 *
 * Each island is compiled with `compileGeneratedElementIfAdmitted`, bundled by
 * a real Vite production build (bundling is the load step — a module that is
 * not valid JavaScript fails there), and driven in real Chromium: create the
 * element, preset `label`, connect, read the shadow text, write `label`, read
 * again after a macrotask, two animation frames and a 250 ms delay.
 *
 * No assertion reads the emitted text, the function model, a diagnostic list or
 * a byte golden. Every expectation is derived from the authored TSX's
 * native-JavaScript semantics and stated next to the assertion.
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
  /** The property value assigned BEFORE connection. */
  readonly initial: unknown;
  /** The property value written AFTER mount. */
  readonly next: unknown;
  /**
   * True when the sink reads the props member DIRECTLY, so the DOM must follow
   * a post-mount write; false when setup bound it to a component-local, so the
   * DOM must keep the setup value.
   */
  readonly reactive: boolean;
  /** The shadow-root text native JavaScript renders for `initial`. */
  readonly mounted: string;
  /** The shadow-root text native JavaScript renders for `next`. */
  readonly updated: string;
  /** The native-JavaScript derivation of `mounted`/`updated`. */
  readonly derivation: string;
}

const CASES: readonly Case[] = [
  {
    key: 'string',
    parameter: '{ label = "ready" }: { label?: string }',
    body: 'return <button>{label}</button>;',
    initial: 'a',
    next: 'b',
    reactive: true,
    mounted: 'a',
    updated: 'b',
    derivation:
      'native JS: const { label = "ready" } = { label: "a" } renders "a"; ' +
      'a re-run with { label: "b" } renders "b"',
  },
  {
    key: 'number',
    parameter: '{ label = 0 }: { label?: number }',
    body: 'return <button>{label}</button>;',
    initial: 1,
    next: 2,
    reactive: true,
    mounted: '1',
    updated: '2',
    derivation:
      'native JS: const { label = 0 } = { label: 1 } renders "1"; ' +
      'a re-run with { label: 2 } renders "2"',
  },
  {
    key: 'bool',
    parameter: '{ label = false }: { label?: boolean }',
    body: 'return <button>{String(label)}</button>;',
    initial: true,
    next: false,
    reactive: true,
    mounted: 'true',
    updated: 'false',
    derivation:
      'native JS: String(true) === "true" and String(false) === "false", so the ' +
      'mounted element renders "true" and a re-run with false renders "false"',
  },
  {
    key: 'booltext',
    parameter: 'props: { label: boolean }',
    body: 'const text = props.label ? "yes" : "no"; return <button>{text}</button>;',
    initial: true,
    next: false,
    reactive: false,
    mounted: 'yes',
    updated: 'no',
    derivation: 'native JS: `true ? "yes" : "no"` is "yes"; a re-run with label false is "no"',
  },
  {
    key: 'guardelse',
    parameter: 'props: { label: string }',
    body: 'let s = props.label; if (s === "x") s = "y"; else s = "z"; return <button>{s}</button>;',
    initial: 'x',
    next: 'q',
    reactive: false,
    mounted: 'y',
    updated: 'z',
    derivation:
      'native JS: s = "x" takes the consequent so s = "y"; a re-run with s = "q" ' +
      'takes the else arm so s = "z"',
  },
  {
    key: 'guardnested',
    parameter: 'props: { label: string }',
    body: 'let s = props.label; if (s === "x") { if (s.length > 0) s = "y"; } return <button>{s}</button>;',
    initial: 'x',
    next: 'q',
    reactive: false,
    mounted: 'y',
    updated: 'q',
    derivation:
      'native JS: s = "x" enters the outer guard and "x".length > 0 so s = "y"; ' +
      'a re-run with s = "q" skips the outer guard so s stays "q"',
  },
  {
    key: 'guard-after',
    parameter: 'props: { label: string }',
    body: 'let s = props.label; if (s === "x") s = "y"; const text = s.toUpperCase(); return <button>{text}</button>;',
    initial: 'x',
    next: 'q',
    reactive: false,
    mounted: 'Y',
    updated: 'Q',
    derivation:
      'native JS: s = "x" becomes "y" and text = "Y"; a re-run with s = "q" ' +
      'keeps "q" and text = "Q"',
  },
];

/** The authored module: the plain-object island sidecar plus the component. */
function islandSource(entry: Case): string {
  return (
    `export const openElement = { tag: "props-text-${entry.key}", root: "shadow", ` +
    `hydrate: "only", properties: { label: {} } };\n` +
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
    { site: { tag: `props-text-${entry.key}`, root: 'shadow' } },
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
async function observe(entry: Case): Promise<Observation> {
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
      async ({ tag, initial, next }) => {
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
        host.label = initial;
        document.body.append(host);
        await tick();
        const mounted = text(host);

        host.label = next;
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
      { tag: `props-text-${entry.key}`, initial: entry.initial, next: entry.next },
    )) as Observation;
    return { ...result, errors: [...result.errors, ...pageErrors] };
  } finally {
    await page.close();
  }
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'oe-props-member-text-rerender-'));
  for (const entry of CASES) {
    bundles.set(entry.key, await bundleCase(entry));
  }
  browser = await chromium.launch();
}, 300_000);

afterAll(async () => {
  await browser?.close();
  if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true });
});

describe('a props member read: a live sink read re-renders, a component-local read stays a setup snapshot', () => {
  test.each(CASES)(
    "$key: a post-mount property write follows the shape's own contract",
    async (entry) => {
      const seen = await observe(entry);
      // The mount render proves the harness loaded and ran the real element.
      expect(seen.mounted, `${entry.key}: the mount render — ${entry.derivation}`).toBe(
        entry.mounted,
      );
      // The property channel itself works: the write is accepted and readable.
      expect(seen.readback, `${entry.key}: the property write must be readable`).toBe(
        JSON.stringify(entry.next),
      );
      // A sink-direct read must follow the property; a read bound to a
      // component-local during setup must keep the setup value.
      const expected = entry.reactive ? entry.updated : entry.mounted;
      const contract = entry.reactive
        ? 'the sink reads the props member directly, so the DOM must follow the write'
        : 'setup bound the member to a component-local, so the DOM must keep the setup value';
      expect(seen.afterMacrotask, `${entry.key}: after one macrotask — ${contract}`).toBe(expected);
      expect(seen.afterFrames, `${entry.key}: after two animation frames — ${contract}`).toBe(
        expected,
      );
      expect(seen.afterDelay, `${entry.key}: after 250ms — ${contract}`).toBe(expected);
      expect(seen.errors, `${entry.key}: no page errors`).toEqual([]);
    },
    120_000,
  );

  test.each(CASES)(
    '$key: a FRESH element with the property preset renders the new value',
    async (entry) => {
      const seen = await observe(entry);
      expect(seen.fresh, `${entry.key}: fresh preset — ${entry.derivation}`).toBe(entry.updated);
      expect(seen.errors, `${entry.key}: no page errors`).toEqual([]);
    },
    120_000,
  );
});
