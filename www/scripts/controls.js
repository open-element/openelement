/**
 * Site controls — one small deferred vanilla script, no framework runtime, no
 * Lit, no component-library JavaScript:
 *
 *   - theme interactions: header toggle / follow-system controls and the
 *     homepage demo buttons share the pre-paint storage key and root state.
 *   - code copy buttons inside `.docs-prose pre` (added only when JS runs).
 *   - the install-command / source copy buttons and the "View source" toggle.
 *   - the "On this page" rail scrollspy (desktop rail + mobile disclosure).
 *   - the reference symbol filter.
 */
(() => {
  const root = document.documentElement;
  const zh = () => root.lang.startsWith('zh');
  const t = (en, cn) => (zh() ? cn : en);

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

  const statusRegion = () => {
    let region = document.querySelector('[data-site-status]');
    if (!region) {
      region = document.createElement('div');
      region.className = 'sr-only';
      region.setAttribute('role', 'status');
      region.setAttribute('aria-live', 'polite');
      region.dataset.siteStatus = '';
      document.body.append(region);
    }
    return region;
  };

  const announce = (message) => {
    const region = statusRegion();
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
      area.className = 'oe-copy-fallback';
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
      if (document.querySelector('dialog[open]')) return;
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
      if (caption) {
        caption.append(button);
      } else {
        const wrap = document.createElement('div');
        wrap.className = 'oe-code-wrap';
        pre.replaceWith(wrap);
        wrap.append(pre, button);
      }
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
    const header = document.querySelector('.oe-header');
    const setActive = (active) => {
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
    let tops = [];
    let headerOffset = 0;
    let docHeight = 0;
    let viewportHeight = 0;
    let measured = false;
    let frame = 0;
    const measure = () => {
      headerOffset = (header?.getBoundingClientRect().height || 0) + 128;
      const scrollY = window.scrollY;
      tops = ordered.map((item) => item.target.getBoundingClientRect().top + scrollY);
      docHeight = document.documentElement.scrollHeight;
      viewportHeight = window.innerHeight;
      measured = true;
    };
    const update = () => {
      frame = 0;
      if (!measured) measure();
      let activeIndex = 0;
      const line = window.scrollY + headerOffset;
      for (let i = 0; i < tops.length; i++) {
        if (tops[i] <= line) activeIndex = i;
      }
      // A short final section can never reach the offset; at the bottom of
      // the document the last heading is the current one.
      if (window.scrollY + viewportHeight >= docHeight - 2) {
        activeIndex = ordered.length - 1;
      }
      setActive(ordered[activeIndex]);
    };
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(update);
    };
    const remeasure = () => {
      measured = false;
      schedule();
    };
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', remeasure);
    window.addEventListener('load', remeasure, { once: true });
    setActive(ordered[0]);
    schedule();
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
    const itemData = items.map((item) => ({
      item,
      symbol: (item.dataset.symbol || '').toLowerCase(),
      text: (item.textContent || '').toLowerCase(),
    }));
    const entryGroups = entries.map((entry) => ({
      entry,
      items: itemData.filter(({ item }) => entry.contains(item)),
    }));
    const update = () => {
      const query = input.value.trim().toLowerCase();
      let visible = 0;
      for (const { item, symbol, text } of itemData) {
        const match = !query || symbol.includes(query) || text.includes(query);
        item.hidden = !match;
        if (match) visible += 1;
      }
      for (const { entry, items: group } of entryGroups) {
        entry.hidden = !group.some(({ item }) => !item.hidden);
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
    if (input.value !== '') update();
  };

  const init = () => {
    statusRegion();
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
