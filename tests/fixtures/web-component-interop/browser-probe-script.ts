/**
 * The injected-client probe script (ADR-0189 split of qualify.ts).
 *
 * Runs INSIDE the page via `page.evaluate`: probes the native Custom Element
 * contract (property/attribute/event/slot/css-part/root/upgrade-order), fresh
 * DOM registration, the generated host's light-DOM foreign children, and the
 * pre-definition DSD claim facts captured by `browser-host-capture.ts`. This
 * function body executes in the browser, so it may reference browser globals
 * and its argument only — never an import or module-scope binding.
 */
import type {
  GeneratedHostConfig,
  GeneratedSsrHostConfig,
  InteropFramework,
  InteropPlacement,
} from './corpus-schema.ts';

/** The serializable input `browser-verify.ts` assembles from the corpus. */
export interface BrowserProbeInput {
  components: Array<{
    framework: InteropFramework;
    tag: string;
    property: string;
    attribute: string;
    event: string;
    slotText: string;
    cssPart: string;
    ids: Record<InteropPlacement, string>;
    placements: InteropPlacement[];
  }>;
  generatedHost: GeneratedHostConfig;
  generatedSsrHost: GeneratedSsrHostConfig;
}

export async function runBrowserProbeScript(input: BrowserProbeInput) {
  type Placement = 'child' | 'application-dependency';
  type ComponentInput = {
    framework: string;
    tag: string;
    property: string;
    attribute: string;
    event: string;
    slotText: string;
    cssPart: string;
    ids: Record<Placement, string>;
    placements: Placement[];
  };
  type GeneratedHostInput = {
    tag: string;
    id: string;
    lightCaptionId: string;
    captionSlotName: string;
    controlId: string;
    controlPart: string;
    hitsStateKey: string;
    ids: Record<string, string>;
  };
  type GeneratedHostFramework = 'native' | 'lit' | 'fast' | 'stencil';
  type GeneratedHostComponentResult = {
    id: string;
    tag: string;
    framework: GeneratedHostFramework;
    upgraded: boolean;
    propertyAttribute: boolean;
    event: boolean;
    slot: boolean;
    cssPart: boolean;
    root: boolean;
    upgradeOrder: boolean;
    identityPreserved: boolean;
    liveStatePreserved: boolean;
    eventReachedDocument: boolean;
    propertyValue?: string | boolean;
    attributeValue?: string | null;
    assignedSlotNodes?: number;
  };
  type UpgradeEntry = { phase: string; tag: string; id: string };
  type GeneratedSsrHostInput = {
    tag: string;
    id: string;
    title: string;
    note: string;
    lightChildSlot: string;
    lightChildText: string;
    styleClass: string;
    styleColor: string;
    styleDelivery: { authored: number; sharedComponentSheets: number };
  };
  const componentInput = input.components as ComponentInput[];
  const generatedHostInput = input.generatedHost as GeneratedHostInput;
  const generatedSsrHostInput = input.generatedSsrHost as GeneratedSsrHostInput;

  const findTag = (root: Document | ShadowRoot, tag: string): HTMLElement | null => {
    const direct = root.querySelector(tag);
    if (direct) return direct as HTMLElement;
    for (const element of root.querySelectorAll('*')) {
      const shadow = (element as HTMLElement).shadowRoot;
      if (!shadow) continue;
      const found = findTag(shadow, tag);
      if (found) return found;
    }
    return null;
  };
  const fixture = findTag(document, 'interop-fixture');
  const fixtureRoot = fixture?.shadowRoot;
  if (!fixtureRoot) {
    throw new Error('interop-fixture shadow root is missing');
  }
  const childHost = fixtureRoot.querySelector('#children') as HTMLElement | null;
  const childSlot = childHost?.shadowRoot?.querySelector('slot') as HTMLSlotElement | null;
  const childHostWorks =
    !!childHost &&
    !!childHost.shadowRoot &&
    (childSlot?.assignedElements().length ?? 0) === componentInput.length;
  const state = (
    globalThis as typeof globalThis & {
      __interopState?: {
        upgradeOrder?: UpgradeEntry[];
        events?: string[];
        existingIdentity?: Record<string, boolean>;
        existingLiveState?: Record<string, boolean>;
        generatedExistingIdentity?: Record<string, boolean>;
        generatedExistingLiveState?: Record<string, boolean>;
        foreignTagsRegisteredBeforeFixtureClient?: boolean;
      };
    }
  ).__interopState;
  const upgradeOrder = state?.upgradeOrder ?? [];
  const results: Array<{
    id: string;
    tag: string;
    placement: Placement;
    upgraded: boolean;
    propertyAttribute: boolean;
    event: boolean;
    slot: boolean;
    cssPart: boolean;
    root: boolean;
    upgradeOrder: boolean;
    identityPreserved: boolean;
    liveStatePreserved: boolean;
    propertyValue?: string | boolean;
    attributeValue?: string | null;
    assignedSlotNodes?: number;
  }> = [];

  for (const component of componentInput) {
    for (const placement of component.placements) {
      const id = component.ids[placement];
      const element = fixtureRoot.querySelector(`#${id}`) as HTMLElement | null;
      if (!element) {
        results.push({
          id,
          tag: component.tag,
          placement,
          upgraded: false,
          propertyAttribute: false,
          event: false,
          slot: false,
          cssPart: false,
          root: false,
          upgradeOrder: false,
          identityPreserved: false,
          liveStatePreserved: false,
        });
        continue;
      }
      const shadow = element.shadowRoot;
      let propertyAttribute = false;
      let propertyValue: string | boolean;
      let attributeValue: string | null;
      if (component.property === 'disabled') {
        element.setAttribute(component.attribute, '');
        await Promise.resolve();
        propertyValue =
          (element as HTMLElement & Record<string, unknown>)[component.property] === true
            ? true
            : false;
        attributeValue = element.getAttribute(component.attribute);
        propertyAttribute = propertyValue === true && element.hasAttribute(component.attribute);
        element.removeAttribute(component.attribute);
      } else {
        const value = `${placement}-${component.framework}-property`;
        (element as HTMLElement & Record<string, unknown>)[component.property] = value;
        const updateComplete = (element as HTMLElement & { updateComplete?: Promise<unknown> })
          .updateComplete;
        if (updateComplete) await updateComplete;
        propertyValue = String(
          (element as HTMLElement & Record<string, unknown>)[component.property],
        );
        attributeValue = element.getAttribute(component.attribute);
        propertyAttribute =
          element.getAttribute(component.attribute) === value && propertyValue === value;
      }

      const slots = Array.from(shadow?.querySelectorAll('slot') ?? []) as HTMLSlotElement[];
      const assignedSlotNodes = slots.reduce(
        (count, slot) => count + slot.assignedNodes({ flatten: true }).length,
        0,
      );
      const slotWorks = slots.some((slot) =>
        slot
          .assignedNodes({ flatten: true })
          .some((node) => node.textContent?.includes(component.slotText) === true),
      );
      const partWorks =
        !!shadow &&
        Array.from(shadow.querySelectorAll('[part]')).some((part) =>
          (part.getAttribute('part') ?? '').split(/\s+/).includes(component.cssPart),
        );
      let eventObserved = false;
      element.addEventListener(component.event, () => (eventObserved = true));
      const control = shadow?.querySelector('[part]') as HTMLElement | null;
      control?.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (component.event === 'click' && !eventObserved) element.click();
      const entries = upgradeOrder.filter((entry) => entry.id === id);
      const constructorIndex = entries.findIndex((entry) => entry.phase === 'constructor');
      const connectedIndex = entries.findIndex((entry) => entry.phase === 'connected');
      results.push({
        id,
        tag: component.tag,
        placement,
        upgraded:
          customElements.get(component.tag) !== undefined && element.constructor !== HTMLElement,
        propertyAttribute,
        event: eventObserved,
        slot: slotWorks,
        cssPart: partWorks,
        root: !!shadow,
        upgradeOrder: constructorIndex >= 0 && connectedIndex > constructorIndex,
        identityPreserved: state?.existingIdentity?.[id] === true,
        liveStatePreserved: state?.existingLiveState?.[id] === true,
        propertyValue,
        attributeValue,
        assignedSlotNodes,
      });
    }
  }
  type FreshResult = {
    id: string;
    tag: string;
    upgraded: boolean;
    propertyAttribute: boolean;
    event: boolean;
    slot: boolean;
    cssPart: boolean;
    root: boolean;
    upgradeOrder: boolean;
    propertyValue?: string | boolean;
    attributeValue?: string | null;
    assignedSlotNodes?: number;
  };
  const fresh: FreshResult[] = [];
  const freshRoot = fixtureRoot.querySelector('#fresh-probes') as HTMLElement | null;
  if (freshRoot) {
    for (const component of componentInput) {
      const id = `fresh-${component.tag}`;
      const upgradeStart = upgradeOrder.length;
      const element = document.createElement(component.tag) as HTMLElement;
      element.id = id;
      element.textContent = component.slotText;
      freshRoot.appendChild(element);

      let propertyAttribute = false;
      let propertyValue: string | boolean;
      let attributeValue: string | null;
      if (component.property === 'disabled') {
        element.setAttribute(component.attribute, '');
        await Promise.resolve();
        propertyValue =
          (element as HTMLElement & Record<string, unknown>)[component.property] === true
            ? true
            : false;
        attributeValue = element.getAttribute(component.attribute);
        propertyAttribute = propertyValue === true && element.hasAttribute(component.attribute);
        element.removeAttribute(component.attribute);
      } else {
        const value = `fresh-${component.framework}-property`;
        (element as HTMLElement & Record<string, unknown>)[component.property] = value;
        const updateComplete = (element as HTMLElement & { updateComplete?: Promise<unknown> })
          .updateComplete;
        if (updateComplete) await updateComplete;
        propertyValue = String(
          (element as HTMLElement & Record<string, unknown>)[component.property],
        );
        attributeValue = element.getAttribute(component.attribute);
        propertyAttribute =
          element.getAttribute(component.attribute) === value && propertyValue === value;
      }

      const shadow = element.shadowRoot;
      const slots = Array.from(shadow?.querySelectorAll('slot') ?? []) as HTMLSlotElement[];
      const assignedSlotNodes = slots.reduce(
        (count, slot) => count + slot.assignedNodes({ flatten: true }).length,
        0,
      );
      const slotWorks = slots.some((slot) =>
        slot
          .assignedNodes({ flatten: true })
          .some((node) => node.textContent?.includes(component.slotText) === true),
      );
      const partWorks =
        !!shadow &&
        Array.from(shadow.querySelectorAll('[part]')).some((part) =>
          (part.getAttribute('part') ?? '').split(/\s+/).includes(component.cssPart),
        );
      let eventObserved = false;
      element.addEventListener(component.event, () => (eventObserved = true));
      const control = shadow?.querySelector('[part]') as HTMLElement | null;
      control?.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (component.event === 'click' && !eventObserved) element.click();
      const entries = upgradeOrder.slice(upgradeStart);
      const constructorIndex = entries.findIndex(
        (entry) => entry.phase === 'constructor' && entry.tag === component.tag,
      );
      const connectedIndex = entries.findIndex(
        (entry) => entry.phase === 'connected' && entry.id === id,
      );
      fresh.push({
        id,
        tag: component.tag,
        upgraded:
          customElements.get(component.tag) !== undefined && element.constructor !== HTMLElement,
        propertyAttribute,
        event: eventObserved,
        slot: slotWorks,
        cssPart: partWorks,
        root: !!shadow,
        upgradeOrder: constructorIndex >= 0 && connectedIndex > constructorIndex,
        propertyValue,
        attributeValue,
        assignedSlotNodes,
      });
    }
  }
  const dependencyRoot = fixtureRoot.querySelector('#application-dependencies');
  const dependencyTags = componentInput.map((component) => component.tag);
  const dependencyWorks =
    !!dependencyRoot &&
    componentInput.every((component) => {
      const element = dependencyRoot.querySelector(`#${component.ids['application-dependency']}`);
      return (
        !!element && element.parentElement === dependencyRoot && element.localName === component.tag
      );
    });

  // ---- M09-3 generated host block -----------------------------------
  // The real generated Native CE hosts the four foreign probes as light
  // children. The host's authored shadow projects them through native
  // slots; everything below is a platform fact, not a host-dispatched
  // custom-event vocabulary (D-events stays closed).
  const generatedHostElement = findTag(document, generatedHostInput.tag);
  const generatedRoot = generatedHostElement?.shadowRoot ?? null;
  const hostIdMatches = generatedHostElement?.id === generatedHostInput.id;
  const generatedCaptionSlot = generatedRoot
    ? (generatedRoot.querySelector(
        `slot[name="${generatedHostInput.captionSlotName}"]`,
      ) as HTMLSlotElement | null)
    : null;
  const captionSlotAssigned = generatedCaptionSlot
    ? generatedCaptionSlot
        .assignedElements()
        .some((element) => (element as HTMLElement).id === generatedHostInput.lightCaptionId)
    : false;
  const generatedDefaultSlots = generatedRoot
    ? (Array.from(generatedRoot.querySelectorAll('slot')) as HTMLSlotElement[]).filter(
        (slot) => !slot.hasAttribute('name'),
      )
    : [];
  const generatedDefaultSlot =
    generatedDefaultSlots.length === 1 ? generatedDefaultSlots[0]! : null;
  const defaultSlotAssignedIds = generatedDefaultSlot
    ? generatedDefaultSlot.assignedElements().map((element) => (element as HTMLElement).id)
    : [];
  const expectedGeneratedIds = Object.values(generatedHostInput.ids);
  const defaultSlotAssigned =
    defaultSlotAssignedIds.length === expectedGeneratedIds.length &&
    expectedGeneratedIds.every((id) => defaultSlotAssignedIds.includes(id));

  const generatedControl = generatedRoot
    ? (generatedRoot.querySelector(`#${generatedHostInput.controlId}`) as HTMLElement | null)
    : null;
  const controlPartToken = generatedControl?.getAttribute('part') ?? null;
  const controlPartPresent =
    !!generatedRoot &&
    !!generatedRoot.querySelector(`[part="${generatedHostInput.controlPart}"]`) &&
    (controlPartToken ?? '').split(/\s+/).includes(generatedHostInput.controlPart);
  const authoredNoDomHandlerAttribute = generatedControl
    ? !Array.from(generatedControl.attributes).some((attribute) => /^on/i.test(attribute.name))
    : false;

  const authoredClickPaths: Array<{
    host: boolean;
    root: boolean;
    control: boolean;
  }> = [];
  const onAuthoredClick = (event: Event): void => {
    authoredClickPaths.push({
      host: generatedHostElement !== null && event.composedPath().includes(generatedHostElement),
      root: generatedRoot !== null && event.composedPath().includes(generatedRoot),
      control: generatedControl !== null && event.composedPath().includes(generatedControl),
    });
  };
  // The counter key is corpus data (`hitsStateKey`), read dynamically:
  // the fixture must not quietly depend on a second hard-coded name that
  // only the browser probe and the authored island share.
  const hitsState = state as unknown as Record<string, unknown> | undefined;
  const readGeneratedHits = (): number => {
    const value = hitsState?.[generatedHostInput.hitsStateKey];
    return typeof value === 'number' ? value : 0;
  };
  const hitsBefore = readGeneratedHits();
  document.addEventListener('click', onAuthoredClick);
  generatedControl?.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  document.removeEventListener('click', onAuthoredClick);
  const authoredHandlerHits = readGeneratedHits() - hitsBefore;
  const authoredClickCrossedShadowBoundary = authoredClickPaths.some(
    (path) => path.host && path.root && path.control,
  );

  const generatedComponents: GeneratedHostComponentResult[] = [];
  for (const component of componentInput) {
    const id = generatedHostInput.ids[component.framework] ?? '';
    const element = generatedHostElement
      ? (generatedHostElement.querySelector(`#${id}`) as HTMLElement | null)
      : null;
    if (!element) {
      generatedComponents.push({
        id,
        tag: component.tag,
        framework: component.framework as GeneratedHostFramework,
        upgraded: false,
        propertyAttribute: false,
        event: false,
        slot: false,
        cssPart: false,
        root: false,
        upgradeOrder: false,
        identityPreserved: false,
        liveStatePreserved: false,
        eventReachedDocument: false,
      });
      continue;
    }

    let propertyAttribute = false;
    let propertyValue: string | boolean;
    let attributeValue: string | null;
    if (component.property === 'disabled') {
      element.setAttribute(component.attribute, '');
      await Promise.resolve();
      propertyValue =
        (element as HTMLElement & Record<string, unknown>)[component.property] === true
          ? true
          : false;
      attributeValue = element.getAttribute(component.attribute);
      propertyAttribute = propertyValue === true && element.hasAttribute(component.attribute);
      element.removeAttribute(component.attribute);
    } else {
      const value = `generated-host-${component.framework}-property`;
      (element as HTMLElement & Record<string, unknown>)[component.property] = value;
      const updateComplete = (element as HTMLElement & { updateComplete?: Promise<unknown> })
        .updateComplete;
      if (updateComplete) await updateComplete;
      propertyValue = String(
        (element as HTMLElement & Record<string, unknown>)[component.property],
      );
      attributeValue = element.getAttribute(component.attribute);
      propertyAttribute =
        element.getAttribute(component.attribute) === value && propertyValue === value;
    }

    const shadow = element.shadowRoot;
    const slots = Array.from(shadow?.querySelectorAll('slot') ?? []) as HTMLSlotElement[];
    const assignedSlotNodes = slots.reduce(
      (count, slot) => count + slot.assignedNodes({ flatten: true }).length,
      0,
    );
    const slotWorks = slots.some((slot) =>
      slot
        .assignedNodes({ flatten: true })
        .some((node) => node.textContent?.includes(component.slotText) === true),
    );
    const partWorks =
      !!shadow &&
      Array.from(shadow.querySelectorAll('[part]')).some((part) =>
        (part.getAttribute('part') ?? '').split(/\s+/).includes(component.cssPart),
      );

    let eventObserved = false;
    element.addEventListener(component.event, () => (eventObserved = true));
    const eventReachedDocumentPaths: boolean[] = [];
    const onDocumentEvent = (event: Event): void => {
      if (event.composedPath().includes(element)) {
        eventReachedDocumentPaths.push(
          generatedHostElement !== null && event.composedPath().includes(generatedHostElement),
        );
      }
    };
    const componentControl = shadow?.querySelector('[part]') as HTMLElement | null;
    document.addEventListener(component.event, onDocumentEvent);
    componentControl?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (component.event === 'click' && !eventObserved) element.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    document.removeEventListener(component.event, onDocumentEvent);
    const eventReachedDocument =
      eventReachedDocumentPaths.length > 0 && eventReachedDocumentPaths.every(Boolean);

    const entries = upgradeOrder.filter((entry) => entry.id === id);
    const constructorIndex = entries.findIndex((entry) => entry.phase === 'constructor');
    const connectedIndex = entries.findIndex((entry) => entry.phase === 'connected');
    generatedComponents.push({
      id,
      tag: component.tag,
      framework: component.framework as GeneratedHostFramework,
      upgraded:
        customElements.get(component.tag) !== undefined && element.constructor !== HTMLElement,
      propertyAttribute,
      event: eventObserved,
      slot: slotWorks,
      cssPart: partWorks,
      root: !!shadow,
      upgradeOrder: constructorIndex >= 0 && connectedIndex > constructorIndex,
      identityPreserved: state?.generatedExistingIdentity?.[id] === true,
      liveStatePreserved: state?.generatedExistingLiveState?.[id] === true,
      eventReachedDocument,
      propertyValue,
      attributeValue,
      assignedSlotNodes,
    });
  }

  // M11 new-host claim: compare the pre-definition DSD snapshot with the
  // post-upgrade live state. Identity comparisons use the captured node
  // references, so a re-mount/attachShadow path cannot pass by coincidence.
  const capture = (
    globalThis as typeof globalThis & {
      __oeSsrHostCapture?: {
        seen: boolean;
        documentParsed: boolean;
        readyState: string;
        preDefinedBeforePatch: boolean;
        hostMissingAtDefine: boolean;
        hostId: string | null;
        defineNamesSeen: string[];
        undefinedAtCapture: boolean;
        shadowMode: string | null;
        innerHTML: string;
        textContent: string;
        firstChild: Node | null;
        lastChild: Node | null;
        lightChild: HTMLElement | null;
        host: HTMLElement | null;
        shadow: ShadowRoot | null;
        claimMutations: number;
        styleLinkCount: number;
        styleLinkHrefs: string[];
        styleColor: string | null;
      };
    }
  ).__oeSsrHostCapture;
  const generatedSsrHostClaim = await (async () => {
    const empty = {
      tag: generatedSsrHostInput.tag,
      captureMissing: true,
      // Diagnostics for a missing define capture: which defines the patch
      // observed and whether the SSR host existed at evaluation time. This
      // keeps a future registration-path change diagnosable (harness
      // assumption vs product defect) without weakening any assertion.
      observedDefineNames:
        (
          globalThis as typeof globalThis & {
            __oeSsrHostCapture?: { defineNamesSeen?: string[] };
          }
        ).__oeSsrHostCapture?.defineNamesSeen ?? [],
      hostPresentAtEvaluation: findTag(document, generatedSsrHostInput.tag) !== null,
      upgraded: false,
      ssrRootBeforeDefinition: false,
      documentParsed: false,
      readyState: '',
      preDefinedBeforePatch: false,
      hostMissingAtDefine: false,
      hostId: null,
      defineNamesSeen: [],
      undefinedAtCapture: false,
      shadowRootMode: null,
      shadowRootIdentityPreserved: false,
      shadowNodesIdentityPreserved: false,
      claimMutations: 0,
      ssrMarkupPreserved: false,
      ssrTextMatchesAttributes: false,
      clientPropsMatch: false,
      contentStableAfterUpgrade: false,
      lightChildProjected: false,
      styleLinkCount: 0,
      styleLinkHrefs: [],
      styleLinkExpected: 0,
      styleApplied: false,
      styleSurvivedClaim: false,
    };
    if (capture === undefined || !capture.seen) return empty;
    if (customElements.get(generatedSsrHostInput.tag) === undefined) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 5_000);
        void customElements.whenDefined(generatedSsrHostInput.tag).then(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    // One microtask turn lets the custom-element upgrade reactions run.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const ctor = customElements.get(generatedSsrHostInput.tag);
    const host = capture.host;
    const shadow = host !== null ? host.shadowRoot : null;
    const upgraded = typeof ctor === 'function' && host !== null && host instanceof ctor;
    const sameShadow = shadow !== null && shadow === capture.shadow;
    const firstChild = shadow !== null ? shadow.firstChild : null;
    const lastChild = shadow !== null ? shadow.lastChild : null;
    const innerHTMLNow = shadow !== null ? shadow.innerHTML : '';
    const textNow = shadow !== null ? (shadow.textContent ?? '') : '';
    const liveProps = host as (HTMLElement & { title?: unknown; note?: unknown }) | null;
    const styleLinkHrefsNow =
      shadow === null
        ? []
        : [...shadow.querySelectorAll('link[rel="stylesheet"][data-oe-static-styles]')].map(
            (link) => link.getAttribute('href') ?? '',
          );
    const styleLinkCountNow = styleLinkHrefsNow.length;
    // The build's intended delivery, declared by the fixture corpus: the
    // authored sidecar sheet(s) plus the app-wide shared component sheet.
    const styleLinkExpected =
      generatedSsrHostInput.styleDelivery.authored +
      generatedSsrHostInput.styleDelivery.sharedComponentSheets;
    const styleLinkHrefsDistinct = new Set(styleLinkHrefsNow).size === styleLinkCountNow;
    const styledNow =
      shadow === null
        ? null
        : (shadow.querySelector(`.${generatedSsrHostInput.styleClass}`) as HTMLElement | null);
    const styleColorNow = styledNow === null ? null : getComputedStyle(styledNow).color;
    return {
      tag: generatedSsrHostInput.tag,
      captureMissing: false,
      upgraded,
      ssrRootBeforeDefinition:
        capture.documentParsed === true &&
        capture.undefinedAtCapture === true &&
        capture.shadowMode === 'open',
      documentParsed: capture.documentParsed === true,
      readyState: capture.readyState,
      preDefinedBeforePatch: capture.preDefinedBeforePatch === true,
      hostMissingAtDefine: capture.hostMissingAtDefine === true,
      hostId: capture.hostId,
      defineNamesSeen: capture.defineNamesSeen,
      observedDefineNames: capture.defineNamesSeen,
      hostPresentAtEvaluation: true,
      undefinedAtCapture: capture.undefinedAtCapture === true,
      shadowRootMode: capture.shadowMode,
      shadowRootIdentityPreserved: sameShadow,
      shadowNodesIdentityPreserved:
        sameShadow &&
        firstChild !== null &&
        firstChild === capture.firstChild &&
        lastChild === capture.lastChild,
      claimMutations: capture.claimMutations,
      ssrMarkupPreserved: capture.innerHTML.length > 0 && innerHTMLNow === capture.innerHTML,
      ssrTextMatchesAttributes:
        capture.textContent.includes(generatedSsrHostInput.title) &&
        capture.textContent.includes(generatedSsrHostInput.note),
      clientPropsMatch:
        upgraded &&
        liveProps !== null &&
        liveProps.title === generatedSsrHostInput.title &&
        liveProps.note === generatedSsrHostInput.note,
      contentStableAfterUpgrade: capture.textContent === textNow,
      lightChildProjected: capture.lightChild !== null && capture.lightChild.assignedSlot !== null,
      styleLinkCount: styleLinkCountNow,
      styleLinkHrefs: styleLinkHrefsNow,
      styleLinkExpected,
      // The stylesheet is a declarative resource the browser fetches after
      // parsing; the applied value is read on the live DSD tree once the
      // page is quiet, not in the pre-definition microtask (a network fetch
      // is not guaranteed to have completed there in every engine).
      styleApplied: styleColorNow === generatedSsrHostInput.styleColor,
      // One link per delivered sheet, identical before and after the claim, no
      // duplicates: the claim must neither append nor delete a DSD link.
      styleSurvivedClaim:
        capture.styleLinkCount === styleLinkCountNow &&
        capture.styleLinkHrefs.length === styleLinkHrefsNow.length &&
        capture.styleLinkHrefs.every((href, index) => href === styleLinkHrefsNow[index]) &&
        styleLinkCountNow === styleLinkExpected &&
        styleLinkHrefsDistinct &&
        styleColorNow === generatedSsrHostInput.styleColor,
    };
  })();

  return {
    childHost: childHostWorks && dependencyWorks && dependencyTags.length === componentInput.length,
    freshRoot:
      !!freshRoot &&
      fresh.length === componentInput.length &&
      fresh.every((component) => {
        const element = freshRoot.querySelector(`#${component.id}`);
        return !!element && element.parentElement === freshRoot;
      }),
    components: results,
    fresh,
    generatedHost: {
      tag: generatedHostInput.tag,
      id: generatedHostInput.id,
      hostIdMatches,
      hostDefined: customElements.get(generatedHostInput.tag) !== undefined,
      hostUpgraded:
        generatedHostElement !== null && generatedHostElement.constructor !== HTMLElement,
      shadowRoot: generatedRoot !== null,
      captionSlotAssigned,
      defaultSlotAssigned,
      defaultSlotAssignedIds,
      controlPartPresent,
      controlPartToken,
      authoredNoDomHandlerAttribute,
      authoredHandlerHits,
      authoredClickCrossedShadowBoundary,
      foreignTagsRegisteredBeforeFixtureClient:
        state?.foreignTagsRegisteredBeforeFixtureClient === true,
      components: generatedComponents,
    },
    generatedSsrHost: generatedSsrHostClaim,
    upgradeOrder: upgradeOrder.map((entry) => `${entry.phase}:${entry.tag}#${entry.id}`),
  };
}
