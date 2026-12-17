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
import { expect, test, vi } from 'vitest';
import { acceptPendingIslandEvent } from '../../src/internal/compiled/runtime/pre-upgrade-event-path.ts';
import { type FacadeDom, FacadeElement, installFacadeDom } from './facade-dom.ts';
import { click } from './pre-upgrade-helpers.ts';

const dom: FacadeDom = installFacadeDom();

const { ensurePreHydrationClickCapture, preUpgradeRetainedRecordCount, replayPreUpgradeCaptures } =
  await import('../../src/internal/compiled/runtime/pre-upgrade-capture.ts');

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

test('one composed path supplies both the captured target and its pending owner', () => {
  const host = new FacadeElement('oe-page-snapshot', dom.document);
  const shadow = host.attachShadow({ mode: 'open' });
  const button = new FacadeElement('button', dom.document);
  shadow.appendChild(button);
  attach(host);
  let reads = 0;
  host.addEventListener(
    'click',
    (event) => {
      expect(event.target).toBe(host);
      event.composedPath = () => (++reads === 1 ? [button, shadow, host] : []);
    },
    { capture: true, once: true },
  );
  try {
    ensurePreHydrationClickCapture(asNode(host), ['oe-page-snapshot']);
    button.dispatchEvent(click());
    expect(reads).toBe(1);
    const fired: string[] = [];
    button.addEventListener('click', () => fired.push('button'));
    replayPreUpgradeCaptures(asNode(host));
    expect(fired).toEqual(['button']);
  } finally {
    detach(host);
  }
});

test.each([
  { path: 'throwing', expected: 1 },
  { path: 'empty', expected: 0 },
])('a $path composed path replays $expected clicks', ({ path, expected }) => {
  const host = new FacadeElement('oe-fallback', dom.document);
  const button = new FacadeElement('button', dom.document);
  host.attachShadow({ mode: 'open' }).appendChild(button);
  attach(host);
  button.addEventListener(
    'click',
    (event) => {
      event.composedPath = () => {
        if (path === 'throwing') throw new Error('unavailable');
        return [];
      };
    },
    { capture: true, once: true },
  );
  try {
    ensurePreHydrationClickCapture(asNode(button), ['OE-FALLBACK']);
    button.dispatchEvent(click());
    let replayed = 0;
    button.addEventListener('click', () => replayed++);
    replayPreUpgradeCaptures(asNode(host));
    expect(replayed).toBe(expected);
  } finally {
    detach(host);
  }
});

test('capture rejects unreadable ancestry and undeclared custom elements', () => {
  const target = new EventTarget();
  const listen = vi.spyOn(target, 'addEventListener');
  ensurePreHydrationClickCapture(target, []);
  expect(listen).not.toHaveBeenCalled();
  const broken = {
    get parentNode() {
      throw new Error('unreadable');
    },
  } as unknown as EventTarget;
  expect(acceptPendingIslandEvent(undefined, broken, new Set(['oe-fallback']))).toBe(false);
  const host = asNode(new FacadeElement('oe-undeclared', dom.document));
  expect(acceptPendingIslandEvent([host], host, new Set())).toBe(false);
});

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
