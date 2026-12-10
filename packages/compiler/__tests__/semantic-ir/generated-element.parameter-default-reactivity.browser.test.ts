/**
 * A direct read of a destructured prop stays live, including when a parameter
 * default supplied its first value. A component-local read runs once at setup.
 * A fresh element with the new value distinguishes a snapshot from a broken
 * property channel. Each observation uses its own Chromium page.
 */
import { afterAll, beforeAll, expect, test } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { bundleGeneratedIsland } from './testlib/generated-claim-bundle.ts';

const shapes = {
  string: {
    parameter: '{ label = "ready" }: { label?: string }',
    body: 'return <button>{label}</button>;',
  },
  number: {
    parameter: '{ label = 0 }: { label?: number }',
    body: 'return <button>{label}</button>;',
  },
  bool: {
    parameter: '{ label = false }: { label?: boolean }',
    body: 'return <button>{String(label)}</button>;',
  },
  'no-default': {
    parameter: '{ label }: { label: string }',
    body: 'return <button>{label}</button>;',
  },
  booltext: {
    parameter: 'props: { label: boolean }',
    body: 'const text = props.label ? "yes" : "no"; return <button>{text}</button>;',
  },
  guardelse: {
    parameter: 'props: { label: string }',
    body: 'let s = props.label; if (s === "x") s = "y"; else s = "z"; return <button>{s}</button>;',
  },
  guardnested: {
    parameter: 'props: { label: string }',
    body: 'let s = props.label; if (s === "x") { if (s.length > 0) s = "y"; } return <button>{s}</button>;',
  },
  'guard-after': {
    parameter: 'props: { label: string }',
    body: 'let s = props.label; if (s === "x") s = "y"; const text = s.toUpperCase(); return <button>{text}</button>;',
  },
};

type Label = string | number | boolean;
interface Case {
  key: keyof typeof shapes;
  initial: Label | undefined;
  next: Label;
  mounted: string;
  fresh: string;
  attribute?: boolean;
}

const live: Case[] = [
  { key: 'string', initial: undefined, next: 'updated', mounted: 'ready', fresh: 'updated' },
  {
    key: 'string',
    initial: undefined,
    next: 'updated',
    mounted: 'ready',
    fresh: 'updated',
    attribute: true,
  },
  { key: 'number', initial: undefined, next: 9, mounted: '0', fresh: '9' },
  { key: 'bool', initial: undefined, next: true, mounted: 'false', fresh: 'true' },
  { key: 'string', initial: 'a', next: 'b', mounted: 'a', fresh: 'b' },
  { key: 'number', initial: 1, next: 2, mounted: '1', fresh: '2' },
  { key: 'bool', initial: true, next: false, mounted: 'true', fresh: 'false' },
  { key: 'no-default', initial: 'a', next: 'b', mounted: 'a', fresh: 'b' },
];

const snapshots: Case[] = [
  { key: 'booltext', initial: true, next: false, mounted: 'yes', fresh: 'no' },
  { key: 'guardelse', initial: 'x', next: 'q', mounted: 'y', fresh: 'z' },
  { key: 'guardnested', initial: 'x', next: 'q', mounted: 'y', fresh: 'q' },
  { key: 'guard-after', initial: 'x', next: 'q', mounted: 'Y', fresh: 'Q' },
];

let browser: Browser;
const bundles = new Map<string, string>();

beforeAll(async () => {
  for (const [key, { parameter, body }] of Object.entries(shapes)) {
    const tag = `proof-${key}`;
    const source = `
      export const openElement = { tag: "${tag}", root: "shadow", hydrate: "only", properties: { label: {} } };
      export default function Counter(${parameter}) { ${body} }
    `;
    const compiled = compileGeneratedElementIfAdmitted(source, `/proj/${key}/counter.tsx`, {
      site: { tag, root: 'shadow' },
    });
    if (!compiled) throw new Error(`${key}: expected generated-element admission`);
    bundles.set(key, await bundleGeneratedIsland(compiled, '__oeApi'));
  }
  browser = await chromium.launch();
}, 300_000);

afterAll(async () => {
  await browser?.close();
});

const PAGE_SETUP = `
  window.__oeErrors = [];
  window.addEventListener('error', (event) => {
    window.__oeErrors.push(event.error && event.error.message ? event.error.message : event.message);
  });
`;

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

for (const [contract, cases] of [
  ['live', live],
  ['snapshot', snapshots],
] as const) {
  for (const entry of cases) {
    const channel = entry.attribute ? 'attribute' : 'property';
    test(`${contract} ${entry.key}: ${channel} write from ${entry.initial} to ${entry.next} and fresh mount`, async () => {
      const seen = await observe(entry, channel === 'attribute');
      const expected = contract === 'live' ? entry.fresh : entry.mounted;
      expect(seen.errors).toEqual([]);
      expect(seen.mounted).toBe(entry.mounted);
      expect(seen.readback).toBe(JSON.stringify(entry.next));
      expect(seen.afterMacrotask).toBe(expected);
      expect(seen.afterFrames).toBe(expected);
      expect(seen.afterDelay).toBe(expected);
      expect(seen.fresh).toBe(entry.fresh);
    }, 120_000);
  }
}
