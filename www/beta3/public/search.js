/**
 * Site search — a plain vanilla custom element (no framework runtime, no Lit,
 * no component-library JavaScript). It opens a native <dialog> and lazily
 * loads the Pagefind index (or the dev server's JSON search endpoint).
 */
class DocSearch extends HTMLElement {
  connectedCallback() {
    if (this.querySelector('button')) return;
    const zh = document.documentElement.lang === 'zh';
    const label = zh ? '搜索文档' : 'Search docs';

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn oe-search-trigger';
    button.dataset.variant = 'outline';
    button.dataset.size = 'sm';
    button.setAttribute('aria-label', label);
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('width', '14');
    icon.setAttribute('height', '14');
    icon.setAttribute('viewBox', '0 0 16 16');
    icon.setAttribute('fill', 'none');
    icon.setAttribute('stroke', 'currentColor');
    icon.setAttribute('stroke-width', '1.4');
    icon.setAttribute('aria-hidden', 'true');
    const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    circle.setAttribute('cx', '7');
    circle.setAttribute('cy', '7');
    circle.setAttribute('r', '4.5');
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    line.setAttribute('d', 'm10.5 10.5 3 3');
    icon.append(circle, line);
    const text = document.createElement('span');
    text.textContent = label;
    button.append(icon, text);

    const dialog = document.createElement('dialog');
    dialog.className = 'oe-search-dialog';
    dialog.setAttribute('aria-label', label);
    const panel = document.createElement('div');
    panel.className = 'oe-search-panel';
    const header = document.createElement('header');
    const title = document.createElement('h2');
    title.textContent = label;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'btn';
    close.dataset.variant = 'ghost';
    close.dataset.size = 'sm';
    close.textContent = zh ? '关闭' : 'Close';
    close.addEventListener('click', () => dialog.close());
    header.append(title, close);
    const input = document.createElement('input');
    input.type = 'search';
    input.setAttribute('aria-label', label);
    input.placeholder = zh ? '搜索文档…' : 'Search docs…';
    input.autocomplete = 'off';
    const results = document.createElement('ul');
    const hint = document.createElement('p');
    hint.className = 'oe-search-hint';
    hint.textContent = zh ? '输入关键词开始搜索。' : 'Type a keyword to search the docs.';
    panel.append(header, input, hint, results);
    dialog.append(panel);
    this.append(button, dialog);

    let engine;
    let sequence = 0;
    const loadEngine = () => (engine ??= import('/pagefind/pagefind.js').catch(() => null));
    button.addEventListener('click', () => {
      dialog.showModal();
      input.focus();
      void loadEngine();
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
    input.addEventListener('input', async () => {
      const current = ++sequence;
      const query = input.value.trim();
      if (!query) {
        results.replaceChildren();
        hint.hidden = false;
        return;
      }
      hint.hidden = true;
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
          results.textContent = '';
          hint.hidden = false;
          hint.textContent = zh ? '搜索暂不可用。' : 'Search is unavailable.';
        }
        return;
      }
      if (current !== sequence) return;
      results.replaceChildren(
        ...data.map((item) => {
          const li = document.createElement('li');
          const link = document.createElement('a');
          link.href = item.url;
          link.textContent = item.meta.title || item.url;
          li.append(link);
          return li;
        }),
      );
      if (data.length === 0) {
        hint.hidden = false;
        hint.textContent = zh ? '没有匹配的文档。' : 'No matching documents.';
      }
    });
  }
}
customElements.define('doc-search', DocSearch);
