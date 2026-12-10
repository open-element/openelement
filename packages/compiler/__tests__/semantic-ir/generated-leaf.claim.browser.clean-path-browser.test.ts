/** Claim generated mount output and browser-parsed server HTML across OE_BROWSER_MATRIX. */

import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type Browser, type Page } from 'playwright';
import {
  SERVER_HTML_CLAIM_PATH,
  buildRuntimeBundle,
  engines,
} from './generated-leaf.claim.browser-testlib.ts';
import {
  ORDER_MODULE,
  SYNC_MODULE,
  deepSsr,
  generatedLeafSsr,
  runClaim,
  serverLeaf,
} from './generated-leaf.claim.browser-claim-testlib.ts';

for (const engine of engines()) {
  describe(`M07-2 browser clean-path claim in ${engine.name}`, () => {
    let browser: Browser;
    let page: Page;
    let engineVersion = '';

    beforeAll(async () => {
      const runtimeCode = await buildRuntimeBundle();
      browser = await engine.launch();
      engineVersion = browser.version();
      console.log(
        `[M07-2] browser qualification engine=${engine.name} version=${engineVersion} LOCAL`,
      );
      page = await browser.newPage();
      await page.setContent('<!doctype html><html><body><div id="host"></div></body></html>');
      await page.addScriptTag({ content: runtimeCode });
    }, 180_000);

    afterAll(async () => {
      await browser?.close();
    });

    test('same recipe inserted twice keeps order, identity, and independent owners with 0 mutations', async () => {
      const twice = await runClaim(page, ORDER_MODULE, 'twice');
      const flat = await runClaim(page, ORDER_MODULE, 'flat');
      expect(engineVersion.length).toBeGreaterThan(0);
      for (const step of [twice.steps[0]!, flat.steps[0]!]) {
        expect(step.error).toBeNull();
        expect(step.mutations).toEqual([]);
        expect(step.sites).toHaveLength(2);
        expect(step.sites.every((site) => site.distinctFromRoot && site.distinctFromOthers)).toBe(
          true,
        );
        expect(step.checks.rootIdentity).toBe(true);
        expect(step.checks.childIdentity).toBe(true);
        expect(step.checks.interiors).toBe(true);
        expect(step.checks.firstDetached).toBe(true);
        expect(step.checks.secondStays).toBe(true);
        expect(step.checks.secondLive).toBe(true);
        expect(step.checks.secondOrder).toBe(true);
      }
      expect(twice.steps[0]!.labels).toEqual(['span', 'span']);
      expect(twice.steps[0]!.interiors).toEqual([
        ['oe:r:0', 'b', 'oe:/r:0', 'oe:r:1', 'i', 'oe:/r:1'],
        ['oe:r:0', 'b', 'oe:/r:0', 'oe:r:1', 'i', 'oe:/r:1'],
      ]);
      expect(twice.steps[0]!.texts).toEqual(['x', 'y', 'x', 'y']);
      expect(flat.steps[0]!.interiors).toEqual([
        ['"x"', 'i'],
        ['"x"', 'i'],
      ]);
      expect(flat.steps[0]!.texts).toEqual(['y', 'y']);
    });

    test('a reordered insertion fails before either projection writes', async () => {
      const {
        steps: [swapped],
      } = await runClaim(page, ORDER_MODULE, 'flat-swapped');
      expect(swapped!.error).toContain('OEIR_LEAF_CLAIM_MISMATCH');
      expect(swapped!.mutations).toEqual([]);
      expect(swapped!.subscriptions).toBe(0);
      expect(swapped!.checks).toEqual({ unchanged: true, interiors: true });
    });

    test('an empty fragment only adopts an empty parent', async () => {
      const {
        steps: [empty],
      } = await runClaim(page, ORDER_MODULE, 'empty');
      expect(empty!.error).toBeNull();
      expect(empty!.checks).toEqual({ unchanged: true, adopted: true });
      const {
        steps: [extra],
      } = await runClaim(page, ORDER_MODULE, 'empty-extra', 'x');
      expect(extra!.error).toContain('OEIR_LEAF_CLAIM_MISMATCH: extra node');
      expect(extra!.mutations).toEqual([]);
      expect(extra!.checks.unchanged).toBe(true);
    });

    test('claim adopts the HTML parser’s case-folded static attribute', async () => {
      const {
        steps: [cased],
      } = await runClaim(page, ORDER_MODULE, 'cased', '<p id="a" data-Mixed="V">x</p>');
      expect(cased!.error).toBeNull();
      expect(cased!.html).toBe('<p id="a" data-mixed="V">x</p>');
      expect(cased!.mutations).toEqual([]);
      expect(cased!.checks).toEqual({ unchanged: true, adopted: true });
    });

    test('repeatable children keep order, identity, and independent owners with 0 mutations', async () => {
      const result = await runClaim(page, ORDER_MODULE, 'repeat');
      const step = result.steps[0]!;
      expect(step.error).toBeNull();
      expect(step.mutations).toEqual([]);
      expect(step.labels).toEqual(['section', 'aside']);
      expect(step.interiors).toEqual([
        ['b', 'i'],
        ['b', 'i'],
      ]);
      expect(step.subscriptions).toBe(2);
      expect(step.sites.map((site) => site.subscriptions)).toEqual([1, 1]);
      expect(step.checks).toMatchObject({
        rootIdentity: true,
        sectionIdentity: true,
        asideIdentity: true,
        twoSites: true,
        distinctOwners: true,
        distinctRegions: true,
        order: true,
        nestedClear: true,
        bothUpdated: true,
        orderAfterUpdate: true,
        sectionCleared: true,
        asideStays: true,
        asideLive: true,
        asideOnly: true,
      });
    });

    test('adversarial directory and one wrapping composition claim with 0 mutations', async () => {
      const result = await runClaim(page, ORDER_MODULE, 'adversarial');
      expect(result.steps).toHaveLength(2);
      for (const step of result.steps) {
        expect(step.error).toBeNull();
        expect(step.mutations).toEqual([]);
        expect(step.labels).toEqual(['oe:r:0', 'p', 'oe:/r:0', 'oe:r:1', 'section', 'oe:/r:1']);
        expect(step.interiors).toEqual([['b', 'i']]);
        expect(step.texts).toEqual(['a', 'xy']);
        expect(step.ranges.map((range) => range.ordinal)).toEqual([0, 1]);
        expect(step.ranges.every((range) => range.distinctOwner)).toBe(true);
        expect(step.checks).toMatchObject({
          identity: true,
          oneLayer: true,
          paragraph: true,
          innerOrder: true,
          wrappedChild: true,
        });
      }
    });

    test('mixed author order claims with 0 mutations and an independent chip owner', async () => {
      const result = await runClaim(page, ORDER_MODULE, 'mixed');
      const step = result.steps[0]!;
      expect(step.error).toBeNull();
      expect(step.mutations).toEqual([]);
      expect(step.labels).toEqual(['b', 'i', 'em', 'u']);
      expect(step.texts).toEqual(['b', 'c', 'k', 'u']);
      expect(step.checks).toEqual({
        identity: true,
        rootIdentity: true,
        chip: true,
        chipOwner: true,
        chipRegion: true,
        chipNode: true,
      });
    });

    test('each logical dependency subscribes once and dispose(false) closes it', async () => {
      const result = await runClaim(page, ORDER_MODULE, 'bound');
      const step = result.steps[0]!;
      expect(step.error).toBeNull();
      expect(step.mutations).toEqual([]);
      expect(step.subscriptions).toBe(3);
      expect(step.unsubscribed).toBe(3);
      expect(step.checks).toEqual({
        identity: true,
        textUpdated: true,
        attributeUpdated: true,
        hiddenOn: true,
        frozenText: true,
        frozenAttr: true,
        frozenHidden: true,
        domStays: true,
      });
    });

    test('repeated insertion and two children sites do not share subscriptions', async () => {
      const echo = await runClaim(page, ORDER_MODULE, 'echo');
      const repeat = await runClaim(page, ORDER_MODULE, 'repeat-subscriptions');
      const echoStep = echo.steps[0]!;
      const repeatStep = repeat.steps[0]!;
      expect(echoStep.error).toBeNull();
      expect(echoStep.mutations).toEqual([]);
      expect(echoStep.subscriptions).toBe(2);
      expect(echoStep.sites.map((site) => site.subscriptions)).toEqual([1, 1]);
      expect(echoStep.unsubscribed).toBe(2);
      expect(echoStep.checks).toMatchObject({
        identity: true,
        twoSites: true,
        firstFrozen: true,
        secondUpdated: true,
        restFrozen: true,
        domStays: true,
      });
      expect(repeatStep.error).toBeNull();
      expect(repeatStep.subscriptions).toBe(2);
      expect(repeatStep.sites.map((site) => site.subscriptions)).toEqual([1, 1]);
      expect(repeatStep.unsubscribed).toBe(2);
      expect(repeatStep.checks.closed).toBe(true);
      expect(repeatStep.checks.domStays).toBe(true);
    });

    test('focus and selection set before claim survive on the same node with 0 mutations', async () => {
      const result = await runClaim(page, ORDER_MODULE, 'focus');
      const step = result.steps[0]!;
      expect(step.error).toBeNull();
      expect(step.mutations).toEqual([]);
      expect(step.labels).toEqual(['input']);
      expect(step.texts).toEqual(['hello', '1', '4']);
      expect(step.checks).toEqual({
        sameNode: true,
        focused: true,
        selection: true,
        value: true,
      });
    });

    test('pair-free server-constructor output is refused; the generated SSR pair claims', async () => {
      const server = serverLeaf();
      expect(server.code).toContain('__h(');
      expect(typeof server.html).toBe('string');
      expect(server.generatedHasHtmlReturn).toBe(false);
      expect(server.html).toBe('<p id="leaf">seed</p>');
      console.log(
        `[M07-2] path=${SERVER_HTML_CLAIM_PATH} seedHtml=${server.html} generatedHasHtmlReturn=${server.generatedHasHtmlReturn}`,
      );

      // The old server constructor (`__h`/`__t`) predates the text boundary and
      // emits no `oe:t` pair. The generated claim must refuse it rather than
      // fall back to per-node text alignment; this is the recorded cross-system
      // boundary, not a silent pass.
      const refused = await runClaim(page, SYNC_MODULE, 'sync', server.html);
      expect(refused.steps[0]!.error).toContain('OEIR_LEAF_CLAIM_MISMATCH');
      expect(refused.steps[0]!.mutations).toEqual([]);

      // The generated producer emits the pair. The browser parses those bytes
      // and the generated claim adopts them with zero equal-seed mutations.
      const paired = generatedLeafSsr();
      expect(paired).toBe('<p id="leaf"><!--oe:t:0-->seed<!--oe:/t:0--></p>');
      const result = await runClaim(page, SYNC_MODULE, 'sync', paired);
      const step = result.steps[0]!;
      expect(step.error).toBeNull();
      expect(step.mutations).toEqual([]);
      expect(step.labels).toEqual(['p']);
      expect(step.texts).toEqual(['seed', 'next', 'next']);
      expect(step.subscriptions).toBe(1);
      expect(step.unsubscribed).toBe(1);
      expect(step.checks).toEqual({
        sameParagraph: true,
        sameText: true,
        seed: true,
        next: true,
        updatedOnce: true,
        claimReadOnce: true,
        updateReadOnce: true,
        closed: true,
        id: true,
      });
    });

    // The static vertical: generated `__ssr()` runs in Node, Chromium parses
    // the returned bytes, and the generated leaf claim adopts exactly those
    // parsed nodes. The mount tree is never the claim input here.
    test.runIf(engine.name === 'chromium')(
      'Node-generated SSR HTML parsed by Chromium then claimed: deep directory, identity, 0 mutations, dispose',
      async () => {
        const html = await deepSsr();
        const starts = [...html.matchAll(/<!--oe:r:(\d+)-->/g)].map((match) => match[1]);
        const ends = [...html.matchAll(/<!--oe:\/r:(\d+)-->/g)].map((match) => match[1]);
        // Two ranges at the directory layer; the articles/asides inside them
        // are plain static subtrees, exactly as the mount writes them.
        expect(starts).toEqual(['0', '1']);
        expect(ends).toEqual(['0', '1']);
        console.log(`[M08-2] path=Node SSR __ssr() -> chromium parse -> claim html=${html}`);
        const result = await runClaim(page, ORDER_MODULE, 'ssr-directory', html);
        expect(result.steps).toHaveLength(2);
        const step = result.steps[0]!;
        expect(step.error).toBeNull();
        expect(step.mutations).toEqual([]);
        expect(step.labels).toEqual(['oe:r:0', 'article', 'oe:/r:0', 'oe:r:1', 'aside', 'oe:/r:1']);
        expect(step.interiors).toEqual([
          ['p', 'p'],
          ['i', 'i'],
        ]);
        expect(step.texts).toEqual(['onetwo', 'ab']);
        expect(step.ranges.map((range) => range.ordinal)).toEqual([0, 1]);
        expect(step.checks).toEqual({
          parsedIdentity: true,
          twoRanges: true,
          ordinalOrder: true,
          startEndIdentity: true,
          interiorIdentity: true,
          deepIdentity: true,
          deepOrder: true,
          noNestedMarkers: true,
          rangeOwners: true,
          domStaysAfterDispose: true,
          ownersClosed: true,
        });
        const detach = result.steps[1]!;
        expect(detach.error).toBeNull();
        expect(detach.checks).toEqual({
          claimClean: true,
          detachCleared: true,
          rootDisposed: true,
          rangesDisposed: true,
        });
      },
      180_000,
    );
  });
}
