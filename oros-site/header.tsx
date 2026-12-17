export function Identity(p: { home: string }) {
  return (
    <div class='oe-header-identity'>
      <a class='oe-brand' href={p.home}>
        <span class='oe-brand-mark' aria-hidden='true'></span>
        Oros
      </a>
      <a class='publisher' href='https://openelement.org/' lang='en'>
        by openElement
      </a>
    </div>
  );
}
export function Actions(p: { theme: string; source: string }) {
  return (
    <div class='oe-header-actions'>
      <button class='oe-theme-control' type='button' data-theme-toggle hidden aria-label={p.theme}>
        <svg
          width='16'
          height='16'
          viewBox='0 0 16 16'
          fill='none'
          stroke='currentColor'
          stroke-width='1.25'
          stroke-linecap='round'
          stroke-linejoin='round'
          aria-hidden='true'
        >
          <path class='moon' d='M14 9.1A6 6 0 0 1 6.9 2a6 6 0 1 0 7.1 7.1Z' />
          <g class='sun'>
            <circle cx='8' cy='8' r='3' />
            <path d='M8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3 3l1 1m8 8 1 1M3 13l1-1m8-8 1-1' />
          </g>
        </svg>
      </button>
      <a
        class='oe-header-repo'
        href='https://github.com/open-element/openelement/tree/main/oros'
        aria-label={p.source}
      >
        <svg width='20' height='20' viewBox='0 0 16 16' fill='currentColor' aria-hidden='true'>
          <path d='M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z' />
        </svg>
      </a>
    </div>
  );
}

export function SearchHelp(p: {
  empty: string;
  slow: string;
  retry: string;
  failure: string;
  resume: string;
  grouping: string;
  trouble: string;
  connection: string;
}) {
  return (
    <template id='search-help'>
      <p class='search-grouping'>{p.grouping}</p>
      <div class='search-failure' role='alert'>
        {p.failure}
        <button type='button'>{p.resume}</button>
      </div>
      <div class='search-help'>
        <div class='search-empty'>
          <span role='status'>{p.empty}</span>
          <details>
            <summary>{p.trouble}</summary>
            {p.connection}
            <button type='button'>{p.retry}</button>
          </details>
        </div>
        <div class='search-slow'>
          <span role='status'>{p.slow}</span>
          <button type='button'>{p.retry}</button>
        </div>
      </div>
    </template>
  );
}

export function header({ lang }: { lang: string }) {
  const zh = lang === 'zh';
  return (
    Identity({ home: zh ? '/zh/' : '/' }) +
    SearchHelp({
      empty: zh
        ? '试试更短的关键词，或切换到英文文档。'
        : 'Try fewer words or switch to the Chinese docs.',
      failure: zh
        ? '搜索加载失败。请检查网络连接后重试。'
        : 'Search could not load. Check your connection and try again.',
      resume: zh ? '重新搜索' : 'Retry search',
      grouping: zh
        ? '按页面计数，匹配的小节列在各页下方。'
        : 'Results count pages. Matching sections appear under each page.',
      trouble: zh ? '已知的页面也搜不到？' : 'Missing a page you know exists?',
      connection: zh
        ? '网络中断时，索引可能没有加载完整。请检查连接后重试。'
        : 'A network interruption may have stopped the index loading. Check your connection and try again.',
      slow: zh
        ? '搜索仍未完成。检查网络后刷新页面，或关闭搜索，从目录继续阅读。'
        : 'Still searching? Check your connection and reload, or close search to browse the sidebar.',
      retry: zh ? '刷新页面' : 'Reload page',
    }) +
    Actions({
      theme: zh ? '切换主题' : 'Switch theme',
      source: zh ? '在 GitHub 查看 Oros 源码' : 'Oros source on GitHub',
    })
  );
}
