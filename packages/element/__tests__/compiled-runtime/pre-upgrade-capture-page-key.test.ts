/**
 * S1-09 — the declared-island tag set has ONE page key.
 *
 * The facade capture installs its fixed listener set on whatever root the
 * caller passes (the generated entry passes the document, a consumer may pass
 * a shadow root or an element), and the declared-island filter is asked about
 * a CLAIM root, which only exposes `ownerDocument`. The write was keyed by the
 * caller's listener target while the read looked the set up by document, so a
 * capture installed on a non-document root wrote a set no lookup ever read: the
 * nested-pending-island filter silently degraded to containment and an outer
 * claim replayed an inner island's pre-upgrade click into a tree with no
 * handlers yet. These tests pin the unified key: every captured root of a page
 * contributes its declared tags to the document-keyed set the filter reads.
 */
import { expect, test } from 'vitest';
import { type FacadeDom, FacadeElement, installFacadeDom } from './facade-dom.ts';
import { click } from './pre-upgrade-helpers.ts';

const dom: FacadeDom = installFacadeDom();

const { ensurePreHydrationClickCapture, preUpgradeRetainedRecordCount, replayPreUpgradeCaptures } =
  await import('../../src/internal/compiled/runtime/pre-upgrade-events.ts');

function asNode(element: FacadeElement): Node {
  return element as unknown as Node;
}

function attach(host: FacadeElement): void {
  dom.document.body.appendChild(host);
}

function detach(...hosts: FacadeElement[]): void {
  for (const host of hosts) {
    if (host.parentNode) host.parentNode.removeChild(host);
  }
}

test('a capture installed on an element still feeds the nested-pending-island filter', () => {
  const outer = new FacadeElement('oe-page-key-outer', dom.document);
  const innerHost = new FacadeElement('oe-page-key-inner', dom.document);
  const innerButton = new FacadeElement('button', dom.document);
  innerHost.appendChild(innerButton);
  outer.appendChild(innerHost);
  attach(outer);

  // The installs land on the OUTER ELEMENT, not the document.
  ensurePreHydrationClickCapture(asNode(outer), ['oe-page-key-outer', 'oe-page-key-inner']);
  innerButton.dispatchEvent(click());

  const fired: string[] = [];
  innerButton.addEventListener('click', () => fired.push('inner'));
  try {
    // The inner island has not activated: its record must stay pending while
    // the OUTER claim replays, so the outer claim adopts nothing.
    replayPreUpgradeCaptures(asNode(outer));
    expect(fired, 'the inner island record must not replay into the outer claim').toEqual([]);
    expect(
      preUpgradeRetainedRecordCount(asNode(outer)),
      'the outer claim adopted no record: the declared inner host keeps it pending',
    ).toEqual(0);

    // The inner island's own activation adopts and replays its record.
    replayPreUpgradeCaptures(asNode(innerHost));
    expect(fired, 'the inner island replays its own record exactly once').toEqual(['inner']);
  } finally {
    detach(outer);
  }
});

test('declared tags installed on different roots of one page merge under the document key', () => {
  const outer = new FacadeElement('oe-page-merge-outer', dom.document);
  const innerHost = new FacadeElement('oe-page-merge-inner', dom.document);
  const innerButton = new FacadeElement('button', dom.document);
  innerHost.appendChild(innerButton);
  outer.appendChild(innerHost);
  attach(outer);

  // The document install declares only the outer tag; the element install
  // declares the inner one. The filter must see BOTH as one page truth.
  ensurePreHydrationClickCapture(dom.document as unknown as EventTarget, ['oe-page-merge-outer']);
  ensurePreHydrationClickCapture(asNode(outer), ['oe-page-merge-inner']);
  innerButton.dispatchEvent(click());

  const fired: string[] = [];
  innerButton.addEventListener('click', () => fired.push('inner'));
  try {
    replayPreUpgradeCaptures(asNode(outer));
    expect(fired, 'the merged page set names the pending inner host').toEqual([]);
    expect(preUpgradeRetainedRecordCount(asNode(outer))).toEqual(0);

    replayPreUpgradeCaptures(asNode(innerHost));
    expect(fired).toEqual(['inner']);
  } finally {
    detach(outer);
  }
});
