/** Framework-level fragment navigation across nested shadow roots (#1090). */

let installed = false;
let currentTarget: HTMLElement | null = null;

function decodeFragmentId(id: string): string | null {
  try {
    return decodeURIComponent(id.replace(/^#/, ''));
  } catch (error) {
    if (error instanceof URIError) return null;
    throw error;
  }
}

/**
 * Resolve `id` (a `#hash` or bare id) against `root` and, when the id is not
 * in that root's own tree, recurse into every nested shadow root. Returns the
 * first match or `null`; a malformed percent-encoded id is not an error.
 */
export function deepGetElementById(
  id: string,
  root: Document | ShadowRoot = document,
): HTMLElement | null {
  const decoded = decodeFragmentId(id);
  if (decoded === null) return null;
  return (root.getElementById(decoded) as HTMLElement | null) ?? findInShadowRoots(root, decoded);
}

/** The root itself was already checked. A decoded id can contain literal % or #. */
function findInShadowRoots(root: Document | ShadowRoot, id: string): HTMLElement | null {
  for (const { shadowRoot } of root.querySelectorAll('*')) {
    if (!shadowRoot) continue;
    const nested = shadowRoot.getElementById(id) ?? findInShadowRoots(shadowRoot, id);
    if (nested) return nested as HTMLElement;
  }
  return null;
}

function anchorFromEvent(event: MouseEvent): HTMLAnchorElement | null {
  for (const target of event.composedPath()) {
    if (typeof (target as { closest?: unknown })?.closest !== 'function') continue;
    const anchor = (target as Element).closest('a[href]');
    if (anchor) return anchor as HTMLAnchorElement;
  }
  return null;
}

function scrollToTarget(target: HTMLElement, behavior: ScrollBehavior): void {
  currentTarget?.removeAttribute('data-open-target');
  target.setAttribute('data-open-target', '');
  currentTarget = target;
  target.scrollIntoView({ behavior, block: 'start' });
  if (target.tabIndex < 0 && !target.hasAttribute('tabindex')) {
    target.setAttribute('tabindex', '-1');
    target.addEventListener(
      'blur',
      () => {
        target.removeAttribute('tabindex');
      },
      { once: true },
    );
  }
  target.focus({ preventScroll: true });
}

interface DeepFragmentOptions {
  /** Set false before installation to opt out for an application. */
  enabled?: boolean;
}

/**
 * Install (once per document) framework-level fragment navigation: a
 * same-document anchor click whose target lives inside a nested shadow root
 * scrolls to it and pushes the hash instead of being dropped by the browser.
 * `{ enabled: false }` opts an application out.
 */
export function ensureDeepFragmentNavigation(options: DeepFragmentOptions = {}): void {
  if (installed || options.enabled === false || typeof document === 'undefined') return;
  installed = true;

  const scrollCurrent = () => {
    const hash = location.hash;
    if (hash.length <= 1) return;
    const target = deepGetElementById(hash);
    if (target) scrollToTarget(target, 'auto');
  };
  document.addEventListener(
    'click',
    (event) => {
      const mouse = event as MouseEvent;
      if (
        event.defaultPrevented ||
        mouse.button !== 0 ||
        mouse.metaKey ||
        mouse.ctrlKey ||
        mouse.shiftKey ||
        mouse.altKey
      )
        return;
      const anchor = anchorFromEvent(mouse);
      if (!anchor || anchor.target || anchor.hasAttribute('download')) return;
      const url = new URL(anchor.href, location.href);
      const hash = url.hash;
      if (
        !hash ||
        url.origin !== location.origin ||
        url.pathname !== location.pathname ||
        url.search !== location.search
      )
        return;
      const target = deepGetElementById(hash);
      // Let the browser handle targets in the document's own light tree.
      if (!target || document.contains(target)) return;
      const reduced =
        typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
      scrollToTarget(target, reduced ? 'auto' : 'smooth');
      event.preventDefault();
      history.pushState(null, '', hash);
    },
    true,
  );

  addEventListener('hashchange', scrollCurrent);
  addEventListener('popstate', scrollCurrent);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scrollCurrent, { once: true });
  } else {
    queueMicrotask(scrollCurrent);
  }
}
