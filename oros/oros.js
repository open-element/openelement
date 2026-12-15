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
    const pre = code.parentElement;
    const example = document.createElement('div');
    example.className = 'oros-example';
    pre.replaceWith(example);
    example.append(button, pre);
  }
}

const outline = document.querySelector('.oros-outline');
if (outline) {
  const wide = matchMedia('(min-width: 70.001rem)');
  const links = Array.from(outline.querySelectorAll('a'));
  const headings = links.map((link) =>
    document.getElementById(decodeURIComponent(link.hash.slice(1))),
  );
  let active;
  const markSection = () => {
    const end = window.scrollY + innerHeight >= document.documentElement.scrollHeight - 1;
    const current = end
      ? links.at(-1)
      : links[headings.findLastIndex((heading) => heading?.getBoundingClientRect().top <= 100)];
    if (current === active) return;
    active?.removeAttribute('aria-current');
    current?.setAttribute('aria-current', 'location');
    active = current;
  };
  const adapt = () => {
    outline.open = wide.matches;
    markSection();
  };
  adapt();
  wide.addEventListener('change', adapt);
  window.addEventListener('scroll', markSection, { passive: true });
  window.addEventListener('load', markSection);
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
      const phrase = query.toLowerCase().replace(/\s+/g, ' ');
      const exact = (excerpt) =>
        excerpt
          ?.replace(/<\/?mark>/g, '')
          .toLowerCase()
          .includes(phrase) ?? false;
      const hits = pages
        .flatMap((page) =>
          page.sub_results?.length
            ? page.sub_results.map((section) => ({
                url: section.url,
                exact: exact(section.excerpt),
                title:
                  section.title === page.meta.title
                    ? section.title
                    : [page.meta.title, section.title].filter(Boolean).join(' · '),
              }))
            : [{ url: page.url, title: page.meta.title, exact: exact(page.excerpt) }],
        )
        .sort((a, b) => Number(b.exact) - Number(a.exact))
        .slice(0, 8);
      status.textContent = hits.length
        ? zh
          ? `显示 ${hits.length} 项`
          : `Showing ${hits.length} results`
        : zh
          ? '未找到中文结果。请缩短关键词或切换语言。'
          : 'No results in this language. Try fewer words or switch languages.';
      for (const page of hits) {
        const link = document.createElement('a');
        link.href = page.url;
        link.textContent = page.title || page.url;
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
