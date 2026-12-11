import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { RuntimeErrorCode } from '@openelement/protocol/errors';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { comment, element, text, type ClaimNode } from './testlib/claim-dom.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';
import { loadGeneratedClaimBundle } from './testlib/generated-claim-bundle.ts';
import { generatedModule } from './generated-leaf.claim.browser-testlib.ts';

const SOURCE = `
function Roots(props) { return <><p>one</p><p>two</p></>; }
function Leaf(props) { return <i>leaf</i>; }
function MountOnly(props) {
  return <div>{true ? <section><p>a</p><p>b</p></section> : <section><Leaf /></section>}</div>;
}`;

interface Projection {
  nodes: readonly ClaimNode[];
  dispose(detach?: boolean): void;
}

interface Loaded {
  createRootsRecipe(owner: unknown, host: unknown): unknown;
  createMountOnlyRecipe(owner: unknown, host: unknown): unknown;
  claimRecipe(owner: unknown, recipe: unknown, parent: ClaimNode): Projection;
  insertRecipe(owner: unknown, recipe: unknown, parent: ClaimNode): Projection;
  LifetimeScope: new () => unknown;
}

let loaded: Loaded;
let bundleDir: string;

beforeAll(async () => {
  bundleDir = mkdtempSync(join(tmpdir(), 'oe-generated-directory-'));
  loaded = await loadGeneratedClaimBundle<Loaded>(
    bundleDir,
    { 'leaf.js': generatedModule(SOURCE) },
    [
      "export { createRootsRecipe, createMountOnlyRecipe } from './leaf.js';",
      `export { claimRecipe, insertRecipe } from ${JSON.stringify(GENERATED_LEAF_RUNTIME_SPECIFIER)};`,
      `export { LifetimeScope } from ${JSON.stringify(join(REPO_ROOT, 'packages/element/src/internal/compiled/lifetime-scope.ts'))};`,
    ],
  );
}, 60_000);

afterAll(() => {
  if (bundleDir !== undefined) rmSync(bundleDir, { recursive: true, force: true });
});

afterEach(() => vi.unstubAllGlobals());

function mountedRoots() {
  vi.stubGlobal('document', {
    createElement: element,
    createTextNode: text,
    createComment: comment,
  });
  const parent = element('div');
  const owner = new loaded.LifetimeScope();
  const recipe = loaded.createRootsRecipe(owner, { bindings: {}, props: {} });
  const mounted = loaded.insertRecipe(owner, recipe, parent);
  const nodes = [...parent.childNodes!];
  expect(mounted.nodes).toEqual(nodes);
  mounted.dispose(false);
  return { parent, nodes, claim: () => loaded.claimRecipe(owner, recipe, parent) };
}

test('failure in the second directory range lets the generated claim retry both ranges', () => {
  const { parent, nodes, claim } = mountedRoots();
  expect(nodes.map((node) => node.localName ?? node.nodeValue)).toEqual([
    'oe:r:0',
    'p',
    'oe:/r:0',
    'oe:r:1',
    'p',
    'oe:/r:1',
  ]);

  const secondText = nodes[4]!.firstChild!;
  secondText.nodeValue = 'different';
  for (let attempt = 0; attempt < 2; attempt += 1) {
    expect(claim).toThrow(
      expect.objectContaining({
        code: RuntimeErrorCode.STATIC_RANGE_MISMATCH,
        message: expect.stringContaining('static-seed'),
      }),
    );
    expect(parent.childNodes).toEqual(nodes);
    expect(secondText.nodeValue).toBe('different');
  }

  secondText.nodeValue = 'two';
  const claimed = claim();
  expect(claimed.nodes).toEqual([nodes[1], nodes[4]]);
  expect(claimed.nodes[0]).toBe(nodes[1]);
  expect(claimed.nodes[1]).toBe(nodes[4]);
  expect(claim).toThrow(/consumed:/);
  claimed.dispose(false);
  expect(parent.childNodes).toEqual(nodes);
});

test('a reentered generated claim fails as busy and releases the reservation', () => {
  const { parent, nodes, claim } = mountedRoots();
  const firstText = nodes[1]!.firstChild!;
  const original = Object.getOwnPropertyDescriptor(firstText, 'nodeValue')!;
  Object.defineProperty(firstText, 'nodeValue', { configurable: true, get: claim });
  try {
    expect(claim).toThrow(
      expect.objectContaining({
        code: RuntimeErrorCode.STATIC_RANGE_MISMATCH,
        message: expect.stringContaining('busy:'),
      }),
    );
    expect(parent.childNodes).toEqual(nodes);
  } finally {
    Object.defineProperty(firstText, 'nodeValue', original);
  }
  const claimed = claim();
  expect(claimed.nodes[0]).toBe(nodes[1]);
  expect(claimed.nodes[1]).toBe(nodes[4]);
  claimed.dispose(false);
});

test('a generated root directory refuses a non-HTML parent with the directory error', () => {
  const parent = element('div', null);
  const owner = new loaded.LifetimeScope();
  const recipe = loaded.createRootsRecipe(owner, { bindings: {}, props: {} });
  expect(() => loaded.claimRecipe(owner, recipe, parent)).toThrow(
    expect.objectContaining({
      code: RuntimeErrorCode.STATIC_RANGE_MISMATCH,
      message: expect.stringContaining('parent:'),
    }),
  );
  expect(parent.childNodes).toEqual([]);
});

test('mixed text, one child, insertion sites, and excluded parents do not start a directory', () => {
  for (const body of [
    '<div>hello<p>a</p></div>',
    '<div><p>only</p></div>',
    '<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>',
  ]) {
    expect(generatedModule(`function Example(props) { return ${body}; }`), body).not.toContain(
      'emitComment(rangeMarker(',
    );
  }
  const slotted = generatedModule(
    'function Slot(props) { const item = <span>x</span>; return <div>{item}<p>a</p></div>; }',
  );
  expect(slotted).not.toContain('emitComment(rangeMarker(');
  expect(slotted).toContain('insertRecipe(');
});

test('mount-only static siblings do not leave unused directory markers in the DOM', () => {
  vi.stubGlobal('document', {
    createElement: element,
    createTextNode: text,
    createComment: comment,
  });
  const parent = element('div');
  const owner = new loaded.LifetimeScope();
  const recipe = loaded.createMountOnlyRecipe(owner, { bindings: {}, props: {} });
  const mounted = loaded.insertRecipe(owner, recipe, parent);
  const section = mounted.nodes[0]!.childNodes!.find((node) => node.localName === 'section')!;
  expect(section.childNodes!.map((node) => node.localName)).toEqual(['p', 'p']);
  expect(section.childNodes!.map((node) => node.firstChild!.nodeValue)).toEqual(['a', 'b']);
  mounted.dispose(true);
});
