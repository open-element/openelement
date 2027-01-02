/**
 * E2E: component-CSS semantics in the clean-slate runtime.
 *
 * One shadow component's authored sheet carries the constructs a component
 * stylesheet must keep: CSS nesting, `@keyframes`, `@property`, `:host` and
 * `:host ::slotted(...)`. The clean-slate build copies a shadow component's
 * sheet verbatim to `client/assets/oe-<tag>.css` and declares it as a marked
 * link inside the component's DSD template, so the browser parses the authored
 * constructs directly. The shadow sheet is never `@scope`-wrapped (a shadow
 * tree already is the boundary).
 *
 * The light-root page rules are delivered as a Vite-processed document
 * stylesheet declared in the document head; its `@property` registration is
 * effective in document scope, while a shadow-tree sheet does not register
 * `@property` (the platform boundary pinned by the last test).
 *
 * Run: pnpm --dir tests/fixtures/router-static-only run build:base-path
 *      pnpm --dir tests/fixtures/router-static-only run e2e:browsers
 */

import '../setup-env.ts';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const SEMANTICS_TAG = 'semantics-probe';
const DIST = new URL('../../dist-public/', import.meta.url);
const CLIENT_ASSETS_DIR = new URL('client/assets/', DIST);

const SOURCE_SHEET = readFileSync(
  new URL('../../app/base-path/components/semantics-probe.css', import.meta.url),
  'utf8',
);

/** The raw shadow sheet emitted for the semantics probe. */
function semanticsAsset(): string {
  return readFileSync(new URL('oe-semantics-probe.css', CLIENT_ASSETS_DIR), 'utf8');
}

test('the emitted shadow asset is the verbatim authored sheet and carries its constructs', () => {
  const css = semanticsAsset();
  expect(css).toBe(SOURCE_SHEET);
  expect(css.includes('@scope ('), 'a shadow sheet is never scope-wrapped').toBe(false);
  for (const marker of [
    '@property --probe-ratio',
    "syntax: '<number>'",
    'inherits: false',
    'initial-value: 0.5',
    '@keyframes probe-pulse',
    '& .nested-target',
    ':host ::slotted(.probe-slot)',
  ]) {
    expect(css, `the emitted shadow sheet carries ${marker}`).toContain(marker);
  }
});

test('nesting, ::slotted and the shadow boundary hold', async ({ page }) => {
  await page.goto('light-probe');
  await page.waitForLoadState('load');
  const measured = await page.evaluate(
    ([tag]) => {
      const host = document.querySelector(tag);
      const root = host?.shadowRoot;
      if (!root) throw new Error('the semantics probe has no shadow root');
      const nested = root.querySelector('.nested-target');
      const owner = root.querySelector('.nested-owner');
      const slotted = document.querySelector(`${tag} .probe-slot`);
      const twin = document.querySelector('p.nested-target');
      const read = (element: Element | null): string =>
        element ? getComputedStyle(element).color : 'missing';
      return {
        nested: read(nested),
        owner: read(owner),
        slotted: read(slotted),
        twin: read(twin),
        hostDisplay: host ? getComputedStyle(host).display : 'missing',
      };
    },
    [SEMANTICS_TAG] as const,
  );

  // Nesting flattened to the authored meaning.
  expect(measured.owner, 'the owner rule applies').toEqual('rgb(9, 8, 7)');
  expect(measured.nested, 'the nested & rule applies inside the shadow tree').toEqual(
    'rgb(4, 5, 6)',
  );
  // `::slotted()` reaches the page-authored light child...
  expect(measured.slotted, 'the ::slotted rule styles the slotted light child').toEqual(
    'rgb(1, 2, 3)',
  );
  // ...and the shadow sheet stops at the boundary.
  expect(measured.twin, 'the light-DOM twin is not matched by the shadow sheet').not.toEqual(
    'rgb(4, 5, 6)',
  );
  expect(measured.hostDisplay, 'the :host rule applies').toEqual('block');
});

test('the keyframe animation resolves and runs', async ({ page }) => {
  await page.goto('light-probe');
  await page.waitForLoadState('load');
  const animation = await page.evaluate(
    ([tag]) => {
      const host = document.querySelector(tag);
      if (!host) throw new Error('missing semantics probe');
      const animations = (
        host as HTMLElement & { getAnimations?: () => Animation[] }
      ).getAnimations?.();
      return {
        name: getComputedStyle(host).animationName,
        playState: animations?.[0]?.playState ?? 'none',
      };
    },
    [SEMANTICS_TAG] as const,
  );

  expect(animation.name, 'the @keyframes rule resolves by name').toEqual('probe-pulse');
  expect(animation.playState, 'the host animation is running').toEqual('running');
});

test('the registered custom property keeps its typed syntax in the document scope', async ({
  page,
}) => {
  // The light page's Vite-processed stylesheet is a document `<link>`, so
  // `@property` registers in the document scope in every engine.
  await page.goto('light-probe');
  await page.waitForLoadState('load');
  const measured = await page.evaluate(() => {
    const read = (selector: string): number =>
      Number.parseFloat(
        getComputedStyle(document.querySelector(selector)!).getPropertyValue('--probe-doc-ratio'),
      );
    return {
      unset: read('.doc-ratio-default'),
      invalid: read('.doc-ratio-invalid'),
    };
  });

  expect(
    measured.unset,
    'inherits:false + initial-value: an element inside the scope computes the initial value',
  ).toEqual(0.5);
  expect(
    measured.invalid,
    'a value the registered syntax rejects falls back to the initial value',
  ).toEqual(0.5);
});

test('a shadow-tree sheet does not register its @property (platform boundary)', async ({
  page,
}) => {
  // Measured boundary, deliberately pinned: `@property` registers from DOCUMENT
  // sheets only. Inside a shadow-tree sheet — the DSD's own link — every
  // configured engine keeps the property UNREGISTERED, so its value is the
  // declared token text and it inherits like any plain custom property.
  await page.goto('light-probe');
  await page.waitForLoadState('load');
  const measured = await page.evaluate(
    ([tag]) => {
      const root = document.querySelector(tag)?.shadowRoot;
      if (!root) throw new Error('the semantics probe has no shadow root');
      const read = (selector: string): string => {
        const element = root.querySelector(selector);
        return element
          ? getComputedStyle(element).getPropertyValue('--probe-ratio').trim()
          : 'missing';
      };
      return {
        host: getComputedStyle(root.host).getPropertyValue('--probe-ratio').trim(),
        unset: read('.ratio-default'),
        invalid: read('.ratio-invalid'),
      };
    },
    [SEMANTICS_TAG] as const,
  );

  expect(Number.parseFloat(measured.host), 'the :host declaration applies').toEqual(0.25);
  expect(
    Number.parseFloat(measured.unset),
    'unregistered: the value inherits into the subtree (no initial-value fallback)',
  ).toEqual(0.25);
  expect(
    measured.invalid,
    'unregistered: the syntax rejects nothing, so the token text is kept',
  ).toEqual('not-a-number');
});
