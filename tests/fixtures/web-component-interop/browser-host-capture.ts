/**
 * The atomic pre-definition DSD capture script (ADR-0189 split of qualify.ts).
 *
 * Installed with `page.addInitScript`, it patches `customElements.define` for
 * the target tag so the parser-adopted DSD shadow root is snapshotted
 * SYNCHRONOUSLY before the generated class exists and before upgrade reactions
 * run. This function body executes in the browser, so it may reference browser
 * globals and its argument only — never an import or module-scope binding.
 */
export interface GeneratedHostCaptureInput {
  tag: string;
  lightChildSlot: string;
  styleClass: string;
}

export function installGeneratedHostCapture({
  tag,
  lightChildSlot,
  styleClass,
}: GeneratedHostCaptureInput): void {
  type Capture = {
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
  const globals = globalThis as typeof globalThis & {
    __oeSsrHostCapture?: Capture;
    __oeSsrHostShadowObserver?: MutationObserver;
  };
  const capture: Capture = {
    seen: false,
    documentParsed: false,
    readyState: '',
    // The patch is installed at document-start; a target class already
    // registered here means the atomic capture point is unreachable.
    preDefinedBeforePatch: customElements.get(tag) !== undefined,
    hostMissingAtDefine: false,
    hostId: null,
    defineNamesSeen: [],
    undefinedAtCapture: false,
    shadowMode: null,
    innerHTML: '',
    textContent: '',
    firstChild: null,
    lastChild: null,
    lightChild: null,
    host: null,
    shadow: null,
    claimMutations: 0,
    styleLinkCount: 0,
    styleLinkHrefs: [],
    styleColor: null,
  };
  globals.__oeSsrHostCapture = capture;
  const findHost = (root: Document | ShadowRoot): HTMLElement | null => {
    const direct = root.querySelector(tag) as HTMLElement | null;
    if (direct !== null) return direct;
    for (const element of root.querySelectorAll('*')) {
      const shadow = (element as HTMLElement).shadowRoot;
      if (shadow === null) continue;
      const found = findHost(shadow);
      if (found !== null) return found;
    }
    return null;
  };
  const originalDefine = customElements.define.bind(customElements);
  customElements.define = function (
    name: string,
    constructor: CustomElementConstructor,
    options?: ElementDefinitionOptions,
  ): void {
    if (capture.defineNamesSeen.length < 20 && !capture.defineNamesSeen.includes(name)) {
      capture.defineNamesSeen.push(name);
    }
    if (name === tag && !capture.seen) {
      capture.seen = true;
      // Deferred module scripts run after parsing; a 'loading' document
      // here means the host's shadow content could still be incomplete.
      capture.readyState = document.readyState;
      capture.documentParsed = document.readyState !== 'loading';
      capture.undefinedAtCapture = customElements.get(tag) === undefined;
      const host = findHost(document);
      capture.hostMissingAtDefine = host === null;
      if (host !== null) {
        capture.hostId = host.id;
        const shadow = host.shadowRoot;
        capture.shadowMode = shadow?.mode ?? null;
        capture.host = host;
        capture.shadow = shadow;
        capture.innerHTML = shadow?.innerHTML ?? '';
        capture.textContent = shadow?.textContent ?? '';
        capture.firstChild = shadow?.firstChild ?? null;
        capture.lastChild = shadow?.lastChild ?? null;
        capture.lightChild = host.querySelector(`[slot="${lightChildSlot}"]`) as HTMLElement | null;
        capture.styleLinkHrefs =
          shadow === null || shadow === undefined
            ? []
            : [...shadow.querySelectorAll('link[rel="stylesheet"][data-oe-static-styles]')].map(
                (link) => link.getAttribute('href') ?? '',
              );
        capture.styleLinkCount = capture.styleLinkHrefs.length;
        const styledElement = shadow?.querySelector(`.${styleClass}`) as HTMLElement | null;
        capture.styleColor = styledElement === null ? null : getComputedStyle(styledElement).color;
        if (shadow !== null) {
          const observer = new MutationObserver((records) => {
            capture.claimMutations += records.length;
          });
          observer.observe(shadow, {
            attributes: true,
            characterData: true,
            childList: true,
            subtree: true,
          });
          globals.__oeSsrHostShadowObserver = observer;
        }
      }
    }
    originalDefine(name, constructor, options);
  };
}
