/**
 * Lazy search runtime — zero third-party state machine dependencies.
 * Native WAI-ARIA combobox keyboard/focus wiring + lazy Pagefind search.
 */
import { stripLocalePrefix } from '#site-ui/link.ts';
import {
  announce,
  IDS,
  input,
  overlayOpen,
  searchLocale,
  showMessage,
  type PagefindModule,
  type PagefindResultData,
  type SearchHit,
  type SearchHost,
} from './open-search-shared.ts';
import { searchChromeStrings } from './chrome-strings.ts';
import { buildSearchExcerpt, normalizeExcerptText } from './open-search-excerpt.ts';

/** zh display names for the known first path segments; unknown segments pass through. */
const ZH_SECTIONS: Record<string, string> = {
  guide: '指南',
  architecture: '架构',
  docs: '文档',
  reference: 'API 参考',
  roadmap: '路线图',
  changelog: '发布状态',
  blog: '博客',
};

function sectionFor(url: string, locale: string): string {
  const first = stripLocalePrefix(url).split('/').filter(Boolean)[0] ?? '';
  if (locale === 'zh') return ZH_SECTIONS[first] ?? (first === '' ? '首页' : first);
  return first ? first.charAt(0).toUpperCase() + first.slice(1) : 'Home';
}

export interface SearchRuntime {
  open(): void;
  close(): void;
  runSearch(): void;
  loadIndex(): void;
  syncHits(hits: SearchHit[]): void;
  teardown(): void;
}

interface SearchCopy {
  noResults: (query: string) => string;
  indexMissing: string;
  related: string;
}

const COPY: Record<string, SearchCopy> = {
  en: {
    noResults: (query: string) => `No results found for “${query}”`,
    related: 'Related matches. Try double quotes to narrow the search.',
    indexMissing: 'Search is unavailable right now. Browse the docs index, or try again shortly.',
  },
  zh: {
    noResults: (query: string) => `未找到“${query}”的相关结果`,
    related: '相关结果。可试用英文双引号缩小搜索范围。',
    indexMissing: '搜索暂时不可用。请浏览文档索引，或稍后再试。',
  },
};

function copy(): SearchCopy {
  return COPY[searchLocale()] ?? COPY.en;
}

function toHit(hit: PagefindResultData, query: string, locale: string): SearchHit {
  return {
    key: hit.url,
    href: hit.url,
    section: sectionFor(hit.url, locale),
    title: hit.meta?.title || hit.url,
    ...buildSearchExcerpt(hit.raw_content ?? '', query, locale, hit.excerpt ?? ''),
  };
}

export function connectSearchRuntime(host: SearchHost): SearchRuntime {
  let pagefind: PagefindModule | undefined;
  let loaded = false;
  let searchSequence = 0;
  let loadAttempts = 0;
  let disposed = false;
  let activeKey: string | null = null;
  let isOpen = false;

  const contentEl = () => host.querySelector<HTMLElement>(`#${IDS.content}`);
  const resultAnchors = () => [...host.querySelectorAll<HTMLAnchorElement>('a.result')];

  const clearActiveDescendant = (): void => {
    activeKey = null;
    const field = input(host);
    field?.removeAttribute('aria-activedescendant');
    for (const anchor of resultAnchors()) {
      anchor.removeAttribute('data-highlighted');
      anchor.setAttribute('aria-selected', 'false');
    }
  };

  const syncResultsOverflow = (): void => {
    if (disposed) return;
    const list = contentEl();
    if (!list) return;
    const more = list.scrollHeight - list.scrollTop - list.clientHeight > 2;
    if (more) list.setAttribute('data-scrollable', '');
    else list.removeAttribute('data-scrollable');
  };

  const applyHighlight = (anchors: HTMLAnchorElement[], scrollIntoView: boolean): void => {
    const field = input(host);
    let activeAnchor: HTMLAnchorElement | null = null;
    for (let i = 0; i < anchors.length; i++) {
      const anchor = anchors[i]!;
      const optionId = `open-search:option:${i}`;
      if (anchor.id !== optionId) anchor.id = optionId;
      anchor.setAttribute('role', 'option');
      const key = anchor.getAttribute('href') ?? optionId;
      const isHighlighted = activeKey !== null && key === activeKey;
      if (isHighlighted) {
        anchor.setAttribute('data-highlighted', '');
        anchor.setAttribute('aria-selected', 'true');
        activeAnchor = anchor;
      } else {
        anchor.removeAttribute('data-highlighted');
        anchor.setAttribute('aria-selected', 'false');
      }
    }
    if (activeAnchor) {
      field?.setAttribute('aria-activedescendant', activeAnchor.id);
      if (scrollIntoView) activeAnchor.scrollIntoView({ block: 'nearest' });
    } else {
      activeKey = null;
      field?.removeAttribute('aria-activedescendant');
    }
  };

  const syncDom = (resetScroll = false): void => {
    if (disposed) return;
    const field = input(host);
    const list = contentEl();
    const anchors = resultAnchors();
    const hasOptions = isOpen && anchors.length > 0;

    if (field) {
      field.setAttribute('role', 'combobox');
      field.setAttribute('aria-autocomplete', 'list');
      field.setAttribute('aria-controls', IDS.content);
      field.setAttribute('aria-expanded', hasOptions ? 'true' : 'false');
    }

    if (list) {
      if (isOpen) list.setAttribute('data-state', 'open');
      else list.removeAttribute('data-state');
      if (resetScroll && activeKey === null && list.scrollTop !== 0) list.scrollTop = 0;
      if (hasOptions) {
        list.setAttribute('role', 'listbox');
        list.setAttribute('aria-labelledby', IDS.label);
      } else {
        list.removeAttribute('role');
        list.removeAttribute('aria-labelledby');
      }
    }

    applyHighlight(anchors, false);
    globalThis.requestAnimationFrame(syncResultsOverflow);
  };

  const onInputKeydown = (event: KeyboardEvent): void => {
    if (disposed || !isOpen) return;
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Enter') return;
    const anchors = resultAnchors();
    if (anchors.length === 0) return;

    if (event.key === 'Enter') {
      if (activeKey === null) return;
      const target = anchors.find((anchor) => anchor.getAttribute('href') === activeKey);
      if (!target) return;
      event.preventDefault();
      target.click();
      return;
    }

    event.preventDefault();
    const currentIndex =
      activeKey === null
        ? -1
        : anchors.findIndex((anchor) => anchor.getAttribute('href') === activeKey);
    const nextIndex =
      event.key === 'ArrowDown'
        ? currentIndex < 0
          ? 0
          : (currentIndex + 1) % anchors.length
        : currentIndex <= 0
          ? anchors.length - 1
          : currentIndex - 1;
    activeKey = anchors[nextIndex]?.getAttribute('href') ?? null;
    applyHighlight(anchors, true);
  };

  const onResultsPointerMove = (event: PointerEvent): void => {
    if (disposed || !isOpen) return;
    const anchor = (event.target as Element | null)?.closest<HTMLAnchorElement>('a.result');
    if (!anchor) return;
    const key = anchor.getAttribute('href');
    if (!key || key === activeKey) return;
    activeKey = key;
    applyHighlight(resultAnchors(), false);
  };

  let scrollRaf = 0;
  const onResultsScroll = (event: Event): void => {
    const target = event.target;
    if (target instanceof HTMLElement && target.id === IDS.content && scrollRaf === 0) {
      scrollRaf = globalThis.requestAnimationFrame(() => {
        scrollRaf = 0;
        syncResultsOverflow();
      });
    }
  };

  const fieldEl = input(host);
  fieldEl?.addEventListener('keydown', onInputKeydown);
  host.addEventListener('pointermove', onResultsPointerMove);
  host.addEventListener('scroll', onResultsScroll, { capture: true, passive: true });

  function showEmpty(message: string): void {
    showMessage(host, message);
    announce(host, message);
    runtime.syncHits([]);
  }

  async function loadIndex(): Promise<void> {
    if (disposed || loaded) return;
    loaded = true;
    try {
      const attempt = ++loadAttempts;
      const pagefindUrl =
        attempt === 1 ? '/pagefind/pagefind.js' : `/pagefind/pagefind.js?retry=${attempt}`;
      const module = (await import(/* @vite-ignore */ pagefindUrl)) as PagefindModule;
      await module.init?.();
      await module.options?.({ ranking: { metaWeights: { title: 25 } } });
      if (disposed) return;
      pagefind = module;
      if (!overlayOpen(host)) return;
      runSearch();
    } catch {
      if (disposed) return;
      loaded = false;
      if (!overlayOpen(host)) return;
      console.warn('[open-search] search index missing — run pnpm --dir www run pagefind');
      showEmpty(copy().indexMissing);
    }
  }

  function runSearch(): void {
    if (disposed) return;
    const query = input(host)?.value.trim() ?? '';
    if (query.length < 2) {
      searchSequence++;
      showEmpty(searchChromeStrings(searchLocale()).emptyMessage);
      return;
    }
    if (!host.hasHits) host.searching = true;
    announce(host, searchChromeStrings(searchLocale()).loadingMessage);
    if (!pagefind) return;

    const sequence = ++searchSequence;
    void pagefind
      .search(query)
      .then(async (response) => ({
        total: response.results.length,
        hits: await Promise.all(response.results.slice(0, 10).map((result) => result.data())),
      }))
      .then(({ hits, total }) => {
        if (disposed || sequence !== searchSequence) return;
        host.searching = false;
        if (hits.length === 0) {
          showEmpty(copy().noResults(query));
          return;
        }
        const locale = searchLocale();
        const visible = hits.map((hit) => toHit(hit, query, locale));
        const count = searchChromeStrings(locale).resultCount(visible.length, total);
        const phrase = normalizeExcerptText(query, locale).toLowerCase();
        const titleMatch = (hit: SearchHit) => hit.title.toLowerCase().includes(phrase);
        visible.sort((a, b) => Number(titleMatch(b)) - Number(titleMatch(a)));
        const related =
          !/["“”]/u.test(query) &&
          !visible.some((hit) => titleMatch(hit) || hit.text.toLowerCase().includes(phrase));
        host.hits = visible;
        host.hasHits = true;
        host.resultCount = related ? `${count} · ${copy().related}` : count;
        announce(host, host.resultCount);
        runtime.syncHits(host.hits);
      })
      .catch(() => {
        if (disposed || sequence !== searchSequence) return;
        host.searching = false;
      });
  }

  const runtime: SearchRuntime = {
    open() {
      isOpen = true;
      syncDom();
      if ((input(host)?.value.trim().length ?? 0) >= 2) runSearch();
    },
    close() {
      searchSequence++;
      isOpen = false;
      clearActiveDescendant();
      const field = input(host);
      field?.setAttribute('aria-expanded', 'false');
      const list = contentEl();
      list?.removeAttribute('data-state');
      list?.removeAttribute('role');
      list?.removeAttribute('aria-labelledby');
      list?.removeAttribute('data-scrollable');
    },
    runSearch,
    loadIndex,
    syncHits(hits) {
      if (activeKey && !hits.some((hit) => hit.key === activeKey)) {
        clearActiveDescendant();
      }
      const sequence = searchSequence;
      queueMicrotask(() => {
        if (!disposed) syncDom();
      });
      globalThis.requestAnimationFrame(() => {
        if (!disposed) syncDom(hits.length > 0 && sequence === searchSequence);
      });
    },
    teardown() {
      disposed = true;
      isOpen = false;
      clearActiveDescendant();
      fieldEl?.removeEventListener('keydown', onInputKeydown);
      host.removeEventListener('pointermove', onResultsPointerMove);
      host.removeEventListener('scroll', onResultsScroll, true);
      if (fieldEl) {
        for (const attr of [
          'role',
          'aria-autocomplete',
          'aria-controls',
          'aria-expanded',
          'aria-activedescendant',
        ]) {
          fieldEl.removeAttribute(attr);
        }
      }
      const list = contentEl();
      if (list) {
        for (const attr of ['role', 'aria-labelledby', 'data-state', 'data-scrollable']) {
          list.removeAttribute(attr);
        }
      }
    },
  };
  return runtime;
}
