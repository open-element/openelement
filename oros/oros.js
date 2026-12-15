// Each control enhances already readable markup independently.
const zh = document.documentElement.lang.startsWith('zh');
if (navigator.clipboard?.writeText) {
  for (const code of document.querySelectorAll('main pre > code')) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'oros-copy';
    const label = zh ? '复制代码' : 'Copy code';
    button.setAttribute('aria-label', label);
    button.title = label;
    const feedback = document.createElement('span');
    feedback.setAttribute('role', 'status');
    button.append(feedback);
    let timer;
    button.onclick = async () => {
      try {
        await navigator.clipboard.writeText(code.textContent);
        feedback.textContent = zh ? '已复制' : 'Copied';
      } catch {
        feedback.textContent = zh ? '请手动复制' : 'Copy manually';
      }
      clearTimeout(timer);
      timer = setTimeout(() => (feedback.textContent = ''), 2500);
    };
    const pre = code.parentElement;
    const caption = pre.previousElementSibling;
    if (caption?.matches('figcaption')) caption.append(button);
    else pre.before(button);
  }
}

const chapters = document.querySelector('.oros-pages');
const desktop = matchMedia('(min-width: 50.001rem)');
const adaptChapters = () => (chapters.open = desktop.matches);
adaptChapters();
desktop.addEventListener('change', adaptChapters);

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

const dialog = document.querySelector('.oros-finder');
if (dialog) {
  const trigger = document.querySelector('.oros-search');
  const form = dialog.querySelector('form');
  const input = form.querySelector('input');
  const status = dialog.querySelector('[role=status]');
  const list = dialog.querySelector('ul');
  let request = 0;
  let submitted;
  dialog.onclose = () => {
    submitted = undefined;
  };
  trigger.hidden = false;
  if (/Mac|iPhone|iPad/.test(navigator.platform)) trigger.querySelector('kbd').textContent = '⌘ K';
  const showTopics = () => {
    status.textContent = zh ? '浏览文档' : 'Browse documentation';
    for (const topic of chapters.querySelectorAll('a')) {
      const row = document.createElement('li');
      row.append(topic.cloneNode(true));
      list.append(row);
    }
  };
  showTopics();
  trigger.onclick = () => {
    trigger.focus({ preventScroll: true });
    dialog.showModal();
    input.select();
  };
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (dialog.open) dialog.close();
      else trigger.click();
    }
  });
  form.querySelector('button').onclick = () => dialog.close();
  list.onclick = (event) => {
    if (event.target.closest('a')) dialog.close();
  };
  dialog.onkeydown = (event) => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      dialog.close();
      return;
    }
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    const links = [...list.querySelectorAll('a')];
    const i = links.indexOf(document.activeElement);
    const next = event.key === 'ArrowDown' ? links[i + 1] : i < 0 ? links.at(-1) : links[i - 1];
    (next ?? input).focus();
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    if (!input.value.trim()) return;
    submitted = request;
    list.querySelector('a[data-result]')?.click();
  };
  input.oninput = async () => {
    const id = ++request;
    const query = input.value.trim();
    list.replaceChildren();
    if (!query) return showTopics();
    status.textContent = zh ? '搜索中…' : 'Searching…';
    try {
      // An unindexed development build has no Pagefind module.
      const modulePath = './pagefind/pagefind.js';
      const engine = await import(/* @vite-ignore */ modulePath);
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
                excerpt: section.excerpt,
                title: section.title || page.meta.title,
                context:
                  section.title && section.title !== page.meta.title ? page.meta.title : undefined,
              }))
            : [{ url: page.url, title: page.meta.title, excerpt: page.excerpt }],
        )
        .map((hit) => ({ ...hit, rank: Number(exact(hit.excerpt)) }))
        .sort((a, b) => b.rank - a.rank)
        .slice(0, 8);
      status.textContent = hits.length
        ? zh
          ? `显示 ${hits.length} 项`
          : `Showing ${hits.length} ${hits.length === 1 ? 'result' : 'results'}`
        : zh
          ? '未找到中文结果。请缩短关键词或切换语言。'
          : 'No results in this language. Try fewer words or switch languages.';
      for (const page of hits) {
        const link = document.createElement('a');
        link.dataset.result = '';
        link.href = page.url;
        link.textContent = page.title || page.url;
        if (page.context) {
          const context = document.createElement('small');
          context.textContent = page.context;
          link.prepend(context);
        }
        if (page.excerpt) {
          // Treat indexed prose as text. Only Pagefind's match delimiters affect layout.
          const snippet = document.createElement('span');
          for (const [index, text] of page.excerpt.split(/<\/?mark>/).entries()) {
            if (index % 2) {
              const match = document.createElement('mark');
              match.textContent = text;
              snippet.append(match);
            } else snippet.append(text);
          }
          link.append(snippet);
        }
        const row = document.createElement('li');
        row.append(link);
        list.append(row);
      }
      if (dialog.open && submitted === id) list.querySelector('a')?.click();
    } catch {
      if (id !== request) return;
      list.replaceChildren();
      showTopics();
      status.textContent = zh
        ? '搜索不可用，请浏览以下目录。'
        : 'Search unavailable. Browse the topics below.';
    }
  };
}
