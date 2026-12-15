// Each control enhances already readable markup independently.
const zh = document.documentElement.lang.startsWith('zh');
if (navigator.clipboard?.writeText) {
  for (const code of document.querySelectorAll('main pre > code')) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'oros-copy';
    const label = zh ? '复制代码' : 'Copy code';
    button.textContent = label;
    let timer;
    button.onclick = async () => {
      try {
        await navigator.clipboard.writeText(code.textContent);
        button.textContent = zh ? '已复制' : 'Copied';
      } catch {
        button.textContent = zh ? '请手动复制' : 'Copy manually';
      }
      clearTimeout(timer);
      timer = setTimeout(() => (button.textContent = label), 2500);
    };
    code.parentElement.before(button);
  }
}

const form = document.querySelector('.oros-pages form');
if (form) {
  const input = form.querySelector('input');
  const status = form.querySelector('[role=status]');
  const list = form.querySelector('ul');
  let request = 0;
  form.hidden = false;
  form.onsubmit = (event) => event.preventDefault();
  input.oninput = async () => {
    const id = ++request;
    const query = input.value.trim();
    list.replaceChildren();
    status.textContent = '';
    if (!query) return;
    status.textContent = zh ? '搜索中…' : 'Searching…';
    try {
      const engine = await import('./pagefind/pagefind.js');
      const { results } = await engine.search(query);
      const pages = await Promise.all(results.slice(0, 8).map((hit) => hit.data()));
      if (id !== request) return;
      status.textContent = pages.length
        ? zh
          ? `显示 ${pages.length} 项`
          : `Showing ${pages.length} results`
        : zh
          ? '未找到结果，请换个词。'
          : 'No results. Try another term.';
      for (const page of pages) {
        const link = document.createElement('a');
        link.href = page.url;
        link.textContent = page.meta.title ?? page.url;
        const row = document.createElement('li');
        row.append(link);
        list.append(row);
      }
    } catch {
      if (id === request)
        status.textContent = zh
          ? '搜索不可用，请浏览目录。'
          : 'Search unavailable. Browse the contents.';
    }
  };
}
