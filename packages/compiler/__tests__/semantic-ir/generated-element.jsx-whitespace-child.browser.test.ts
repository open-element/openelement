/**
 * A newline-free whitespace-only JSX child keeps its own text node alongside
 * a sibling slot. Check node identity across mount, SSR parsing and claim.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { buildGeneratedChunk } from './testlib/generated-claim-bundle.ts';

interface Case {
  readonly key: string;
  readonly tag: string;
  /** The component body, verbatim — the whitespace IS the subject under test. */
  readonly body: string;
  /** The `<li>` text native JSX renders for `['a', 'b']`. */
  readonly mounted: readonly string[];
  /** The `<li>` text native JSX renders for `['c', 'd']`. */
  readonly updated: readonly string[];
  /** The JSX derivation of `mounted`/`updated`. */
  readonly derivation: string;
}

const PROPERTIES = 'label: { attribute: false, default: [] }';

/**
 * `{i} {v}` on ONE line: the single U+0020 has no newline, so JSX emits
 * it as its own text child. `['a','b']` renders `0 a` / `1 b`; `['c','d']`
 * renders `0 c` / `1 d`.
 */
const INLINE_SPACE: Case = {
  key: 'inline-space',
  tag: 'oe-jsx-space-inline',
  body: 'return <ul>{props.label.map((v, i) => <li key={v}>{i} {v}</li>)}</ul>;',
  mounted: ['0 a', '1 b'],
  updated: ['0 c', '1 d'],
  derivation:
    'JSX keeps a whitespace-only text child that has NO newline: `{i} {v}` is ' +
    '`{i}` + " " + `{v}`, so i=0,v="a" renders "0 a"',
};

/**
 * CONTROL — the SAME separator spread over three lines. Every whitespace-only
 * run now contains a newline, so JSX drops all of them and the `<li>` renders
 * `0a` / `1b`. A fix that only special-cases the inline shape would break this.
 */
const NEWLINE_SPACE: Case = {
  key: 'newline-space',
  tag: 'oe-jsx-space-newline',
  body:
    'return <ul>{props.label.map((v, i) => <li key={v}>' +
    '\n      {i}' +
    '\n      {v}' +
    '\n    </li>)}</ul>;',
  mounted: ['0a', '1b'],
  updated: ['0c', '1d'],
  derivation:
    'JSX drops a whitespace-only text child that CONTAINS a newline: the three ' +
    'runs between `>`, `{i}`, `{v}` and `</li>` all vanish, so i=0,v="a" renders "0a"',
};

/**
 * CONTROL — no whitespace child at all. `{i}{v}` is two adjacent expression
 * slots with nothing between them, so the `<li>` renders `0a` / `1b`.
 */
const NO_SPACE: Case = {
  key: 'no-space',
  tag: 'oe-jsx-space-none',
  body: 'return <ul>{props.label.map((v, i) => <li key={v}>{i}{v}</li>)}</ul>;',
  mounted: ['0a', '1b'],
  updated: ['0c', '1d'],
  derivation: 'no text child exists between the two expression slots, so i=0,v="a" renders "0a"',
};

/**
 * the same inline space on a PLAIN element (no list, no mapper). The
 * child walk is shared, so the defect is not list-specific; a fix scoped to
 * list-entry templates would leave this red.
 */
const PLAIN_INLINE_SPACE: Case = {
  key: 'plain-inline-space',
  tag: 'oe-jsx-space-plain',
  body: 'return <p>{props.label[0]} {props.label[1]}</p>;',
  mounted: ['a b'],
  updated: ['c d'],
  derivation:
    'JSX keeps the newline-free " " between the two expression slots, so ' +
    '{label[0]}="a" and {label[1]}="b" render "a b"',
};

const ALL_CASES: readonly Case[] = [INLINE_SPACE, NEWLINE_SPACE, NO_SPACE, PLAIN_INLINE_SPACE];

function islandSource(entry: Case): string {
  return (
    `export const openElement = { tag: "${entry.tag}", root: "shadow", hydrate: "only", ` +
    `properties: { ${PROPERTIES} } };\n` +
    `export default function Counter(props: { label: string[] }) { ${entry.body} }\n`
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

async function bundleCase(entry: Case): Promise<string> {
  const compiled = compileGeneratedElementIfAdmitted(
    islandSource(entry),
    `/proj/${entry.key}/counter.tsx`,
    { site: { tag: entry.tag, root: 'shadow' } },
  );
  expect(compiled, `${entry.key}: the generated-element lane must own the module`).not.toBeNull();
  const island = join(tempDir, `${entry.key}-island.js`);
  const entryFile = join(tempDir, `${entry.key}-entry.js`);
  writeFileSync(island, compiled!.code);
  writeFileSync(entryFile, `export { default as Element } from './${entry.key}-island.js';`);
  const chunk = await buildGeneratedChunk(tempDir, entryFile, '__oeApi');
  return chunk.code;
}

interface Observation {
  readonly mounted: readonly string[];
  readonly updated: readonly string[];
  /** The raw text-node values of the first rendered row, before the update. */
  readonly firstRowTextNodes: readonly string[];
  readonly errors: readonly string[];
}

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
      async ({ tag }) => {
        const api = (window as unknown as { __oeApi: { Element: CustomElementConstructor } })
          .__oeApi;
        customElements.define(tag, api.Element);
        const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
        const rows = (host: HTMLElement): string[] => {
          const root = host.shadowRoot;
          if (root === null) return [];
          const found = root.querySelectorAll('li');
          if (found.length > 0) return [...found].map((node) => node.textContent ?? '');
          const paragraph = root.querySelector('p');
          return paragraph === null ? [] : [paragraph.textContent ?? ''];
        };

        const host = document.createElement(tag) as HTMLElement & { label: unknown };
        host.label = ['a', 'b'];
        document.body.append(host);
        await tick();
        const mounted = rows(host);

        const firstRow =
          host.shadowRoot?.querySelector('li') ?? host.shadowRoot?.querySelector('p');
        const firstRowTextNodes =
          firstRow === null || firstRow === undefined
            ? []
            : [...firstRow.childNodes]
                .filter((node) => node.nodeType === 3)
                .map((node) => node.nodeValue ?? '');

        host.label = ['c', 'd'];
        await tick();
        const updated = rows(host);
        return {
          mounted,
          updated,
          firstRowTextNodes,
          errors: (window as unknown as { __oeErrors: string[] }).__oeErrors,
        };
      },
      { tag: entry.tag },
    )) as Observation;
    return { ...result, errors: [...result.errors, ...pageErrors] };
  } finally {
    await page.close();
  }
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'oe-jsx-whitespace-child-'));
  for (const entry of ALL_CASES) {
    bundles.set(entry.key, await bundleCase(entry));
  }
  browser = await chromium.launch();
}, 300_000);

afterAll(async () => {
  await browser?.close();
  if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true });
});

async function checkRows(entry: Case): Promise<readonly string[]> {
  const seen = await observe(entry);
  expect(seen.mounted, `${entry.key}: mounted — ${entry.derivation}`).toEqual(entry.mounted);
  expect(seen.updated, `${entry.key}: after the list update`).toEqual(entry.updated);
  expect(seen.errors, `${entry.key}: no page errors`).toEqual([]);
  return seen.firstRowTextNodes;
}

describe('a whitespace-only JSX text child follows the JSX newline rule', () => {
  test.each([INLINE_SPACE, PLAIN_INLINE_SPACE])(
    '$key: a newline-free whitespace-only child renders as its own text node',
    async (entry) => {
      expect(
        await checkRows(entry),
        `${entry.key}: the newline-free " " must be its own text node`,
      ).toContain(' ');
    },
    120_000,
  );

  test.each([NEWLINE_SPACE, NO_SPACE])(
    '$key: a control shape renders with NO space between the two values',
    async (entry) => {
      const reason =
        entry === NEWLINE_SPACE
          ? 'newline: no whitespace child survives'
          : 'none: no whitespace child exists';
      expect(await checkRows(entry), reason).not.toContain(' ');
    },
    120_000,
  );
});
