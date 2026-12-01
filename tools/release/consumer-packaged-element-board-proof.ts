/**
 * The packed Element board proof: the full browser walk over the authored board (render, reactivity, styles, resource disposal) returning the proof transcript.
 */
import { strict as assert } from 'node:assert';
import type { Page } from '@playwright/test';
import type { Harness, Resources } from './consumer-packaged-element-board.ts';
import { initial, provePackedBoardUpgrade } from './consumer-packaged-element-board.ts';

export async function provePackedBoard(page: Page, origin: string): Promise<string> {
  await provePackedBoardUpgrade(page, origin);
  const response = await page.goto(`${origin}/board`);
  assert.strictEqual(response?.status(), 200);
  const proof = await page.evaluate(
    ({ initial }) => {
      const {
        createBoardRecipe,
        createCompositionRecipe,
        signal,
        LifetimeScope,
        claimRecipe,
        insertRecipe,
        runtimeProbe,
      } = (window as unknown as { __packedS2: Harness }).__packedS2;
      const board = document.querySelector('#board')!;
      const peer = document.querySelector('#peer')!;
      const composition = document.querySelector('#composition')!;
      const invalid = document.querySelector('#invalid-board')!;
      const mount = document.querySelector('#mount')!;
      const owner = new LifetimeScope();
      const peerOwner = new LifetimeScope();
      const boardBindings = () => ({
        items: signal(initial),
        open: signal(true),
        count: signal(0),
      });
      const boardRecipe = (bindings: ReturnType<typeof boardBindings>, definitionOwner = owner) =>
        createBoardRecipe(definitionOwner, { props: {}, bindings, propsChanged: signal(0) });
      const rows = (parent: Element) => [...parent.querySelectorAll('li')];
      const labels = (entries: Element[]) => entries.map((entry) => entry.textContent);
      const counts = () => runtimeProbe.snapshot();
      const live = (snapshot: Resources) => snapshot.subscriptions - snapshot.unsubscribed;
      const bindings = boardBindings();
      const [a, c] = rows(board);
      const [peerA, peerC] = rows(peer);
      const draft = board.querySelector<HTMLElement>('#draft')!;
      const draftText = draft.firstChild as Text;
      const selection = window.getSelection()!;
      const selectDraft = () => {
        draft.focus();
        const range = new Range();
        range.setStart(draftText, 1);
        range.setEnd(draftText, 4);
        selection.removeAllRanges();
        selection.addRange(range);
      };
      selectDraft();
      const retainsDraft = (value = 'local draft') =>
        board.querySelector('#draft') === draft &&
        draft.firstChild === draftText &&
        draftText.data === value &&
        document.activeElement === draft &&
        selection.anchorNode === draftText &&
        selection.anchorOffset === 1 &&
        selection.focusNode === draftText &&
        selection.focusOffset === 4;

      const boardHtml = board.innerHTML;
      const observer = new MutationObserver(() => {});
      observer.observe(board, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
      runtimeProbe.reset();
      const projection = claimRecipe(owner, boardRecipe(bindings), board);
      const claimedCounts = counts();
      const claim = {
        mutations: observer.takeRecords().length,
        sameBytes: boardHtml === board.innerHTML,
        sameRows: rows(board)[0] === a && rows(board)[1] === c,
        draft: retainsDraft('note'),
      };
      const peerBindings = boardBindings();
      const peerProjection = claimRecipe(peerOwner, boardRecipe(peerBindings, peerOwner), peer);

      const mounted = insertRecipe(owner, boardRecipe(boardBindings()), mount);
      const mountParity =
        mount.querySelector('ul')!.innerHTML === board.querySelector('ul')!.innerHTML;
      mounted.dispose(true);
      const beforeUpdate = counts();

      draftText.data = 'local draft';
      selectDraft();
      bindings.count.value = 7;
      const draftWrite = {
        labels: labels(rows(board)),
        sameRows: rows(board)[0] === a && rows(board)[1] === c,
        focus: retainsDraft(),
      };
      const condition = board.querySelector('.on');
      bindings.items.value = [initial[1]!, initial[0]!];
      const reorder = {
        labels: labels(rows(board)),
        sameRows: rows(board)[0] === c && rows(board)[1] === a,
        sameCondition: board.querySelector('.on') === condition,
        focus: retainsDraft(),
        counts: counts(),
      };
      bindings.items.value = [{ id: 'c', label: 'C updated' }, initial[0]!];
      const replacement = {
        labels: labels(rows(board)),
        sameRows: rows(board)[0] === c && rows(board)[1] === a,
        counts: counts(),
      };
      bindings.items.value = [initial[0]!, { id: 'b', label: 'B' }, initial[1]!];
      const inserted = rows(board);
      const afterInsert = counts();
      const insertion = {
        labels: labels(inserted),
        retained: inserted[0] === a && inserted[2] === c && inserted[1] !== a && inserted[1] !== c,
      };
      bindings.items.value = initial;
      bindings.count.value = 9;
      const deletion = {
        labels: labels(rows(board)),
        kept: rows(board)[0] === a && rows(board)[1] === c,
        detached: !inserted[1]!.isConnected,
        detachedText: inserted[1]!.textContent,
        counts: counts(),
      };
      bindings.open.value = false;
      const close = board.querySelector('.off')?.textContent;
      bindings.open.value = true;
      const toggle = {
        close,
        reopened: board.querySelector('.on')?.textContent,
        sameRows: rows(board)[0] === a && rows(board)[1] === c,
        focus: retainsDraft(),
        peer:
          rows(peer)[0] === peerA &&
          rows(peer)[1] === peerC &&
          labels(rows(peer)).join(',') === 'A: 0,C: 0',
        live: live(counts()),
      };
      // The editable carrier is a static text seed. Restore that seed before
      // exercising a new claim; text edits remain intact across live updates.
      draftText.data = 'note';
      const updatedHtml = board.innerHTML;
      projection.dispose(false);
      const kept = board.innerHTML === updatedHtml && rows(board)[0] === a;
      const afterKeep = counts();
      bindings.count.value = 11;
      peerBindings.count.value = 6;
      const isolation = {
        disposedUnchanged: board.innerHTML === updatedHtml && rows(board)[0] === a,
        peerRows: rows(peer)[0] === peerA && rows(peer)[1] === peerC,
        peerLabels: labels(rows(peer)),
      };
      bindings.count.value = 9;
      const reclaimed = claimRecipe(owner, boardRecipe(bindings), board);
      const sameReclaim = rows(board)[0] === a && board.innerHTML === updatedHtml;
      const afterReclaim = counts();
      reclaimed.dispose(true);
      peerProjection.dispose(true);
      peerOwner.dispose(true);
      const boardCleanup = {
        empty: board.childNodes.length + peer.childNodes.length,
        counts: counts(),
      };
      observer.disconnect();

      runtimeProbe.reset();
      const label = signal('x');
      const compositionNodes = [...composition.querySelectorAll('i, b')];
      const compositionObserver = new MutationObserver(() => {});
      compositionObserver.observe(composition, {
        childList: true,
        characterData: true,
        attributes: true,
        subtree: true,
      });
      const composed = claimRecipe(
        owner,
        createCompositionRecipe(owner, {
          props: {},
          bindings: { label },
          propsChanged: signal(0),
        }),
        composition,
      );
      const compositionClaim = counts();
      const compositionMutations = compositionObserver.takeRecords().length;
      label.value = 'updated';
      const compositionValues = labels([...composition.querySelectorAll('i, b')]);
      const compositionIdentity = compositionNodes.every(
        (node, i) => node === composition.querySelectorAll('i, b')[i],
      );
      composed.dispose(true);
      const compositionCleanup = { empty: composition.childNodes.length, counts: counts() };
      compositionObserver.disconnect();

      // Retain the actual parsed row and corrupt its key marker before claim.
      runtimeProbe.reset();
      const wrongKey = invalid.querySelector('ul')!.childNodes[1] as Comment;
      const key = wrongKey.data;
      const invalidRows = rows(invalid);
      wrongKey.data = 'oe:k:s:7a';
      const invalidObserver = new MutationObserver(() => {});
      invalidObserver.observe(invalid, { childList: true, characterData: true, subtree: true });
      const invalidBytes = invalid.innerHTML;
      let code: unknown;
      try {
        claimRecipe(owner, boardRecipe(boardBindings()), invalid);
      } catch (error) {
        code = (error as { code?: string }).code;
      }
      const rejected = {
        code,
        mutations: invalidObserver.takeRecords().length,
        sameRows: rows(invalid).every((row, i) => row === invalidRows[i]),
        sameBytes: invalid.innerHTML === invalidBytes,
        counts: counts(),
      };
      invalidObserver.disconnect();
      wrongKey.data = key;
      const retry = boardBindings();
      const retried = claimRecipe(owner, boardRecipe(retry), invalid);
      retry.count.value = 5;
      const recovery = {
        live: labels(rows(invalid)),
        sameRows: rows(invalid).every((row, i) => row === invalidRows[i]),
      };
      retried.dispose(true);
      owner.dispose(true);

      return {
        claim,
        claimedCounts,
        mountParity,
        beforeUpdate,
        draftWrite,
        reorder,
        replacement,
        insertion,
        afterInsert,
        deletion,
        toggle,
        kept,
        afterKeep,
        isolation,
        sameReclaim,
        afterReclaim,
        boardCleanup,
        compositionClaim,
        compositionMutations,
        compositionValues,
        compositionIdentity,
        compositionCleanup,
        rejected,
        recovery,
      };
    },
    { initial },
  );

  const live = (snapshot: Resources) => snapshot.subscriptions - snapshot.unsubscribed;
  assert.deepStrictEqual(proof.claim, {
    mutations: 0,
    sameBytes: true,
    sameRows: true,
    draft: true,
  });
  assert.ok(proof.mountParity, 'packed mount and SSR agree on the same authored list');
  assert.ok(
    proof.claimedCounts.owners > 0 && live(proof.claimedCounts) > 0,
    'compiled claims must contribute to the packed probe',
  );
  assert.deepStrictEqual(proof.draftWrite, {
    labels: ['A: 7', 'C: 7'],
    sameRows: true,
    focus: true,
  });
  assert.deepStrictEqual(
    proof.reorder,
    {
      labels: ['C: 7', 'A: 7'],
      sameRows: true,
      sameCondition: true,
      focus: true,
      counts: proof.beforeUpdate,
    },
    'reorder retains resources, identity, focus and selection',
  );
  assert.deepStrictEqual(
    proof.replacement,
    {
      labels: ['C updated: 7', 'A: 7'],
      sameRows: true,
      counts: proof.beforeUpdate,
    },
    'same-key replacement updates text and retains the entry resources',
  );
  assert.deepStrictEqual(proof.insertion, { labels: ['A: 7', 'B: 7', 'C: 7'], retained: true });
  assert.strictEqual(
    live(proof.afterInsert),
    live(proof.beforeUpdate) + 1,
    'insert opens one row subscription',
  );
  assert.deepStrictEqual(proof.deletion.labels, ['A: 9', 'C: 9']);
  assert.ok(proof.deletion.kept && proof.deletion.detached, 'only the removed row is detached');
  assert.strictEqual(
    proof.deletion.detachedText,
    'B: 7',
    'removed row no longer receives draft writes',
  );
  assert.strictEqual(proof.deletion.counts.unsubscribed, proof.afterInsert.unsubscribed + 1);
  assert.strictEqual(live(proof.deletion.counts), live(proof.beforeUpdate));
  assert.deepStrictEqual(proof.toggle, {
    close: 'closed',
    reopened: 'open',
    sameRows: true,
    focus: true,
    peer: true,
    live: live(proof.beforeUpdate),
  });
  assert.ok(
    proof.kept && proof.sameReclaim,
    'dispose(false) preserves borrowed DOM and retry adopts it',
  );
  assert.deepStrictEqual(
    proof.isolation,
    {
      disposedUnchanged: true,
      peerRows: true,
      peerLabels: ['A: 6', 'C: 6'],
    },
    'disposing one Board neither wakes its own bindings nor stops the independent peer',
  );
  assert.strictEqual(live(proof.afterKeep), live(proof.claimedCounts));
  assert.strictEqual(live(proof.afterReclaim), 2 * live(proof.claimedCounts));
  assert.strictEqual(proof.boardCleanup.empty, 0, 'dispose(true) removes the Board region');
  assert.strictEqual(live(proof.boardCleanup.counts), 0, 'all Board subscriptions released');
  assert.strictEqual(proof.compositionMutations, 0);
  assert.ok(
    proof.compositionIdentity,
    'each composition insertion site preserves its distinct node',
  );
  assert.deepStrictEqual(proof.compositionValues, ['updated', 'updated', 'updated', 'updated']);
  assert.strictEqual(
    proof.compositionClaim.projections,
    5,
    'one root and four distinct recipe projections',
  );
  assert.strictEqual(proof.compositionClaim.owners, 5, 'each projection sits in its own owner');
  assert.strictEqual(live(proof.compositionClaim), 4, 'one live subscription per insertion site');
  assert.strictEqual(proof.compositionCleanup.empty, 0);
  assert.strictEqual(live(proof.compositionCleanup.counts), 0, 'composition subs released');
  assert.strictEqual(proof.rejected.code, 'OEIR_LEAF_CLAIM_MISMATCH');
  assert.strictEqual(proof.rejected.mutations, 0);
  assert.ok(proof.rejected.sameRows && proof.rejected.sameBytes);
  assert.strictEqual(proof.rejected.counts.projections, 0);
  assert.strictEqual(proof.rejected.counts.subscriptions, 0);
  assert.deepStrictEqual(proof.recovery, { live: ['A: 5', 'C: 5'], sameRows: true });
  return `same authored S2 Board host SSR/native upgrade with pre-activation input; recipe SSR/claim/mount: own draft, focus/selection, replace/reorder/insert/delete, owner isolation, composition, dispose and keyed mismatch/retry; Board liveSubs=${live(proof.claimedCounts)}→0, composed owners=${proof.compositionClaim.owners}`;
}
