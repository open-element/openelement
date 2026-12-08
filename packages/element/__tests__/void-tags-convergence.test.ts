/**
 * VOID_TAGS single-owner guard (issue #1220, M4).
 *
 * One canonical, import-free, host-free owner:
 *   packages/protocol/src/void-tags.ts
 * The runtime module (internal/core/html-escape.ts) and the Part Program
 * exchange artifact (internal/protocol/part-program.ts) re-export it, and the
 * compiler/runtime/serializer consumers reference it. This guard asserts the
 * owner matches the HTML Standard void-element set and that no production
 * module re-introduces a second definition.
 *
 * V1-03 widened the guard to every in-repo consumer, including the ones that
 * used to be second truths under other names: the Router's serialized-HTML
 * walk (`HTML_VOID_ELEMENTS`), the micro benchmark's counting fake DOM
 * (`voidTags`, which was also missing `param`) and the two compiled-runtime
 * DOM facades under `__tests__`. They are independent serializers, but the
 * void-element vocabulary is the HTML Standard's, so consuming the canonical
 * owner removes a drift surface without coupling them to framework behavior.
 */

import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';

const REPO_ROOT = new URL('../../../', import.meta.url);

const OWNER = 'packages/protocol/src/void-tags.ts';
const REEXPORTERS = [
  'packages/element/src/internal/core/html-escape.ts',
  'packages/protocol/src/part-program.ts',
];
const CONSUMERS = [
  'packages/element/src/server.ts',
  // The server-component lowering was split by pass in the Alpha18 bigpass-l2
  // lane; the void-element consumers are the element and list lowering modules
  // (the entry re-exports the class only).
  'packages/compiler/src/internal/compiler/semantic-core/lower-program-element.ts',
  'packages/compiler/src/internal/compiler/semantic-core/lower-program-list.ts',
  'packages/compiler/src/internal/compiler/semantic-core/function-frontend-node-tree.ts',
  'packages/compiler/src/internal/compiler/semantic-ir/generated-leaf/server-static.ts',
  'packages/compiler/src/internal/compiler/semantic-ir/generated-leaf/server-element.ts',
  // V1-03: the former second truths converge on the canonical owner.
  'packages/router/src/vite/internal/ssg/rendered-html.ts',
  'benchmarks/micro/counting-dom.ts',
  'packages/element/__tests__/compiled-runtime/facade-dom.ts',
  'packages/element/__tests__/compiled-runtime/test-dom.ts',
];

/** The paths that used to carry a private void-element set (V1-03). */
const CONVERGED_SECOND_TRUTHS = [
  'packages/router/src/vite/internal/ssg/rendered-html.ts',
  'benchmarks/micro/counting-dom.ts',
  'packages/element/__tests__/compiled-runtime/facade-dom.ts',
  'packages/element/__tests__/compiled-runtime/test-dom.ts',
];

/** The full HTML Standard void-element set (param included). */
const HTML_VOID_ELEMENTS = [
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
];

function voidTagsBlock(source: string, path: string): string {
  const match = source.match(
    /VOID_TAGS(?::\s*ReadonlySet<string>)?\s*=\s*new Set\(\[([\s\S]*?)\]\)/,
  );
  expect(match, `${path}: VOID_TAGS set definition not found`).toBeTruthy();
  return match[1];
}

test('VOID_TAGS owner matches the HTML Standard void-element set', async () => {
  const source = await readFile(new URL(OWNER, REPO_ROOT), 'utf8');
  const tags = [...voidTagsBlock(source, OWNER).matchAll(/'([^']+)'/g)].map((m) => m[1]);
  expect(tags).toEqual(HTML_VOID_ELEMENTS);
});

test('VOID_TAGS has one definition; the runtime and protocol re-export it', async () => {
  const owner = await readFile(new URL(OWNER, REPO_ROOT), 'utf8');
  expect(
    owner.includes('export const VOID_TAGS'),
    `${OWNER}: must own the definition`,
  ).toBeTruthy();
  for (const path of REEXPORTERS) {
    const source = await readFile(new URL(path, REPO_ROOT), 'utf8');
    expect(
      !/VOID_TAGS[^=\n]*=\s*new Set\(/.test(source),
      `${path}: must not redefine VOID_TAGS`,
    ).toBeTruthy();
    expect(
      (/void-tags\.ts/.test(source) || /@openelement\/protocol\/void-tags/.test(source)) &&
        /\bVOID_TAGS\b/.test(source),
      `${path}: must import/re-export the canonical VOID_TAGS owner`,
    ).toBeTruthy();
  }
});

test('VOID_TAGS consumers reference the shared set instead of redefining it', async () => {
  for (const path of CONSUMERS) {
    const source = await readFile(new URL(path, REPO_ROOT), 'utf8');
    expect(
      !source.includes('const VOID_TAGS') && !/VOID_TAGS[^=\n]*=\s*new Set\(/.test(source),
      `${path}: re-introduced a local VOID_TAGS definition`,
    ).toBeTruthy();
    expect(
      /\bVOID_TAGS\b/.test(source),
      `${path}: expected to use the imported VOID_TAGS`,
    ).toBeTruthy();
  }
});

test('the former second-truth sites import the canonical owner, under any local name', async () => {
  for (const path of CONVERGED_SECOND_TRUTHS) {
    const source = await readFile(new URL(path, REPO_ROOT), 'utf8');
    // No private set under any of the names the sites used (V1-03).
    expect(
      /(?:VOID_TAGS|HTML_VOID_ELEMENTS|voidTags)[^=\n]*=\s*new Set\(/.test(source),
      `${path}: re-introduced a private void-element set`,
    ).toBe(false);
    expect(
      /(?:from '@openelement\/protocol\/void-tags'|from '[^']*void-tags\.ts'|from '[^']*protocol\/src\/void-tags\.ts')/.test(
        source,
      ),
      `${path}: must import the canonical void-tags owner`,
    ).toBe(true);
  }
});
