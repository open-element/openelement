/**
 * A nested custom-element host is an ownership boundary. The compiler excludes
 * it and its enclosing static subtree from the parent’s sibling directory so
 * the nested light root can claim its own markers. The runtime still rejects
 * nested directory markers inside a single directory. This suite executes the
 * mount and claim against a DOM shim and checks the emitted SSR string.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { RuntimeErrorCode } from '@openelement/protocol/errors';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import {
  GENERATED_LEAF_RUNTIME_SPECIFIER,
  generateLeafModule,
} from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import {
  openStaticSiblingDirectory,
  type DeclaredStaticNode,
} from '../../../element/src/internal/compiled/runtime/static-sibling-ranges.ts';
import { ELEMENT_CLASSIFIER as CLASSIFIER, REPO_ROOT } from './testlib/element-classifier.ts';
import { comment, element, text, type ClaimNode } from './testlib/claim-dom.ts';
import { loadGeneratedClaimBundle } from './testlib/generated-claim-bundle.ts';

const FILE = '/proj/src/page.tsx';

function generate(source: string): string {
  const front = compileFunctionModule(source, FILE, { importClassifier: CLASSIFIER });
  expect(front.diagnostics, front.diagnostics.map((item) => item.message).join('\n')).toEqual([]);
  const generated = generateLeafModule(front.module!);
  expect(
    generated.diagnostics,
    generated.diagnostics.map((item) => item.message).join('\n'),
  ).toEqual([]);
  return generated.module!;
}

/* ------------------------------------------------------------------------- *
 * A: the runtime directory rule stays strict.
 *
 * This is the measured refusal itself, reproduced with the real runtime module
 * and the real generated marker spelling. It is what the page claim hit; the
 * defect was the EMITTER asking the consumer to bracket a nested host, not the
 * consumer refusing a nested marker.
 * ------------------------------------------------------------------------- */

function declaredHost(tag: string): DeclaredStaticNode {
  return { kind: 'element', localName: tag, attributes: [], children: [] };
}

test('A: a directory that brackets a nested host interior still refuses the nested oe:r: marker', () => {
  // The exact wire the page's claim produced: form -> range 0 -> nested host
  // whose expansion carries its own range markers -> range end.
  const parent = element('form');
  parent.appendChild!(comment('oe:r:0'));
  const host = element('x-light');
  const inner = element('div');
  inner.appendChild!(comment('oe:r:0'));
  inner.appendChild!(element('label'));
  inner.appendChild!(comment('oe:/r:0'));
  host.appendChild!(inner);
  parent.appendChild!(host);
  parent.appendChild!(comment('oe:/r:0'));

  let caught: { code?: string; message?: string } | undefined;
  try {
    openStaticSiblingDirectory(
      parent,
      [[declaredHost('x-light')]],
      'fixtures/nested-host-directory',
    );
  } catch (error) {
    caught = error as { code?: string; message?: string };
  }
  expect(caught, 'the directory consumer must refuse a bracketed nested marker').toBeDefined();
  expect(caught!.code).toBe(RuntimeErrorCode.STATIC_RANGE_MISMATCH);
  expect(caught!.message).toContain('nested or mismatched marker "oe:r:0"');
});

/* ------------------------------------------------------------------------- *
 * B: the emitter no longer asks for that directory.
 * ------------------------------------------------------------------------- */

const PAGE_SOURCE = `function Page() {
  return (
    <main>
      <h1>zag combobox spike</h1>
      <form id='fruit-form' method='post'>
        <x-light machine-id='light-fruit'></x-light>
        <button id='submit-fruit' type='submit'>Submit fruit</button>
      </form>
    </main>
  );
}
`;

const INTRINSIC_CONTROL_SOURCE = `function Page() {
  return (
    <main>
      <h1>zag combobox spike</h1>
      <form id='fruit-form' method='post'>
        <em>light</em>
        <button id='submit-fruit' type='submit'>Submit fruit</button>
      </form>
    </main>
  );
}
`;

const LIGHT_SOURCE = `function Light() {
  return (
    <div class='zag-combobox-light'>
      <div class='zag-combobox' data-part='root'>
        <label class='zag-combobox-label' data-part='label'>Fruit</label>
        <div class='zag-combobox-control' data-part='control'>
          <input class='zag-combobox-input' data-part='input' name='fruit' />
          <button class='zag-combobox-trigger' data-part='trigger' type='button'>v</button>
        </div>
        <div class='zag-combobox-positioner' data-part='positioner'>
          <ul class='zag-combobox-content' data-part='content'>
            <li class='zag-combobox-item' data-part='item'>Apple</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
`;

describe('B: a nested custom-element host is never a static-sibling directory member', () => {
  test('SSR, mount, and claim never bracket a parent whose static children include a host', () => {
    const page = generate(PAGE_SOURCE);
    // No directory consumer at all: <form>'s two static children are claimed on
    // the ordinary cursor walk.
    expect(page).not.toContain('openStaticSiblingDirectory(');
    expect(page).not.toContain('claimStaticSiblingRange(');
    // No range markers in the mount or the SSR bytes.
    expect(page).not.toContain('rangeMarker(');
    expect(page).not.toContain('markerText(rangeMarker(');
    // The host is still claim content: its shell (tag + static seed) is checked.
    expect(page).toMatch(
      /localName \|\| __oe_\w+\.tagName \|\| ""\)\.toLowerCase\(\) !== "x-light"/,
    );
    // ...and the SSR still expands it through the ONE nested-host helper.
    expect(page).toContain('nestedHost(__oe_host, {');
  });

  test('direct slot siblings stay unbracketed in SSR, mount and claim', () => {
    const page = generate(`function Page() {
      return <x-panel><button slot="trigger">Open</button><p>Body</p><button slot="footer">Close</button></x-panel>;
    }`);
    expect(page).toContain('nestedHost(__oe_host, {');
    expect(page).not.toContain('openStaticSiblingDirectory(');
    expect(page).not.toContain('rangeMarker(');
  });

  test('an intrinsic wrapper inside a slot still owns its static children', () => {
    const page = generate(`function Page() {
      return <x-panel><section><i>A</i><b>B</b></section><p>End</p></x-panel>;
    }`);
    expect([...page.matchAll(/openStaticSiblingDirectory\(/g)]).toHaveLength(1);
    expect(page).toContain('emitComment(rangeMarker(0))');
  });

  test('a host at ANY depth refuses the directory for its enclosing static parent', () => {
    const deep = generate(`function Page() {
  return (
    <div>
      <p>a</p>
      <section><span><x-light></x-light></span></section>
    </div>
  );
}
`);
    expect(deep).not.toContain('openStaticSiblingDirectory(');
    expect(deep).not.toContain('rangeMarker(');
  });

  test('an intrinsic directory elsewhere is untouched: only the host-containing parent is refused', () => {
    const mixed = generate(`function Page() {
  return (
    <main>
      <ul><li>a</li><li>b</li></ul>
      <form><x-light></x-light><button>Submit</button></form>
    </main>
  );
}
`);
    // Exactly ONE directory remains — the intrinsic <ul>; the <form> whose
    // static children include the host is not one. The refusal is scoped to the
    // host-containing parent, not to the component.
    expect([...mixed.matchAll(/openStaticSiblingDirectory\(/g)]).toHaveLength(1);
    expect(mixed).toContain('emitComment(rangeMarker(0))');
  });

  test('a pure intrinsic static directory still takes the directory path (strictness preserved)', () => {
    const control = generate(INTRINSIC_CONTROL_SOURCE);
    expect(control).toContain('openStaticSiblingDirectory(');
    expect(control).toContain('emitComment(rangeMarker(0))');
    expect(control).toContain('claimStaticSiblingRange(');
    // The nested light island DOES keep its own ranges (its content is its own
    // claimed region; only the PAGE parent must not bracket it).
    const light = generate(LIGHT_SOURCE);
    expect(light).toContain('openStaticSiblingDirectory(');
    expect(light).toContain('emitComment(rangeMarker(0))');
  });
});

/* ------------------------------------------------------------------------- *
 * C: execute the generated page claim against a nested hydrated light host.
 *
 * The DOM is the generated MOUNT tree (the project's mount/SSR structural
 * contract), and the SSR STRING is asserted separately for the real marker
 * bytes: the nested light producer really does emit `oe:r:` into the page's
 * tree, which is what makes a bracketing page directory impossible.
 * ------------------------------------------------------------------------- */

interface ClaimProjection {
  nodes: ClaimNode[];
  dispose: (detach?: boolean) => void;
}

interface Loaded {
  createPageRecipe: (owner: unknown, host: unknown) => unknown;
  Page__ssr: (props: unknown, host: unknown) => string;
  createLightRecipe: (owner: unknown, host: unknown) => unknown;
  Light__ssr: () => string;
  claimRecipe: (owner: unknown, recipe: unknown, parent: ClaimNode) => ClaimProjection;
  insertRecipe: (owner: unknown, recipe: unknown, parent: ClaimNode) => ClaimProjection;
  LifetimeScope: new () => unknown;
}

function childByTag(parent: ClaimNode, tag: string): ClaimNode | undefined {
  return (parent.childNodes ?? []).find((child) => child.localName === tag);
}

function nodesSnapshot(node: ClaimNode): ClaimNode[] {
  return [...(node.childNodes ?? [])];
}

let loaded: Loaded;
let bundleDir = '';

beforeAll(async () => {
  const pageModule = generate(PAGE_SOURCE);
  const lightModule = generate(LIGHT_SOURCE);
  // The page no longer brackets the host, so only the light module carries the
  // directory consumer; both modules are bundled against the SAME real runtime.
  const dir = mkdtempSync(join(tmpdir(), 'oe-gap2-'));
  bundleDir = dir;
  loaded = await loadGeneratedClaimBundle<Loaded>(
    dir,
    { 'page.js': pageModule, 'light.js': lightModule },
    [
      "export { createPageRecipe, Page__ssr } from './page.js';",
      "export { createLightRecipe, Light__ssr } from './light.js';",
      `export { claimRecipe, insertRecipe } from ${JSON.stringify(GENERATED_LEAF_RUNTIME_SPECIFIER)};`,
      `export { LifetimeScope } from ${JSON.stringify(join(REPO_ROOT, 'packages/element/src/internal/compiled/lifetime-scope.ts'))};`,
    ],
  );
}, 60_000);

afterAll(() => {
  if (bundleDir !== '') rmSync(bundleDir, { recursive: true, force: true });
});

beforeEach(() => {
  (globalThis as { document?: unknown }).document = undefined;
});

/** Place the nested light host exactly where the expansion puts it. */
function buildPage(): { pageRoot: ClaimNode; host: ClaimNode; light: ClaimNode } {
  const doc = {
    createElement: (tag: string) => element(tag),
    createTextNode: (value: string) => text(value),
    createComment: (value: string) => comment(value),
  };
  (globalThis as { document?: unknown }).document = doc;

  const pageRoot = element('combobox-page');
  const pageOwner = new loaded.LifetimeScope();
  const pageRecipe = loaded.createPageRecipe(pageOwner, { bindings: {}, props: {} });
  const pageMounted = loaded.insertRecipe(pageOwner, pageRecipe, pageRoot);
  pageMounted.dispose(false);

  const main = childByTag(pageRoot, 'main')!;
  const form = childByTag(main, 'form')!;
  const host = childByTag(form, 'x-light')!;
  // The light root serializer's ownership marker: written by
  // serializeLightGeneratedHost in the real SSR string, reproduced here because
  // the mount producer never expands a nested host.
  host.setAttribute!('data-oe-light', '');

  const lightOwner = new loaded.LifetimeScope();
  const lightRecipe = loaded.createLightRecipe(lightOwner, { bindings: {}, props: {} });
  const lightMounted = loaded.insertRecipe(lightOwner, lightRecipe, host);
  const light = nodesSnapshot(host)[0]!;
  lightMounted.dispose(false);
  return { pageRoot, host, light };
}

describe('C: the generated page claim and the nested light claim own disjoint regions', () => {
  test('the generated SSR bytes really carry the nested light island ranges the page must not bracket', () => {
    const lightHtml = loaded.Light__ssr();
    expect(lightHtml).toContain('<!--oe:r:0-->');
    expect(lightHtml).toContain('<!--oe:/r:0-->');
    expect(lightHtml).toContain('<!--oe:r:2-->');

    const expander = (request: {
      tag: string;
      open: string;
      fallback: string;
    }): string | undefined => {
      if (request.tag !== 'x-light') return undefined;
      const open = request.open.replace(/>$/, ' data-oe-light>');
      return `${open}${lightHtml}</x-light>`;
    };
    const pageHtml = loaded.Page__ssr(undefined, { __oe_nestedHost: expander });
    // The page bytes no longer bracket the host: no range marker before it.
    expect(pageHtml).not.toContain('<!--oe:r:0--><x-light');
    expect(pageHtml).toContain('<x-light machine-id="light-fruit" data-oe-light>');
    // The nested island's OWN ranges are inside the host, in the page's tree —
    // which is exactly why the page must not open a directory across it.
    const hostAt = pageHtml.indexOf('<x-light');
    const hostEnd = pageHtml.indexOf('</x-light>');
    expect(hostAt).toBeGreaterThan(-1);
    expect(pageHtml.slice(hostAt, hostEnd)).toContain('<!--oe:r:0-->');
  });

  test('the page claim adopts the host shell and leaves the nested light region to its own claim', () => {
    const { pageRoot, host } = buildPage();
    const hostChildrenBefore = nodesSnapshot(host);
    const hostAttributesBefore = host.attributes!.length;

    const pageClaimOwner = new loaded.LifetimeScope();
    const pageRecipe = loaded.createPageRecipe(pageClaimOwner, { bindings: {}, props: {} });
    const pageClaimed = loaded.claimRecipe(pageClaimOwner, pageRecipe, pageRoot);

    expect(pageClaimed.nodes.map((node) => node.localName)).toEqual(['main']);
    expect(host.parentNode).not.toBeNull();
    expect(nodesSnapshot(host)).toEqual(hostChildrenBefore);
    expect(host.attributes!.length).toBe(hostAttributesBefore);

    // The nested light island's own claim now owns its content: its directory
    // ranges are consumed by IT, not by the page.
    const lightClaimOwner = new loaded.LifetimeScope();
    const lightRecipe = loaded.createLightRecipe(lightClaimOwner, { bindings: {}, props: {} });
    const lightClaimed = loaded.claimRecipe(lightClaimOwner, lightRecipe, host);
    expect(lightClaimed.nodes.map((node) => node.localName)).toEqual(['div']);
    expect(nodesSnapshot(host)).toEqual(hostChildrenBefore);
  });

  test('the page claim still fails closed on genuine intrinsic content mismatch', () => {
    const { pageRoot } = buildPage();
    const main = childByTag(pageRoot, 'main')!;
    const heading = childByTag(main, 'h1')!;
    (heading.childNodes![0] as ClaimNode).nodeValue = 'tampered';

    const owner = new loaded.LifetimeScope();
    const recipe = loaded.createPageRecipe(owner, { bindings: {}, props: {} });
    let caught: { code?: string; message?: string } | undefined;
    try {
      loaded.claimRecipe(owner, recipe, pageRoot);
    } catch (error) {
      caught = error as { code?: string; message?: string };
    }
    expect(caught, 'a tampered static text must still fail the page claim').toBeDefined();
    expect(String(caught!.code ?? caught!.message)).toContain('OEIR_LEAF_CLAIM_MISMATCH');
    expect(String(caught!.message)).toContain('static text at /0/0/0');
  });
});
