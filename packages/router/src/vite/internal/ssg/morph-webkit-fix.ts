/**
 * morph-webkit-fix.ts - WebKit upgrade-repair and DSD-instantiation
 * workarounds for the morph client. Split from
 * enhance-client.ts (#908).
 *
 * ─── KNOWN-BROWSER-QUIRKS (anti-rot ledger; each entry names a removal
 * condition — delete the entry AND the workaround it documents when the
 * condition is met) ─────────────────────────────────────────────────────────
 * 1. DSD instantiation timing (#579): DSD is only instantiated by the HTML
 *    parser; DOMParser-parsed nodes keep an inert <template shadowrootmode>
 *    child, so instantiateDsd() must run before insertion.
 *    → Delete when all engines instantiate DSD for DOMParser-parsed trees.
 * 2. WebKit upgrade skip (#604): an element moved into a shadow root while
 *    its subtree still belonged to the parser-inert document is permanently
 *    skipped by WebKit's registry; repairShadowUpgrades() re-inserts it after
 *    adoption.
 *    → Delete when WebKit upgrades such elements on adoption.
 *    NOTE the repair needs the DEFINITION to be present: the post-morph call
 *    is a no-op when the island's module only arrives later (#1544/B2 made
 *    activation page-scope, so a morph-delivered host now defines its element
 *    after the insertion). repairUpgrades() re-runs the same repair from the
 *    island-loaded hook, which is the moment the definition exists. Both call
 *    sites share the one predicate below; neither is a second mechanism.
 */

interface WebkitFixDeps {
  win: Window & typeof globalThis;
}

export interface MorphWebkitFix {
  instantiateDsd: (node: Node, created?: ShadowRoot[], parent?: Node | null) => void;
  repairShadowUpgrades: (roots: ShadowRoot[]) => void;
  /**
   * Re-run the upgrade repair over a whole document (light DOM and every
   * nested shadow root). The post-morph call runs when the definition may not
   * exist yet; this one runs from the island-loaded hook, once it does.
   */
  repairUpgrades: (doc: Document) => void;
}

export function createMorphWebkitFix(deps: WebkitFixDeps): MorphWebkitFix {
  const win = deps.win;

  function instantiateDsd(node: Node, created?: ShadowRoot[], parent?: Node | null): void {
    // #579: DSD is only instantiated by the HTML parser; a DOMParser-parsed
    // node inserted into the live tree keeps an inert <template> child and
    // the island would render client-initial content instead of the server's.
    // Instantiate declarative shadow roots manually so upgrades hydrate the
    // server-rendered content. Called BEFORE insertion: upgrade reactions for
    // a defined custom element fire when the subtree is adopted into the
    // live document, and the hydration path must already find the
    // server-rendered shadow content.
    //
    // #604: recursion — a template nested inside another template's content
    // is invisible to querySelectorAll (template.content is a separate
    // tree), so each freshly attached shadow root is scanned again. Every
    // created root is collected for repairShadowUpgrades().
    if (node.nodeType !== 1 && node.nodeType !== 11) return;
    const templates = (node as ParentNode).querySelectorAll<HTMLTemplateElement>(
      'template[shadowrootmode]',
    );
    for (const template of templates) {
      const host = template.parentNode as HTMLElement | null;
      if (!host || host.shadowRoot) continue;
      // Adopting a deferred root loses its registry in WebKit. Import only
      // its children through a temporary clonable root in the inert document.
      // The actual host must stay detached; the holder is always clonable
      // because importNode requires it and mirrors the other DSD options.
      const deferred =
        template.hasAttribute('shadowrootcustomelementregistry') &&
        host.customElementRegistry !== undefined;
      // Forward the declarative shadow root's HTML attributes to the
      // imperative attachShadow call (the spec option surface):
      // shadowrootclonable / shadowrootserializable are boolean attributes,
      // and shadowrootslotassignment defaults to named whenever present,
      // unless its value is "manual".
      const clonable = template.hasAttribute('shadowrootclonable');
      const serializable = template.hasAttribute('shadowrootserializable');
      const slotAssignmentAttribute = template.hasAttribute('shadowrootslotassignment')
        ? template.getAttribute('shadowrootslotassignment')
        : null;
      const slotAssignment: SlotAssignmentMode | undefined =
        slotAssignmentAttribute === null
          ? undefined
          : slotAssignmentAttribute === 'manual'
            ? 'manual'
            : 'named';
      const root = host.attachShadow({
        mode: template.getAttribute('shadowrootmode') as ShadowRootMode,
        delegatesFocus: template.hasAttribute('shadowrootdelegatesfocus'),
        ...(clonable ? { clonable: true } : {}),
        ...(serializable ? { serializable: true } : {}),
        ...(slotAssignment === undefined ? {} : { slotAssignment }),
        ...(deferred ? { customElementRegistry: null } : {}),
      });
      if (deferred) {
        const holder = template.content.ownerDocument.createElement('div');
        holder
          .attachShadow({
            mode: 'open',
            customElementRegistry: null,
            clonable: true,
            ...(serializable ? { serializable: true } : {}),
            ...(slotAssignment === undefined ? {} : { slotAssignment }),
          })
          .appendChild(template.content);
        root.appendChild(win.document.importNode(holder, true).shadowRoot!);
      } else root.appendChild(template.content);
      template.remove();
      if (created) created.push(root);
      instantiateDsd(root, created);
    }
    // WebKit otherwise uses the global definition on adoption into an
    // existing scoped tree, including insertions under ordinary elements.
    const registry = (parent as Element | ShadowRoot | null)?.customElementRegistry;
    if (registry && registry !== win.customElements) registry.initialize(node);
  }

  /**
   * #604 (WebKit): an element moved into a shadow root while the subtree still
   * belonged to the parser-inert document is permanently skipped by WebKit's
   * registry — it stays a plain HTMLElement and even customElements.upgrade()
   * cannot reach it. Moving it inside the live tree triggers the natural
   * upgrade path. Chromium/Firefox upgrade eagerly on adoption and are
   * filtered out by the instanceof check.
   */
  function repairElement(el: Element): void {
    if (!el.localName.includes('-')) return;
    // WebKit can leave the element's registry null even on a global
    // shadow tree (#604). A deferred root, by contrast, is itself null.
    const registry =
      el.customElementRegistry === undefined
        ? win.customElements
        : (el.customElementRegistry ??
          (el.getRootNode() as ShadowRoot | Document).customElementRegistry);
    const ctor = registry?.get(el.localName);
    if (!ctor || el instanceof ctor) return;
    const local = (el.getRootNode?.() as ShadowRoot | undefined)?.customElementRegistry?.get(
      el.localName,
    );
    if (local && el instanceof local) return;
    const parent = el.parentNode;
    if (!parent) return;
    const next = el.nextSibling;
    el.remove();
    parent.insertBefore(el, next);
  }

  function repairShadowUpgrades(roots: ShadowRoot[]): void {
    for (const root of roots) {
      const all = root.querySelectorAll('*');
      for (const el of all) repairElement(el);
    }
  }

  function repairUpgrades(doc: Document): void {
    // Runs once a definition has landed, which is after the morph that
    // inserted the host: the post-insertion pass saw no ctor for it and
    // skipped it (#1544/B2). Walks the live tree again, shadow roots
    // included, and re-inserts every still-unupgraded custom element.
    const visit = (scope: ParentNode): void => {
      const all = scope.querySelectorAll('*');
      for (const el of all) {
        repairElement(el);
        if (el.shadowRoot) visit(el.shadowRoot);
      }
    };
    visit(doc);
  }

  return {
    instantiateDsd: instantiateDsd,
    repairShadowUpgrades: repairShadowUpgrades,
    repairUpgrades: repairUpgrades,
  };
}
