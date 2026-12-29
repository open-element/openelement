/**
 * Site interactions — one small deferred vanilla script, no framework
 * runtime, no Lit, no component-library JavaScript:
 *
 *   - theme interactions: header toggle / follow-system controls and the
 *     homepage demo buttons share the pre-paint storage key and root state.
 *   - `doc-search`: upgrades the server-rendered fallback link into a native
 *     <dialog> search over the Pagefind index (or the dev server's JSON
 *     endpoint). Cmd/Ctrl+K opens it; Escape and light dismiss close it
 *     natively (closedby="any" plus the pointer fallback below); the browser
 *     restores focus; results are announced through a live region.
 *   - code copy buttons inside `.docs-prose pre` (added only when JS runs).
 *   - the install-command / source copy buttons and the "View source" toggle.
 *   - the "On this page" rail scrollspy (desktop rail + mobile disclosure).
 *   - the reference symbol filter.
 */
(() => {
  const root = document.documentElement;
  const zh = () => root.lang.startsWith('zh');
  const t = (en, cn) => (zh() ? cn : en);
  // Several pages (the 404, for example) can host more than one doc-search:
  // the header's is the primary one and owns the global Cmd/Ctrl+K chord.
  let searchInstances = 0;

  const wireTheme = () => {
    const root = document.documentElement;
    const storageKey = 'open-theme';
    const media = matchMedia('(prefers-color-scheme: dark)');
    let preference = 'system';
    const read = () => {
      try {
        const stored = localStorage.getItem(storageKey);
        preference = stored === 'light' || stored === 'dark' ? stored : 'system';
      } catch {
        preference = 'system';
      }
    };
    const isDark = () => preference === 'dark' || (preference === 'system' && media.matches);
    const apply = () => {
      const dark = isDark();
      root.classList.toggle('dark', dark);
      if (preference === 'system') delete root.dataset.theme;
      else root.dataset.theme = preference;
      root.dataset.themeMode = preference;
      root.dataset.js = '1';
      const meta = document.querySelector('meta[name="color-scheme"]');
      if (meta) meta.content = preference === 'system' ? 'light dark' : preference;
    };
    const labels = () => {
      const dark = root.classList.contains('dark');
      return {
        toggle: zh()
          ? dark
            ? '切换到浅色模式'
            : '切换到深色模式'
          : dark
            ? 'Switch to light mode'
            : 'Switch to dark mode',
        system: zh() ? '跟随系统主题' : 'Follow system theme',
      };
    };
    const sync = () => {
      const text = labels();
      const toggleButton = document.querySelector('[data-theme-toggle]');
      const systemButton = document.querySelector('[data-theme-system]');
      if (toggleButton) {
        toggleButton.setAttribute('aria-label', text.toggle);
        toggleButton.title = text.toggle;
      }
      if (systemButton) {
        systemButton.setAttribute('aria-label', text.system);
        systemButton.title = text.system;
        systemButton.setAttribute('aria-pressed', preference === 'system' ? 'true' : 'false');
      }
    };
    const persist = (next) => {
      preference = next;
      try {
        if (next === 'system') localStorage.removeItem(storageKey);
        else localStorage.setItem(storageKey, next);
      } catch {
        // Keep the in-memory selection.
      }
      apply();
      sync();
    };
    const toggle = () => {
      const target = root.classList.contains('dark') ? 'light' : 'dark';
      const systemScheme = media.matches ? 'dark' : 'light';
      persist(target === systemScheme ? 'system' : target);
    };
    read();
    media.addEventListener('change', () => {
      apply();
      sync();
    });
    window.addEventListener('storage', (event) => {
      if (event.key !== storageKey && event.key !== null) return;
      read();
      apply();
      sync();
    });
    apply();
    sync();
    const toggleButton = document.querySelector('[data-theme-toggle]');
    if (toggleButton) toggleButton.addEventListener('click', toggle);
    const systemButton = document.querySelector('[data-theme-system]');
    if (systemButton) systemButton.addEventListener('click', () => persist('system'));
    for (const demo of document.querySelectorAll('[data-theme-demo]')) {
      demo.addEventListener('click', toggle);
    }
  };

  const announce = (message) => {
    let region = document.querySelector('[data-site-status]');
    if (!region) {
      region = document.createElement('div');
      region.className = 'sr-only';
      region.setAttribute('role', 'status');
      region.setAttribute('aria-live', 'polite');
      region.dataset.siteStatus = '';
      document.body.append(region);
    }
    region.textContent = '';
    requestAnimationFrame(() => {
      region.textContent = message;
    });
  };

  const copyText = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall back to a temporary selection for browsers without clipboard
      // permission (or insecure local preview origins).
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.append(area);
      area.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      area.remove();
      return ok;
    }
  };

  const wireCopyButtons = () => {
    for (const button of document.querySelectorAll('[data-copy-target]')) {
      if (button.dataset.copyWired === 'true') continue;
      button.dataset.copyWired = 'true';
      const label = button.dataset.copyLabel || t('Copy', '复制');
      const copied = button.dataset.copiedLabel || t('Copied', '已复制');
      let timer;
      button.addEventListener('click', async () => {
        const target = document.getElementById(button.dataset.copyTarget || '');
        if (!target) return;
        const text = target.textContent || '';
        const ok = await copyText(text);
        button.textContent = ok ? copied : t('Copy failed', '复制失败');
        button.dataset.copied = ok ? 'true' : 'false';
        announce(
          ok ? t('Copied to clipboard.', '已复制到剪贴板。') : t('Copy failed.', '复制失败。'),
        );
        clearTimeout(timer);
        timer = setTimeout(() => {
          button.textContent = label;
          delete button.dataset.copied;
        }, 1800);
      });
    }
  };

  const wireSourceToggles = () => {
    for (const button of document.querySelectorAll('[data-source-toggle]')) {
      if (button.dataset.sourceWired === 'true') continue;
      button.dataset.sourceWired = 'true';
      const view = document.getElementById(button.dataset.sourceToggle || '');
      if (!view) continue;
      const viewLabel = button.dataset.viewLabel || t('View source', '查看源码');
      const hideLabel = button.dataset.hideLabel || t('Hide source', '收起源码');
      const suffix = button.textContent.includes('·')
        ? ' · ' + button.textContent.split('·').slice(1).join('·').trim()
        : '';
      button.setAttribute('aria-expanded', 'false');
      button.addEventListener('click', () => {
        const expanded = view.classList.toggle('is-expanded');
        button.setAttribute('aria-expanded', expanded ? 'true' : 'false');
        button.textContent = (expanded ? hideLabel : viewLabel) + suffix;
      });
    }
  };

  const wireSiteMenu = () => {
    const menu = document.querySelector('.oe-site-menu');
    if (!menu) return;
    const summary = menu.querySelector('summary');
    document.addEventListener('keydown', (event) => {
      if (!menu.open) return;
      if (event.key !== 'Escape' && event.code !== 'Escape') return;
      menu.open = false;
      summary?.focus();
    });
    document.addEventListener('click', (event) => {
      if (!menu.open) return;
      if (event.target instanceof Node && menu.contains(event.target)) return;
      menu.open = false;
    });
  };

  const wireCodeCopy = () => {
    for (const pre of document.querySelectorAll('.docs-prose pre')) {
      if (
        pre.dataset.copyWired === 'true' ||
        pre.closest('.oe-code') ||
        pre.closest('.oe-reference')
      )
        continue;
      pre.dataset.copyWired = 'true';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'oe-code-copy';
      button.textContent = t('Copy', '复制');
      button.setAttribute('aria-label', t('Copy code block', '复制代码块'));
      let timer;
      button.addEventListener('click', async () => {
        const code = pre.querySelector('code');
        const ok = await copyText((code || pre).textContent || '');
        button.textContent = ok ? t('Copied', '已复制') : t('Copy failed', '复制失败');
        announce(
          ok
            ? t('Code copied to clipboard.', '代码已复制到剪贴板。')
            : t('Copy failed.', '复制失败。'),
        );
        clearTimeout(timer);
        timer = setTimeout(() => {
          button.textContent = t('Copy', '复制');
        }, 1800);
      });
      const figure = pre.closest('figure.sample');
      const caption = figure?.querySelector(':scope > figcaption');
      if (caption) caption.append(button);
      else pre.append(button);
    }
  };

  const wireRail = () => {
    const links = [...document.querySelectorAll('[data-rail-link]')];
    if (links.length === 0) return;
    const byId = new Map();
    for (const link of links) {
      const id = (link.getAttribute('href') || '').replace(/^#/, '');
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push(link);
    }
    const ordered = [...byId.keys()]
      .map((id) => ({ id, target: document.getElementById(id) }))
      .filter((item) => item.target);
    if (ordered.length === 0) return;
    const current = document.querySelector('[data-rail-current]');
    let frame = 0;
    const update = () => {
      frame = 0;
      const offset =
        (document.querySelector('.oe-header')?.getBoundingClientRect().height || 0) + 128;
      let active = ordered[0];
      for (const item of ordered) {
        if (item.target.getBoundingClientRect().top <= offset) active = item;
      }
      // A short final section can never reach the offset; at the bottom of
      // the document the last heading is the current one.
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) {
        active = ordered[ordered.length - 1];
      }
      for (const link of links) {
        if (link.getAttribute('href') === '#' + active.id)
          link.setAttribute('aria-current', 'location');
        else link.removeAttribute('aria-current');
      }
      if (current) {
        const label = byId.get(active.id)?.[0]?.textContent || '';
        if (label) current.textContent = label;
      }
    };
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(update);
    };
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    update();
    for (const link of links) {
      link.addEventListener('click', () => {
        const details = link.closest('details');
        if (details) details.open = false;
      });
    }
  };

  const wireReferenceFilter = () => {
    const filter = document.querySelector('[data-ref-filter]');
    if (!filter) return;
    const input = filter.querySelector('[data-ref-input]');
    const status = filter.querySelector('[data-ref-status]');
    const items = [...document.querySelectorAll('.oe-ref-item')];
    const entries = [...document.querySelectorAll('[data-ref-entry]')];
    if (!input || items.length === 0) return;
    const update = () => {
      const query = input.value.trim().toLowerCase();
      let visible = 0;
      for (const item of items) {
        const match =
          !query ||
          (item.dataset.symbol || '').includes(query) ||
          item.textContent.toLowerCase().includes(query);
        item.hidden = !match;
        if (match) visible += 1;
      }
      for (const entry of entries) {
        const any = [...entry.querySelectorAll('.oe-ref-item')].some((item) => !item.hidden);
        entry.hidden = !any;
      }
      if (status) {
        status.textContent = query
          ? visible === 0
            ? t('No symbols match.', '没有匹配的符号。')
            : t(`${visible} symbol${visible === 1 ? '' : 's'}`, `${visible} 个符号`)
          : '';
      }
    };
    input.addEventListener('input', update);
    update();
  };

  class DocSearch extends HTMLElement {
    connectedCallback() {
      if (this.dataset.searchWired === 'true') return;
      this.dataset.searchWired = 'true';
      const fallback = this.querySelector('[data-search-fallback]');
      const instance = ++searchInstances;
      const resultsId = 'oe-search-results-' + instance;
      const statusId = 'oe-search-status-' + instance;
      const isMac = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
      const shortcut = isMac ? '⌘K' : 'Ctrl K';
      const label = t('Search docs', '搜索文档');
      const triggerLabel = zh() ? `搜索文档 ${shortcut}` : `Search docs ${shortcut}`;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = (fallback?.className || 'oe-search-trigger') + ' oe-search-trigger';
      button.setAttribute('aria-haspopup', 'dialog');
      button.setAttribute('aria-label', triggerLabel);
      button.title = triggerLabel;
      if (fallback) {
        // Keep the component variant/size the server rendered on the fallback
        // link so the upgraded trigger stays a ghost button.
        for (const attribute of ['data-variant', 'data-size']) {
          const value = fallback.getAttribute(attribute);
          if (value) button.setAttribute(attribute, value);
        }
        button.append(...fallback.childNodes);
        const kbd = button.querySelector('kbd');
        if (kbd) kbd.textContent = shortcut;
        fallback.replaceWith(button);
      } else {
        button.textContent = triggerLabel;
        this.append(button);
      }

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
      close.setAttribute('aria-label', t('Close', '关闭'));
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
      this.append(dialog);

      let engine;
      let sequence = 0;
      const loadEngine = () => (engine ??= import('/pagefind/pagefind.js').catch(() => null));
      const open = () => {
        if (dialog.open) return;
        dialog.showModal();
        input.focus();
        input.select();
        void loadEngine();
      };
      button.addEventListener('click', open);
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
      // Only the first (header) instance answers the global chord; a second
      // search on the 404 opens from its own button without double dialogs.
      if (instance === 1) {
        document.addEventListener('keydown', (event) => {
          if (
            !(event.metaKey || event.ctrlKey) ||
            event.altKey ||
            event.shiftKey ||
            event.key.toLowerCase() !== 'k'
          ) {
            return;
          }
          const target = event.target;
          if (
            target instanceof HTMLElement &&
            (target.tagName === 'INPUT' ||
              target.tagName === 'TEXTAREA' ||
              target.isContentEditable)
          ) {
            return;
          }
          event.preventDefault();
          if (document.querySelector('dialog.oe-search-dialog[open]')) return;
          open();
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
            link.href = item.url;
            const title = document.createElement('span');
            title.className = 'oe-search-result-title';
            title.textContent = item.meta?.title || item.url;
            link.append(title);
            if (item.excerpt) {
              const excerpt = document.createElement('span');
              excerpt.className = 'oe-search-result-excerpt';
              // Parse inertly and rebuild only text + <mark>; never assign the
              // Pagefind excerpt to a live innerHTML sink.
              const parsed = new DOMParser().parseFromString(String(item.excerpt), 'text/html');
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
      input.addEventListener('input', async () => {
        const current = ++sequence;
        const query = input.value.trim();
        if (!query) {
          results.replaceChildren();
          setStatus(t('Type a keyword to search the docs.', '输入关键词开始搜索。'));
          return;
        }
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
            setStatus(t('Search is unavailable right now.', '搜索暂不可用。'));
          }
          return;
        }
        if (current !== sequence) return;
        render(data, query);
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
          const first = results.querySelector('a');
          if (first) {
            event.preventDefault();
            first.focus();
          }
        } else if (event.key === 'Enter') {
          const first = results.querySelector('a');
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
    }
  }
  if (!customElements.get('doc-search')) customElements.define('doc-search', DocSearch);

  const init = () => {
    wireTheme();
    wireCopyButtons();
    wireSourceToggles();
    wireSiteMenu();
    wireCodeCopy();
    wireRail();
    wireReferenceFilter();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
