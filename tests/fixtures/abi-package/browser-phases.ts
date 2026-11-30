/**
 * Browser phases of the independent harness (ADR-0189 split of
 * run-consumer.ts): one real Chromium page drives the INSTALLED tarball's
 * compiled modules through SSR bytes -> claim -> mount -> update -> dispose,
 * the claimed-projection update and the disconnect/reconnect retention rows.
 */

import { errorMessage, must, mutations, record, recordUnrun, runBuild } from './harness-core.ts';
import type { ConsumerApp } from './harness-core.ts';

/**
 * The browser half of C3-13/C3-16/C3-17 and C4 (TSX-21, consumer-project /
 * precompiled package half). One real Chromium page drives the INSTALLED
 * tarball's compiled modules through every phase and records the runtime
 * probe's ownership/cleanup deltas per phase:
 *
 *   SSR bytes (produced by the app's SSR build from the packaged `ssr` phase)
 *   -> claim -> mount -> update -> dispose; claim-then-update on the CLAIMED
 *   projection (one characterData write, stable node identity, no
 *   re-adoption); disconnect/reconnect retention (a detached claimed region
 *   keeps its scope + subscription, updates, and is re-inserted unchanged);
 *   plus the C3-13 rollback row: a corrupted claimed range must throw
 *   `OEIR_LEAF_CLAIM_MISMATCH` with the borrowed DOM byte-identical, no
 *   leaked writes and a succeeding recovery claim on the correct bytes.
 *
 * `LifetimeScope` and `runtimeProbe` are harness-plumbing deep imports (not
 * package export subpaths), the same disclosure C2 makes for the phase entry.
 */
export async function runBrowserPhases(
  app: ConsumerApp,
  serverHtml: string,
  evidence: Record<string, unknown>,
): Promise<void> {
  const bundle = await runBuild(app.root, {
    name: 'phases',
    entry: app.entryPhases,
    ssr: false,
    boundary: true,
    lib: { name: '__oeAbiConsumerBundle', fileName: 'phases.js' },
  });
  const code = bundle.chunks.find((chunk) => chunk.fileName.endsWith('.js'))?.code;
  must(code !== undefined, 'the phase bundle produced no chunk');
  let playwright: typeof import('playwright') | null = null;
  try {
    playwright = await import('playwright');
  } catch (error) {
    recordUnrun(
      'C4 phases: SSR bytes -> claim -> mount -> update -> dispose in a browser',
      `playwright unavailable: ${errorMessage(error)}`,
    );
    recordUnrun(
      'C3-13 claim-failure rollback on the packaged component',
      'playwright unavailable (same browser harness)',
    );
    recordUnrun(
      'C3-16 claim-then-update on the claimed projection',
      'playwright unavailable (same browser harness)',
    );
    recordUnrun(
      'C3-17 disconnect/reconnect retention',
      'playwright unavailable (same browser harness)',
    );
    return;
  }
  let browser: import('playwright').Browser;
  try {
    browser = await playwright.chromium.launch();
  } catch (error) {
    recordUnrun(
      'C4 phases: SSR bytes -> claim -> mount -> update -> dispose in a browser',
      `chromium unavailable: ${errorMessage(error)}`,
    );
    recordUnrun(
      'C3-13 claim-failure rollback on the packaged component',
      'chromium unavailable (same browser harness)',
    );
    recordUnrun(
      'C3-16 claim-then-update on the claimed projection',
      'chromium unavailable (same browser harness)',
    );
    recordUnrun(
      'C3-17 disconnect/reconnect retention',
      'chromium unavailable (same browser harness)',
    );
    return;
  }
  try {
    const page = await browser.newPage();
    await page.addScriptTag({ content: code });
    const result = (await page.evaluate(
      async ({ html }: { html: string }) => {
        interface ProjectionLike {
          readonly nodes: readonly Node[];
          dispose(detach?: boolean): void;
        }
        interface PhaseApi {
          readonly claimRecipe: (...args: unknown[]) => ProjectionLike;
          readonly insertRecipe: (...args: unknown[]) => ProjectionLike;
          /** Claim-only recipe wrapper, the compiled parent's generated call site. */
          readonly createRecipe: (options: {
            readonly definitionOwner: unknown;
            readonly source: string;
            readonly createProps: () => Record<string, unknown>;
            readonly claim: (
              scope: unknown,
              props: Record<string, unknown>,
              parent: Node,
            ) => readonly Node[];
          }) => unknown;
          readonly signal: <T>(value: T) => { value: T };
          readonly LifetimeScope: new () => { dispose(detach?: boolean): void };
          readonly runtimeProbe: {
            snapshot(): Record<string, number>;
            reset(): void;
          };
          readonly childEntry: {
            mount(
              scope: unknown,
              props: Record<string, unknown>,
              host: Record<string, unknown>,
            ): readonly Node[];
            claim(
              scope: unknown,
              props: Record<string, unknown>,
              host: Record<string, unknown>,
              parent: Node,
              start: Node | null,
            ): readonly [readonly Node[], Node | null];
            ssr(props: Record<string, unknown>, host: Record<string, unknown>): string;
          };
          readonly createRootRecipe: (owner: unknown, host: unknown) => unknown;
        }
        const api = (globalThis as unknown as { __oeAbiConsumer: PhaseApi }).__oeAbiConsumer;
        const flush = async (): Promise<void> => {
          for (let index = 0; index < 8; index += 1) await Promise.resolve();
        };
        interface MutationLog {
          readonly deliver: (records: readonly MutationRecord[]) => void;
          readonly take: () => string[];
        }
        const mutationLog = (observer: MutationObserver, target: Node): MutationLog => {
          const delivered: string[] = [];
          observer.observe(target, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
          });
          return {
            deliver: (records) => {
              for (const record of records) delivered.push(record.type);
            },
            take: () => {
              const records = observer.takeRecords().map((record) => record.type);
              return [...delivered.splice(0), ...records];
            },
          };
        };
        const snap = (): Record<string, number> => api.runtimeProbe.snapshot();
        const delta = (
          before: Record<string, number>,
          after: Record<string, number>,
        ): Record<string, number> => {
          const difference: Record<string, number> = {};
          for (const key of Object.keys(after)) {
            difference[key] = (after[key] ?? 0) - (before[key] ?? 0);
          }
          return difference;
        };
        /**
         * The packaged component's own `ssr` bytes for ONE reactive label, in a
         * freshly attached host: the entry's `ssr` phase renders the signal's
         * current value into its text-slot markers.
         */
        const claimHost = (label: { value: string }): HTMLElement => {
          const element = document.createElement('div');
          element.innerHTML = api.childEntry.ssr(
            {
              get label() {
                return label.value;
              },
            },
            { bindings: {} },
          );
          document.body.appendChild(element);
          return element;
        };
        /**
         * Claim a rendered packaged region through the PACKAGED entry's frozen
         * `claim` — the same call a compiled parent makes: child scope, per-read
         * props record, defining-scope dependency list, parent node and the
         * parent's cursor position. The recipe wrapper stands in for the
         * compiled parent's generated call site; the runtime primitive
         * (`claimRecipe`) owns the projection and its dispose.
         */
        const claimPackaged = (
          label: { value: string },
          hostElement: HTMLElement,
          log: MutationLog,
        ): ProjectionLike => {
          const scope = new api.LifetimeScope();
          const recipe = api.createRecipe({
            definitionOwner: scope,
            source: 'abi-consumer:claimed-region',
            createProps: () => ({
              get label() {
                return label.value;
              },
            }),
            claim: (claimScope, props, parent) =>
              api.childEntry.claim(
                claimScope,
                props,
                { bindings: {}, propDeps: [label] },
                parent,
                parent.firstChild,
              )[0],
          });
          log.take();
          return api.claimRecipe(scope, recipe, hostElement);
        };
        api.runtimeProbe.reset();
        document.body.innerHTML =
          '<div id="host"></div><div id="mount"></div><div id="update"></div>';
        const host = document.getElementById('host') as HTMLElement;
        const mountTarget = document.getElementById('mount') as HTMLElement;
        const updateTarget = document.getElementById('update') as HTMLElement;
        const phases: Record<string, Record<string, number>> = {};

        // ── claim: adopt the SSR bytes with zero writes ──────────────────
        host.innerHTML = html;
        const claimObserver = new MutationObserver((records) => claimLog.deliver(records));
        const claimLog = mutationLog(claimObserver, host);
        claimLog.take();
        const claimStart = snap();
        const claimScope = new api.LifetimeScope();
        const claimRecipe = api.createRootRecipe(claimScope, { props: {}, bindings: {} });
        const projection = api.claimRecipe(claimScope, claimRecipe, host);
        await flush();
        const claimMutations = claimLog.take();
        phases.claim = delta(claimStart, snap());
        const claimedHtml = host.innerHTML;
        const claimedText = host.textContent;
        const claimedNodes = projection.nodes.length;
        claimObserver.disconnect();
        projection.dispose(true);
        await flush();
        phases.claimDispose = delta(claimStart, snap());
        const hostChildrenAfterClaimDispose = host.childNodes.length;

        // ── mount: fresh client render of the same component ─────────────
        const mountStart = snap();
        const mountScope = new api.LifetimeScope();
        const mountRecipe = api.createRootRecipe(mountScope, { props: {}, bindings: {} });
        const mountProjection = api.insertRecipe(mountScope, mountRecipe, mountTarget);
        await flush();
        const mountHtml = mountTarget.innerHTML;
        const mountNodes = mountProjection.nodes.length;
        phases.mount = delta(mountStart, snap());
        mountProjection.dispose(true);
        // A second dispose is idempotent (one region, one cleanup run).
        mountProjection.dispose(true);
        mountScope.dispose(true);
        await flush();
        phases.mountDispose = delta(mountStart, snap());
        const mountChildrenAfterDispose = mountTarget.childNodes.length;

        // ── update: one per-read write with stable node identity ─────────
        const label = api.signal('a');
        const childScope = new api.LifetimeScope();
        const updateBefore = snap();
        const childNodes = api.childEntry.mount(
          childScope,
          {
            get label() {
              return label.value;
            },
          },
          { bindings: {}, propDeps: [label] },
        );
        for (const node of childNodes) updateTarget.appendChild(node);
        const child = updateTarget.firstChild;
        const updateObserver = new MutationObserver((records) => updateLog.deliver(records));
        const updateLog = mutationLog(updateObserver, updateTarget);
        updateLog.take();
        const before = updateTarget.textContent;
        label.value = 'b';
        await flush();
        const updateMutations = updateLog.take();
        phases.update = delta(updateBefore, snap());
        const after = updateTarget.textContent;
        const identity = updateTarget.firstChild === child;
        updateObserver.disconnect();
        childScope.dispose(true);
        await flush();
        phases.updateDispose = delta(updateBefore, snap());

        // ── C3-16: claim-then-update ON the claimed projection ───────────
        // The packaged entry's own `ssr` bytes are rendered from a REACTIVE
        // prop and adopted by the entry's own `claim`; writing the signal
        // AFTER the claim must write the claimed text slot in place: one
        // characterData record, stable node identity, no second
        // projection/region (no re-adoption/re-claim).
        const claimedLabel = api.signal('a');
        const claimedHost = claimHost(claimedLabel);
        const claimedObserver = new MutationObserver((records) => claimedLog.deliver(records));
        const claimedLog = mutationLog(claimedObserver, claimedHost);
        const claimedStart = snap();
        const claimedProjection = claimPackaged(claimedLabel, claimedHost, claimedLog);
        await flush();
        const claimedClaimMutations = claimedLog.take();
        const claimedElement = claimedProjection.nodes[0] as Element;
        const claimedSlot = claimedElement.childNodes[1] as CharacterData;
        const claimedTextBefore = claimedSlot.nodeValue;
        const claimedAfterClaim = delta(claimedStart, snap());
        claimedLabel.value = 'b';
        await flush();
        const claimedUpdateMutations = claimedLog.take();
        const claimedAfterUpdate = delta(claimedStart, snap());
        const claimedTextAfter = claimedSlot.nodeValue;
        const claimedIdentity =
          claimedHost.firstChild === claimedElement &&
          claimedProjection.nodes[0] === claimedElement &&
          claimedElement.childNodes[1] === claimedSlot;
        claimedObserver.disconnect();
        claimedProjection.dispose(true);
        await flush();
        const claimedAfterDispose = delta(claimedStart, snap());
        const claimedChildrenAfterDispose = claimedHost.childNodes.length;

        // ── C3-17: disconnect/reconnect RETENTION ────────────────────────
        // Claim the packaged region, DETACH it (DOM disconnected while the
        // scope and its write subscription stay live), write the signal while
        // detached, re-insert the SAME node, keep updating, then dispose
        // exactly once (an idempotent second dispose runs no cleanup again).
        const retainedLabel = api.signal('a');
        const retainedHost = claimHost(retainedLabel);
        const retainedObserver = new MutationObserver((records) => retainedLog.deliver(records));
        const retainedLog = mutationLog(retainedObserver, retainedHost);
        const retainedStart = snap();
        const retainedProjection = claimPackaged(retainedLabel, retainedHost, retainedLog);
        await flush();
        const retainedClaimMutations = retainedLog.take();
        const retainedElement = retainedProjection.nodes[0] as Element;
        const retainedText = retainedElement.childNodes[1] as CharacterData;
        const retainedTextBefore = retainedText.nodeValue;
        retainedHost.removeChild(retainedElement);
        const retainedHostAfterDetach = retainedHost.childNodes.length;
        const retainedDetachMutations = retainedLog.take();
        // The region is out of the observed subtree now: observe it directly
        // so a write while detached is recorded.
        retainedObserver.observe(retainedElement, {
          subtree: true,
          childList: true,
          characterData: true,
        });
        retainedLabel.value = 'b';
        await flush();
        const retainedDetachedMutations = retainedLog.take();
        const retainedDetachedText = retainedElement.textContent;
        const retainedAfterDetachedWrite = delta(retainedStart, snap());
        retainedHost.appendChild(retainedElement);
        const retainedReattachMutations = retainedLog.take();
        const retainedIdentity =
          retainedHost.firstChild === retainedElement &&
          retainedProjection.nodes[0] === retainedElement &&
          retainedElement.childNodes[1] === retainedText;
        retainedLabel.value = 'c';
        await flush();
        const retainedReattachedMutations = retainedLog.take();
        const retainedTextAfterReattach = retainedElement.textContent;
        retainedObserver.disconnect();
        retainedProjection.dispose(true);
        await flush();
        const retainedAfterFirstDispose = delta(retainedStart, snap());
        const retainedChildrenAfterFirstDispose = retainedHost.childNodes.length;
        retainedProjection.dispose(true);
        await flush();
        const retainedAfterSecondDispose = delta(retainedStart, snap());

        // ── C3-13: corrupted claimed range -> bounded recovery ───────────
        // One text-slot boundary marker is rewritten (`oe:t:0` -> `oe:t:1`):
        // the packaged component's claim must reject it with the internal
        // `OEIR_LEAF_CLAIM_MISMATCH` identity, without touching the borrowed
        // DOM, before any activation write.
        const corruptedHtml = html.replace('<!--oe:t:0-->', '<!--oe:t:1-->');
        host.innerHTML = corruptedHtml;
        const corruptedInput = host.innerHTML;
        const failedObserver = new MutationObserver((records) => failedLog.deliver(records));
        const failedLog = mutationLog(failedObserver, host);
        failedLog.take();
        const failedStart = snap();
        let failureCode = '';
        let failureMessage = '';
        try {
          const failedScope = new api.LifetimeScope();
          const failedRecipe = api.createRootRecipe(failedScope, { props: {}, bindings: {} });
          api.claimRecipe(failedScope, failedRecipe, host);
        } catch (error) {
          failureCode = String((error as { code?: unknown }).code ?? '');
          failureMessage = String((error as { message?: unknown }).message ?? '');
        }
        await flush();
        const failureMutations = failedLog.take();
        phases.claimFailure = delta(failedStart, snap());
        const failureHtml = host.innerHTML;
        failedObserver.disconnect();

        // The failed attempt committed no cursor: the SAME corrupted DOM
        // reports the SAME structural mismatch again instead of a
        // cursor/extra-node artifact.
        let retryCode = '';
        try {
          const retryScope = new api.LifetimeScope();
          const retryRecipe = api.createRootRecipe(retryScope, { props: {}, bindings: {} });
          api.claimRecipe(retryScope, retryRecipe, host);
        } catch (error) {
          retryCode = String((error as { code?: unknown }).code ?? '');
        }

        // Next correct claim recovers: the correct SSR bytes claim cleanly,
        // adopt the same DOM mount produces, and dispose leaves no residue.
        host.innerHTML = html;
        const recoveryObserver = new MutationObserver((records) => recoveryLog.deliver(records));
        const recoveryLog = mutationLog(recoveryObserver, host);
        recoveryLog.take();
        const recoveryStart = snap();
        const recoveryScope = new api.LifetimeScope();
        const recoveryRecipe = api.createRootRecipe(recoveryScope, { props: {}, bindings: {} });
        const recoveryProjection = api.claimRecipe(recoveryScope, recoveryRecipe, host);
        await flush();
        const recoveryMutations = recoveryLog.take();
        phases.recovery = delta(recoveryStart, snap());
        const recoveryHtml = host.innerHTML;
        recoveryObserver.disconnect();
        recoveryProjection.dispose(true);
        await flush();
        phases.recoveryDispose = delta(recoveryStart, snap());
        const recoveryChildrenAfterDispose = host.childNodes.length;

        return {
          claimMutations,
          claimedHtml,
          claimedText,
          claimedNodes,
          hostChildrenAfterClaimDispose,
          mountHtml,
          mountNodes,
          mountChildrenAfterDispose,
          before,
          after,
          updateMutations,
          identity,
          phases,
          failure: {
            corruptedDiffers: corruptedHtml !== html,
            code: failureCode,
            message: failureMessage,
            htmlIdentical: failureHtml === corruptedInput,
            mutations: failureMutations,
            retryCode,
          },
          recovery: {
            mutations: recoveryMutations,
            htmlEqualsMount: recoveryHtml === mountHtml,
            childrenAfterDispose: recoveryChildrenAfterDispose,
          },
          claimThenUpdate: {
            claimMutations: claimedClaimMutations,
            textBefore: claimedTextBefore,
            textAfter: claimedTextAfter,
            updateMutations: claimedUpdateMutations,
            adoptedNodes: claimedProjection.nodes.length,
            identity: claimedIdentity,
            afterClaim: claimedAfterClaim,
            afterUpdate: claimedAfterUpdate,
            afterDispose: claimedAfterDispose,
            childrenAfterDispose: claimedChildrenAfterDispose,
          },
          reconnect: {
            claimMutations: retainedClaimMutations,
            textBefore: retainedTextBefore,
            hostChildrenAfterDetach: retainedHostAfterDetach,
            detachMutations: retainedDetachMutations,
            detachedMutations: retainedDetachedMutations,
            detachedText: retainedDetachedText,
            detachedDelta: retainedAfterDetachedWrite,
            identity: retainedIdentity,
            reattachMutations: retainedReattachMutations,
            reattachedMutations: retainedReattachedMutations,
            textAfterReattach: retainedTextAfterReattach,
            afterFirstDispose: retainedAfterFirstDispose,
            afterSecondDispose: retainedAfterSecondDispose,
            childrenAfterFirstDispose: retainedChildrenAfterFirstDispose,
          },
        };
      },
      { html: serverHtml },
    )) as {
      claimMutations: string[];
      claimedHtml: string;
      claimedText: string | null;
      claimedNodes: number;
      hostChildrenAfterClaimDispose: number;
      mountHtml: string;
      mountNodes: number;
      mountChildrenAfterDispose: number;
      before: string | null;
      after: string | null;
      updateMutations: string[];
      identity: boolean;
      phases: Record<string, Record<string, number>>;
      failure: {
        corruptedDiffers: boolean;
        code: string;
        message: string;
        htmlIdentical: boolean;
        mutations: string[];
        retryCode: string;
      };
      recovery: {
        mutations: string[];
        htmlEqualsMount: boolean;
        childrenAfterDispose: number;
      };
      claimThenUpdate: {
        claimMutations: string[];
        textBefore: string | null;
        textAfter: string | null;
        updateMutations: string[];
        adoptedNodes: number;
        identity: boolean;
        afterClaim: Record<string, number>;
        afterUpdate: Record<string, number>;
        afterDispose: Record<string, number>;
        childrenAfterDispose: number;
      };
      reconnect: {
        claimMutations: string[];
        textBefore: string | null;
        hostChildrenAfterDetach: number;
        detachMutations: string[];
        detachedMutations: string[];
        detachedText: string | null;
        detachedDelta: Record<string, number>;
        identity: boolean;
        reattachMutations: string[];
        reattachedMutations: string[];
        textAfterReattach: string | null;
        afterFirstDispose: Record<string, number>;
        afterSecondDispose: Record<string, number>;
        childrenAfterFirstDispose: number;
      };
    };
    await page.close();

    // ── claim phase ──────────────────────────────────────────────────────
    must(
      result.claimMutations.length === 0,
      `claim wrote to the SSR DOM: ${result.claimMutations.join(',')}`,
    );
    must(result.claimedNodes >= 1, 'claim adopted no node');
    must(
      result.claimedText?.includes('hello') === true,
      `claimed text is ${JSON.stringify(result.claimedText)}`,
    );
    must(result.claimedHtml === result.mountHtml, 'claim and mount produced different DOM');
    must(
      result.hostChildrenAfterClaimDispose === 0,
      'claim dispose(true) did not remove the composed region',
    );
    // ── mount phase ──────────────────────────────────────────────────────
    must(result.mountNodes >= 1, 'mount produced no node');
    must(
      result.mountChildrenAfterDispose === 0,
      'mount region survived dispose(true) (or the idempotent second dispose re-ran)',
    );
    // ── update phase ─────────────────────────────────────────────────────
    must(
      result.before === 'a',
      `packaged component initial text is ${JSON.stringify(result.before)}`,
    );
    must(
      result.after === 'b',
      `packaged component updated text is ${JSON.stringify(result.after)}`,
    );
    must(
      result.updateMutations.length === 1 && result.updateMutations[0] === 'characterData',
      `the packaged component update produced ${JSON.stringify(result.updateMutations)}`,
    );
    must(
      result.identity,
      'the packaged component update replaced the node instead of writing its text slot',
    );
    // ── C3-16 claim-then-update on the claimed projection ────────────────
    const claimed = result.claimThenUpdate;
    must(
      claimed.claimMutations.length === 0,
      `the claim of the reactive-prop SSR range wrote ${claimed.claimMutations.join(',')}`,
    );
    must(
      claimed.textBefore === 'a',
      `the claimed projection text before the write is ${JSON.stringify(claimed.textBefore)}`,
    );
    must(
      claimed.updateMutations.length === 1 && claimed.updateMutations[0] === 'characterData',
      `the claimed projection update produced ${JSON.stringify(claimed.updateMutations)}`,
    );
    must(
      claimed.textAfter === 'b',
      `the claimed projection text after the write is ${JSON.stringify(claimed.textAfter)}`,
    );
    must(
      claimed.identity,
      'the claimed-projection update replaced/re-adopted the node instead of writing its text slot',
    );
    must(
      claimed.adoptedNodes === 1,
      `the claim adopted ${claimed.adoptedNodes} node(s) instead of the one packaged region`,
    );
    must(
      claimed.afterClaim.projections === 1 && claimed.afterClaim.regions === 1,
      'the claimed projection was not committed exactly once',
    );
    must(
      claimed.afterClaim.subscriptions === 1,
      'the claimed projection opened no write subscription for the reactive prop',
    );
    must(
      claimed.afterUpdate.projections === claimed.afterClaim.projections &&
        claimed.afterUpdate.regions === claimed.afterClaim.regions &&
        claimed.afterUpdate.nodes === claimed.afterClaim.nodes,
      'the prop write re-adopted/re-claimed the region (a new projection/region/node appeared)',
    );
    must(
      claimed.afterDispose.disposed === 1 && claimed.afterDispose.unsubscribed === 1,
      'the claimed projection dispose did not run exactly once ' +
        `(disposed=${claimed.afterDispose.disposed}, unsubscribed=${claimed.afterDispose.unsubscribed})`,
    );
    must(
      claimed.childrenAfterDispose === 0,
      'the claimed projection region survived dispose(true)',
    );
    // ── C3-17 disconnect/reconnect retention ─────────────────────────────
    const retained = result.reconnect;
    must(
      retained.claimMutations.length === 0,
      `the claim of the reconnect region wrote ${retained.claimMutations.join(',')}`,
    );
    must(
      retained.textBefore === 'a',
      `the reconnect region text before disconnect is ${JSON.stringify(retained.textBefore)}`,
    );
    must(retained.hostChildrenAfterDetach === 0, 'the claimed region was not detached');
    must(
      retained.detachMutations.length === 1 && retained.detachMutations[0] === 'childList',
      `detaching the claimed region produced ${JSON.stringify(retained.detachMutations)}`,
    );
    must(
      retained.detachedMutations.length === 1 && retained.detachedMutations[0] === 'characterData',
      `the write while detached produced ${JSON.stringify(retained.detachedMutations)}`,
    );
    must(
      retained.detachedText === 'b',
      `the detached region text is ${JSON.stringify(retained.detachedText)}`,
    );
    must(
      retained.detachedDelta.disposed === 0 && retained.detachedDelta.unsubscribed === 0,
      'the detached claimed region was disposed/unsubscribed instead of retained',
    );
    must(
      retained.detachedDelta.projections === 1 &&
        retained.detachedDelta.regions === 1 &&
        retained.detachedDelta.nodes === 1 &&
        retained.detachedDelta.subscriptions === 1,
      'the detached write created/rebound the projection instead of reusing the claim ' +
        `(${JSON.stringify(retained.detachedDelta)})`,
    );
    must(retained.identity, 'the re-inserted region is not the same claimed node tree');
    must(
      retained.reattachMutations.length === 1 && retained.reattachMutations[0] === 'childList',
      `re-inserting the claimed region produced ${JSON.stringify(retained.reattachMutations)}`,
    );
    must(
      retained.reattachedMutations.length === 1 &&
        retained.reattachedMutations[0] === 'characterData',
      `the first write after reattach produced ${JSON.stringify(retained.reattachedMutations)}`,
    );
    must(
      retained.textAfterReattach === 'c',
      `the reattached region text is ${JSON.stringify(retained.textAfterReattach)}`,
    );
    must(
      retained.afterFirstDispose.disposed === 1 &&
        retained.afterFirstDispose.unsubscribed === 1 &&
        retained.childrenAfterFirstDispose === 0,
      'the reconnected region dispose(true) did not remove the region exactly once ' +
        `(${JSON.stringify(retained.afterFirstDispose)}, children=${retained.childrenAfterFirstDispose})`,
    );
    must(
      retained.afterSecondDispose.disposed === retained.afterFirstDispose.disposed &&
        retained.afterSecondDispose.unsubscribed === retained.afterFirstDispose.unsubscribed,
      'the idempotent second dispose ran the retention cleanup again',
    );
    // ── phase counters (C4: ownership / cleanup counts) ──────────────────
    const phases = result.phases;
    const phase = (name: string): Record<string, number> => phases[name] ?? {};
    must(phase('claim').projections === 1, 'claim recorded no projection');
    must(phase('claim').subscriptions === 0, 'claim opened a subscription for static props');
    must(phase('claimDispose').disposed === 1, 'claim dispose did not dispose the projection once');
    must(
      phase('claimDispose').unsubscribed === phase('claim').subscriptions,
      'claim cleanup did not close exactly the subscriptions it opened',
    );
    must(phase('mount').projections === 1, 'mount recorded no projection');
    must(phase('mount').subscriptions === 0, 'mount opened a subscription for static props');
    must(phase('mountDispose').disposed === 1, 'mount dispose did not dispose the projection once');
    must(
      phase('mountDispose').unsubscribed === phase('mount').subscriptions,
      'mount cleanup did not close exactly the subscriptions it opened',
    );
    must(phase('update').subscriptions === 1, 'the prop update opened no write subscription');
    must(
      phase('updateDispose').unsubscribed === 1,
      'the prop update subscription was not released on dispose',
    );
    // ── C3-13 rollback ───────────────────────────────────────────────────
    must(result.failure.corruptedDiffers, 'the corrupted SSR bytes are identical to the control');
    must(
      result.failure.code === 'OEIR_LEAF_CLAIM_MISMATCH',
      `the corrupted claim reported ${JSON.stringify(result.failure.code)} instead of ` +
        `OEIR_LEAF_CLAIM_MISMATCH (${result.failure.message})`,
    );
    must(
      result.failure.htmlIdentical,
      'the failed claim mutated the borrowed DOM (it is not byte-identical)',
    );
    must(
      result.failure.mutations.length === 0,
      `the failed claim made ${result.failure.mutations.length} DOM mutation(s): ` +
        result.failure.mutations.join(','),
    );
    must(
      phase('claimFailure').projections === 0 && phase('claimFailure').subscriptions === 0,
      'the failed claim committed a projection or subscription instead of rolling back',
    );
    must(
      result.failure.retryCode === 'OEIR_LEAF_CLAIM_MISMATCH',
      `the retry on the same corrupted DOM reported ${JSON.stringify(result.failure.retryCode)} ` +
        '(the failed attempt did not restore the claim cursor)',
    );
    must(
      result.recovery.mutations.length === 0,
      `the recovery claim wrote to the DOM: ${result.recovery.mutations.join(',')}`,
    );
    must(result.recovery.htmlEqualsMount, 'the recovery claim DOM differs from mount DOM');
    must(result.recovery.childrenAfterDispose === 0, 'the recovered region survived dispose(true)');

    record(
      'C4 phases: SSR bytes -> claim -> mount -> update -> dispose (real Chromium)',
      `engine=chromium version=${browser.version()} LOCAL; claim mutations 0; claim DOM == mount DOM; ` +
        'one characterData update with stable node identity; dispose removed the region once',
    );
    record(
      'C3-13 claim-failure rollback on the packaged component',
      'corrupted SSR bytes -> OEIR_LEAF_CLAIM_MISMATCH; borrowed DOM byte-identical; ' +
        'no DOM writes/subscriptions; retry same mismatch; correct bytes recover',
    );
    record(
      'C3-16 claim-then-update on the claimed projection (real Chromium)',
      'the packaged entry claim adopted its reactive-prop SSR bytes with 0 writes; one prop write ' +
        '-> exactly one characterData on the claimed text node, same adopted node identity, ' +
        'no second projection/adoption; dispose removed the claimed region once',
    );
    record(
      'C3-17 disconnect/reconnect retention (real Chromium)',
      'the detached claimed region kept its scope and write subscription; the while-detached write ' +
        'updated the SAME text node; re-insert kept node identity; the post-reattach write updated ' +
        'it again; dispose(true) ran exactly once and the idempotent second dispose ran no cleanup',
    );
    mutations.push({
      row: 'C3-13 claim-failure rollback on the packaged component',
      expected: 'OEIR_LEAF_CLAIM_MISMATCH',
      observed: result.failure.code,
      status: 'PASS',
      detail:
        `borrowedDomByteIdentical=${result.failure.htmlIdentical} ` +
        `domMutations=${result.failure.mutations.length} ` +
        `failedProjectionCommitted=${phase('claimFailure').projections} ` +
        `retryCode=${result.failure.retryCode} ` +
        `recoveryClaimEqualsMount=${result.recovery.htmlEqualsMount} ` +
        `recoveryMutations=${result.recovery.mutations.length} ` +
        `recoveryChildrenAfterDispose=${result.recovery.childrenAfterDispose}`,
    });
    mutations.push({
      row: 'C3-16 claim-then-update on the claimed projection',
      expected: 'one characterData mutation on the claimed text node, stable identity',
      observed:
        `mutations=${claimed.updateMutations.join(',')} identity=${claimed.identity} ` +
        `text=${JSON.stringify(claimed.textBefore)}->${JSON.stringify(claimed.textAfter)}`,
      status: 'PASS',
      detail:
        `claimMutations=${claimed.claimMutations.length} adoptedNodes=${claimed.adoptedNodes} ` +
        `afterClaimProjections=${claimed.afterClaim.projections} ` +
        `afterUpdateProjections=${claimed.afterUpdate.projections} ` +
        `afterUpdateRegions=${claimed.afterUpdate.regions} ` +
        `subscriptions=${claimed.afterClaim.subscriptions} ` +
        `disposed=${claimed.afterDispose.disposed} ` +
        `unsubscribed=${claimed.afterDispose.unsubscribed} ` +
        `childrenAfterDispose=${claimed.childrenAfterDispose}`,
    });
    mutations.push({
      row: 'C3-17 disconnect/reconnect retention',
      expected: 'detached writes retained, same identity, reattach updates, cleanups once',
      observed:
        `detach=${retained.detachMutations.join(',')} detachedWrite=` +
        `${retained.detachedMutations.join(',')} identity=${retained.identity} ` +
        `reattach=${retained.reattachMutations.join(',')} reattachedWrite=` +
        `${retained.reattachedMutations.join(',')} text=` +
        `${JSON.stringify(retained.textBefore)}->${JSON.stringify(retained.detachedText)}->` +
        `${JSON.stringify(retained.textAfterReattach)}`,
      status: 'PASS',
      detail:
        `claimMutations=${retained.claimMutations.length} ` +
        `hostChildrenAfterDetach=${retained.hostChildrenAfterDetach} ` +
        `detachedProjections=${retained.detachedDelta.projections} ` +
        `detachedSubscriptions=${retained.detachedDelta.subscriptions} ` +
        `detachedDisposed=${retained.detachedDelta.disposed} ` +
        `detachedUnsubscribed=${retained.detachedDelta.unsubscribed} ` +
        `firstDispose=${retained.afterFirstDispose.disposed} ` +
        `secondDispose=${retained.afterSecondDispose.disposed} ` +
        `unsubscribed=${retained.afterFirstDispose.unsubscribed} ` +
        `childrenAfterDispose=${retained.childrenAfterFirstDispose}`,
    });
    evidence.browser = {
      engine: 'chromium',
      version: browser.version(),
      phases: result.phases,
      claimMutations: result.claimMutations.length,
      claimedNodes: result.claimedNodes,
      claimEqualsMount: result.claimedHtml === result.mountHtml,
      mountNodes: result.mountNodes,
      hostChildrenAfterClaimDispose: result.hostChildrenAfterClaimDispose,
      mountChildrenAfterDispose: result.mountChildrenAfterDispose,
      updateMutations: result.updateMutations,
      updateIdentityStable: result.identity,
      claimThenUpdate: claimed,
      reconnect: retained,
      claimFailure: {
        code: result.failure.code,
        detail: result.failure.message,
        borrowedDomByteIdentical: result.failure.htmlIdentical,
        domMutations: result.failure.mutations.length,
        retryCode: result.failure.retryCode,
      },
      recovery: {
        domMutations: result.recovery.mutations.length,
        claimEqualsMount: result.recovery.htmlEqualsMount,
        childrenAfterDispose: result.recovery.childrenAfterDispose,
      },
    };
  } finally {
    await browser.close();
  }
}
