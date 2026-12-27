class DocSearch extends HTMLElement {
  connectedCallback() {
    if (this.querySelector('button')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = document.documentElement.lang === 'zh' ? '搜索文档' : 'Search docs';
    const dialog = document.createElement('dialog');
    const input = document.createElement('input');
    input.type = 'search';
    input.setAttribute('aria-label', button.textContent);
    const results = document.createElement('ul');
    const close = document.createElement('button');
    close.textContent = document.documentElement.lang === 'zh' ? '关闭' : 'Close';
    close.addEventListener('click', () => dialog.close());
    dialog.append(input, results, close);
    this.append(button, dialog);
    let engine;
    let sequence = 0;
    const loadEngine = () => (engine ??= import('/pagefind/pagefind.js').catch(() => null));
    button.addEventListener('click', () => {
      dialog.showModal();
      input.focus();
      void loadEngine();
    });
    input.addEventListener('input', async () => {
      const current = ++sequence;
      if (!input.value.trim()) {
        results.replaceChildren();
        return;
      }
      let data;
      try {
        const searchEngine = await loadEngine();
        if (searchEngine) {
          const search = await searchEngine.search(input.value);
          data = await Promise.all(search.results.slice(0, 12).map((result) => result.data()));
        } else {
          const response = await fetch(
            '/__oros/search?' +
              new URLSearchParams({
                q: input.value,
                lang: document.documentElement.lang,
              }),
          );
          if (!response.ok) throw Error('Search failed');
          data = (await response.json()).map((item) => ({
            url: item.url,
            meta: { title: item.title },
          }));
        }
      } catch {
        if (current === sequence)
          results.textContent =
            document.documentElement.lang === 'zh' ? '搜索暂不可用。' : 'Search is unavailable.';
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
    });
  }
}
customElements.define('doc-search', DocSearch);
