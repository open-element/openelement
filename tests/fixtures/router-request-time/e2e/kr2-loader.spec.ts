/**
 * KR-2 diagnostic — loader definition rows.
 *
 * the repeated-navigation define rows, the controlled held-asset trigger and the engine-characterization/K0 mechanism probes.
 *
 * Split from `kr2-diagnostic.spec.ts` (1210 lines) by the Alpha18 size pass;
 * the test bodies and titles are verbatim and the file keeps the same engine
 * matrix (the e2e playwright config's chromium/firefox/webkit projects apply
 * to every spec in this directory). See `kr2-testlib.ts` for the shared
 * fixtures and probes.
 */
import { expect, test } from '@playwright/test';
import process from 'node:process';
import {
  ISLAND_TAGS,
  GATE_TIMEOUT_MS,
  ATTEMPTS,
  chunkOrderingEvidence,
  installRecorder,
  gatherFailureEvidence,
} from './kr2-testlib.ts';

test('KR-2: repeated navigations all define every load-strategy island tag', async ({ page }) => {
  // The loader's own failure is caught by the activation wrapper, so it never
  // reaches unhandledrejection. Record the page's console and page errors too:
  // a swallowed rejection still leaves a trace there.
  const consoleLines: string[] = [];
  page.on('console', (message) => consoleLines.push(`${message.type()}: ${message.text()}`));
  page.on('pageerror', (error) => consoleLines.push(`pageerror: ${error.message}`));

  // The static post-fix precondition: registration is decoupled from style
  // readiness, so no entry chunk awaits its style asset at module scope. A
  // chunk that did would reintroduce the network window KR-2 rode on.
  const ordering = chunkOrderingEvidence();
  expect(
    ordering.every((line) => line.includes('registration is decoupled from style readiness')),
    `entry chunk shape changed; island registration must not await the style asset:\n  ${ordering.join('\n  ')}`,
  ).toBe(true);

  await installRecorder(page);

  const failures: string[] = [];
  let navigations = 0;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    navigations++;
    await page.goto('/combobox', { waitUntil: 'load' });
    let missing: string[] = [];
    try {
      await page.waitForFunction(
        (tags: string[]) => tags.every((tag) => customElements.get(tag) !== undefined),
        ISLAND_TAGS,
        { timeout: GATE_TIMEOUT_MS },
      );
    } catch {
      missing = await page.evaluate(
        (tags: string[]) => tags.filter((tag) => customElements.get(tag) === undefined),
        ISLAND_TAGS,
      );
    }
    if (missing.length === 0) continue;
    const swallowed = consoleLines.slice(-6);
    consoleLines.length = 0;
    failures.push(
      `attempt ${attempt}:\n    ${await gatherFailureEvidence(page)}` +
        `\n    console trace: ${swallowed.length > 0 ? `\n      ${swallowed.join('\n      ')}` : '(nothing logged)'}`,
    );
  }

  // The sustained gate is only evidence when every attempt actually ran: a
  // pass must never be vacuous (`failures` is trivially empty if the loop
  // did not execute).
  expect(navigations, 'every KR2_ATTEMPTS navigation must run').toBe(ATTEMPTS);
  expect(
    failures,
    `${failures.length}/${ATTEMPTS} attempts never defined an island tag:\n\n${failures.join('\n\n')}\n\nentry chunk shape:\n  ${ordering.join('\n  ')}`,
  ).toEqual([]);
});

/**
 * Controlled trigger for the same failure mode: every style request of the
 * page is delayed, so the island chunks' style adapters are still in flight
 * (and their parser-declared links still loading) while the loader registers
 * the tags. The delay is test-side and the only perturbation: the product's
 * scheduling, read path and gates are untouched, and the unperturbed procedure
 * above stays the baseline.
 *
 * A correct loader must define every tag regardless of how long the style asset
 * takes — the gate is deliberately above the injected delay. A loader that
 * reads the entry namespace behind the style fetch never defines the tag at
 * all, which is the original failure observed in the field.
 */
test('KR-2 controlled trigger: a held style asset must not cost the island its definition', async ({
  page,
}) => {
  const styleDelayMs = Number(process.env.KR2_STYLE_DELAY_MS ?? 1_500);
  await installRecorder(page);
  await page.route('**/*.css', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, styleDelayMs));
    await route.continue();
  });

  await page.goto('/combobox', { waitUntil: 'load' });
  let missing: string[] = [];
  try {
    await page.waitForFunction(
      (tags: string[]) => tags.every((tag) => customElements.get(tag) !== undefined),
      ISLAND_TAGS,
      { timeout: GATE_TIMEOUT_MS },
    );
  } catch {
    missing = await page.evaluate(
      (tags: string[]) => tags.filter((tag) => customElements.get(tag) === undefined),
      ISLAND_TAGS,
    );
  }

  const detail =
    missing.length === 0
      ? 'every tag defined'
      : `held style asset (${styleDelayMs}ms) left tags undefined:\n    ${await gatherFailureEvidence(page)}`;
  expect(missing, detail).toEqual([]);
});
/**
 * Mechanism probe, no fixture or product files: the shipped graph's exact
 * shape, built from two blob modules in the page.
 *
 *   B  — an async module whose exported binding is assigned behind a top-level
 *        await (the island chunk: `await fetch(styleAsset)` before the class).
 *   A  — a pure re-export facade over B (the wrapper chunk: `import … from
 *        './island-…'` plus `export { … as default }`).
 *
 * B is started and observed inside its await, then A is imported. A dynamic
 * import of A must resolve only after B's evaluation completes, so `default`
 * must be a function. This test pins the engine differential as a platform
 * fact — WebKit resolves A early and the read lands inside B's window — because
 * that is the read the generated loader performs, and the only shape that turns
 * a held style asset into a never-defined tag. It is a characterization of the
 * engine, not of our code: a fix has to make the loader (or the emitted module
 * shape) survive the early resolution, it cannot rely on the engine changing.
 */
test('KR-2 engine characterization: resolving a re-export facade while its async dependency is held', async ({
  page,
  browserName,
}) => {
  await page.goto('/combobox');
  const probe = await page.evaluate(async () => {
    const holdMs = 400;
    const bUrl = URL.createObjectURL(
      new Blob(
        [
          `
          globalThis.__kr2ProbeEntered = true;
          await new Promise((resolve) => setTimeout(resolve, ${holdMs}));
          var exported = class { static probe = 'B'; };
          export { exported as default };
          `,
        ],
        { type: 'text/javascript' },
      ),
    );
    const aUrl = URL.createObjectURL(
      new Blob(
        [
          `
          import reexported from ${JSON.stringify(bUrl)};
          export { reexported as default };
          `,
        ],
        { type: 'text/javascript' },
      ),
    );

    const bPromise = import(bUrl);
    // Bounded setup poll: module evaluation is a task, so a microtask spin
    // never lets it run. One macrotask turn per step, deadline-bounded.
    const deadline = performance.now() + 2_000;
    while (
      (globalThis as { __kr2ProbeEntered?: boolean }).__kr2ProbeEntered !== true &&
      performance.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const enteredHold = (globalThis as { __kr2ProbeEntered?: boolean }).__kr2ProbeEntered === true;

    const startedAt = performance.now();
    const facade = (await import(aUrl)) as Record<string, unknown>;
    const facadeReturnedAfterMs = Math.round(performance.now() - startedAt);
    const readInsideWindow = typeof facade.default;

    await bPromise;
    const readAfterEvaluation = typeof facade.default;

    return { enteredHold, holdMs, facadeReturnedAfterMs, readInsideWindow, readAfterEvaluation };
  });

  const detail =
    `facade import() returned after ${probe.facadeReturnedAfterMs}ms ` +
    `(dependency held ${probe.holdMs}ms) and read default=${probe.readInsideWindow}; ` +
    `after the dependency completed, default=${probe.readAfterEvaluation}.`;

  expect(probe.enteredHold, `probe setup failed: B never entered its await. ${detail}`).toBe(true);
  if (browserName === 'webkit') {
    // The recorded defect: the read happens inside the async module's window.
    expect(probe.readInsideWindow, detail).toEqual('undefined');
    expect(probe.facadeReturnedAfterMs, detail).toBeLessThan(probe.holdMs / 2);
  } else {
    expect(probe.readInsideWindow, detail).toEqual('function');
  }
  // Every engine agrees the binding is correct once the dependency completes:
  // the module is fine, only the moment it is observed differs.
  expect(probe.readAfterEvaluation, detail).toEqual('function');
});

/**
 * K0: can the facade be dropped for a direct import of the module that defines
 * the class? The loader currently imports the re-export facade, which WebKit
 * resolves while its async dependency is still evaluating. Three shapes are
 * measured against the same held dependency:
 *
 *   cold      `import(B)` — B defines and exports the class behind its await;
 *             nothing has started B yet.
 *   second    `import(B)` again while B is already evaluating through another
 *             consumer — the product's real situation, where the light island's
 *             chunk has already pulled the shared chunk in.
 *   facade    `import(A)` where A only re-exports B (the shipped loader path).
 *
 * A direct import is only a candidate fix if `second` waits for the dependency
 * and yields the constructor; a cold-only success would leave the loader
 * reading early exactly when another island reached the chunk first.
 */
test('K0: direct import of the defining module versus the re-export facade', async ({
  page,
  browserName,
}) => {
  await page.goto('/combobox');
  const measured = await page.evaluate(async () => {
    const holdMs = 400;
    // One flag per module: a shared flag would let one shape's entry satisfy
    // another shape's wait.
    const makeB = (flagName: string) =>
      URL.createObjectURL(
        new Blob(
          [
            `
          globalThis[${JSON.stringify(flagName)}] = true;
          await new Promise((resolve) => setTimeout(resolve, ${holdMs}));
          var exported = class { static probe = 'B'; };
          export { exported as default };
          `,
          ],
          { type: 'text/javascript' },
        ),
      );

    const waitForHold = async (flagName: string) => {
      const deadline = performance.now() + 2_000;
      while (
        (globalThis as Record<string, unknown>)[flagName] !== true &&
        performance.now() < deadline
      ) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      return (globalThis as Record<string, unknown>)[flagName] === true;
    };
    const read = async (url: string) => {
      const startedAt = performance.now();
      const namespace = (await import(/* @vite-ignore */ url)) as Record<string, unknown>;
      return {
        elapsedMs: Math.round(performance.now() - startedAt),
        defaultType: typeof namespace.default,
      };
    };

    // cold: first consumer, nothing else has started the module.
    const cold = await read(makeB('__k0Cold'));

    // second: the module is mid-evaluation through another consumer.
    const runningB = makeB('__k0Second');
    const running = read(runningB);
    const secondEntered = await waitForHold('__k0Second');
    const second = await read(runningB);
    await running;

    // facade: the shipped loader path, over the same held shape.
    const facadeB = makeB('__k0Facade');
    const started = read(facadeB);
    const facadeEntered = await waitForHold('__k0Facade');
    const facadeUrl = URL.createObjectURL(
      new Blob(
        [
          `
          import reexported from ${JSON.stringify(facadeB)};
          export { reexported as default };
          `,
        ],
        { type: 'text/javascript' },
      ),
    );
    const facade = await read(facadeUrl);
    await started;

    return { holdMs, cold, second, facade, secondEntered, facadeEntered };
  });

  const summary =
    `held dependency ${measured.holdMs}ms — ` +
    `cold import ${measured.cold.elapsedMs}ms/${measured.cold.defaultType}, ` +
    `second import ${measured.second.elapsedMs}ms/${measured.second.defaultType}, ` +
    `facade import ${measured.facade.elapsedMs}ms/${measured.facade.defaultType}`;
  expect(
    measured.secondEntered && measured.facadeEntered,
    `probe setup failed (secondEntered=${measured.secondEntered}, ` +
      `facadeEntered=${measured.facadeEntered}): ${summary}`,
  ).toBe(true);
  if (browserName === 'webkit') {
    // The recorded behaviour: the first, cold import is spec-ordered, while any
    // import of a module that is already evaluating resolves early — the facade
    // and a direct re-import alike. This is why dropping the facade cannot fix
    // the loader: another consumer always reaches the shared chunk first.
    expect(measured.cold.defaultType, summary).toEqual('function');
    expect(measured.cold.elapsedMs, summary).toBeGreaterThanOrEqual(measured.holdMs / 2);
    expect(measured.second.defaultType, summary).toEqual('undefined');
    expect(measured.facade.defaultType, summary).toEqual('undefined');
  } else {
    // Every shape waits for the dependency and sees the constructor.
    for (const shape of [measured.cold, measured.second, measured.facade]) {
      expect(shape.defaultType, summary).toEqual('function');
      expect(shape.elapsedMs, summary).toBeGreaterThanOrEqual(measured.holdMs / 2);
    }
  }
});
