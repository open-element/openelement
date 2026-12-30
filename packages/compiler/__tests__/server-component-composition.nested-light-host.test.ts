/**
 * generated SSR nested light-host slot groups.
 *
 * Split from `server-component-composition.test.ts` (Alpha18 wave 3b): the
 * describe area keeps its original name and its tests are moved verbatim, so
 * the registered test ids are unchanged; shared helpers live in
 * `server-component-composition-testlib.ts`.
 */

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, test, beforeAll, afterAll } from 'vitest';
import { chromium } from 'playwright';
import { build } from 'vite';
import { compileGeneratedElementIfAdmitted } from '../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { renderToString } from '@openelement/element/html';
import {
  MARKERS,
  entryKeyMarker,
  markerText,
} from '../../element/src/internal/compiled/runtime/markers.ts';
import {
  generatedHost,
  islandSource,
  scratch,
  setupSuite,
  teardownSuite,
  withRegistry,
  withTextSlot,
} from './server-component-composition-testlib.ts';
import type { GeneratedHost } from './server-component-composition-testlib.ts';

beforeAll(setupSuite);
afterAll(teardownSuite);

describe('generated SSR nested light-host slot groups', () => {
  const childTag = 'oe-generated-slot-projection-child';
  const childSource = islandSource(
    childTag,
    'light',
    `<main><slot name="title">title fallback</slot><slot>default fallback</slot><slot name="footer">footer fallback</slot></main>`,
  );

  async function renderPair(
    parentTag: string,
    parentSource: string,
    props: Props = {},
    ssrRenderableTags: readonly string[] = [childTag],
  ): Promise<string> {
    const child = await generatedHost(childSource, childTag);
    const parent = await generatedHost(parentSource, parentTag);
    const entries = new Map<string, GeneratedHost>([
      [parentTag, parent],
      [childTag, child],
    ]);
    return withRegistry(entries, () => renderToString(parentTag, { props, ssrRenderableTags }));
  }

  async function connectInChromium(
    parentTag: string,
    parentSource: string,
    html: string,
    mode: 'both' | 'parent' | 'child' = 'both',
  ): Promise<readonly { code: string | undefined; message: string }[]> {
    const parentCompiled = compileGeneratedElementIfAdmitted(
      parentSource,
      `/proj/app/components/${parentTag}.tsx`,
      { site: { tag: parentTag } },
    );
    const childCompiled = compileGeneratedElementIfAdmitted(
      childSource,
      `/proj/app/components/${childTag}.tsx`,
      { site: { tag: childTag } },
    );
    if (parentCompiled === null || childCompiled === null)
      throw new Error('a generated-light fixture did not compile');

    const parentFile = join(scratch, 'browser-parent.mjs');
    const childFile = join(scratch, 'browser-child.mjs');
    const entryFile = join(scratch, 'browser-entry.ts');
    await writeFile(parentFile, parentCompiled.code);
    await writeFile(childFile, childCompiled.code);
    await writeFile(
      entryFile,
      `${mode === 'child' ? '' : `import Parent from './browser-parent.mjs';\n`}` +
        `${mode === 'parent' ? '' : `import Child from './browser-child.mjs';\n`}` +
        `${mode === 'child' ? '' : `customElements.define(${JSON.stringify(parentTag)}, Parent);\n`}` +
        `${mode === 'parent' ? '' : `customElements.define(${JSON.stringify(childTag)}, Child);\n`}`,
    );
    const result = await build({
      configFile: false,
      root: scratch,
      logLevel: 'silent',
      build: {
        write: false,
        minify: false,
        lib: {
          entry: entryFile,
          formats: ['iife'],
          name: '__oeGeneratedSlotProjection',
          fileName: () => 'slot-projection.js',
        },
      },
    });
    const output = Array.isArray(result)
      ? result[0]!.output
      : (result as { output: unknown[] }).output;
    const chunk = (output as Array<{ type: string; code?: string }>).find(
      (item) => item.type === 'chunk',
    );
    if (chunk?.code === undefined) throw new Error('browser bundle produced no chunk');

    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setContent(html);
      await page.evaluate(() => {
        const observedWindow = window as Window & {
          __oeClaimErrors: { code: string | undefined; message: string }[];
        };
        observedWindow.__oeClaimErrors = [];
        window.addEventListener('error', (event) => {
          const candidate = (event as ErrorEvent).error as
            | { code?: unknown; message?: unknown }
            | undefined;
          observedWindow.__oeClaimErrors.push({
            code: typeof candidate?.code === 'string' ? candidate.code : undefined,
            message:
              typeof candidate?.message === 'string'
                ? candidate.message
                : (event as ErrorEvent).message,
          });
        });
      });
      await page.addScriptTag({ content: chunk.code });
      await page.waitForTimeout(25);
      return await page.evaluate(
        () =>
          (
            window as Window & {
              __oeClaimErrors: { code: string | undefined; message: string }[];
            }
          ).__oeClaimErrors,
      );
    } finally {
      await browser.close();
    }
  }

  test('static named, default, and labeled children project; projected claims fail closed in Chromium', async () => {
    const parentTag = 'oe-generated-slot-projection-static-parent';
    const parentSource = islandSource(
      parentTag,
      'light',
      `<${childTag}><h2 slot="title">Title</h2><p>Body</p><strong slot="footer">Footer</strong></${childTag}>`,
    );
    const html = await renderPair(parentTag, parentSource);

    expect(html).toContain('<slot name="title"><h2 slot="title">Title</h2></slot>');
    expect(html).toContain('<slot><p>Body</p></slot>');
    expect(html).toContain('<slot name="footer"><strong slot="footer">Footer</strong></slot>');
    expect(html).toContain(`<${childTag} data-oe-light data-oe-light-projected>`);
    expect(html).not.toContain('title fallback');
    expect(html).not.toContain('default fallback');
    expect(html).not.toContain('footer fallback');
    const childErrors = await connectInChromium(parentTag, parentSource, html, 'child');
    const parentErrors = await connectInChromium(parentTag, parentSource, html, 'parent');
    const bothErrors = await connectInChromium(parentTag, parentSource, html);
    const unsupported = 'OEIR_LEAF_UNSUPPORTED_LIGHT_SLOT_PROJECTION';
    for (const errors of [childErrors, parentErrors, bothErrors]) {
      expect(errors.length).toBeGreaterThan(0);
      for (const error of errors) {
        expect(`${error.code ?? ''} ${error.message}`).toContain(unsupported);
        expect(error.message).toContain('use a shadow-root child with native slots');
      }
    }

    const unexpanded = await renderPair(parentTag, parentSource, {}, []);
    expect(unexpanded).toContain(
      `<${childTag}><h2 slot="title">Title</h2><p>Body</p><strong slot="footer">Footer</strong></${childTag}>`,
    );

    const emptyParentTag = 'oe-generated-slot-projection-empty-parent';
    const emptyParentSource = islandSource(emptyParentTag, 'light', `<${childTag}></${childTag}>`);
    const empty = await renderPair(emptyParentTag, emptyParentSource);
    expect(empty).not.toContain('data-oe-light-projected');
    expect(empty).toContain('<slot name="title">title fallback</slot>');
    expect(empty).toContain('<slot>default fallback</slot>');
    expect(empty).toContain('<slot name="footer">footer fallback</slot>');
    expect(await connectInChromium(emptyParentTag, emptyParentSource, empty)).toEqual([]);
  });

  test('the selected conditional branch uses its own static slot and keeps fallback markers raw', async () => {
    const parentTag = 'oe-generated-slot-projection-branch-parent';
    const parentSource = (active: boolean) =>
      islandSource(
        parentTag,
        'light',
        `<${childTag}>{active.value ? <h2 slot="title">active</h2> : <h3 slot="title">inactive</h3>}</${childTag}>`,
        '',
        `const active = signal(${String(active)});`,
        `import { signal } from '@openelement/element';`,
      );
    const open = `<!--${markerText(MARKERS.when)}-->`;
    const close = `<!--${markerText(MARKERS.whenEnd)}-->`;

    const active = await renderPair(parentTag, parentSource(true));
    expect(active).toContain('<slot name="title"><h2 slot="title">active</h2></slot>');
    expect(active).toContain('<slot>default fallback</slot>');
    expect(active).not.toContain(open);
    expect(active).not.toContain(close);
    expect(active).not.toContain('inactive');

    const inactive = await renderPair(parentTag, parentSource(false));
    expect(inactive).toContain('<slot name="title"><h3 slot="title">inactive</h3></slot>');
    expect(inactive).not.toContain(open);
    expect(inactive).not.toContain(close);
    expect(inactive).not.toContain('active</h2>');

    const fallback = await renderPair(parentTag, parentSource(true), {}, []);
    expect(fallback).toContain(
      `<${childTag}>${open}<h2 slot="title">active</h2>${close}</${childTag}>`,
    );

    const emptyBranchTag = 'oe-generated-slot-projection-empty-branch-parent';
    const emptyBranchSource = islandSource(
      emptyBranchTag,
      'light',
      `<${childTag}>{active.value ? <h2 slot="title">active</h2> : <></>}</${childTag}>`,
      '',
      'const active = signal(false);',
      `import { signal } from '@openelement/element';`,
    );
    const emptyBranch = await renderPair(emptyBranchTag, emptyBranchSource);
    expect(emptyBranch).toContain('<slot name="title">title fallback</slot>');
    expect(emptyBranch).toContain('data-oe-light-projected');
    const emptyBranchErrors = await connectInChromium(
      emptyBranchTag,
      emptyBranchSource,
      emptyBranch,
    );
    expect(emptyBranchErrors.length).toBeGreaterThan(0);
    expect(`${emptyBranchErrors[0]?.code ?? ''} ${emptyBranchErrors[0]?.message}`).toContain(
      'OEIR_LEAF_UNSUPPORTED_LIGHT_SLOT_PROJECTION',
    );
  });

  test('each list item captures its own dynamic slot, including an unlabeled item', async () => {
    const parentTag = 'oe-generated-slot-projection-list-parent';
    const parentSource = islandSource(
      parentTag,
      'light',
      `<${childTag}>{items.value.map((item) => <span slot={item.slot}>{item.label}</span>)}</${childTag}>`,
      '',
      `const items = signal([{ slot: 'title', label: 'A' }, { label: 'B' }, { slot: 'footer', label: 'C' }]);`,
      `import { signal } from '@openelement/element';`,
    );
    const open = `<!--${markerText(MARKERS.each)}-->`;
    const close = `<!--${markerText(MARKERS.eachEnd)}-->`;

    const html = await renderPair(parentTag, parentSource);
    expect(html).toContain(
      `<slot name="title"><span slot="title">${withTextSlot('A')}</span></slot>`,
    );
    expect(html).toContain(`<slot><span>${withTextSlot('B')}</span></slot>`);
    expect(html).toContain(
      `<slot name="footer"><span slot="footer">${withTextSlot('C')}</span></slot>`,
    );
    expect(html).not.toContain(open);
    expect(html).not.toContain(close);
    for (const token of ['n:0', 'n:1', 'n:2']) {
      expect(html).not.toContain(markerText(entryKeyMarker(token)));
    }
    expect(html).toContain('data-oe-light-projected');
    expect(html).not.toContain('title fallback');
    expect(html).not.toContain('default fallback');
    expect(html).not.toContain('footer fallback');

    const fallback = await renderPair(parentTag, parentSource, {}, []);
    expect(fallback).toContain(
      `<${childTag}>${open}<!--${markerText(entryKeyMarker('n:0'))}--><span slot="title">${withTextSlot('A')}</span>` +
        `<!--${markerText(entryKeyMarker('n:1'))}--><span>${withTextSlot('B')}</span>` +
        `<!--${markerText(entryKeyMarker('n:2'))}--><span slot="footer">${withTextSlot('C')}</span>${close}</${childTag}>`,
    );
  });

  test('a homogeneous single-slot list keeps item order and empty-list fallback', async () => {
    const parentTag = 'oe-generated-slot-projection-single-slot-parent';
    const open = `<!--${markerText(MARKERS.each)}-->`;
    const close = `<!--${markerText(MARKERS.eachEnd)}-->`;
    const parentSource = (items: string) =>
      islandSource(
        parentTag,
        'light',
        `<${childTag}>{items.value.map((label) => <span slot="title">{label}</span>)}</${childTag}>`,
        '',
        `const items = signal(${items});`,
        `import { signal } from '@openelement/element';`,
      );
    const populatedSource = parentSource("['A', 'B']");
    const populated = await renderPair(parentTag, populatedSource);
    expect(populated).toContain(
      `<slot name="title"><span slot="title">${withTextSlot('A')}</span>` +
        `<span slot="title">${withTextSlot('B')}</span></slot>`,
    );
    expect(populated).not.toContain('<!--oe:each-->');
    expect(populated).not.toContain('<!--oe:/each-->');

    const emptySource = parentSource('[]');
    const empty = await renderPair(parentTag, emptySource);
    expect(empty).toContain('<slot name="title">title fallback</slot>');
    expect(empty).toContain('data-oe-light-projected');
    const emptyErrors = await connectInChromium(parentTag, emptySource, empty);
    expect(emptyErrors.length).toBeGreaterThan(0);
    expect(`${emptyErrors[0]?.code ?? ''} ${emptyErrors[0]?.message}`).toContain(
      'OEIR_LEAF_UNSUPPORTED_LIGHT_SLOT_PROJECTION',
    );

    const fallback = await renderPair(parentTag, populatedSource, {}, []);
    expect(fallback).toContain(
      `<${childTag}>${open}<!--${markerText(entryKeyMarker('n:0'))}--><span slot="title">${withTextSlot('A')}</span>` +
        `<!--${markerText(entryKeyMarker('n:1'))}--><span slot="title">${withTextSlot('B')}</span>${close}</${childTag}>`,
    );
  });
});
