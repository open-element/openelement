{
  // Runs synchronously from <head> so an explicit reader preference paints on
  // the first frame. No inline script, no storage access after paint.
  const root = document.documentElement;
  const system = matchMedia('(prefers-color-scheme: dark)');
  // Only the two literal overrides are stored. No value means "follow the
  // system"; an explicit value equal to the current system preference is
  // removed on toggle so the reader can return to following the system.
  const readPreference = () => {
    try {
      const stored = localStorage.getItem('open-theme');
      return stored === 'light' || stored === 'dark' ? stored : null;
    } catch {
      // Privacy settings may limit the preference to this page.
      return null;
    }
  };
  let preference = readPreference();
  // A constant accessible name; `aria-pressed` carries the current dark state
  // so assistive technology announces "Dark mode, toggle button, pressed/not".
  const themeLabel = root.lang.startsWith('zh') ? '深色模式' : 'Dark mode';
  const apply = () => {
    const dark = preference === 'dark' || (preference !== 'light' && system.matches);
    root.dataset.theme = dark ? 'dark' : 'light';
    root.classList.toggle('dark', dark);
    const toggle = document.querySelector('[data-theme-toggle]');
    if (!toggle) return;
    toggle.title = themeLabel;
    toggle.setAttribute('aria-label', themeLabel);
    toggle.setAttribute('aria-pressed', String(dark));
    toggle.hidden = false;
  };
  apply();
  system.addEventListener('change', apply);
  window.addEventListener('storage', (event) => {
    if (event.key !== 'open-theme' && event.key !== null) return;
    preference = readPreference();
    apply();
  });

  document.addEventListener('DOMContentLoaded', () => {
    apply();
    // The Oros client collapses the mobile chapter list and marks disclosures
    // as enhanced after it runs; mirror that mark so the early helper's
    // fallback sees the enhanced list even if only this script ran.
    document.querySelector('.oros-pages')?.classList.add('enhanced');
    const modal = document.querySelector('pagefind-modal');
    const lazy = document.querySelector('[data-search-lazy]');

    // The lazy pill is the sole visible search trigger in enhanced mode. Mark
    // the document before Pagefind can define its native trigger so site.css
    // hides that trigger from its first render; it stays in the DOM because
    // Pagefind uses it to open and dismiss the modal.
    if (lazy && modal) root.dataset.searchEnhanced = '';

    const platform = navigator.userAgentData?.platform || navigator.platform || '';
    const mac = /mac|iphone|ipad|ipod/i.test(platform);
    const modifier = document.querySelector('[data-search-mod]');
    if (modifier) modifier.textContent = mac ? '⌘' : 'Ctrl';
    if (lazy) {
      lazy.setAttribute('aria-keyshortcuts', mac ? 'Meta+K' : 'Control+K');
      const label = lazy.querySelector('.oe-search-lazy-text')?.textContent?.trim();
      // Keep the shortcut in the accessible name at every viewport. The
      // visible keys are hidden below 801px, but the button still announces
      // its full action, and resizing from narrow to wide cannot desynchronise
      // the label from the now-visible shortcut text.
      if (label) lazy.setAttribute('aria-label', label + ' ' + (mac ? '⌘ K' : 'Ctrl K'));
    }

    const retryKey = () =>
      'oros:retry:' + (document.querySelector('link[rel="canonical"]')?.href || '');

    // Pagefind owns the modal, focus trap and Escape handling. Wire the
    // search-help template once the native dialog body exists.
    const injectHelp = () => {
      const body = document.querySelector('pagefind-modal-body');
      const template = document.querySelector('#search-help');
      if (!body || !template || body.querySelector('.search-help')) return;
      body.append(template.content.cloneNode(true));
      const summary = body.querySelector('pagefind-summary');
      const grouping = body.querySelector('.search-grouping');
      if (summary && grouping) summary.after(grouping);
      const retry = body.querySelector('.search-failure button');
      if (retry) {
        retry.onclick = () => {
          if (!navigator.onLine) return;
          try {
            sessionStorage.setItem(retryKey(), modal.querySelector('input[type=search]').value);
          } catch {
            // Storage can be disabled.
          }
          location.reload();
        };
      }
      for (const button of body.querySelectorAll('.search-help button')) {
        button.onclick = () => location.reload();
      }
    };

    const getDialog = () => modal?.querySelector('dialog.pf-modal') ?? null;
    const syncExpanded = (open) => {
      if (!lazy) return;
      lazy.setAttribute('aria-expanded', String(open));
      const dialog = getDialog();
      if (dialog?.id) lazy.setAttribute('aria-controls', dialog.id);
    };
    const focusInvoker = () => {
      if (!lazy || !lazy.isConnected || document.activeElement === lazy) return;
      lazy.focus({ preventScroll: true });
    };
    // Pagefind's modal close handler focuses its first native trigger; that
    // button is display:none in enhanced mode, so a pointer-opened dialog would
    // otherwise drop focus to <body>. Restore the persistent lazy pill that
    // actually invoked the search (Escape, close button, backdrop and result
    // links all end here).
    const onDialogClose = () => {
      syncExpanded(false);
      focusInvoker();
      queueMicrotask(() => {
        const dialog = getDialog();
        if (dialog?.open) return;
        const active = document.activeElement;
        const trigger = document.querySelector('pagefind-modal-trigger');
        // Leave focus alone when something already handed it to a visible
        // target (for example a same-page result heading); only repair drops to
        // <body>, a hidden/non-rendered element or the hidden native trigger.
        if (
          active === lazy ||
          (active instanceof HTMLElement &&
            active !== document.body &&
            active.checkVisibility?.() &&
            !trigger?.contains(active))
        ) {
          return;
        }
        focusInvoker();
      });
    };
    const openModal = () => {
      const trigger = document.querySelector('pagefind-modal-trigger');
      if (!trigger) return;
      const dialog = getDialog();
      if (dialog?.open) {
        syncExpanded(true);
        return;
      }
      // Native dialogs restore focus to the element focused when showModal()
      // runs. Make the persistent lazy button that invoker for pointer,
      // keyboard activation and Ctrl/Cmd+K alike so close returns to the
      // visible search control, never the page body or the hidden trigger.
      focusInvoker();
      if (typeof trigger.openModal === 'function') trigger.openModal();
      else trigger.querySelector('.pf-trigger-btn')?.click();
      const opened = getDialog();
      if (!opened?.open) return;
      syncExpanded(true);
      // Pagefind moves focus into its search input on the next frame; guard
      // against a frame that raced the component's first render.
      requestAnimationFrame(() => {
        const current = getDialog();
        if (!current?.open || current.contains(document.activeElement)) return;
        const input = current.querySelector('input[type="search"], input');
        if (input instanceof HTMLElement) input.focus();
      });
    };

    let ready = false;
    let loading = null;
    let pendingOpen = false;

    // On first intent only: no Pagefind CSS/JS on the critical path.
    const loadSearch = () => {
      if (ready) return Promise.resolve();
      if (loading) return loading;
      loading = new Promise((resolve, reject) => {
        if (!document.querySelector('link[data-pagefind-ui]')) {
          const link = document.createElement('link');
          link.rel = 'stylesheet';
          link.href = '/pagefind/pagefind-component-ui.css';
          link.dataset.pagefindUi = '';
          document.head.append(link);
        }
        const finish = () => {
          ready = true;
          const settle = () => {
            if (document.querySelector('pagefind-modal-body')) {
              injectHelp();
              syncExpanded(false);
              resolve();
            } else {
              requestAnimationFrame(settle);
            }
          };
          settle();
        };
        if (customElements.get('pagefind-modal-trigger')) {
          finish();
          return;
        }
        import('/pagefind/pagefind-component-ui.js')
          .then(() =>
            Promise.all([
              customElements.whenDefined('pagefind-modal-trigger'),
              customElements.whenDefined('pagefind-modal'),
            ]),
          )
          .then(finish)
          .catch((error) => {
            loading = null;
            reject(error);
          });
      });
      return loading;
    };

    const requestOpen = () => {
      pendingOpen = true;
      loadSearch()
        .then(() => {
          if (!pendingOpen) return;
          pendingOpen = false;
          openModal();
        })
        .catch(() => {
          pendingOpen = false;
          if (!lazy) return;
          lazy.dataset.searchFailed = '';
          lazy.title = root.lang.startsWith('zh')
            ? '搜索加载失败，点击重试'
            : 'Search failed to load — click to retry';
        });
    };

    if (lazy) {
      lazy.addEventListener('click', requestOpen);
      lazy.addEventListener('pointerenter', () => void loadSearch().catch(() => {}), {
        once: true,
      });
      lazy.addEventListener('focus', () => void loadSearch().catch(() => {}), { once: true });
      // Own Ctrl/Cmd+K for the persistent lazy trigger. Capture phase and
      // stopImmediatePropagation keep the hidden native trigger's own shortcut
      // handler from opening the modal a second time without the invoker focus
      // setup above.
      document.addEventListener(
        'keydown',
        (event) => {
          if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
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
          event.stopImmediatePropagation();
          requestOpen();
        },
        true,
      );
    }

    if (modal) {
      // Close does not bubble, so listen in the capture phase on the persistent
      // <pagefind-modal> element; this keeps working if Pagefind re-renders its
      // inner dialog.
      modal.addEventListener('close', onDialogClose, true);
      modal.addEventListener('focusin', (event) => {
        const input = event.target.closest?.('pagefind-input');
        const search = input?.instance;
        if (!search) return;
        // The modal handles Escape before the input can clear its value.
        search.deregisterShortcut('esc', input);
        search.registerShortcut(
          { label: 'esc', description: search.translate('keyboard_close') },
          input,
        );
      });
    }

    // Eager Pagefind (default `search: true`) is already upgraded here; keep
    // its help wiring identical to the lazy path.
    if (customElements.get('pagefind-modal-trigger')) {
      ready = true;
      const settle = () => {
        if (document.querySelector('pagefind-modal-body')) {
          injectHelp();
          syncExpanded(false);
        } else requestAnimationFrame(settle);
      };
      settle();
      if (lazy) lazy.dataset.searchReady = '';
    }

    // A failed dynamic import stays cached until navigation. Restore the query
    // only when the reader explicitly asked to retry, once, in this tab.
    try {
      const key = retryKey();
      const query = sessionStorage.getItem(key);
      if (query !== null) {
        sessionStorage.removeItem(key);
        requestOpen();
        loadSearch()
          .then(() => {
            const input = modal?.querySelector('input[type=search]');
            if (!input) return;
            input.value = query;
            input.dispatchEvent(new Event('input', { bubbles: true }));
          })
          .catch(() => {});
      }
    } catch {
      // Search still works without storage.
    }

    document.querySelector('[data-theme-toggle]')?.addEventListener('click', () => {
      const target = root.dataset.theme === 'dark' ? 'light' : 'dark';
      preference = target === (system.matches ? 'dark' : 'light') ? null : target;
      apply();
      try {
        if (preference) localStorage.setItem('open-theme', preference);
        else localStorage.removeItem('open-theme');
      } catch {
        // Keep the in-memory selection.
      }
    });
  });

  // Browsers that do not yet honor `overscroll-behavior` on a non-scrollable
  // dialog/backdrop (Firefox < 150, Safari) would chain a wheel/touch gesture
  // over Pagefind's backdrop into the document. Block only gestures that start
  // outside the dialog box; interactions inside still scroll its results.
  const blockBackdropScroll = (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const dialog = target.matches('dialog.pf-modal[open]')
      ? target
      : (target.closest('dialog.pf-modal[open]') ??
        target.closest('pagefind-modal')?.querySelector('dialog.pf-modal[open]'));
    if (!dialog) return;
    const point = event.touches?.[0] ?? event;
    if (typeof point.clientX !== 'number' || typeof point.clientY !== 'number') return;
    const rect = dialog.getBoundingClientRect();
    if (
      point.clientX < rect.left ||
      point.clientX > rect.right ||
      point.clientY < rect.top ||
      point.clientY > rect.bottom
    )
      event.preventDefault();
  };
  document.addEventListener('wheel', blockBackdropScroll, { passive: false });
  document.addEventListener('touchmove', blockBackdropScroll, { passive: false });
}
