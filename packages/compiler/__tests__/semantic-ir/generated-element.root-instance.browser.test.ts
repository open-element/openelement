/**
 * Drive root instance setup and reactive updates through the real custom element
 * lifecycle, including SSR adoption and reconnect with the retained state.
 */

import { describe, expect, test, beforeAll, afterAll } from 'vitest';
import {
  SETUPSUITE_TIMEOUT,
  conditionBundle,
  conditionTag,
  depth2Bundle,
  depth2Tag,
  nestedBundle,
  nestedTag,
  openPage,
  seedBundle,
  seedTag,
  setupSuite,
  teardownSuite,
} from './generated-element.root-instance-testlib.ts';

beforeAll(setupSuite, SETUPSUITE_TIMEOUT);
afterAll(teardownSuite);

type RootHost = HTMLElement & {
  seed: number;
  label: string;
  dispose: (detach?: boolean) => void;
};

async function evaluateRoot<T>(
  bundle: string,
  tag: string,
  run: (tagName: string) => Promise<T>,
): Promise<T> {
  const page = await openPage(bundle);
  try {
    return await page.evaluate(run, tag);
  } finally {
    await page.close();
  }
}

describe('T3 root generated setup retention (Chromium)', () => {
  test('R1 root private setup survives disconnect/reconnect and re-runs only after dispose', async () => {
    const result = await evaluateRoot(seedBundle, seedTag, async (tagName) => {
      const tick = window.__oeTick;
      customElements.define(tagName, window.__oeRootInstance.GeneratedElement);
      const host = document.createElement(tagName) as RootHost;
      host.seed = 1;
      host.label = '{"keep":1}';
      document.body.append(host);
      await tick();
      const mountedNode = host.firstChild;
      const mounted = { text: host.textContent, childCount: host.childNodes.length };
      host.remove();
      await tick();
      // A prop change while disconnected must not reach the retained setup.
      host.seed = 3;
      document.body.append(host);
      await tick();
      const reconnected = {
        text: host.textContent,
        sameNode: host.firstChild === mountedNode,
      };
      host.remove();
      await tick();
      host.dispose(true);
      document.body.append(host);
      await tick();
      const afterDispose = {
        text: host.textContent,
        sameNode: host.firstChild === mountedNode,
        childCount: host.childNodes.length,
      };
      const errors = window.__oeErrors.slice();
      return { mounted, reconnected, afterDispose, errors };
    });
    // No connect error: the `missing` snapshot is a legitimately `undefined`
    // value, so the alias own-property check (not a value check) accepted it.
    expect(result.errors).toEqual([]);
    expect(result.mounted).toEqual({ text: '1', childCount: 1 });
    // HEAD re-evaluates the setup local in `SeedCard__claim` and writes "3";
    // T3 must alias the retained record and keep "1".
    expect(result.reconnected).toEqual({ text: '1', sameNode: true });
    // dispose is not disconnect: the next connect creates a NEW instance and
    // evaluates setup again, so the live prop is observed.
    expect(result.afterDispose).toEqual({ text: '3', sameNode: false, childCount: 1 });
  });

  test('R2 a failed reconnect claim keeps the retained setup record', async () => {
    const result = await evaluateRoot(seedBundle, seedTag, async (tagName) => {
      const tick = window.__oeTick;
      customElements.define(tagName, window.__oeRootInstance.GeneratedElement);
      const host = document.createElement(tagName) as RootHost;
      host.seed = 1;
      host.label = 'null';
      document.body.append(host);
      await tick();
      const retainedSpan = host.firstChild;
      host.remove();
      await tick();
      host.seed = 3;
      // Structurally damage the owned region: the claim must fail closed
      // before any write and must not destroy the retained setup record.
      retainedSpan!.remove();
      const errorsBefore = window.__oeErrors.length;
      document.body.append(host);
      await tick();
      const failed = {
        childCount: host.childNodes.length,
        errors: window.__oeErrors.slice(errorsBefore),
      };
      // Restore the exact retained node, retry the claim.
      host.appendChild(retainedSpan!);
      host.remove();
      await tick();
      document.body.append(host);
      await tick();
      const retried = { text: host.textContent, sameNode: host.firstChild === retainedSpan };
      host.remove();
      return { failed, retried, errors: window.__oeErrors.slice() };
    });
    expect(result.failed.childCount).toBe(0);
    expect(result.failed.errors.length).toBe(1);
    expect(result.failed.errors[0]).toContain('OEIR_LEAF_CLAIM_MISMATCH');
    // The retained setup record survived the failed claim: the retry shows
    // the snapshot taken at first connect (1), not the live prop (3).
    expect(result.retried).toEqual({ text: '1', sameNode: true });
  });

  test('R3 a setup factory throw rolls back and the next connect re-runs setup', async () => {
    const result = await evaluateRoot(seedBundle, seedTag, async (tagName) => {
      const tick = window.__oeTick;
      customElements.define(tagName, window.__oeRootInstance.GeneratedElement);
      const host = document.createElement(tagName) as RootHost;
      host.seed = 5;
      host.label = 'not-json';
      document.body.append(host);
      await tick();
      const failed = {
        childCount: host.childNodes.length,
        text: host.textContent,
        errors: window.__oeErrors.slice(),
      };
      host.remove();
      await tick();
      // Recover the authored input; the next connect must create a NEW
      // instance and evaluate setup again with the live values.
      host.label = '{"fixed":true}';
      document.body.append(host);
      await tick();
      const retried = { text: host.textContent, childCount: host.childNodes.length };
      host.remove();
      return { failed, retried };
    });
    expect(result.failed.childCount).toBe(0);
    expect(result.failed.text).toBe('');
    expect(result.failed.errors.length).toBe(1);
    expect(result.failed.errors[0]).toMatch(/JSON|Unexpected token/);
    expect(result.retried).toEqual({ text: '5', childCount: 1 });
  });

  test('R4 T1: a DIRECT hostless child retains its setup across the parent reconnect', async () => {
    const result = await evaluateRoot(nestedBundle, nestedTag, async (tagName) => {
      const tick = window.__oeTick;
      customElements.define(tagName, window.__oeRootInstance.GeneratedElement);
      const host = document.createElement(tagName) as RootHost;
      // The generated leaf writes static className attributes through the
      // literal `className` attribute channel (not the DOM `class`
      // property), so tag selectors keep this row independent of that
      // separate attribute-channel fact.
      const readRoot = () => host.querySelector('b')!.textContent;
      const read = () => ({ root: readRoot(), child: host.querySelector('em')!.textContent });
      const setups = () => window.__oeSetupCounts.Child ?? 0;
      host.seed = 1;
      host.label = 'null';
      document.body.append(host);
      await tick();
      const rootNode = host.querySelector('b');
      const mounted = { ...read(), setups: setups() };
      // 16b-LC retained-child depth-1: remove -> change the prop while disconnected ->
      // re-append. The reconnect claim must REUSE the retained child record
      // (setup did not run again) and keep the snapshot taken at first
      // connect, while the root keeps its own retained setup too.
      host.remove();
      await tick();
      host.seed = 3;
      document.body.append(host);
      await tick();
      const reconnected = read();
      const reconnectedSetups = setups();
      const sameRootNode = host.querySelector('b') === rootNode;
      host.remove();
      const errors = window.__oeErrors.slice();
      return { mounted, reconnected, reconnectedSetups, sameRootNode, errors };
    });
    expect(result.errors).toEqual([]);
    expect(result.mounted).toEqual({ root: '1', child: '1', setups: 1 });
    // DEPTH-1 acceptance: direct hostless child setup runs once and survives
    // the reconnect (root and child both read the snapshot taken at mount).
    expect(result.reconnected).toEqual({ root: '1', child: '1' });
    expect(result.reconnectedSetups).toBe(1);
    expect(result.sameRootNode).toBe(true);
  });

  test('R5 T2: per-connect lifetime + condition; no ledger-state error', async () => {
    const result = await evaluateRoot(nestedBundle, nestedTag, async (tagName) => {
      const tick = window.__oeTick;
      customElements.define(tagName, window.__oeRootInstance.GeneratedElement);
      const host = document.createElement(tagName) as RootHost;
      const connects = () => window.__oeConnects.Child ?? 0;
      const setups = () => window.__oeSetupCounts.Child ?? 0;
      const childText = () => host.querySelector('em')!.textContent;
      host.seed = 1;
      host.label = 'null';
      document.body.append(host);
      await tick();
      const cycles: Array<{ connectsAfterConnect: number; connectsAfterDisconnect: number }> = [];
      for (let index = 0; index < 3; index += 1) {
        host.remove();
        await tick();
        const connectsAfterDisconnect = connects();
        document.body.append(host);
        await tick();
        cycles.push({ connectsAfterConnect: connects(), connectsAfterDisconnect });
      }
      const childAfterCycles = childText();
      const setupsAfterCycles = setups();
      // The discarded record is not resurrected: after the cycles the child
      // still shows the mount snapshot, and exactly one setup ever ran.
      host.remove();
      const errors = window.__oeErrors.slice();
      return { cycles, childAfterCycles, setupsAfterCycles, errors };
    });
    // The per-connect scope is a plain child of the connection scope: every
    // disconnect runs its cleanup exactly once and every reconnect re-arms it.
    expect(result.cycles).toEqual([
      { connectsAfterConnect: 1, connectsAfterDisconnect: 0 },
      { connectsAfterConnect: 1, connectsAfterDisconnect: 0 },
      { connectsAfterConnect: 1, connectsAfterDisconnect: 0 },
    ]);
    expect(result.childAfterCycles).toBe('1');
    expect(result.setupsAfterCycles).toBe(1);
    // No stale child under the retained scope (the B1 failure identity would
    // surface as OEIR_INSTANCE_LEDGER_*).
    expect(result.errors).toEqual([]);
  });

  test('R6 T2b: condition off/on re-runs setup and discards the old record', async () => {
    const result = await evaluateRoot(conditionBundle, conditionTag, async (tagName) => {
      const tick = window.__oeTick;
      customElements.define(tagName, window.__oeRootInstance.GeneratedElement);
      const host = document.createElement(tagName) as RootHost & { show: boolean };
      const connects = () => window.__oeConnects.Child ?? 0;
      const setups = () => window.__oeSetupCounts.Child ?? 0;
      const childText = () => host.querySelector('em')?.textContent ?? null;
      host.seed = 1;
      host.label = 'null';
      host.show = true;
      document.body.append(host);
      await tick();
      const visible = { text: childText(), connects: connects(), setups: setups() };
      // Branch removal: R1 disposes the branch and releases the retained
      // entry; the per-connect cleanup ran, the DOM is gone.
      host.show = false;
      await tick();
      const hidden = {
        text: childText(),
        off: host.querySelector('i')?.textContent ?? null,
        connects: connects(),
      };
      // Re-entering the branch runs setup on a FRESH retained instance with
      // the live prop, never the discarded record.
      host.seed = 5;
      host.show = true;
      await tick();
      const retried = { text: childText(), setups: setups(), connects: connects() };
      host.remove();
      const errors = window.__oeErrors.slice();
      return { visible, hidden, retried, errors };
    });
    expect(result.visible).toEqual({ text: '1', connects: 1, setups: 1 });
    expect(result.hidden).toEqual({ text: null, off: 'off', connects: 0 });
    expect(result.retried).toEqual({ text: '5', setups: 2, connects: 1 });
    expect(result.errors).toEqual([]);
  });

  test('R7 T3: rollback error discipline (throwing retained cleanup + failed construction)', async () => {
    // A) A throwing retained setup cleanup: the branch DOM is removed FIRST
    //    (dispose error precedence), the release error surfaces once, and a
    //    later structural change still rebuilds the branch.
    const cleanup = await evaluateRoot(conditionBundle, conditionTag, async (tagName) => {
      const tick = window.__oeTick;
      customElements.define(tagName, window.__oeRootInstance.GeneratedElement);
      const host = document.createElement(tagName) as RootHost & { show: boolean };
      const setups = () => window.__oeSetupCounts.Child ?? 0;
      const childText = () => host.querySelector('em')?.textContent ?? null;
      host.seed = 1;
      host.label = 'null';
      host.show = true;
      window.__oeFailSetupCleanup = true;
      document.body.append(host);
      await tick();
      const mounted = { text: childText(), setups: setups() };
      let removalError: string | null = null;
      try {
        host.show = false;
      } catch (error) {
        removalError = error instanceof Error ? error.message : String(error);
      }
      await tick();
      const afterRemoval = {
        child: childText(),
        off: host.querySelector('i')?.textContent ?? null,
      };
      // The refresh aborted after disposing the branch; a later change builds
      // a fresh branch with a fresh retained instance (setup ran again).
      window.__oeFailSetupCleanup = false;
      host.show = true;
      await tick();
      host.show = false;
      await tick();
      const retried = {
        child: childText(),
        off: host.querySelector('i')?.textContent ?? null,
        setups: setups(),
      };
      host.remove();
      const errors = window.__oeErrors.slice();
      return { mounted, removalError, afterRemoval, retried, errors };
    });
    expect(cleanup.mounted).toEqual({ text: '1', setups: 1 });
    expect(cleanup.removalError).toContain('child cleanup boom');
    // dispose(true) removed the branch region even though the release threw.
    expect(cleanup.afterRemoval).toEqual({ child: null, off: null });
    expect(cleanup.retried).toEqual({ child: null, off: 'off', setups: 2 });
    expect(cleanup.errors.filter((message) => message.includes('OEIR_INSTANCE_LEDGER_'))).toEqual(
      [],
    );

    // B) A failed construction in the NEW branch: R2 disposes + releases, then
    //    rethrows the ORIGINAL construction error and the retry re-runs setup.
    const construction = await evaluateRoot(conditionBundle, conditionTag, async (tagName) => {
      const tick = window.__oeTick;
      customElements.define(tagName, window.__oeRootInstance.GeneratedElement);
      const host = document.createElement(tagName) as RootHost & { show: boolean };
      const setups = () => window.__oeSetupCounts.Child ?? 0;
      const childText = () => host.querySelector('em')?.textContent ?? null;
      host.seed = 1;
      host.label = 'null';
      host.show = false;
      document.body.append(host);
      await tick();
      window.__oeFailChildMount = true;
      let constructionError: string | null = null;
      try {
        host.show = true;
      } catch (error) {
        constructionError = error instanceof Error ? error.message : String(error);
      }
      await tick();
      const setupsAfterFailure = setups();
      window.__oeFailChildMount = false;
      // The failed construction released the entry it created: the retry runs
      // setup on a FRESH retained instance, never a half-committed record.
      host.show = false;
      await tick();
      host.show = true;
      await tick();
      const retried = { text: childText(), setups: setups() };
      host.remove();
      const errors = window.__oeErrors.slice();
      return { constructionError, setupsAfterFailure, retried, errors };
    });
    // The original construction error wins over both cleanup attempts (B2).
    expect(construction.constructionError).toContain('child mount boom');
    expect(construction.setupsAfterFailure).toBe(1);
    expect(construction.retried).toEqual({ text: '1', setups: 2 });
    expect(
      construction.errors.filter((message) => message.includes('OEIR_INSTANCE_LEDGER_')),
    ).toEqual([]);

    // C) Direct ref catch (R3) + failed-first-connect rollback: the original
    //    construction error surfaces, the pass is aborted and the instance is
    //    destroyed, so the next connect runs setup again on a NEW instance.
    const mount = await evaluateRoot(nestedBundle, nestedTag, async (tagName) => {
      const tick = window.__oeTick;
      customElements.define(tagName, window.__oeRootInstance.GeneratedElement);
      const host = document.createElement(tagName) as RootHost;
      const setups = () => window.__oeSetupCounts.Child ?? 0;
      host.seed = 1;
      host.label = 'null';
      window.__oeFailChildMount = true;
      document.body.append(host);
      await tick();
      const failed = {
        childCount: host.childNodes.length,
        setups: setups(),
        errors: window.__oeErrors.slice(),
      };
      host.remove();
      await tick();
      window.__oeFailChildMount = false;
      document.body.append(host);
      await tick();
      const retried = {
        text: host.querySelector('em')?.textContent ?? null,
        setups: setups(),
        rootText: host.querySelector('b')?.textContent ?? null,
      };
      host.remove();
      return { failed, retried, errors: window.__oeErrors.slice() };
    });
    expect(mount.failed.childCount).toBe(0);
    expect(mount.failed.setups).toBe(1);
    expect(mount.failed.errors.length).toBe(1);
    expect(mount.failed.errors[0]).toContain('child mount boom');
    expect(mount.retried).toEqual({ text: '1', setups: 2, rootText: '1' });
    expect(mount.errors.filter((message) => message.includes('OEIR_INSTANCE_LEDGER_'))).toEqual([]);
  });

  test('R9 T1b: a failed reconnect claim aborts the pass but keeps the retained child entry', async () => {
    const result = await evaluateRoot(nestedBundle, nestedTag, async (tagName) => {
      const tick = window.__oeTick;
      customElements.define(tagName, window.__oeRootInstance.GeneratedElement);
      const host = document.createElement(tagName) as RootHost;
      const setups = () => window.__oeSetupCounts.Child ?? 0;
      const childText = () => host.querySelector('em')?.textContent ?? null;
      host.seed = 1;
      host.label = 'null';
      document.body.append(host);
      await tick();
      const retainedRoot = host.firstChild;
      host.remove();
      await tick();
      // Structurally damage the owned region: the reconnect claim fails closed
      // and the shell aborts the root pass, which must evict ONLY entries
      // created in the failed attempt and keep the committed child entry.
      retainedRoot!.remove();
      const errorsBefore = window.__oeErrors.length;
      document.body.append(host);
      await tick();
      const failed = {
        childCount: host.childNodes.length,
        errors: window.__oeErrors.slice(errorsBefore),
      };
      // Restore the exact retained node and retry: the retained child record
      // is still there, so setup does not run again.
      host.appendChild(retainedRoot!);
      host.remove();
      await tick();
      host.seed = 3;
      document.body.append(host);
      await tick();
      const retried = { childText: childText(), setups: setups() };
      host.remove();
      return { failed, retried, errors: window.__oeErrors.slice() };
    });
    expect(result.failed.childCount).toBe(0);
    expect(result.failed.errors.length).toBe(1);
    expect(result.failed.errors[0]).toContain('OEIR_LEAF_CLAIM_MISMATCH');
    // The committed child setup record survived the aborted claim: the retry
    // still shows the mount snapshot (1) and never re-ran setup.
    expect(result.retried).toEqual({ childText: '1', setups: 1 });
  });

  test('R8 T5: depth >= 2 retains the grandchild through the same transaction', async () => {
    const result = await evaluateRoot(depth2Bundle, depth2Tag, async (tagName) => {
      const tick = window.__oeTick;
      customElements.define(tagName, window.__oeRootInstance.GeneratedElement);
      const host = document.createElement(tagName) as RootHost;
      const read = () => ({
        childValue: host.querySelector('em b')?.textContent ?? null,
        grandValue: host.querySelector('em u')?.textContent ?? null,
      });
      const setups = () => ({
        childSetups: window.__oeSetupCounts.Child ?? 0,
        grandSetups: window.__oeSetupCounts.Grand ?? 0,
      });
      host.seed = 1;
      host.label = 'null';
      document.body.append(host);
      await tick();
      const mounted = { ...read(), ...setups() };
      host.remove();
      await tick();
      host.seed = 3;
      document.body.append(host);
      await tick();
      const reconnected = { ...read(), ...setups() };
      host.remove();
      const errors = window.__oeErrors.slice();
      return { mounted, reconnected, errors };
    });
    expect(result.errors).toEqual([]);
    expect(result.mounted).toEqual({
      childValue: '1',
      grandValue: '1',
      childSetups: 1,
      grandSetups: 1,
    });
    // Depth >= 2 (2026-11-21): the grandchild is a retained logical instance
    // too. Its setup ran ONCE at mount, the reconnect claim reuses both
    // records (setup stays 1 for each), and the retained snapshot (1) is what
    // renders — not the live prop (3). The child body joined the root's
    // transaction instead of opening its own, so no pass was double-committed
    // and no ledger-state error surfaced (asserted with `errors` above).
    expect(result.reconnected).toEqual({
      childValue: '1',
      grandValue: '1',
      childSetups: 1,
      grandSetups: 1,
    });
  });

  test('R10 T5b: an aborted attempt at depth >= 2 commits no child pass and evicts only what it created', async () => {
    const result = await evaluateRoot(depth2Bundle, depth2Tag, async (tagName) => {
      const tick = window.__oeTick;
      customElements.define(tagName, window.__oeRootInstance.GeneratedElement);
      const host = document.createElement(tagName) as RootHost;
      const setups = () => ({
        childSetups: window.__oeSetupCounts.Child ?? 0,
        grandSetups: window.__oeSetupCounts.Grand ?? 0,
      });
      const read = () => ({
        childValue: host.querySelector('em b')?.textContent ?? null,
        grandValue: host.querySelector('em u')?.textContent ?? null,
      });
      host.seed = 1;
      host.label = 'null';
      document.body.append(host);
      await tick();
      const mounted = { ...read(), ...setups() };
      const retainedRoot = host.firstChild;
      host.remove();
      await tick();
      // Structurally damage the owned region so the reconnect claim fails
      // AFTER the child body already retained (and joined) this attempt.
      retainedRoot!.remove();
      const errorsBefore = window.__oeErrors.length;
      document.body.append(host);
      await tick();
      const failedErrors = window.__oeErrors.slice(errorsBefore);
      // Converge: restore the exact node and reconnect. Both retained records
      // were KEPT by the abort, so neither setup runs again.
      host.appendChild(retainedRoot!);
      host.remove();
      await tick();
      host.seed = 5;
      document.body.append(host);
      await tick();
      const retried = { ...read(), ...setups() };
      const afterRetryErrors = window.__oeErrors.slice(errorsBefore);
      host.remove();
      return { mounted, failedErrors, afterRetryErrors, retried };
    });
    expect(result.mounted).toEqual({
      childValue: '1',
      grandValue: '1',
      childSetups: 1,
      grandSetups: 1,
    });
    // The failed attempt surfaced exactly one claim mismatch and no
    // ledger-state error: the child pass was aborted, not committed twice.
    expect(result.failedErrors.length).toBe(1);
    expect(result.failedErrors[0]).toContain('OEIR_LEAF_CLAIM_MISMATCH');
    expect(
      result.afterRetryErrors.filter((message) => message.includes('OEIR_INSTANCE_LEDGER_')),
    ).toEqual([]);
    // Convergence: pre-existing entries survived, so setup stays 1/1 (a
    // committed child pass would have swept the grandchild entry instead).
    expect(result.retried).toEqual({
      childValue: '1',
      grandValue: '1',
      childSetups: 1,
      grandSetups: 1,
    });
  });

  test('R11 T5c: depth >= 2 owner teardown releases the whole retained subtree once', async () => {
    const result = await evaluateRoot(depth2Bundle, depth2Tag, async (tagName) => {
      const tick = window.__oeTick;
      customElements.define(tagName, window.__oeRootInstance.GeneratedElement);
      const host = document.createElement(tagName) as RootHost;
      const setups = () => ({
        childSetups: window.__oeSetupCounts.Child ?? 0,
        grandSetups: window.__oeSetupCounts.Grand ?? 0,
      });
      host.seed = 1;
      host.label = 'null';
      document.body.append(host);
      await tick();
      const mounted = setups();
      host.dispose(true);
      const afterDispose = {
        childValue: host.querySelector('em b')?.textContent ?? null,
        grandValue: host.querySelector('em u')?.textContent ?? null,
      };
      // Reconnect after teardown: setup re-runs on a NEW instance subtree.
      host.seed = 2;
      document.body.append(host);
      await tick();
      const reconnected = setups();
      host.remove();
      return { mounted, afterDispose, reconnected, errors: window.__oeErrors.slice() };
    });
    expect(result.errors).toEqual([]);
    expect(result.mounted).toEqual({ childSetups: 1, grandSetups: 1 });
    // Teardown removed the owned range (both levels) in one pass.
    expect(result.afterDispose).toEqual({ childValue: null, grandValue: null });
    // "dispose is not disconnect": the next connect builds a new subtree and
    // therefore runs BOTH setup factories again exactly once.
    expect(result.reconnected).toEqual({ childSetups: 2, grandSetups: 2 });
  });
});
