/**
 * Lazy search dialog module. Loaded by `search.js` on first open; owns the
 * native <dialog> markup, Pagefind loading, safe excerpt rendering and the
 * live-region result announcements.
 */
const root = document.documentElement;
const zh = () => root.lang.startsWith('zh');
const t = (en, cn) => (zh() ? cn : en);
let searchInstances = 0;
const controllers = new WeakMap();
const parser = new DOMParser();

function createController(host) {
  const instance = ++searchInstances;
  const resultsId = 'oe-search-results-' + instance;
  const statusId = 'oe-search-status-' + instance;
  const label = t('Search docs', '搜索文档');
  const dialog = document.createElement('dialog');
  dialog.className = 'oe-search-dialog';
  dialog.setAttribute('aria-label', label);
  // Native light dismiss + Escape on supporting browsers. Older browsers
  // get the pointer-coordinate fallback below.
  dialog.setAttribute('closedby', 'any');
  const panel = document.createElement('div');
  panel.className = 'oe-search-panel';
  const head = document.createElement('div');
  head.className = 'oe-search-head';
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('width', '16');
  icon.setAttribute('height', '16');
  icon.setAttribute('viewBox', '0 0 16 16');
  icon.setAttribute('fill', 'none');
  icon.setAttribute('stroke', 'currentColor');
  icon.setAttribute('stroke-width', '1.4');
  icon.setAttribute('stroke-linecap', 'round');
  icon.setAttribute('aria-hidden', 'true');
  const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  circle.setAttribute('cx', '7');
  circle.setAttribute('cy', '7');
  circle.setAttribute('r', '4.5');
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  line.setAttribute('d', 'm10.5 10.5 3 3');
  icon.append(circle, line);
  const input = document.createElement('input');
  input.type = 'search';
  input.className = 'oe-search-input';
  input.setAttribute('aria-label', label);
  input.placeholder = t('Search the docs…', '搜索文档…');
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('aria-describedby', statusId);
  input.setAttribute('aria-controls', resultsId);
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'oe-search-close';
  close.textContent = t('Close', '关闭');
  head.append(icon, input, close);
  const status = document.createElement('p');
  status.className = 'oe-search-status';
  status.id = statusId;
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.textContent = t('Type a keyword to search the docs.', '输入关键词开始搜索。');
  const results = document.createElement('ul');
  results.className = 'oe-search-results';
  results.id = resultsId;
  results.setAttribute('aria-label', t('Search results', '搜索结果'));
  panel.append(head, status, results);
  dialog.append(panel);
  host.append(dialog);
  let engine;
  let sequence = 0;
  let settledQuery = '';
  let debounceTimer = 0;
  let composing = false;
  const loadEngine = () => (engine ??= import('/pagefind/pagefind.js').catch(() => null));
  const open = () => {
    if (dialog.open) return;
    dialog.showModal();
    input.focus();
    input.select();
    void loadEngine();
  };
  close.addEventListener('click', () => dialog.close());
  // Do not add an Esc keydown handler that closes or return focus manually:
  // the native modal handles close requests and restores focus to the
  // invoker. The cancel listener below only shields an IME-cancelling
  // Escape from WebKit's native close request.
  //
  // A composing Escape belongs to the IME: it must be allowed to cancel the
  // composition without closing the dialog, so its keydown must NOT be
  // preventDefault()ed. WebKit still runs the dialog's native close request
  // for that keydown right after the event dispatch finishes. Remember the
  // composing Escape briefly so the cancel it causes can be prevented; the
  // timer clears the flag in engines that never dispatch that cancel
  // (Chromium, Firefox).
  let imeEscape = false;
  let imeEscapeTimer = 0;
  const clearImeEscape = () => {
    imeEscape = false;
    clearTimeout(imeEscapeTimer);
  };
  const noteImeEscape = () => {
    imeEscape = true;
    clearTimeout(imeEscapeTimer);
    imeEscapeTimer = setTimeout(clearImeEscape, 50);
  };
  dialog.addEventListener('cancel', (event) => {
    if (!imeEscape) return;
    event.preventDefault();
    clearImeEscape();
  });
  // Any non-IME keydown ends the composing-Escape window, so a following
  // ordinary Escape keeps its native close request and can dismiss the
  // dialog; the flag cannot swallow two consecutive Escape presses.
  dialog.addEventListener(
    'keydown',
    (event) => {
      if (!event.isComposing && event.keyCode !== 229) clearImeEscape();
    },
    true,
  );
  const outside = (point) => {
    const rect = dialog.getBoundingClientRect();
    return (
      point.clientX < rect.left ||
      point.clientX > rect.right ||
      point.clientY < rect.top ||
      point.clientY > rect.bottom
    );
  };
  // Browsers that do not yet honor overscroll-behavior on non-scrollable
  // containers (Firefox < 150, Safari) would chain a wheel/touch gesture
  // over ::backdrop to the page. Block that gesture without touching the
  // root scrollbar; gestures inside the dialog still reach its content.
  const blockBackdropScroll = (event) => {
    if (panel.contains(event.target)) return;
    const point = event.touches?.[0] ?? event;
    if (typeof point.clientX !== 'number' || typeof point.clientY !== 'number') return;
    if (outside(point)) event.preventDefault();
  };
  dialog.addEventListener('wheel', blockBackdropScroll, { passive: false });
  dialog.addEventListener('touchmove', blockBackdropScroll, { passive: false });
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (event) => {
      pressedOutside = outside(event);
    });
    dialog.addEventListener('pointerup', (event) => {
      // Both the press and the release must be outside so a text-selection
      // drag that ends on the backdrop does not dismiss the dialog.
      if (pressedOutside && outside(event)) dialog.close();
    });
  }

  const setStatus = (message) => {
    status.textContent = message;
  };
  const render = (items, query) => {
    results.replaceChildren(
      ...items.map((item) => {
        const li = document.createElement('li');
        li.className = 'oe-search-result';
        const link = document.createElement('a');
        let href = '#';
        try {
          const resolved = new URL(String(item.url ?? ''), location.href);
          if (resolved.protocol === 'http:' || resolved.protocol === 'https:') href = resolved.href;
        } catch {
          // Malformed URLs fall back to the inert '#' placeholder.
        }
        link.href = href;
        const title = document.createElement('span');
        title.className = 'oe-search-result-title';
        title.textContent = item.meta?.title || item.url;
        link.append(title);
        if (item.excerpt) {
          const excerpt = document.createElement('span');
          excerpt.className = 'oe-search-result-excerpt';
          // Parse inertly and rebuild only text + <mark>; never assign the
          // Pagefind excerpt to a live innerHTML sink.
          const parsed = parser.parseFromString(String(item.excerpt), 'text/html');
          const appendSafe = (node, parent) => {
            if (node.nodeType === 3) {
              parent.append(document.createTextNode(node.textContent || ''));
              return;
            }
            if (node.nodeType !== 1) return;
            const element = node;
            if (['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT'].includes(element.tagName)) return;
            if (element.tagName === 'MARK') {
              const mark = document.createElement('mark');
              for (const child of element.childNodes) appendSafe(child, mark);
              parent.append(mark);
              return;
            }
            for (const child of element.childNodes) appendSafe(child, parent);
          };
          if (parsed.body) {
            for (const child of parsed.body.childNodes) appendSafe(child, excerpt);
          }
          link.append(excerpt);
        }
        li.append(link);
        return li;
      }),
    );
    if (items.length === 0) {
      setStatus(t(`No matching documents for “${query}”.`, `没有匹配“${query}”的文档。`));
    } else {
      setStatus(
        t(
          `${items.length} result${items.length === 1 ? '' : 's'} for “${query}”`,
          `“${query}” 的 ${items.length} 条结果`,
        ),
      );
    }
  };
  const runSearch = async (query, current) => {
    setStatus(t('Searching…', '正在搜索…'));
    let data;
    try {
      const searchEngine = await loadEngine();
      if (searchEngine) {
        const search = await searchEngine.search(query);
        data = await Promise.all(search.results.slice(0, 12).map((result) => result.data()));
      } else {
        const response = await fetch(
          '/__oros/search?' +
            new URLSearchParams({ q: query, lang: document.documentElement.lang }),
        );
        if (!response.ok) throw Error('Search failed');
        data = (await response.json()).map((item) => ({
          url: item.url,
          meta: { title: item.title },
        }));
      }
    } catch {
      if (current === sequence) {
        results.replaceChildren();
        settledQuery = '';
        setStatus(t('Search is unavailable right now.', '搜索暂不可用。'));
      }
      return;
    }
    if (current !== sequence) return;
    settledQuery = query;
    render(data, query);
  };
  const updateQuery = () => {
    const query = input.value.trim();
    const current = ++sequence;
    clearTimeout(debounceTimer);
    debounceTimer = 0;
    if (!query) {
      results.replaceChildren();
      settledQuery = '';
      setStatus(t('Type a keyword to search the docs.', '输入关键词开始搜索。'));
      return;
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = 0;
      void runSearch(query, current);
    }, 120);
  };
  input.addEventListener('input', (event) => {
    if (event.isComposing || composing) return;
    updateQuery();
  });
  input.addEventListener('compositionstart', () => {
    composing = true;
  });
  input.addEventListener('compositionend', () => {
    composing = false;
    updateQuery();
  });
  input.addEventListener('keydown', (event) => {
    // IME-confirming Enter/Arrow presses (CJK input) must reach the
    // composition, never trigger result navigation or a jump. A composing
    // Escape also cancels the composition instead of closing the dialog;
    // note it for the native cancel request WebKit dispatches afterwards.
    if (event.isComposing || event.keyCode === 229) {
      if (event.key === 'Escape' || event.code === 'Escape') noteImeEscape();
      return;
    }
    // A native type=search input consumes Escape to clear its value;
    // close the modal intentionally when no IME composition is active.
    if (event.key === 'Escape') {
      event.preventDefault();
      dialog.close();
      return;
    }
    if (event.key === 'ArrowDown') {
      const first = input.value.trim() === settledQuery ? results.querySelector('a') : null;
      if (first) {
        event.preventDefault();
        first.focus();
      }
    } else if (event.key === 'Enter') {
      const first = input.value.trim() === settledQuery ? results.querySelector('a') : null;
      if (first) {
        event.preventDefault();
        first.click();
      }
    }
  });
  results.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const links = [...results.querySelectorAll('a')];
    const index = links.indexOf(document.activeElement);
    if (index === -1) return;
    event.preventDefault();
    if (event.key === 'ArrowDown') {
      if (index + 1 < links.length) links[index + 1].focus();
    } else if (index === 0) {
      input.focus();
    } else {
      links[index - 1].focus();
    }
  });
  return { open };
}

export function open(host) {
  let controller = controllers.get(host);
  if (!controller) {
    controller = createController(host);
    controllers.set(host, controller);
  }
  controller.open();
}
