/** Pure matching helpers and reference scroll-pane keyboard navigation (no manual DOM creation). */
import { contentLocale, type SiteLocale } from './i18n.ts';

/** The GET query parameter the no-JS form submits and the lookup island reads. */
export const REGISTRY_QUERY_PARAM = 'q';

/** Read the lookup query from a location search string (e.g. `?q=OEC9000`). */
export function registryQueryFromSearch(search: string): string {
  return new URLSearchParams(search).get(REGISTRY_QUERY_PARAM)?.trim() ?? '';
}

export interface RegistryEntry {
  key: string;
  label: string;
  context: string;
  href: string;
  pkg: string;
}

export interface RegistryMatchOutcome {
  matches: RegistryEntry[];
  status: string;
}

export const REGISTRY_PAGE_SIZE = 8;

const ERROR_CODE_SCAN_RE =
  /\[\s*([a-z0-9_$]+)\s*\]|(?<![a-z0-9_$])(oec\d{4}|(?:oe|open_element)_[a-z0-9_]+|(SSR_RENDER_ERROR|BOUNDARY_CAUGHT))(?![a-z0-9_$])/gi;

/** Scan the current page's already-rendered DOM rows (read-only) when no explicit index was passed. */
export function collectPageRegistryEntries(page: HTMLElement): {
  exact: boolean;
  entries: RegistryEntry[];
} {
  const exact = page.dataset.registry === 'errors';
  const rowSelector = exact ? ':is(#error-codes, #runtime-codes) > article[id]' : '.ref-row';
  const entries = [...page.querySelectorAll<HTMLElement>(rowSelector)].map((element) => ({
    key: element.id,
    label: exact ? element.id : (element.querySelector('.ref-name')?.textContent ?? ''),
    context: element.querySelector('.ref-container')?.textContent?.trim() ?? '',
    href: `#${encodeURIComponent(element.id)}`,
    pkg: element.closest<HTMLElement>('[data-ref-package]')?.dataset.refPackage ?? '',
  }));
  return { exact, entries };
}

/** Pure ranked search for both error-code logs (exact) and API symbol registries. */
export function matchRegistryEntries(
  entries: readonly RegistryEntry[],
  inputText: string,
  packageName: string,
  exact: boolean,
): RegistryEntry[] {
  const trimmed = inputText.trim();
  const query = trimmed.toLowerCase();
  if (!query && !packageName) return [];

  if (query && exact) {
    const byCode = new Map(entries.map((entry) => [entry.label.toLowerCase(), entry]));
    const tokens = new Set([query]);
    for (const match of trimmed.matchAll(ERROR_CODE_SCAN_RE)) {
      const token = match[1] ?? match[2];
      const legacy = match[3];
      if (token && (!legacy || legacy === legacy.toUpperCase())) tokens.add(token.toLowerCase());
    }
    const found: RegistryEntry[] = [];
    for (const token of tokens) {
      const hit = byCode.get(token);
      if (hit) found.push(hit);
    }
    return found;
  }

  const terms = query ? query.split(/\s+/) : [];
  return entries
    .filter((entry) => !packageName || entry.pkg === packageName)
    .map((entry) => {
      if (!query) return { entry, rank: 1 };
      const name = entry.label.toLowerCase();
      const context = entry.context.toLowerCase();
      let rank = 0;
      if (name === query) rank = 3;
      else if (name.startsWith(query)) rank = 2;
      else if (terms.every((term) => name.includes(term) || context.includes(term))) rank = 1;
      return { entry, rank };
    })
    .filter(({ rank }) => rank > 0)
    .sort((a, b) => b.rank - a.rank)
    .map(({ entry }) => entry);
}

/** Pure status announcement string for the lookup live region. */
export function formatRegistryStatus(
  total: number,
  offset: number,
  shownCount: number,
  hasQuery: boolean,
  exact: boolean,
  locale: SiteLocale,
): string {
  if (!hasQuery) return '';
  if (total === 0) {
    return exact
      ? locale === 'zh'
        ? '未找到该错误码。请粘贴包含完整错误码的原始消息，或查看下方的诊断指南。'
        : 'No code found. Paste the original message with its full code, or use the diagnostics guide below.'
      : locale === 'zh'
        ? '未找到导出项。请尝试更短的名称，或选择“所有包”扩大范围。'
        : 'No exports match. Try a shorter name or choose All packages.';
  }
  if (total > REGISTRY_PAGE_SIZE) {
    return locale === 'zh'
      ? `共 ${total} 项，当前显示第 ${offset + 1}–${offset + shownCount} 项。`
      : `Showing ${offset + 1}–${offset + shownCount} of ${total} matches.`;
  }
  if (exact && total > 1) {
    return locale === 'zh'
      ? `找到 ${total} 个错误码，请选择要查看的错误码。`
      : `Found ${total} codes. Choose one to open its record.`;
  }
  return locale === 'zh' ? `${total} 项匹配。` : `${total} ${total === 1 ? 'match' : 'matches'}.`;
}

/** Focus and scroll to an in-page hash target; returns true when handled locally. */
export function focusLocalHashTarget(doc: Document, href: string): boolean {
  if (!href.startsWith('#')) return false;
  const target = doc.getElementById(decodeURIComponent(href.slice(1)));
  if (!target) return false;
  if (doc.defaultView?.location.hash !== href) {
    doc.defaultView?.history.pushState(null, '', href);
  }
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'start', inline: 'nearest' });
  return true;
}

/** Locate a visible export without walking the full list on every scroll. */
function rowAt(rows: HTMLCollection, y: number): number {
  let start = 0;
  let end = rows.length - 1;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (rows[middle]!.getBoundingClientRect().bottom <= y) start = middle + 1;
    else end = middle;
  }
  return start;
}

/**
 * Progressive keyboard and scroll-position enhancement for server-rendered
 * `.ref-group-scroll` panes (Oros API reference output). Read/focus only —
 * creates zero DOM nodes.
 */
export function connectReferencePanes(page: HTMLElement, signal: AbortSignal): void {
  if (page.dataset.registry === 'errors') return;
  const document = page.ownerDocument;
  const locale = contentLocale(document.documentElement.lang);
  const panes = page.querySelectorAll<HTMLElement>('.ref-group-scroll');
  if (panes.length === 0) return;

  const paneSizes = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const pane = (target as HTMLElement).closest<HTMLElement>('.ref-group-scroll');
      if (pane) syncContinuation(pane);
    }
  });
  const syncContinuation = (pane: HTMLElement) => {
    const controls = pane.nextElementSibling;
    const browse = pane.previousElementSibling;
    const button = controls?.querySelector<HTMLButtonElement>('[data-ref-continue]');
    const position = controls?.querySelector('[data-ref-position]');
    const exports = pane.firstElementChild?.children;
    if (
      !(controls instanceof HTMLElement) ||
      !(browse instanceof HTMLButtonElement) ||
      !button ||
      !position ||
      !exports?.length
    ) {
      return;
    }
    const range = pane.scrollHeight - pane.clientHeight;
    controls.hidden = browse.getAttribute('aria-pressed') === 'true';
    browse.hidden = range <= 1 && !controls.hidden;
    if (controls.hidden) return;
    button.hidden = range <= 1;
    button.textContent =
      pane.scrollTop >= range - 1 ? (button.dataset.refTop ?? '') : (button.dataset.refMore ?? '');
    const bounds = pane.getBoundingClientRect();
    const start = rowAt(exports, bounds.top) + 1;
    const end = rowAt(exports, bounds.bottom - 1) + 1;
    const visible = start === end ? start : `${start}–${end}`;
    position.textContent =
      locale === 'zh'
        ? `第 ${visible} 项，共 ${exports.length} 项`
        : `${visible} of ${exports.length} exports`;
  };

  for (const pane of panes) {
    const browse = pane.previousElementSibling;
    const button = pane.nextElementSibling?.querySelector<HTMLButtonElement>('[data-ref-continue]');
    if (!(browse instanceof HTMLButtonElement) || !button) continue;
    paneSizes.observe(pane);
    if (pane.firstElementChild) paneSizes.observe(pane.firstElementChild);
    pane.addEventListener('scroll', () => syncContinuation(pane), { passive: true, signal });
    syncContinuation(pane);
    let compactScroll = 0;
    browse.addEventListener(
      'click',
      () => {
        const expanded = browse.getAttribute('aria-pressed') === 'true';
        if (!expanded) compactScroll = pane.scrollTop;
        browse.setAttribute('aria-pressed', String(!expanded));
        if (expanded) {
          pane.scrollTop = compactScroll;
          browse.scrollIntoView({ block: 'nearest' });
        }
        syncContinuation(pane);
      },
      { signal },
    );
    button.addEventListener(
      'click',
      () => {
        const range = pane.scrollHeight - pane.clientHeight;
        const next = pane.scrollTop >= range - 1 ? 0 : pane.scrollTop + pane.clientHeight * 0.8;
        pane.scrollTo({ top: next });
        syncContinuation(pane);
      },
      { signal },
    );
  }
  signal.addEventListener('abort', () => paneSizes.disconnect(), { once: true });

  const noteToggles = page.querySelectorAll<HTMLElement>('.ref-detail-toggle');
  for (const toggle of noteToggles) toggle.tabIndex = -1;
  signal.addEventListener(
    'abort',
    () => {
      for (const toggle of noteToggles) toggle.removeAttribute('tabindex');
    },
    { once: true },
  );

  let noteToggle: HTMLElement | null = null;
  let signature: HTMLElement | null = null;
  let lastRow: HTMLElement | null = null;
  const enableRowControls = (row: HTMLElement | null) => {
    const next = row?.querySelector<HTMLElement>('.ref-sig') ?? null;
    const toggle = row?.querySelector<HTMLElement>('.ref-detail-toggle') ?? null;
    if (next === signature && toggle === noteToggle) return;
    if (noteToggle) noteToggle.tabIndex = -1;
    noteToggle = toggle;
    if (noteToggle) noteToggle.removeAttribute('tabindex');
    if (signature) {
      signature.tabIndex = -1;
      signature.removeAttribute('data-sig-active');
      signature.removeAttribute('role');
      signature.removeAttribute('aria-label');
    }
    signature = next;
    if (!next) return;
    next.setAttribute('data-sig-active', '');
    if (next.scrollWidth <= next.clientWidth) return;
    next.tabIndex = 0;
    next.setAttribute('role', 'region');
    const name = row?.querySelector('.ref-name')?.textContent ?? '';
    next.setAttribute('aria-label', `${name} ${locale === 'zh' ? '签名' : 'signature'}`);
  };

  page.addEventListener(
    'focusin',
    (event) => {
      const row = (event.target as HTMLElement).closest<HTMLElement>('.ref-row');
      if (row) lastRow = row;
      enableRowControls(row);
    },
    { signal },
  );
  const initialRow = document.activeElement?.closest<HTMLElement>('.ref-row');
  if (initialRow && page.contains(initialRow)) {
    lastRow = initialRow;
    enableRowControls(initialRow);
  }

  page.addEventListener(
    'keydown',
    (event) => {
      const target = event.target as HTMLElement;
      const { key } = event;
      if (
        signature &&
        target === signature &&
        (key === 'ArrowLeft' || key === 'ArrowRight') &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey
      ) {
        event.preventDefault();
        signature.scrollBy({ left: key === 'ArrowRight' ? 40 : -40, behavior: 'instant' });
        return;
      }
      const group = target.closest<HTMLElement>('.ref-group-scroll');
      const row = target.closest<HTMLElement>('.ref-row');
      if (!group) return;
      const browse = group.previousElementSibling;
      const expanded = browse?.getAttribute('aria-pressed') === 'true';
      if (target === group && !expanded && (key === 'PageDown' || key === 'PageUp')) {
        event.preventDefault();
        const direction = key === 'PageDown' ? 1 : -1;
        lastRow = null;
        group.scrollBy({ top: group.clientHeight * 0.9 * direction, behavior: 'instant' });
        return;
      }
      if (key === 'Escape' && row) {
        event.preventDefault();
        group.focus({ preventScroll: true });
      }
      if (key !== 'ArrowDown' && key !== 'ArrowUp') return;
      if (target !== group && target !== row) return;
      const exports = group.firstElementChild?.children;
      if (!exports?.length) return;
      const down = key === 'ArrowDown';
      const bounds = group.getBoundingClientRect();
      const siteHeaderBottom =
        document.querySelector('.oe-site-header')?.getBoundingClientRect().bottom ?? 0;
      const headerBottom = expanded
        ? Math.max(siteHeaderBottom, browse.getBoundingClientRect().bottom)
        : siteHeaderBottom;
      const top = Math.max(bounds.top, headerBottom);
      const bottom = Math.min(bounds.bottom, document.documentElement.clientHeight);
      const isVisible = (candidate: Element) => {
        const rect = candidate.getBoundingClientRect();
        return rect.bottom > top && rect.top < bottom;
      };
      const selected = lastRow && group.contains(lastRow) && isVisible(lastRow) ? lastRow : null;
      let nextRow = row
        ? down
          ? row.nextElementSibling
          : row.previousElementSibling
        : (selected ?? exports[rowAt(exports, down ? top : bottom - 1)]);
      if (!row && !selected && nextRow) {
        const name = nextRow.querySelector('.ref-name')?.getBoundingClientRect();
        const later = nextRow.nextElementSibling;
        const laterName = later?.querySelector('.ref-name')?.getBoundingClientRect();
        if (
          name &&
          name.top < top &&
          laterName &&
          laterName.top >= top &&
          laterName.bottom <= bottom
        ) {
          nextRow = later;
        }
      }
      if (nextRow instanceof HTMLElement) {
        event.preventDefault();
        nextRow.focus({ preventScroll: true });
        const name = nextRow.querySelector('.ref-name');
        if (!name) return;
        const pane = group.getBoundingClientRect();
        const nameBounds = name.getBoundingClientRect();
        const abovePane = nameBounds.top - pane.top;
        const paneShift = abovePane < 0 ? abovePane : Math.max(0, nameBounds.bottom - pane.bottom);
        if (paneShift) group.scrollBy({ top: paneShift, behavior: 'instant' });
        const visibleName = name.getBoundingClientRect();
        const aboveViewport = visibleName.top - headerBottom;
        const belowViewport = visibleName.bottom - document.documentElement.clientHeight;
        const pageShift =
          aboveViewport < 0 ? aboveViewport - 4 : belowViewport > 0 ? belowViewport + 4 : 0;
        if (pageShift) document.defaultView?.scrollBy({ top: pageShift, behavior: 'instant' });
      }
    },
    { signal },
  );
}
