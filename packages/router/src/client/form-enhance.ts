/** Header identifying enhanced form submissions to the server. */
export const FORM_ENHANCE_HEADER: string = 'X-OpenElement-Enhance';

let installed = false;
let announcer: HTMLElement | null = null;
let enhancedHistory = false;
const inFlight = new WeakSet<HTMLFormElement>();

function ensureAnnouncer(): HTMLElement | null {
  if (typeof document === 'undefined' || !document.body) return null;
  if (announcer?.isConnected) return announcer;
  announcer = document.getElementById('oe-route-announcer');
  if (!announcer) {
    announcer = document.createElement('div');
    announcer.id = 'oe-route-announcer';
    announcer.setAttribute('role', 'status');
    announcer.setAttribute('aria-live', 'polite');
    announcer.setAttribute('aria-atomic', 'true');
    announcer.style.cssText =
      'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;';
    document.body.appendChild(announcer);
  }
  return announcer;
}

function announce(message: string): void {
  const region = ensureAnnouncer();
  if (!region) return;
  region.textContent = '';
  setTimeout(() => {
    if (region.isConnected) region.textContent = message;
  }, 20);
}

function nativeSubmit(form: HTMLFormElement): void {
  HTMLFormElement.prototype.submit.call(form);
}

function formMethod(form: HTMLFormElement, submitter: HTMLElement | null): string {
  const override = submitter?.getAttribute('formmethod');
  const raw = override ?? form.getAttribute('method') ?? 'get';
  return raw.toLowerCase();
}

function formAction(form: HTMLFormElement, submitter: HTMLElement | null): URL | null {
  const override = submitter?.getAttribute('formaction');
  const raw = override ?? form.getAttribute('action') ?? location.href;
  try {
    const url = new URL(raw || location.href, location.href);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.origin !== location.origin) return null;
    return url;
  } catch {
    return null;
  }
}

function ignoredKey(element: Element): string | null {
  const marker = element.getAttribute('data-oe-morph-ignore');
  if (marker) return marker;
  return element.id || null;
}

function collectIgnored(root: Element): Map<string, Element> {
  const map = new Map<string, Element>();
  for (const element of root.querySelectorAll('[data-oe-morph-ignore]')) {
    const key = ignoredKey(element);
    if (key) map.set(key, element);
  }
  return map;
}

function syncHead(nextDoc: Document): void {
  if (nextDoc.title && nextDoc.title !== document.title) document.title = nextDoc.title;
  const selectors = [
    'meta[name="description"]',
    'link[rel="canonical"]',
    'meta[property^="og:"]',
    'meta[name^="twitter:"]',
  ];
  for (const selector of selectors) {
    for (const old of document.head.querySelectorAll(selector)) old.remove();
    for (const next of nextDoc.head.querySelectorAll(selector)) {
      document.head.appendChild(document.importNode(next, true));
    }
  }
  for (const link of nextDoc.head.querySelectorAll('link[rel="stylesheet"]')) {
    const href = link.getAttribute('href');
    if (!href) continue;
    const exists = [...document.head.querySelectorAll('link[rel="stylesheet"]')].some(
      (existing) => existing.getAttribute('href') === href,
    );
    if (!exists) document.head.appendChild(document.importNode(link, true));
  }
  const nextIslandScript = nextDoc.head.querySelector('script[data-oe-islands]');
  if (nextIslandScript) {
    const existing = document.head.querySelector('script[data-oe-islands]');
    const registry = nextIslandScript.getAttribute('data-oe-islands') ?? '{}';
    if (existing) existing.setAttribute('data-oe-islands', registry);
    else document.head.appendChild(document.importNode(nextIslandScript, true));
  }
}

function swapContainer(current: Element, next: Element): void {
  const ignored = collectIgnored(current);
  const preservedAnnouncer = current.querySelector('#oe-route-announcer');
  const imported = document.importNode(next, true);
  imported.querySelector('#oe-route-announcer')?.remove();
  if (ignored.size > 0) {
    const byKey = new Map<string, Element>();
    for (const element of imported.querySelectorAll('[data-oe-morph-ignore]')) {
      const key = ignoredKey(element);
      if (key) byKey.set(key, element);
    }
    for (const [key, oldElement] of ignored) {
      const target = byKey.get(key) ?? null;
      if (target?.parentNode) target.replaceWith(oldElement);
    }
  }
  current.replaceChildren(...Array.from(imported.childNodes));
  if (preservedAnnouncer && preservedAnnouncer.parentNode !== current) {
    current.appendChild(preservedAnnouncer);
  }
}

function focusTarget(target: HTMLElement | null): void {
  if (!target) return;
  if (!target.hasAttribute('tabindex') && target.tabIndex < 0)
    target.setAttribute('tabindex', '-1');
  target.focus({ preventScroll: true });
}

function applyPage(
  nextDoc: Document,
  mode: 'same-page' | 'navigate',
  finalUrl: URL,
  focusId: string | null,
): void {
  const currentMain = document.querySelector('main');
  const nextMain = nextDoc.querySelector('main');
  const useMain = currentMain !== null && nextMain !== null;
  const currentRoot = useMain ? currentMain : document.body;
  const nextRoot = useMain ? nextMain : nextDoc.body;
  if (nextRoot) swapContainer(currentRoot, nextRoot);
  if (mode === 'navigate') {
    syncHead(nextDoc);
    const nextUrl = `${finalUrl.pathname}${finalUrl.search}${finalUrl.hash}`;
    if (nextUrl !== `${location.pathname}${location.search}${location.hash}`) {
      history.pushState({ oeEnhanced: true }, '', nextUrl);
      enhancedHistory = true;
    }
    const heading = currentRoot.querySelector<HTMLElement>('h1');
    const main = document.querySelector<HTMLElement>('main');
    window.scrollTo(0, 0);
    focusTarget(main ?? heading);
    const message = document.title || heading?.textContent?.trim() || 'Page updated';
    announce(message);
    document.dispatchEvent(new Event('oe:islands-updated'));
    return;
  }
  syncHead(nextDoc);
  if (focusId) {
    const target = document.getElementById(focusId);
    if (target instanceof HTMLElement) focusTarget(target);
  }
  const alert = document.querySelector<HTMLElement>('[role="alert"], .error, [data-error]');
  announce(alert?.textContent?.trim() || 'Form updated');
  document.dispatchEvent(new Event('oe:islands-updated'));
}

async function submitEnhanced(
  form: HTMLFormElement,
  submitter: HTMLElement | null,
  actionUrl: URL,
  enctype: string,
): Promise<void> {
  if (inFlight.has(form)) return;
  inFlight.add(form);
  const previousBusy = form.getAttribute('aria-busy');
  form.setAttribute('aria-busy', 'true');
  const active = document.activeElement;
  const activeId = active instanceof HTMLElement && active.id ? active.id : null;
  const submitterId = submitter instanceof HTMLElement && submitter.id ? submitter.id : null;
  const focusId = activeId ?? submitterId;
  try {
    const data = new FormData(
      form,
      (submitter as HTMLButtonElement | HTMLInputElement | null) ?? undefined,
    );
    const headers = new Headers({
      'X-OpenElement-Enhance': '1',
      Accept: 'text/html',
    });
    let body: BodyInit;
    if (enctype === 'multipart/form-data') {
      body = data;
    } else {
      const params = new URLSearchParams();
      for (const [key, value] of data.entries()) {
        // The browser's native urlencoded serializer normalizes every newline
        // sequence to CRLF; do the same so enhanced and native bodies match.
        const text = typeof value === 'string' ? value : value.name;
        params.append(key, text.replace(/\r\n|\r|\n/g, '\r\n'));
      }
      headers.set('Content-Type', 'application/x-www-form-urlencoded;charset=UTF-8');
      body = params.toString();
    }
    let response: Response;
    try {
      response = await fetch(actionUrl.href, {
        method: 'POST',
        body,
        headers,
        credentials: 'same-origin',
        redirect: 'follow',
      });
    } catch {
      if (form.isConnected) nativeSubmit(form);
      return;
    }
    if (!form.isConnected) return;
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.toLowerCase().includes('text/html')) {
      nativeSubmit(form);
      return;
    }
    let html: string;
    try {
      html = await response.text();
    } catch {
      if (form.isConnected) nativeSubmit(form);
      return;
    }
    if (!form.isConnected) return;
    const nextDoc = new DOMParser().parseFromString(html, 'text/html');
    if (!nextDoc.body) {
      nativeSubmit(form);
      return;
    }
    let finalUrl: URL;
    try {
      finalUrl = new URL(response.url || actionUrl.href, location.href);
    } catch {
      nativeSubmit(form);
      return;
    }
    if (!form.isConnected) return;
    if (finalUrl.protocol !== 'http:' && finalUrl.protocol !== 'https:') {
      nativeSubmit(form);
      return;
    }
    if (finalUrl.origin !== location.origin) {
      location.assign(finalUrl.href);
      return;
    }
    const samePath = finalUrl.pathname === location.pathname && finalUrl.search === location.search;
    applyPage(
      nextDoc,
      samePath && !response.redirected ? 'same-page' : 'navigate',
      finalUrl,
      focusId,
    );
  } finally {
    inFlight.delete(form);
    if (previousBusy === null) form.removeAttribute('aria-busy');
    else form.setAttribute('aria-busy', previousBusy);
  }
}

function submitHandler(event: Event): void {
  if (!(event.target instanceof HTMLFormElement)) return;
  const form = event.target;
  if (!form.hasAttribute('data-oe-enhance') || event.defaultPrevented) return;
  const submitter =
    'submitter' in event && event.submitter instanceof HTMLElement ? event.submitter : null;
  const method = formMethod(form, submitter);
  if (method !== 'post') return;
  const explicitTarget = submitter?.getAttribute('formtarget') ?? form.getAttribute('target');
  const baseTarget =
    explicitTarget === null
      ? form.ownerDocument.querySelector('base[target]')?.getAttribute('target')
      : null;
  const target = explicitTarget ?? baseTarget ?? '';
  if (target && target.toLowerCase() !== '_self') return;
  const actionUrl = formAction(form, submitter);
  if (!actionUrl) return;
  const enctype = (
    submitter?.getAttribute('formenctype') ??
    form.getAttribute('enctype') ??
    'application/x-www-form-urlencoded'
  ).toLowerCase();
  if (enctype !== 'multipart/form-data' && enctype !== 'application/x-www-form-urlencoded') return;
  event.preventDefault();
  void submitEnhanced(form, submitter, actionUrl, enctype);
}

/** Install the delegated enhanced-form submit listener once per document. */
export function enhanceForms(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  document.addEventListener('submit', submitHandler);
  window.addEventListener('popstate', () => {
    if (!enhancedHistory) return;
    enhancedHistory = false;
    location.reload();
  });
}

if (typeof document !== 'undefined') enhanceForms();
