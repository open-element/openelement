// Each control enhances already readable markup independently.
import { cleanPath } from './clean-path.js';
import { createRouter } from '@openelement/router/router/client';

const chapters = document.querySelector('.oros-pages');
const chapterSummary = chapters.querySelector('summary');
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

function enhanceArticle(signal) {
  const labels = JSON.parse(chapters.parentElement.dataset.labels);
  if (navigator.clipboard?.writeText) {
    for (const code of document.querySelectorAll('main pre > code')) {
      const button = document
        .querySelector('template[data-copy]')
        .content.firstElementChild.cloneNode(true);
      const feedback = button.querySelector('[role=status]');
      let timer;
      button.onclick = async () => {
        try {
          await navigator.clipboard.writeText(code.textContent);
          feedback.textContent = labels.copied;
        } catch {
          window.getSelection()?.selectAllChildren(code);
          feedback.textContent = labels.copyFailed;
        }
        clearTimeout(timer);
        timer = setTimeout(() => (feedback.textContent = ''), 2500);
      };
      const pre = code.parentElement;
      const caption = pre.previousElementSibling;
      if (caption?.matches('figcaption')) caption.append(button);
      else pre.before(button);
    }
  }

  const outline = document.querySelector('.oros-outline');
  if (outline) {
    const wide = matchMedia('(min-width: 70.001rem)');
    const links = Array.from(outline.querySelectorAll('a'));
    const headings = links.map((link) =>
      document.getElementById(decodeURIComponent(link.hash.slice(1))),
    );
    const translations = document.querySelectorAll('header a[data-sections]');
    const summary = outline.querySelector('summary');
    const title = summary.textContent;
    outline.onclick = (event) => {
      if (!wide.matches && event.target.closest('a')) outline.open = false;
    };
    let active;
    const markSection = () => {
      const end =
        window.scrollY > 0 &&
        window.scrollY + innerHeight >= document.documentElement.scrollHeight - 1;
      const current = end
        ? links.at(-1)
        : links[
            headings.findLastIndex(
              (heading) => heading?.getBoundingClientRect().top <= (wide.matches ? 100 : 144),
            )
          ];
      const label = wide.matches || !current ? title : title + ' · ' + current.textContent;
      if (summary.textContent !== label) summary.textContent = label;
      if (current === active) return;
      for (const link of translations) {
        link.hash = link.dataset.sections.split(' ')[links.indexOf(current)] ?? '';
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
}

let article = new AbortController();
enhanceArticle(article.signal);

// Only routes in this language's generated navigation belong to this shell.
if (window.navigation && window.URLPattern) {
  const routes = [];
  let pending;
  let next;
  for (const link of chapters.querySelectorAll('a[href]')) {
    const path = link.pathname;
    const guard = async () => {
      pending?.abort();
      const controller = (pending = new AbortController());
      try {
        const response = await fetch(link.href, { signal: controller.signal, mode: 'same-origin' });
        if (!response.ok || !response.headers.get('content-type')?.startsWith('text/html'))
          throw Error('Expected HTML');
        const page = new DOMParser().parseFromString(await response.text(), 'text/html');
        if (controller.signal.aborted) return false;
        const current = page.querySelector('.oros-pages a[aria-current="page"]');
        if (
          page.documentElement.lang !== document.documentElement.lang ||
          current?.pathname !== path ||
          !page.querySelector('body > header[data-header]') ||
          !page.querySelector('.oros-layout > main#oros-content')
        )
          throw Error('Unexpected page');
        next = { link, page };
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
      const { link, page } = next;
      next = undefined;
      article.abort();
      document.title = page.title;
      const update = (target, source, selector) => {
        target.querySelectorAll(selector).forEach((element) => element.remove());
        target.append(...source.querySelectorAll(selector));
      };
      update(
        document.head,
        page.head,
        'link[rel=canonical],link[rel=alternate],meta[name=description]',
      );
      const header = document.querySelector('header');
      const replacement = page.querySelector('header');
      if (header.dataset.header === replacement.dataset.header)
        update(header, replacement, 'a[data-sections]');
      else header.replaceWith(replacement);
      chapters.querySelector('[aria-current]')?.removeAttribute('aria-current');
      link.setAttribute('aria-current', 'page');
      adaptChapters();
      update(
        chapters.parentElement,
        page.querySelector('.oros-layout'),
        ':scope > :not(.oros-pages)',
      );
      article = new AbortController();
      enhanceArticle(article.signal);
      if (navigation.transition?.navigationType === 'push' && !location.hash) scrollTo(0, 0);
      document.querySelector('main').focus({ preventScroll: true });
    },
  });
}
