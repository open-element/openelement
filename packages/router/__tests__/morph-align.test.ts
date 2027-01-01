/**
 * Unit tests for the morph tree alignment (morph-align.ts) — driven through
 * createMorphAlign with a minimal fake DOM, the same harness style as
 * enhance-client.test.ts (no browser/DOM library in the test runtime).
 */
import { expect, test } from 'vitest';
import { createMorphAlign } from '../src/vite/internal/ssg/morph-align.ts';

type Win = Window & typeof globalThis;

class FakeNode {
  nodeType = 1;
  parentNode: FakeNode | null = null;
  childNodes: FakeNode[] = [];
  get firstChild(): FakeNode | null {
    return this.childNodes[0] ?? null;
  }
  get nextSibling(): FakeNode | null {
    if (!this.parentNode) return null;
    const siblings = this.parentNode.childNodes;
    const index = siblings.indexOf(this);
    return index >= 0 ? (siblings[index + 1] ?? null) : null;
  }
  appendChild(node: FakeNode): void {
    this.insertBefore(node, null);
  }
  insertBefore(node: FakeNode, ref: FakeNode | null): void {
    node.remove();
    node.parentNode = this;
    const index = ref ? this.childNodes.indexOf(ref) : -1;
    if (index >= 0) this.childNodes.splice(index, 0, node);
    else this.childNodes.push(node);
  }
  remove(): void {
    if (!this.parentNode) return;
    const siblings = this.parentNode.childNodes;
    const index = siblings.indexOf(this);
    if (index >= 0) siblings.splice(index, 1);
    this.parentNode = null;
  }
  replaceWith(node: FakeNode): void {
    const parent = this.parentNode;
    if (!parent) return;
    parent.insertBefore(node, this);
    this.remove();
  }
}

class FakeText extends FakeNode {
  override nodeType = 3;
  constructor(public data: string) {
    super();
  }
}

class FakeElement extends FakeNode {
  override nodeType = 1;
  id = '';
  shadowRoot: FakeNode | null = null;
  /** Template content fragment (template[shadowrootmode] only). */
  content: FakeNode | null = null;
  textContent = '';
  attrs = new Map<string, string>();
  constructor(public tagName: string) {
    super();
  }
  get attributes(): { name: string; value: string }[] {
    return [...this.attrs].map(([name, value]) => ({ name, value }));
  }
  hasAttribute(name: string): boolean {
    return this.attrs.has(name);
  }
  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }
  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }
  removeAttribute(name: string): void {
    this.attrs.delete(name);
  }
}

function el(tag: string, ...children: FakeNode[]): FakeElement {
  const node = new FakeElement(tag.toUpperCase());
  for (const child of children) node.appendChild(child);
  return node;
}

function text(data: string): FakeText {
  return new FakeText(data);
}

/** A <template shadowrootmode> whose content fragment carries the shadow tree. */
function shadowTemplate(...content: FakeNode[]): FakeElement {
  const template = el('template');
  template.setAttribute('shadowrootmode', 'open');
  const fragment = new FakeNode();
  for (const child of content) fragment.appendChild(child);
  template.content = fragment;
  return template;
}

function isDsdTemplate(node: FakeNode): boolean {
  return (
    node instanceof FakeElement &&
    node.tagName === 'TEMPLATE' &&
    node.hasAttribute('shadowrootmode')
  );
}

function makeHarness(
  options: {
    tags?: string[];
    islandIntact?: () => boolean;
  } = {},
) {
  const incomingQueue: {
    title: string;
    body: FakeElement;
    head?: { querySelectorAll: () => unknown[] };
  }[] = [];
  const instantiated: FakeNode[] = [];
  const scrollCalls: number[][] = [];
  const restoredFocus: unknown[] = [];
  const restoredScroll: unknown[] = [];
  const captures = { focus: 0, scroll: 0 };
  const doc = {
    title: '',
    body: el('body'),
    head: { querySelectorAll: () => [] },
    activeElement: null,
  };
  const win = {
    CSS: { escape: (s: string) => s },
    scrollX: 0,
    scrollY: 0,
    scrollTo: (x: number, y: number) => {
      scrollCalls.push([x, y]);
    },
    DOMParser: class {
      parseFromString(): {
        title: string;
        body: FakeElement;
        head: { querySelectorAll: () => unknown[] };
      } {
        const next = incomingQueue.shift();
        if (!next) throw new Error('no incoming document queued');
        return {
          title: next.title,
          body: next.body,
          head: next.head ?? { querySelectorAll: () => [] },
        };
      }
    },
  };
  const align = createMorphAlign({
    log: { warn: () => {} },
    win: win as unknown as Win,
    doc: doc as unknown as Document,
    tags: options.tags ?? [],
    webkit: {
      instantiateDsd: (node: unknown) => {
        instantiated.push(node as FakeNode);
      },
      repairShadowUpgrades: () => {},
    },
    islands: {
      islandIntact: options.islandIntact ?? (() => false),
      observeVisible: () => {},
    },
    focus: {
      captureFocus: () => {
        captures.focus += 1;
        return { snap: 'focus' };
      },
      restoreFocus: (snap: unknown) => {
        restoredFocus.push(snap);
      },
    },
    scroll: {
      captureScroll: () => {
        captures.scroll += 1;
        return { x: 10, y: 20 };
      },
      restoreScroll: (pos: unknown) => {
        restoredScroll.push(pos);
      },
    },
  });
  return {
    align,
    doc,
    win,
    incomingQueue,
    instantiated,
    scrollCalls,
    restoredFocus,
    restoredScroll,
    captures,
  };
}

test('morph: a preserved slot-fallback layout receives the new route document', () => {
  const { align, doc, incomingQueue } = makeHarness({
    tags: ['app-layout'],
    // The legacy light-surface comparison sees both hosts as empty and would
    // preserve the stale shell wholesale without the slot-fallback path.
    islandIntact: () => true,
  });

  const host = el('app-layout');
  const liveShadow = new FakeNode();
  liveShadow.appendChild(el('main', el('slot', el('contact-page', el('p', text('before'))))));
  host.shadowRoot = liveShadow;
  doc.body.appendChild(host);

  incomingQueue.push({
    title: '',
    body: el(
      'body',
      el(
        'app-layout',
        shadowTemplate(el('main', el('slot', el('contact-page', el('p', text('after')))))),
      ),
    ),
  });

  expect(align.morphDocument('<html></html>', null, null)).toEqual(true);
  const main = liveShadow.childNodes[0] as FakeElement;
  const slot = main.childNodes[0] as FakeElement;
  const page = slot.childNodes[0] as FakeElement;
  const paragraph = page.childNodes[0] as FakeElement;
  expect((paragraph.childNodes[0] as FakeText).data).toEqual('after');
  expect(doc.body.childNodes[0], 'the activated shell host survives').toEqual(host);
});

test('morph: the light-DOM pass never inserts an inert DSD template into a live host', () => {
  const { align, doc, incomingQueue, instantiated } = makeHarness();

  // Live host: already DSD-instantiated (shadowRoot set) with a slotted
  // light-DOM child — the #937 slot-based shell shape.
  const host = el('page-x', el('span', text('slotted')));
  const liveShadow = new FakeNode();
  liveShadow.appendChild(el('p', text('shadow v1')));
  host.shadowRoot = liveShadow;
  doc.body.appendChild(host);

  // Incoming document: the host carries its shadow tree as an inert
  // <template shadowrootmode> child plus the slotted light DOM.
  const buildIncoming = () => ({
    title: '',
    body: el(
      'body',
      el('page-x', shadowTemplate(el('p', text('shadow v2'))), el('span', text('slotted'))),
    ),
  });
  incomingQueue.push(buildIncoming(), buildIncoming());

  const morphedOnce = align.morphDocument('<html></html>', null, null);
  const morphedTwice = align.morphDocument('<html></html>', null, null);
  expect(morphedOnce, 'first morph applies').toEqual(true);
  expect(morphedTwice, 'second morph applies').toEqual(true);

  const leaked = host.childNodes.filter(isDsdTemplate);
  expect(leaked.length, 'host light DOM must not retain a template[shadowrootmode] node').toEqual(
    0,
  );
  // The shadow tree itself IS morphed from the template content.
  const shadowText = (liveShadow.childNodes[0] as FakeElement).childNodes[0] as FakeText;
  expect(shadowText.data, 'shadow content follows the incoming template').toEqual('shadow v2');
  // The slotted light DOM child survives the morph.
  expect(
    host.childNodes.some((n) => n instanceof FakeElement && n.tagName === 'SPAN'),
    'slotted light DOM child is preserved',
  ).toEqual(true);
  // No template node was ever pushed through DSD instantiation as a light
  // child (instantiateDsd's querySelectorAll does not match the node itself).
  expect(instantiated.filter(isDsdTemplate).length).toEqual(0);
});

test('morph: a consumed prop seed is never written back onto the live host', () => {
  const { align, doc, incomingQueue } = makeHarness();
  // No tags: the page host takes the page-level DSD branch (in place), which is
  // where syncAttrs runs and could resurrect the claim's consumed transport
  // attribute.
  const host = el('page-x');
  const liveShadow = new FakeNode();
  liveShadow.appendChild(el('p', text('v1')));
  host.shadowRoot = liveShadow;
  doc.body.appendChild(host);

  const incomingHost = el('page-x', shadowTemplate(el('p', text('v2'))));
  incomingHost.setAttribute('data-oe-prop-seed', '{"titleText":"seed"}');
  incomingHost.setAttribute('data-mode', 'ready');
  incomingQueue.push({ title: '', body: el('body', incomingHost) });

  expect(align.morphDocument('<html></html>', null, null)).toEqual(true);

  expect(
    host.hasAttribute('data-oe-prop-seed'),
    'a value the claim already consumed is not written back by the morph',
  ).toEqual(false);
  expect(host.getAttribute('data-mode'), 'ordinary attributes still sync').toEqual('ready');
  const shadowText = (liveShadow.childNodes[0] as FakeElement).childNodes[0] as FakeText;
  expect(shadowText.data, 'the page shadow tree still morphs in place').toEqual('v2');
});

test.each([['b', 'a'], ['a', 'b'], ['b']])(
  'changed island stays unique at %s %s',
  (...ids: string[]) => {
    const { align, doc, incomingQueue } = makeHarness({ tags: ['row-item'] });
    const row = (id: string) => {
      const node = el('row-item');
      node.id = id;
      return node;
    };
    for (const id of ['a', 'b']) {
      const old = row(id);
      old.shadowRoot = new FakeNode();
      doc.body.appendChild(old);
    }
    const fresh = ids.map(row);
    incomingQueue.push({ title: 'next', body: el('body', ...fresh) });
    expect(align.morphDocument('', null, null)).toBe(true);
    expect(doc.body.childNodes).toHaveLength(ids.length);
    fresh.forEach((item, i) => expect(doc.body.childNodes[i]).toBe(item));
  },
);

test('structural matches preserve sibling order without rescanning an incompatible prefix', () => {
  const { align, doc, incomingQueue } = makeHarness();
  let reads = 0;
  class Prefix extends FakeElement {
    override get nextSibling() {
      reads++;
      return super.nextSibling;
    }
  }
  const size = 64;
  const prefix = Array.from({ length: size }, () => new Prefix('SPAN'));
  const rows = Array.from({ length: size }, () => el('p'));
  for (const node of [...prefix, ...rows]) doc.body.appendChild(node);
  incomingQueue.push({
    title: 'reordered',
    body: el('body', ...rows.map(() => el('p')), ...prefix.map(() => el('span'))),
  });
  expect(align.morphDocument('', null, null)).toBe(true);
  [...rows, ...prefix].forEach((item, i) => expect(doc.body.childNodes[i]).toBe(item));
  expect(reads).toBeLessThanOrEqual(size * 2);
});

test('cross-path redirect scrolls to top, focuses main and announces the new title', () => {
  const { align, doc, incomingQueue, scrollCalls, restoredFocus, restoredScroll } = makeHarness();
  const liveBody = doc.body;
  const main = el('main');
  const focusCalls: unknown[] = [];
  (main as unknown as { focus: (options?: unknown) => void }).focus = (options?: unknown) =>
    focusCalls.push(options);
  const created: FakeElement[] = [];
  const mutableDoc = doc as unknown as Record<string, unknown>;
  mutableDoc.querySelector = (selector: string) => (selector === 'main' ? main : null);
  mutableDoc.getElementById = (id: string) =>
    liveBody.childNodes.find((node) => node instanceof FakeElement && node.id === id) ?? null;
  mutableDoc.createElement = (tag: string) => {
    const node = el(tag);
    created.push(node);
    return node;
  };
  incomingQueue.push({ title: 'Done', body: el('body') });

  expect(
    align.morphDocument('<html></html>', null, null, true, false, {
      pathname: '/done',
      previousPathname: '/form',
      hash: '',
    }),
  ).toBe(true);

  expect(scrollCalls).toEqual([[0, 0]]);
  expect(main.getAttribute('tabindex')).toEqual('-1');
  expect(focusCalls).toEqual([{ preventScroll: true }]);
  expect(restoredFocus).toEqual([]);
  expect(restoredScroll).toEqual([]);
  expect(doc.title).toEqual('Done');
  expect(created).toHaveLength(1);
  const announcer = created[0]!;
  expect(announcer.getAttribute('role')).toEqual('status');
  expect(announcer.getAttribute('aria-live')).toEqual('polite');
  expect(announcer.getAttribute('aria-atomic')).toEqual('true');
  expect(announcer.getAttribute('style')).toContain('position:absolute');
  expect(announcer.textContent).toEqual('Done');
  expect(liveBody.childNodes.includes(announcer)).toEqual(true);
});

test('cross-path redirect reuses one live region across repeated navigations', () => {
  const { align, doc, incomingQueue, scrollCalls } = makeHarness();
  const liveBody = doc.body;
  const main = el('main');
  (main as unknown as { focus: (options?: unknown) => void }).focus = () => {};
  const created: FakeElement[] = [];
  const mutableDoc = doc as unknown as Record<string, unknown>;
  mutableDoc.querySelector = (selector: string) => (selector === 'main' ? main : null);
  mutableDoc.getElementById = (id: string) =>
    liveBody.childNodes.find((node) => node instanceof FakeElement && node.id === id) ?? null;
  mutableDoc.createElement = (tag: string) => {
    const node = el(tag);
    created.push(node);
    return node;
  };
  incomingQueue.push({ title: 'First', body: el('body') }, { title: 'Second', body: el('body') });

  expect(
    align.morphDocument('<html></html>', null, null, true, false, {
      pathname: '/first',
      previousPathname: '/form',
    }),
  ).toBe(true);
  expect(
    align.morphDocument('<html></html>', null, null, true, false, {
      pathname: '/second',
      previousPathname: '/first',
    }),
  ).toBe(true);

  expect(scrollCalls).toEqual([
    [0, 0],
    [0, 0],
  ]);
  expect(created).toHaveLength(1);
  expect(
    liveBody.childNodes.filter(
      (node) => node instanceof FakeElement && node.getAttribute('role') === 'status',
    ),
  ).toHaveLength(1);
  expect(created[0]!.textContent).toEqual('Second');
});

test('cross-path redirect with a hash scrolls to the decoded fragment target', () => {
  const { align, doc, incomingQueue, scrollCalls, restoredScroll } = makeHarness();
  const section = el('section');
  const scrollIntoViewCalls: unknown[] = [];
  (section as unknown as { scrollIntoView: () => void }).scrollIntoView = () =>
    scrollIntoViewCalls.push('section');
  const requestedIds: string[] = [];
  const mutableDoc = doc as unknown as Record<string, unknown>;
  mutableDoc.getElementById = (id: string) => {
    requestedIds.push(id);
    return id === 'a b' ? section : null;
  };
  mutableDoc.querySelector = () => null;
  incomingQueue.push({ title: 'Details', body: el('body') });

  expect(
    align.morphDocument('<html></html>', null, null, true, false, {
      pathname: '/details',
      previousPathname: '/form',
      hash: '#a%20b',
    }),
  ).toBe(true);

  expect(requestedIds.filter((id) => id !== 'open-element-route-announcer')).toEqual(['a b']);
  expect(scrollIntoViewCalls).toEqual(['section']);
  expect(scrollCalls).toEqual([]);
  expect(restoredScroll).toEqual([]);
});

test('cross-path redirect falls back to the top for a missing or malformed hash', () => {
  const { align, doc, incomingQueue, scrollCalls } = makeHarness();
  const mutableDoc = doc as unknown as Record<string, unknown>;
  const requestedIds: string[] = [];
  mutableDoc.getElementById = (id: string) => {
    requestedIds.push(id);
    return null;
  };
  mutableDoc.querySelector = () => null;
  incomingQueue.push(
    { title: 'Missing', body: el('body') },
    { title: 'Malformed', body: el('body') },
  );

  expect(
    align.morphDocument('<html></html>', null, null, true, false, {
      pathname: '/missing',
      previousPathname: '/form',
      hash: '#nope',
    }),
  ).toBe(true);
  expect(() =>
    align.morphDocument('<html></html>', null, null, true, false, {
      pathname: '/malformed',
      previousPathname: '/missing',
      hash: '#%E0%A4%A',
    }),
  ).not.toThrow();

  expect(requestedIds.filter((id) => id !== 'open-element-route-announcer')).toEqual(['nope']);
  expect(scrollCalls).toEqual([
    [0, 0],
    [0, 0],
  ]);
});

test('cross-path redirect falls back to h1 and retries focus without options', () => {
  const { align, doc, incomingQueue } = makeHarness();
  const heading = el('h1');
  const focusCalls: unknown[] = [];
  (heading as unknown as { focus: (options?: unknown) => void }).focus = (options?: unknown) => {
    focusCalls.push(options);
    if (options !== undefined) throw new TypeError('focus options unsupported');
  };
  const mutableDoc = doc as unknown as Record<string, unknown>;
  mutableDoc.querySelector = (selector: string) => (selector === 'h1' ? heading : null);
  incomingQueue.push({ title: 'Fallback', body: el('body') });

  expect(
    align.morphDocument('<html></html>', null, null, true, false, {
      pathname: '/fallback',
      previousPathname: '/form',
    }),
  ).toBe(true);

  expect(heading.getAttribute('tabindex')).toEqual('-1');
  expect(focusCalls).toEqual([{ preventScroll: true }, undefined]);
});

test('same-page redirect still restores captured focus and scroll instead of navigating', () => {
  const { align, doc, incomingQueue, scrollCalls, restoredFocus, restoredScroll, captures } =
    makeHarness();
  const main = el('main');
  const focusCalls: unknown[] = [];
  (main as unknown as { focus: (options?: unknown) => void }).focus = (options?: unknown) =>
    focusCalls.push(options);
  const created: FakeElement[] = [];
  const mutableDoc = doc as unknown as Record<string, unknown>;
  mutableDoc.querySelector = (selector: string) => (selector === 'main' ? main : null);
  mutableDoc.createElement = (tag: string) => {
    const node = el(tag);
    created.push(node);
    return node;
  };
  incomingQueue.push(
    { title: 'Same page', body: el('body') },
    { title: 'Validation echo', body: el('body') },
  );

  expect(
    align.morphDocument('<html></html>', null, null, true, false, {
      pathname: '/form',
      previousPathname: '/form',
      hash: '',
    }),
  ).toBe(true);
  // A 422 echo reaches morphDocument with redirected=false even when a
  // destination object is supplied; it must keep the same-page restore path.
  expect(
    align.morphDocument('<html></html>', null, null, false, false, {
      pathname: '/form',
      previousPathname: '/form',
      hash: '',
    }),
  ).toBe(true);

  expect(captures.focus).toEqual(2);
  expect(captures.scroll).toEqual(2);
  expect(restoredFocus).toEqual([{ snap: 'focus' }, { snap: 'focus' }]);
  expect(restoredScroll).toEqual([
    { x: 10, y: 20 },
    { x: 10, y: 20 },
  ]);
  expect(scrollCalls).toEqual([]);
  expect(focusCalls).toEqual([]);
  expect(created).toEqual([]);
});
