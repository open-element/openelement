import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { build } from 'vite';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { compileFixture } from './testlib/m08-browser-harness.ts';
import { LEAF_RUNTIME_ENTRY } from './testlib/generated-claim-bundle.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

const SOURCE = `
function Leaf({ caption: title, count, stats }) {
  return <aside><span id="child-title">{stats.note('childTitle', title)}</span><b>{stats.note('childCount', count)}</b></aside>;
}
function Middle(props) {
  return <Leaf caption={props.caption} count={props.n} stats={props.stats} />;
}
function Profile(props) {
  return <section>
    <h2>{props.stats.note('title', props.heading)}:{props.stats.note('count', props.count)}</h2>
    {props.stats.note('open', props.open) ? <p>Open</p> : <em>Closed</em>}
    <ul>{props.stats.note('items', props.items).map((item) => <li key={item.id + props.suffix}>{item.name}</li>)}</ul>
    <Middle caption={props.heading} n={props.count} stats={props.stats} />
    <button type="button" onClick={() => props.stats.note('event', props.heading)}>Read</button>
  </section>;
}
`;

interface Counters {
  title: number;
  count: number;
  open: number;
  items: number;
  childTitle: number;
  childCount: number;
  event: number;
}

interface ProfileHost extends HTMLElement {
  heading: string;
  count: number;
  stats: { note: <T>(name: keyof Counters, value: T) => T };
  suffix: string;
  items: Array<{ id: string; name: string }>;
  open: boolean;
}

declare global {
  interface Window {
    __fieldProps: {
      createProfileRecipe: unknown;
      Profile__ssr: (props: object) => string;
      defineGeneratedElement: (descriptor: object) => void;
    };
  }
}

let browser: Browser;
let bundle = '';

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oe-field-props-'));
  try {
    const fixture = compileFixture(SOURCE, '/proj/field-props.tsx');
    writeFileSync(join(dir, 'profile.js'), fixture.module);
    const entry = join(dir, 'entry.ts');
    const shell = join(
      REPO_ROOT,
      'packages/element/src/internal/compiled/generated-element/shell.ts',
    );
    writeFileSync(
      entry,
      `export { createProfileRecipe, Profile__ssr } from "./profile.js";\nexport { defineGeneratedElement } from ${JSON.stringify(shell)};\n`,
    );
    const result = await build({
      configFile: false,
      root: dir,
      logLevel: 'silent',
      resolve: { alias: { [GENERATED_LEAF_RUNTIME_SPECIFIER]: LEAF_RUNTIME_ENTRY } },
      build: {
        write: false,
        lib: { entry, formats: ['iife'], name: '__fieldProps', fileName: () => 'mod.js' },
      },
    });
    const output = Array.isArray(result)
      ? result[0]!.output
      : (result as { output: unknown[] }).output;
    const chunk = (output as Array<{ type: string; code?: string }>).find(
      ({ type }) => type === 'chunk',
    );
    if (chunk?.code === undefined) throw new Error('Field props browser build produced no chunk');
    bundle = chunk.code;
    browser = await chromium.launch();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

afterAll(() => browser?.close());

test.each(['mount', 'claim'] as const)(
  '%s narrows root and nested child prop refreshes',
  async (phase) => {
    const page = await browser.newPage();
    try {
      await page.addScriptTag({ content: bundle });
      const result = await page.evaluate((mode) => {
        const api = window.__fieldProps;
        const zero = {
          title: 0,
          count: 0,
          open: 0,
          items: 0,
          childTitle: 0,
          childCount: 0,
          event: 0,
        };
        const counts: Counters = { ...zero };
        let eventValue = '';
        const stats: ProfileHost['stats'] = {
          note(name, value) {
            counts[name] += 1;
            if (name === 'event') eventValue = String(value);
            return value;
          },
        };
        const readCounts = () => {
          const current = { ...counts };
          Object.assign(counts, zero);
          return current;
        };
        const tag = 'oe-field-props-profile';
        const host = document.createElement(tag) as ProfileHost;
        const init = {
          heading: 'First',
          count: 1,
          stats,
          suffix: '',
          open: true,
          items: [{ id: 'a', name: 'One' }],
        };
        Object.assign(host, init);
        if (mode === 'claim') host.innerHTML = api.Profile__ssr(init);
        const adopted = host.querySelector('li');
        document.body.append(host);
        api.defineGeneratedElement({
          tag,
          properties: [
            { name: 'heading', type: 'string' },
            { name: 'count', type: 'number' },
            { name: 'stats', type: 'object', attribute: null, default: () => ({}) },
            { name: 'suffix', type: 'string' },
            { name: 'open', type: 'boolean' },
            { name: 'items', type: 'array', attribute: null, default: () => [] },
          ],
          createRecipe: api.createProfileRecipe,
        });
        const heading = host.querySelector('h2')!;
        const childTitle = host.querySelector('#child-title')!;
        const item = host.querySelector('li')!;
        const adoptedInPlace = mode === 'mount' || adopted === item;
        readCounts();
        host.heading = 'Second';
        const titleWrite = readCounts();
        const afterTitle = [heading.textContent, childTitle.textContent];
        // The key’s separate props read must survive the list dependency merge.
        host.suffix = '-next';
        const keyWrite = readCounts();
        const itemReplaced = host.querySelector('li') !== item;
        const childText = Array.from(childTitle.childNodes).find(
          (node) => node.nodeType === Node.TEXT_NODE,
        )!;
        childText.textContent = 'outside edit';
        host.heading = 'Third';
        const repaired = childTitle.textContent;
        readCounts();
        host.querySelector('button')!.click();
        const event = readCounts();
        host.remove();
        host.heading = 'Fourth';
        const detached = readCounts();
        document.body.append(host);
        const reconnected = [
          host.querySelector('h2') === heading,
          heading.textContent,
          childTitle.textContent,
        ];
        readCounts();
        host.heading = 'Fifth';
        const afterReconnect = readCounts();
        return {
          zero,
          adoptedInPlace,
          titleWrite,
          afterTitle,
          keyWrite,
          itemReplaced,
          repaired,
          event,
          eventValue,
          detached,
          reconnected,
          afterReconnect,
        };
      }, phase);
      const titleWrite = { ...result.zero, title: 1, childTitle: 1 };
      expect(result.adoptedInPlace).toBe(true);
      expect(result.titleWrite).toEqual(titleWrite);
      expect(result.afterTitle).toEqual(['Second:1', 'Second']);
      expect(result.keyWrite).toEqual({ ...result.zero, items: 1 });
      expect(result.itemReplaced).toBe(true);
      expect(result.repaired).toBe('Third');
      expect(result.event).toEqual({ ...result.zero, event: 1 });
      expect(result.eventValue).toBe('Third');
      expect(result.detached).toEqual(result.zero);
      expect(result.reconnected).toEqual([true, 'Fourth:1', 'Fourth']);
      expect(result.afterReconnect).toEqual(titleWrite);
    } finally {
      await page.close();
    }
  },
);
