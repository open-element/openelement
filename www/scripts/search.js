/**
 * Search trigger — the <1 KB eager half of the lazy search layer. It upgrades
 * each server-rendered `doc-search` fallback link into a real dialog button and
 * owns the global Cmd/Ctrl+K chord; the full dialog and Pagefind client load
 * only when the reader actually opens search.
 */
(() => {
  const url = '__OE_SEARCH_DIALOG_URL__';
  let pending;
  const load = () => (pending ??= import(url));
  const open = (host) => void load().then((m) => m.open(host));
  const hosts = [...document.querySelectorAll('doc-search')];
  if (!hosts.length) return;
  const shortcut = /Mac|iP/i.test(navigator.platform) ? '⌘K' : 'Ctrl K';
  const label =
    document.documentElement.lang[0] === 'z' ? `搜索文档 ${shortcut}` : `Search docs ${shortcut}`;
  for (const host of hosts) {
    const link = host.querySelector('a');
    if (!link) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = link.className || 'oe-search-trigger';
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-label', label);
    button.title = label;
    for (const key of ['variant', 'size']) {
      const value = link.dataset[key];
      if (value) button.dataset[key] = value;
    }
    const kbd = link.querySelector('kbd');
    if (kbd) kbd.textContent = shortcut;
    button.append(...link.childNodes);
    button.addEventListener('click', () => open(host));
    link.replaceWith(button);
  }
  document.addEventListener('keydown', (event) => {
    if (
      !(event.metaKey || event.ctrlKey) ||
      event.altKey ||
      event.shiftKey ||
      event.isComposing ||
      event.key.toLowerCase() !== 'k'
    ) {
      return;
    }
    if (event.composedPath()[0]?.closest?.('input,textarea,[contenteditable]')) return;
    event.preventDefault();
    if (!document.querySelector('.oe-search-dialog[open]')) open(hosts[0]);
  });
})();
