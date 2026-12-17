/** M12 S2 with the authored Board shared by the source acceptance test. */

import { strict as assert } from 'node:assert';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import { S2_BOARD } from '../../packages/compiler/__tests__/semantic-ir/testlib/s2-board.ts';
import { assertAuthoredSourceMap } from './consumer-packaged-source-maps.ts';
import { runConsumerOrThrow } from './consumer-packaged-process.ts';

type Item = { id: string; label: string };
type Cell<T> = { value: T };
type Owner = { dispose(detach?: boolean): void };
export type Resources = {
  owners: number;
  regions: number;
  projections: number;
  rangeCleanups: number;
  subscriptions: number;
  unsubscribed: number;
};
export type Harness = {
  LifetimeScope: new () => Owner;
  signal<T>(value: T): Cell<T>;
  runtimeProbe: { snapshot(): Resources; reset(): void };
  createBoardRecipe(owner: Owner, host: object): unknown;
  createCompositionRecipe(owner: Owner, host: object): unknown;
  claimRecipe(owner: Owner, recipe: unknown, parent: Node): Owner;
  insertRecipe(owner: Owner, recipe: unknown, parent: Node): Owner;
};

export const initial: Item[] = [
  { id: 'a', label: 'A' },
  { id: 'c', label: 'C' },
];

export async function buildPackedBoard(author: string, consumer: string): Promise<void> {
  // Keep the Board's authored body identical to the source acceptance test. The
  // rest of the same module supplies the standalone island policy and the
  // composition sites that the controlled recipe harness claims alongside it.
  await writeFile(
    join(author, 'packed-board.tsx'),
    `${S2_BOARD}
function defineIslandConfig(config) { return config; }
export const openElement = defineIslandConfig({tag: 'packed-board', hydrate: 'load', ssr: true, root: 'shadow'});

function Frame(props) {
  return <main>{props.children}{props.children}</main>;
}

function Composition(props) {
  const label = signal('x');
  const value = <i class="reused">{label.value}</i>;
  return <article>
    {value}{value}
    <Frame><b class="projected">{label.value}</b></Frame>
  </article>;
}
`,
  );
  await writeFile(
    join(author, 'board-browser.js'),
    `import Board, {createBoardRecipe, createCompositionRecipe} from './packed-board.tsx';
import {signal} from '@openelement/element';
import {LifetimeScope} from './node_modules/@openelement/element/src/internal/compiled/lifetime-scope.js';
import {claimRecipe, insertRecipe} from './node_modules/@openelement/element/src/internal/compiled/runtime/recipe.js';
import {runtimeProbe} from './node_modules/@openelement/element/src/internal/compiled/runtime/observability.js';
window.__packedS2 = {createBoardRecipe, createCompositionRecipe, signal, LifetimeScope, claimRecipe, insertRecipe, runtimeProbe};
customElements.define('packed-board', Board);
`,
  );
  await writeFile(
    join(author, 'board-ssr.js'),
    `export {Board__ssr, Board__ssrHost, Composition__ssr} from './packed-board.tsx';\n`,
  );
  await writeFile(
    join(author, 'vite.board.config.js'),
    `import {element} from '@openelement/compiler/vite';
export default ({isSsrBuild}) => ({
  plugins: [
    element({generatedElementSite: (id) => id === 'packed-board.tsx' ? {tag: 'packed-board', root: 'shadow'} : null}),
    {name:'packed-board-boundary', generateBundle(){if(!isSsrBuild) for(const id of this.getModuleIds()){
      if(/compiler|router\\/src\\/(?:vite|cli)|node:/.test(id))this.error('Browser tooling leak: '+id);
    }}},
  ],
  ssr: {noExternal: true},
  build: isSsrBuild
    ? {ssr:'board-ssr.js',outDir:'board-ssr',rollupOptions:{output:{entryFileNames:'board-ssr.js'}}}
    : {outDir:'board-browser',sourcemap:true,lib:{entry:'board-browser.js',formats:['es'],fileName:'board'}},
});`,
  );
  const vite = ['node_modules/vite/bin/vite.js', 'build', '--config', 'vite.board.config.js'];
  await runConsumerOrThrow('node', vite, author);
  await runConsumerOrThrow('node', [...vite, '--ssr', 'board-ssr.js'], author);
  const map = JSON.parse(await readFile(join(author, 'board-browser/board.js.map'), 'utf8'));
  assertAuthoredSourceMap(map, 'packed-board.tsx', 10);

  const ssr = (await import(pathToFileURL(join(author, 'board-ssr/board-ssr.js')).href)) as {
    Board__ssr(props: object, host: object): string;
    Board__ssrHost(): string;
    Composition__ssr(props: object, host: object): string;
  };
  const board = ssr.Board__ssr(
    {},
    {
      bindings: { items: { value: initial }, open: { value: true }, count: { value: 0 } },
    },
  );
  const composition = ssr.Composition__ssr({}, { bindings: { label: { value: 'x' } } });
  const boardHost = ssr.Board__ssrHost();
  assert.ok(
    boardHost.includes(`<template shadowrootmode="open">${board}</template>`),
    'the public host producer emits the same Board inside a declarative shadow root',
  );
  assert.match(board, /<!--oe:k:s:61--><li><!--oe:t:0-->A/);
  assert.match(composition, /class="reused"/);

  await writeFile(
    join(consumer, 'board.js'),
    await readFile(join(author, 'board-browser/board.js')),
  );
  await writeFile(join(consumer, 'board.js.map'), JSON.stringify(map));
  await writeFile(
    join(consumer, 'board-upgrade.html'),
    `<!doctype html><meta charset="utf-8">${boardHost}`,
  );
  await writeFile(
    join(consumer, 'board.html'),
    `<!doctype html><meta charset="utf-8">
<div id="board">${board}</div>
<div id="peer">${board}</div>
<div id="composition">${composition}</div>
<div id="invalid-board">${board}</div>
<div id="mount"></div>
<script type="module" src="/board.js"></script>`,
  );
}

export async function provePackedBoardUpgrade(page: Page, origin: string): Promise<void> {
  const response = await page.goto(`${origin}/board-upgrade`);
  assert.strictEqual(response?.status(), 200);
  const input = page.locator('packed-board #board-field');
  assert.strictEqual(await input.inputValue(), 'server');
  await input.fill('draft typed before upgrade');
  await page.evaluate(() => {
    const host = document.querySelector('packed-board')!;
    const shadow = host.shadowRoot!;
    const field = shadow.querySelector<HTMLInputElement>('#board-field')!;
    field.setSelectionRange(2, 8);
    const errors: string[] = [];
    window.addEventListener('error', (event) => errors.push(event.message));
    const mutations: MutationRecord[] = [];
    const observer = new MutationObserver((records) => mutations.push(...records));
    const observation = { subtree: true, childList: true, attributes: true, characterData: true };
    observer.observe(host, observation);
    observer.observe(shadow, observation);
    Object.assign(window, {
      boardUpgrade: {
        host,
        shadow,
        field,
        errors,
        mutations,
        observer,
        beforeUpgrade: customElements.get('packed-board') === undefined,
        html: shadow.innerHTML,
        rows: [...shadow.querySelectorAll('li')],
      },
    });
  });
  await page.addScriptTag({ url: `${origin}/board.js`, type: 'module' });
  const adoption = await page.evaluate(() => {
    const evidence = (
      window as unknown as {
        boardUpgrade: {
          host: Element;
          shadow: ShadowRoot;
          field: HTMLInputElement;
          errors: string[];
          mutations: MutationRecord[];
          observer: MutationObserver;
          beforeUpgrade: boolean;
          html: string;
          rows: HTMLLIElement[];
        };
      }
    ).boardUpgrade;
    const { host, shadow, field, errors, mutations, observer, beforeUpgrade, html, rows } =
      evidence;
    const mutationCount = mutations.length + observer.takeRecords().length;
    observer.disconnect();
    const ctor = customElements.get('packed-board');
    return {
      errors,
      beforeUpgrade,
      upgraded: ctor !== undefined && host instanceof ctor,
      sameHost: document.querySelector('packed-board') === host,
      sameRoot: host.shadowRoot === shadow,
      sameInput: shadow.querySelector('#board-field') === field,
      sameRows: [...shadow.querySelectorAll('li')].every((row, i) => row === rows[i]),
      sameBytes: shadow.innerHTML === html,
      mutationCount,
      focus: shadow.activeElement === field,
      selection: [field.selectionStart, field.selectionEnd],
      value: field.value,
      attributeValue: field.getAttribute('value'),
    };
  });
  assert.deepStrictEqual(
    adoption,
    {
      errors: [],
      beforeUpgrade: true,
      upgraded: true,
      sameHost: true,
      sameRoot: true,
      sameInput: true,
      sameRows: true,
      sameBytes: true,
      mutationCount: 0,
      focus: true,
      selection: [2, 8],
      value: 'draft typed before upgrade',
      attributeValue: 'server',
    },
    'native upgrade claims the Board in place and keeps the pre-upgrade input state',
  );
  await input.fill('draft typed after upgrade');
  assert.strictEqual(await input.inputValue(), 'draft typed after upgrade');
  assert.deepStrictEqual(await page.locator('packed-board li').allTextContents(), ['A: 1', 'C: 1']);
}
