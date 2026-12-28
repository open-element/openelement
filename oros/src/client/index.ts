// Each control enhances already readable markup independently.
import { cleanPath } from '../paths.ts';
import { createRouter } from '@openelement/router/client';
import { syncSearchTriggerLabels } from './search-trigger.ts';

class OrosCodeCopy extends HTMLElement {
  private timer: number | undefined;
  private controller: AbortController | null = null;

  connectedCallback() {
    if (!navigator.clipboard?.writeText) return;
    const layout = this.closest<HTMLElement>('.oros-layout');
    if (!layout?.dataset.labels) return;
    const labels: { copy?: string; copied: string; copyFailed: string } = JSON.parse(
      layout.dataset.labels,
    );
    const label = this.getAttribute('label') ?? labels.copy ?? 'Copy';
    let button = this.querySelector<HTMLButtonElement>('button.oros-copy');
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.className = 'oros-copy';
      button.setAttribute('aria-label', label);
      button.title = label;
      const status = document.createElement('span');
      status.setAttribute('role', 'status');
      button.append(status);
      this.append(button);
    }
    const feedback = button.querySelector<HTMLElement>('[role=status]');
    if (!feedback) return;

    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    button.addEventListener(
      'click',
      async () => {
        const host = this.closest('figure') ?? this.parentElement;
        const code =
          host?.querySelector('pre > code') ?? this.nextElementSibling?.querySelector('code');
        if (!code) return;
        try {
          await navigator.clipboard.writeText(code.textContent ?? '');
          feedback.textContent = labels.copied;
        } catch {
          window.getSelection()?.selectAllChildren(code);
          feedback.textContent = labels.copyFailed;
        }
        clearTimeout(this.timer);
        this.timer = window.setTimeout(() => (feedback.textContent = ''), 2500);
      },
      { signal: controller.signal },
    );
  }

  disconnectedCallback() {
    this.controller?.abort();
    this.controller = null;
    clearTimeout(this.timer);
  }
}

if (!customElements.get('oros-code-copy')) {
  customElements.define('oros-code-copy', OrosCodeCopy);
}

function enhanceCopy(layout: HTMLElement) {
  if (!navigator.clipboard?.writeText || !layout.dataset.labels) return;
  for (const code of layout.querySelectorAll('main pre > code')) {
    const pre = code.parentElement;
    if (!pre) continue;
    const caption = pre.previousElementSibling;
    const container = caption?.matches('figcaption') ? caption : pre.parentElement;
    if (container?.querySelector('oros-code-copy')) continue;
    const control = document.createElement('oros-code-copy');
    if (caption?.matches('figcaption')) caption.append(control);
    else pre.before(control);
  }
}

function enhanceOutline(signal: AbortSignal) {
  const outline = document.querySelector<HTMLDetailsElement>('.oros-outline');
  const summary = outline?.querySelector('summary');
  if (!outline || !summary) return;
  const wide = matchMedia('(min-width: 70.001rem)');
  const links = Array.from(outline.querySelectorAll('a'));
  const headings = links.map((link) =>
    document.getElementById(decodeURIComponent(link.hash.slice(1))),
  );
  const translations = document.querySelectorAll<HTMLAnchorElement>('header a[data-sections]');

  const title = summary.textContent;
  outline.onclick = (event) => {
    if (!wide.matches && event.target instanceof Element && event.target.closest('a'))
      outline.open = false;
  };
  let active: HTMLAnchorElement | undefined;
  const markSection = () => {
    const end =
      window.scrollY > 0 &&
      window.scrollY + innerHeight >= document.documentElement.scrollHeight - 1;
    const index = end
      ? links.length - 1
      : headings.findLastIndex(
          (heading) => heading && heading.getBoundingClientRect().top <= (wide.matches ? 100 : 144),
        );
    const current = links[index];
    const label = wide.matches || !current ? title : title + ' · ' + current.textContent;
    if (summary.textContent !== label) summary.textContent = label;
    if (current === active) return;
    for (const link of translations) {
      link.hash = link.dataset.sections?.split(' ')[index] ?? '';
    }
    active?.removeAttribute('aria-current');
    current?.setAttribute('aria-current', 'location');
    active = current;
  };
  outline.classList.add('enhanced');
  const adapt = () => {
    outline.open = wide.matches;
    markSection();
  };
  adapt();
  wide.addEventListener('change', adapt, { signal });
  window.addEventListener('scroll', markSection, { passive: true, signal });
  window.addEventListener('load', markSection, { signal });
}

async function loadArticle(link: HTMLAnchorElement, signal: AbortSignal) {
  const response = await fetch(link.href, { signal, mode: 'same-origin' });
  if (!response.ok || !response.headers.get('content-type')?.startsWith('text/html'))
    throw Error('Expected HTML');
  const page = new DOMParser().parseFromString(await response.text(), 'text/html');

  const header = page.querySelector<HTMLElement>('body > header[data-header]');
  const main = page.querySelector<HTMLElement>('.oros-layout > main#oros-content');
  const current = page.querySelector<HTMLAnchorElement>('.oros-pages a[aria-current="page"]');
  if (
    page.documentElement.lang !== document.documentElement.lang ||
    current?.pathname !== link.pathname ||
    !header ||
    !main
  )
    throw Error('Unexpected page');
  return { link, page, header, main };
}

function replaceChildrenMatching(target: HTMLElement, source: HTMLElement, selector: string) {
  target.querySelectorAll(selector).forEach((element) => element.remove());
  target.append(...source.querySelectorAll(selector));
}

function enhanceSite(chapters: HTMLDetailsElement) {
  const layout = chapters.parentElement;
  const chapterSummary = chapters.querySelector('summary');
  if (!layout || !chapterSummary) return;
  chapters.classList.add('enhanced');
  const chapterLabel = chapterSummary.textContent;
  const desktop = matchMedia('(min-width: 50.001rem)');
  const adaptChapters = () => {
    chapters.open = desktop.matches;
    const page = chapters.querySelector('[aria-current]')?.textContent;
    chapterSummary.textContent =
      desktop.matches || !page ? chapterLabel : chapterLabel + ' · ' + page;
  };
  adaptChapters();
  desktop.addEventListener('change', adaptChapters);

  let article = new AbortController();
  enhanceCopy(layout);
  enhanceOutline(article.signal);

  // Only routes in this language's generated navigation belong to this shell.
  if (!window.navigation || !window.URLPattern) return;
  const routes = [];
  let pending: AbortController | undefined;
  let next: Awaited<ReturnType<typeof loadArticle>> | undefined;
  for (const link of chapters.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    const path = link.pathname;
    const guard = async () => {
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      try {
        const page = await loadArticle(link, controller.signal);
        if (controller.signal.aborted) return false;
        next = page;
        return true;
      } catch {
        if (!controller.signal.aborted) location.reload();
        return false;
      }
    };
    for (const address of new Set([path, cleanPath(path)])) {
      routes.push({
        path: address.replace(/[\\+*?{}():]/g, '\\$&'),
        tagName: 'oros-article',
        guard,
      });
    }
  }
  createRouter({
    mode: 'history',
    routes,
    onChange() {
      if (!next) return;
      const { link, page, header: replacement, main } = next;
      const header = document.querySelector<HTMLElement>('body > header[data-header]');
      if (!header || !main.parentElement) return location.reload();
      next = undefined;
      article.abort();
      document.title = page.title;

      replaceChildrenMatching(
        document.head,
        page.head,
        'link[rel=canonical],link[rel=alternate],meta[name=description],meta[property^="og:"],meta[name^="twitter:"]',
      );

      if (header.dataset.header === replacement.dataset.header)
        replaceChildrenMatching(
          header,
          replacement,
          ':scope > a[data-sections], :scope > .oros-languages',
        );
      else header.replaceWith(replacement);
      chapters.querySelector('[aria-current]')?.removeAttribute('aria-current');
      link.setAttribute('aria-current', 'page');
      adaptChapters();
      replaceChildrenMatching(layout, main.parentElement, ':scope > :not(.oros-pages)');
      article = new AbortController();
      enhanceCopy(layout);
      enhanceOutline(article.signal);
      if (navigation.transition?.navigationType === 'push' && !location.hash) scrollTo(0, 0);
      main.focus({ preventScroll: true });
    },
  });
}

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  const menu = document.querySelector<HTMLDetailsElement>('header .oros-languages[open]');
  if (menu) {
    menu.open = false;
    menu.querySelector('summary')?.focus();
  }
});

const chapters = document.querySelector<HTMLDetailsElement>('.oros-pages');
if (chapters) enhanceSite(chapters);

// Pagefind's trigger component owns the button and its visible shortcut text.
// Sync its accessible name once the element upgrades, and again whenever the
// component re-renders or a client navigation replaces header controls.
syncSearchTriggerLabels(document);
const syncSearchTriggers = () => syncSearchTriggerLabels(document);
if (!customElements.get('pagefind-modal-trigger')) {
  void customElements.whenDefined('pagefind-modal-trigger').then(() => {
    syncSearchTriggers();
    queueMicrotask(syncSearchTriggers);
  });
}
new MutationObserver(syncSearchTriggers).observe(document.body, {
  childList: true,
  subtree: true,
});

// Browsers that do not yet honor `overscroll-behavior` on a non-scrollable
// dialog/backdrop (Firefox < 150, Safari) would chain a wheel/touch gesture
// over Pagefind's backdrop into the document. Block only gestures that start
// outside the dialog box; interactions inside still scroll its results.
function isBackdropPoint(dialog: Element, point: { clientX: number; clientY: number }) {
  const rect = dialog.getBoundingClientRect();
  return (
    point.clientX < rect.left ||
    point.clientX > rect.right ||
    point.clientY < rect.top ||
    point.clientY > rect.bottom
  );
}

function blockBackdropScroll(event: Event): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const dialog = target.matches('dialog.pf-modal[open]')
    ? target
    : (target.closest('dialog.pf-modal[open]') ??
      target.closest('pagefind-modal')?.querySelector('dialog.pf-modal[open]'));
  if (!dialog) return;
  const point = (event as TouchEvent).touches?.[0] ?? (event as MouseEvent);
  if (typeof point.clientX !== 'number' || typeof point.clientY !== 'number') return;
  if (isBackdropPoint(dialog, point)) event.preventDefault();
}

document.addEventListener('wheel', blockBackdropScroll, { passive: false });
document.addEventListener('touchmove', blockBackdropScroll, { passive: false });
