/**
 * morph-align.ts - id-keyed tree alignment (morphChildren/morphNode), scoped
 * morph (data-open-region-target), and the morphDocument orchestration for
 * the enhance-client runtime. Split from
 * enhance-client.ts (#908).
 */

import { GENERATED_PROP_SEED } from '@openelement/protocol/part-program';
import { PAGE_ROOT_ATTRIBUTE } from './document-island-catalogue.ts';
import { isShadowRootTemplate, isProjected, type IslandLifecycle } from './island-lifecycle.ts';
import type { MorphFocusRestore } from './morph-focus-restore.ts';
import type { MorphScrollRestore } from './morph-scroll-restore.ts';
import type { MorphWebkitFix } from './morph-webkit-fix.ts';

interface MorphAlignDeps {
  log: { warn: (...args: unknown[]) => void };
  win: Window & typeof globalThis;
  doc: Document;
  /** Island tag names (lowercase) — survival checks treat them specially. */
  tags: readonly string[];
  webkit: MorphWebkitFix;
  islands: IslandLifecycle;
  focus: MorphFocusRestore;
  scroll: MorphScrollRestore;
}

export interface MorphAlign {
  morphDocument: (
    html: string,
    form: HTMLFormElement | null,
    regionName: string | null,
    redirected?: boolean,
    firstEcho?: boolean,
    destination?: MorphDestination,
  ) => boolean;
}

/**
 * Final navigation target of an enhanced form submission. A redirected
 * response whose pathname differs from the submitting page is a real
 * navigation (PRG 303), so the morph must not restore the old page's focus
 * and scroll position; it scrolls/focuses the destination and announces the
 * new document title instead.
 */
export interface MorphDestination {
  /** Pathname of the final response target URL. */
  pathname: string;
  /** Pathname of the page before the submission. */
  previousPathname: string;
  /** Fragment of the final response target URL (including leading `#`). */
  hash?: string;
}

// A region name is local to a shadow tree. Match its host ancestry in
// the response and reject ambiguous paths before intercepting a POST.
export function regionRoot(root: Node, incoming?: Element): ParentNode | undefined {
  if (!('host' in root)) return incoming ?? (root as ParentNode);
  const host = (root as ShadowRoot).host;
  const parent = regionRoot(host.getRootNode(), incoming);
  const selector = host.id ? '#' + CSS.escape(host.id) : CSS.escape(host.localName);
  const matches = parent?.querySelectorAll(selector);
  if (matches?.length !== 1 || matches[0].localName !== host.localName) return;
  if (!incoming) return root as ShadowRoot;
  return matches[0].querySelector<HTMLTemplateElement>(':scope > template[shadowrootmode]')
    ?.content;
}

export function createMorphAlign(deps: MorphAlignDeps): MorphAlign {
  const log = deps.log;
  const win = deps.win;
  const doc = deps.doc;
  const tags = deps.tags;
  const upperTagSet = new Set(tags.map((tag) => tag.toUpperCase()));
  const instantiateDsd = deps.webkit.instantiateDsd;
  const repairShadowUpgrades = deps.webkit.repairShadowUpgrades;
  const islandIntact = deps.islands.islandIntact;
  const captureFocus = deps.focus.captureFocus;
  const restoreFocus = deps.focus.restoreFocus;
  const captureScroll = deps.scroll.captureScroll;
  const restoreScroll = deps.scroll.restoreScroll;

  // State-mirroring attributes (#567): user-toggled state (an open <details>,
  // a playing media element) wins over the incoming document.
  const STATE_ATTRS: Record<string, Record<string, 1>> = {
    DETAILS: { open: 1 },
    VIDEO: { src: 1 },
    AUDIO: { src: 1 },
  };
  // Form-control state attributes (#603): synced only while the control still
  // shows its last server/default state. Once the user (or page script)
  // touches the control, the live property wins and the attribute is left
  // alone — see controlDirty().
  const CONTROL_ATTRS: Record<string, Record<string, 1>> = {
    INPUT: { checked: 1, value: 1 },
    TEXTAREA: { value: 1 },
    OPTION: { selected: 1 },
  };

  function controlDirty(el: Element, name: string): boolean {
    // #603: a control counts as touched when its live property no longer
    // mirrors the attribute the server last rendered.
    if (name === 'value') {
      return (el as HTMLInputElement).value !== (el.getAttribute('value') ?? '');
    }
    // checked / selected: boolean properties mirror attribute presence until
    // the user (or page script) flips them.
    return Boolean((el as unknown as Record<string, unknown>)[name]) !== el.hasAttribute(name);
  }

  /**
   * The compiler-owned host attribute the claim consumes on connect
   * (`GENERATED_PROP_SEED`, owned by `@openelement/protocol/part-program`).
   * Transport, not identity: the rival wire keeps it in the incoming document
   * while the live host has already had it removed.
   */
  const CONSUMED_TRANSPORT_ATTRIBUTE = GENERATED_PROP_SEED;

  function syncAttrs(oldEl: Element, newEl: Element): void {
    const skip = STATE_ATTRS[oldEl.tagName];
    const control = CONTROL_ATTRS[oldEl.tagName];
    const skipAttr = (name: string): boolean =>
      // Compiler-owned TRANSPORT attribute: the generated host's SSR→claim prop
      // seed. Both runtimes import the ONE protocol constant
      // (GENERATED_PROP_SEED). The claim consumes it on connect, so the
      // incoming document still carries it while the live host does not.
      // Writing it back would resurrect a value the claim already took, so the
      // morph neither adds nor removes it.
      name === CONSUMED_TRANSPORT_ATTRIBUTE ||
      skip?.[name] === 1 ||
      (control?.[name] === 1 && controlDirty(oldEl, name));
    for (let i = oldEl.attributes.length - 1; i >= 0; i--) {
      const name = oldEl.attributes[i].name;
      if (skipAttr(name)) continue;
      if (!newEl.hasAttribute(name)) oldEl.removeAttribute(name);
    }
    for (const attr of newEl.attributes) {
      if (skipAttr(attr.name)) continue;
      if (oldEl.getAttribute(attr.name) !== attr.value) {
        oldEl.setAttribute(attr.name, attr.value);
      }
    }
  }

  function shadowTemplate(el: Element): HTMLTemplateElement | null {
    for (const n of el.childNodes) {
      if (isShadowRootTemplate(n)) {
        return n as HTMLTemplateElement;
      }
    }
    return null;
  }

  function containsSlot(node: Node): boolean {
    for (const child of node.childNodes) {
      if (child.nodeType === 1 && (child as Element).tagName === 'SLOT') return true;
      if (containsSlot(child)) return true;
    }
    return false;
  }

  function hasProjectedLightContent(el: Element): boolean {
    for (const child of el.childNodes) if (isProjected(child)) return true;
    return false;
  }

  function shape(node: Node): string | number {
    return node.nodeType === 1 ? (node as Element).tagName : node.nodeType;
  }

  function morphChildren(oldParent: Node, newParent: Node): void {
    if (!oldParent.firstChild && !newParent.firstChild) return;
    // Reserve the first occurrence of each id. Structural matches consume
    // the other children in original sibling order, even across long moves.
    const remaining = new Set(oldParent.childNodes);
    const oldById = new Map<string, ChildNode>();
    const byShape = new Map<string | number, ChildNode[]>();
    for (const child of remaining) {
      const id = child.nodeType === 1 && (child as Element).id;
      if (id && !oldById.has(id)) {
        oldById.set(id, child);
        continue;
      }
      const key = shape(child);
      const siblings = byShape.get(key);
      if (siblings) siblings.push(child);
      else byShape.set(key, [child]);
    }
    // Pop from the end instead of shifting every remaining sibling.
    for (const siblings of byShape.values()) siblings.reverse();
    let ref = oldParent.firstChild;
    for (const n of Array.from(newParent.childNodes)) {
      // A <template shadowrootmode> child is never light DOM: it carries the
      // incoming shadow tree and is consumed by morphNode's DSD branch
      // (shadowTemplate). Inserting it as a plain child would leave an inert
      // template in the live host forever — instantiateDsd's querySelectorAll
      // does not match the node itself, so it never upgrades and never gets
      // removed (it also pollutes slot assignment). Skipping it here also
      // lets the deletion pass below collect a stale inert template left by
      // an earlier buggy morph.
      if (isShadowRootTemplate(n)) continue;
      const id = n.nodeType === 1 && (n as Element).id;
      const keyed = id && oldById.get(id);
      const key = shape(n);
      const o =
        keyed && remaining.has(keyed) && shape(keyed) === key ? keyed : byShape.get(key)?.pop();
      if (o) {
        remaining.delete(o);
        // Replacement detaches o. Only the live node can anchor the next sibling.
        const live = morphNode(o, n);
        if (o !== ref) oldParent.insertBefore(live, ref);
        ref = live.nextSibling;
      } else {
        // Instantiate BEFORE insertion: upgrade reactions for a defined custom
        // element fire synchronously with the DOM call, and the hydration path
        // must already find the server-rendered shadow content (#579); the
        // WebKit upgrade repair runs after insertion (#604).
        const created: ShadowRoot[] = [];
        instantiateDsd(n, created, oldParent);
        oldParent.insertBefore(n, ref);
        repairShadowUpgrades(created);
      }
    }
    for (const child of remaining) child.remove();
  }

  function replaceNode(oldEl: Node, newEl: Node): Node {
    const created: ShadowRoot[] = [];
    instantiateDsd(newEl, created, oldEl.parentNode);
    (oldEl as ChildNode).replaceWith(newEl);
    repairShadowUpgrades(created);
    return newEl;
  }

  function morphNode(oldEl: Node, newEl: Node): Node {
    if (shape(oldEl) !== shape(newEl)) return replaceNode(oldEl, newEl);
    if (oldEl.nodeType === 3) {
      if ((oldEl as unknown as Text).data !== (newEl as unknown as Text).data) {
        (oldEl as unknown as Text).data = (newEl as unknown as Text).data;
      }
      return oldEl;
    }
    if (oldEl.nodeType !== 1) return oldEl;
    const oldElement = oldEl as Element;
    const newElement = newEl as Element;
    if (oldElement.tagName === 'SCRIPT') {
      // Keep the live script node (#563): replacing it would re-execute the
      // island client entry and double every listener; a changed src is left
      // stale by design (parsed scripts never execute anyway).
      return oldEl;
    }
    if (oldElement.hasAttribute('data-open-preserve')) return oldEl;
    const newTemplate = shadowTemplate(newElement);
    if (
      newTemplate?.hasAttribute('shadowrootcustomelementregistry') &&
      (!oldElement.shadowRoot || oldElement.customElementRegistry !== undefined)
    ) {
      // Replacing the registry owner must not discard projected form state.
      if (oldElement.firstChild && containsSlot(newTemplate.content)) {
        morphChildren(oldElement, newElement);
        newElement.replaceChildren(newTemplate);
        for (const child of Array.from(oldElement.childNodes)) newElement.appendChild(child);
      }
      return replaceNode(oldEl, newEl);
    }
    const isPageRoot =
      oldElement.hasAttribute(PAGE_ROOT_ATTRIBUTE) && newElement.hasAttribute(PAGE_ROOT_ATTRIBUTE);
    const isIsland = !isPageRoot && upperTagSet.has(oldElement.tagName);
    if (isIsland) {
      if (
        (oldElement as HTMLElement).shadowRoot &&
        newTemplate &&
        !hasProjectedLightContent(oldElement) &&
        !hasProjectedLightContent(newElement) &&
        containsSlot((oldElement as HTMLElement).shadowRoot as ShadowRoot)
      ) {
        // A compiled layout currently carries its route as <slot>
        // fallback inside the shell DSD. Once the browser consumes the DSD,
        // both hosts have empty light DOM, so the normal island-preservation
        // check cannot see a route/action response change. Morph the live
        // shadow tree from the incoming template while preserving the shell
        // host and its activation state.
        syncAttrs(oldElement, newElement);
        morphChildren((oldElement as HTMLElement).shadowRoot as ShadowRoot, newTemplate.content);
        return oldEl;
      }
      if (islandIntact(oldElement, newElement)) return oldEl;
      if ((oldElement as HTMLElement).shadowRoot) {
        return replaceNode(oldElement, newElement);
      }
      // Unhydrated island: morph it like any other element below.
    }
    syncAttrs(oldElement, newElement);
    if (!isIsland) {
      // Page-level DSD: the element's real content is its shadow tree; the
      // incoming document carries it in the <template shadowrootmode> child.
      if ((oldElement as HTMLElement).shadowRoot && newTemplate) {
        morphChildren((oldElement as HTMLElement).shadowRoot as ShadowRoot, newTemplate.content);
        // #937: a slot-based shell keeps its pages as light-DOM children
        // (e.g. <app-layout><page-x>...</page-x></app-layout>); the shadow morph
        // alone leaves slotted content stale, so descend into non-empty light
        // DOM too. An empty light DOM means the template was the whole story.
        if (oldElement.childNodes.length > 0) morphChildren(oldElement, newElement);
        return oldEl;
      }
    }
    morphChildren(oldElement, newElement);
    return oldEl;
  }

  function findDeep(root: ParentNode, selector: string): Element | null {
    const direct = root.querySelector(selector);
    if (direct) return direct;
    const templates = root.querySelectorAll('template[shadowrootmode]');
    for (const template of templates) {
      const found = findDeep((template as HTMLTemplateElement).content, selector);
      if (found) return found;
    }
    return null;
  }

  function applyMorph(
    incoming: Document,
    scoped: boolean,
    form: HTMLFormElement | null,
    regionName: string | null,
    firstEcho: boolean,
  ): boolean {
    // Adopt only the selected branch, still detached. Template scripts can
    // execute on extraction. Keep deferred content inert until its import.
    function prepareEcho(node: Element | DocumentFragment, adopt = true): void {
      if (node.ownerDocument !== incoming)
        for (const script of node.querySelectorAll('script')) script.remove();
      if (adopt) doc.adoptNode(node);
      for (const template of node.querySelectorAll<HTMLTemplateElement>('template[shadowrootmode]'))
        prepareEcho(
          template.content,
          adopt && !template.hasAttribute('shadowrootcustomelementregistry'),
        );
    }

    function morphRegion(current: Element, next: Element): boolean {
      const deferred =
        scoped && findDeep(next, 'template[shadowrootmode][shadowrootcustomelementregistry]');
      if (
        current.customElementRegistry === null ||
        (deferred && !firstEcho && current.customElementRegistry !== undefined)
      ) {
        log.warn('Scoped shadow root needs native document navigation');
        return false;
      }
      if (deferred && firstEcho) prepareEcho(next);
      morphNode(current, next);
      return true;
    }

    // The form scopes the morph — data-open-region-target
    // (submitter wins over the form), else its nearest ancestor region, else
    // the whole body. A scope missing on either side is a full navigation,
    // never a silent full morph.
    if (form) {
      let name = regionName || form.getAttribute('data-open-region-target');
      if (!name) {
        const host = form.closest('[data-open-region]');
        if (host) name = host.getAttribute('data-open-region');
      }
      if (name) {
        const selector =
          '[data-open-region="' + (win.CSS && win.CSS.escape ? win.CSS.escape(name) : name) + '"]';
        const root = (form.getRootNode ? form.getRootNode() : doc) as Document | ShadowRoot;
        const oldScope = root.querySelector(selector);
        // Region names are local to the submitting tree, even without a scoped registry.
        const newScope = regionRoot(root, incoming.body)?.querySelector(selector);
        if (oldScope && newScope) return morphRegion(oldScope, newScope);
        // #589: a scoped morph that cannot find its region is a navigation,
        // and it should say so (silent navigations were the round-2 DX finding).
        log.warn(
          'data-open-region "' + name + '" missing on one side; navigating instead of morphing',
        );
        return false;
      }
    }
    return morphRegion(doc.body, incoming.body);
  }

  function styles(head: HTMLHeadElement): string {
    return Array.from(
      head.querySelectorAll('link[rel~="stylesheet" i], style, base[href]'),
      (node) => node.outerHTML,
    ).join('');
  }

  // --- Cross-path PRG redirect accessibility ------------------------------

  const ROUTE_ANNOUNCER_ID = 'open-element-route-announcer';
  const ROUTE_ANNOUNCER_ATTRIBUTE = 'data-open-route-announcer';
  const VISUALLY_HIDDEN_STYLE =
    'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0';

  function findRouteAnnouncer(): Element | null {
    try {
      if (typeof doc.getElementById === 'function') {
        const found = doc.getElementById(ROUTE_ANNOUNCER_ID);
        if (found) return found;
      }
      if (typeof doc.querySelector === 'function') {
        const found = doc.querySelector('[' + ROUTE_ANNOUNCER_ATTRIBUTE + ']');
        if (found) return found;
      }
      const body = doc.body as ParentNode | null;
      if (body && typeof body.querySelector === 'function') {
        const found = body.querySelector('[' + ROUTE_ANNOUNCER_ATTRIBUTE + ']');
        if (found) return found;
      }
      // Minimal fake DOMs may expose only childNodes; walk it so a live
      // region still survives repeated cross-path morphs without a query API.
      if (body) {
        const pending = Array.from(
          (body as ParentNode & { childNodes?: ArrayLike<Node> }).childNodes ?? [],
        );
        while (pending.length > 0) {
          const node = pending.pop()!;
          if (!node || node.nodeType !== 1) continue;
          const element = node as Element;
          if (
            element.id === ROUTE_ANNOUNCER_ID ||
            (typeof element.hasAttribute === 'function' &&
              element.hasAttribute(ROUTE_ANNOUNCER_ATTRIBUTE))
          ) {
            return element;
          }
          if (element.childNodes && element.childNodes.length > 0) {
            for (const child of Array.from(element.childNodes)) pending.push(child);
          }
        }
      }
    } catch {
      return null;
    }
    return null;
  }

  function createRouteAnnouncer(): Element | null {
    const body = doc.body;
    if (
      !body ||
      typeof doc.createElement !== 'function' ||
      typeof body.appendChild !== 'function'
    ) {
      return null;
    }
    let region: Element;
    try {
      region = doc.createElement('div');
    } catch {
      return null;
    }
    const setAttribute = (name: string, value: string): void => {
      try {
        if (typeof region.setAttribute === 'function') region.setAttribute(name, value);
      } catch {
        // Minimal fake DOMs may not implement attribute writes.
      }
    };
    try {
      region.id = ROUTE_ANNOUNCER_ID;
    } catch {
      // Ignore read-only ids on fake elements.
    }
    setAttribute('id', ROUTE_ANNOUNCER_ID);
    setAttribute(ROUTE_ANNOUNCER_ATTRIBUTE, '');
    setAttribute('role', 'status');
    setAttribute('aria-live', 'polite');
    setAttribute('aria-atomic', 'true');
    setAttribute('style', VISUALLY_HIDDEN_STYLE);
    return region;
  }

  function announceRouteTitle(title: string, existing: Element | null): void {
    let region = existing ?? findRouteAnnouncer();
    if (!region) region = createRouteAnnouncer();
    if (!region) return;
    const body = doc.body;
    try {
      if (body && region.parentNode !== body && typeof body.appendChild === 'function') {
        body.appendChild(region);
      }
    } catch {
      // Announcement is best-effort on minimal fake DOMs.
    }
    try {
      (region as Element & { textContent: string | null }).textContent = title;
    } catch {
      // Ignore read-only textContent on fake elements.
    }
  }

  function findInRoot(root: ParentNode, tag: string): Element | null {
    let direct: Element | null = null;
    try {
      if (typeof root.querySelector === 'function') direct = root.querySelector(tag);
    } catch {
      direct = null;
    }
    if (direct) return direct;
    try {
      if (typeof root.querySelectorAll !== 'function') return null;
      for (const el of root.querySelectorAll('*')) {
        const shadow = (el as HTMLElement).shadowRoot as unknown as ParentNode | null | undefined;
        if (!shadow || typeof shadow.querySelector !== 'function') continue;
        const found = findInRoot(shadow, tag);
        if (found) return found;
      }
    } catch {
      // Minimal fake roots may not implement descendant queries.
    }
    return null;
  }

  function focusRouteDestination(): void {
    const root = doc as unknown as ParentNode;
    const body = doc.body as unknown as ParentNode | null;
    const findPageElement = (tag: string): Element | null =>
      findInRoot(root, tag) ?? (body && body !== root ? findInRoot(body, tag) : null);
    const main = findPageElement('main');
    const target = main ?? findPageElement('h1');
    if (!target) return;
    try {
      const hasTabindex =
        typeof target.hasAttribute === 'function' ? target.hasAttribute('tabindex') : false;
      if (!hasTabindex && typeof target.setAttribute === 'function') {
        target.setAttribute('tabindex', '-1');
      }
    } catch {
      // Ignore attribute errors on fake elements.
    }
    const focus = (target as HTMLElement).focus;
    if (typeof focus !== 'function') return;
    try {
      focus.call(target, { preventScroll: true });
    } catch {
      try {
        focus.call(target);
      } catch {
        // Focus is best-effort for cross-path redirects.
      }
    }
  }

  function scrollRouteDestination(destination: MorphDestination): void {
    const rawHash = typeof destination.hash === 'string' ? destination.hash : '';
    if (rawHash.length > 1) {
      const encoded = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash;
      if (encoded) {
        let id: string | null = null;
        try {
          id = decodeURIComponent(encoded);
        } catch {
          // Malformed hash fragments are ignored and fall back to the top.
          id = null;
        }
        if (id) {
          let target: Element | null = null;
          try {
            if (typeof doc.getElementById === 'function') target = doc.getElementById(id);
          } catch {
            target = null;
          }
          if (target && typeof (target as HTMLElement).scrollIntoView === 'function') {
            try {
              (target as HTMLElement).scrollIntoView();
              return;
            } catch {
              // Fall through to the top-of-page fallback.
            }
          }
        }
      }
    }
    if (typeof win.scrollTo === 'function') {
      try {
        win.scrollTo(0, 0);
      } catch {
        // Ignore scroll errors on fake windows.
      }
    }
  }

  function morphDocument(
    html: string,
    form: HTMLFormElement | null,
    regionName: string | null,
    redirected = false,
    firstEcho = false,
    destination?: MorphDestination,
  ): boolean {
    const incoming = new win.DOMParser().parseFromString(html, 'text/html');
    // A redirected GET can safely load its own document resources. Never discard a 422 echo.
    if (redirected && styles(doc.head) !== styles(incoming.head)) return false;

    const crossPathRedirect =
      redirected &&
      destination !== undefined &&
      destination.pathname !== destination.previousPathname;
    // Keep the existing live region across the morph that would otherwise
    // delete it from <body>, so repeated redirects reuse one announcer.
    const previousAnnouncer = crossPathRedirect ? findRouteAnnouncer() : null;

    // #603: a morph is not a navigation — focus and viewport must not jump.
    const focus = captureFocus();
    const scroll = captureScroll();
    const morphed = applyMorph(
      incoming,
      /shadowrootcustomelementregistry/i.test(html),
      form,
      regionName,
      firstEcho,
    );
    if (morphed) {
      if (incoming.title) doc.title = incoming.title;
      if (crossPathRedirect && destination) {
        // A redirected response reaching a different pathname is a real
        // navigation: start at the top (or the destination fragment), move
        // focus to the new page's main content, and announce its title.
        scrollRouteDestination(destination);
        focusRouteDestination();
        announceRouteTitle(String(doc.title || incoming.title || ''), previousAnnouncer);
      } else {
        // Same-page morph (validation echo or refresh): the user stays put.
        restoreFocus(focus);
        restoreScroll(scroll);
      }
    }
    return morphed;
  }

  return { morphDocument: morphDocument };
}
