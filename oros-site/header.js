// Plain build-time HTML: Oros hands this to the page shell as trusted markup.
// Header controls are Basecoat components (`.btn`, data-variant/size,
// `.kbd`) composed with Tailwind utilities; the Starlight-inspired spacing
// and colors come from the Oros default theme tokens.

const themeIcon = `
<svg class="size-4" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path class="moon dark:hidden" d="M14 9.1A6 6 0 0 1 6.9 2a6 6 0 1 0 7.1 7.1Z" />
  <g class="sun hidden dark:inline">
    <circle cx="8" cy="8" r="3" />
    <path d="M8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3 3l1 1m8 8 1 1M3 13l1-1m8-8 1-1" />
  </g>
</svg>`;

const repositoryIcon = `
<svg class="size-5" width="20" height="20" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
  <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
</svg>`;

const searchIcon = `
<svg class="size-3.5" width="14" height="14" viewBox="0 0 18 18" fill="none" aria-hidden="true">
  <path d="M12.7549 11.255H11.9649L11.6849 10.985C12.6649 9.845 13.2549 8.365 13.2549 6.755C13.2549 3.165 10.3449 0.255005 6.75488 0.255005C3.16488 0.255005 0.254883 3.165 0.254883 6.755C0.254883 10.345 3.16488 13.255 6.75488 13.255C8.36488 13.255 9.84488 12.665 10.9849 11.685L11.2549 11.965V12.755L16.2549 17.745L17.7449 16.255L12.7549 11.255ZM6.75488 11.255C4.26488 11.255 2.25488 9.245 2.25488 6.755C2.25488 4.26501 4.26488 2.255 6.75488 2.255C9.24488 2.255 11.2549 4.26501 11.2549 6.755C11.2549 9.245 9.24488 11.255 6.75488 11.255Z" fill="currentColor" />
</svg>`;

export function Identity({ home }) {
  return `
<div class="oe-header-identity me-auto flex min-w-0 items-center gap-2">
  <a class="oe-brand inline-flex min-h-11 min-w-0 shrink-0 items-center gap-2 text-sm leading-[1.625] font-extrabold tracking-[-0.045em] whitespace-nowrap text-foreground no-underline max-[480px]:gap-1.5 max-[480px]:text-xs max-[399px]:gap-1" href="${home}">
    <span class="oe-brand-mark" aria-hidden="true"></span>
    Oros
  </a>
  <a class="publisher hidden min-h-11 items-center text-sm leading-5 text-muted-foreground no-underline hover:text-foreground hover:underline min-[801px]:inline-flex" href="https://openelement.org/" lang="en">by openElement</a>
</div>`;
}

export function Actions({ theme, source }) {
  return `
<div class="oe-header-actions flex shrink-0 items-center gap-1 max-[480px]:gap-0.5 max-[399px]:gap-px">
  <button class="oe-theme-control btn size-11 rounded-full border border-foreground/15 bg-transparent p-0 text-[var(--text)] hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2" data-variant="ghost" type="button" data-theme-toggle aria-label="${theme}" aria-pressed="false" title="${theme}">
    ${themeIcon}
  </button>
  <a class="oe-header-repo btn size-11 rounded-full p-0 text-[var(--text)] hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2" data-variant="ghost" href="https://github.com/open-element/openelement/tree/main/oros" aria-label="${source}" title="${source}">
    ${repositoryIcon}
  </a>
</div>`;
}

// The lazy search pill stays in the header, focused and clickable, while
// Pagefind's component UI loads on first intent (click, focus, hover or
// Ctrl/Cmd+K). It uses Basecoat's button + kbd components with Tailwind
// utilities; `site.css` hides the native `<pagefind-modal-trigger>` when the
// lazy control is enhanced so this button remains the sole invoker.
export function Search({ label }) {
  return `
<button type="button" class="oe-search-lazy btn h-11 w-[min(32vw,23rem)] shrink-0 justify-start gap-2 rounded-lg border border-input bg-background px-3.5 text-sm leading-5 font-normal text-muted-foreground hover:border-ring hover:bg-background hover:text-foreground focus-visible:ring-2 max-[800px]:w-11 max-[800px]:justify-center max-[800px]:border-transparent max-[800px]:bg-transparent max-[800px]:px-0" data-variant="ghost" data-search-lazy aria-haspopup="dialog" aria-label="${label} ⌘ K" aria-expanded="false">
  <span class="oe-search-lazy-icon inline-flex size-3.5 shrink-0 items-center justify-center" aria-hidden="true">${searchIcon}</span>
  <span class="oe-search-lazy-text flex-1 truncate text-start max-[800px]:hidden">${label}</span>
  <span class="oe-search-lazy-shortcut ms-2 inline-flex items-center gap-0.5 max-[800px]:hidden">
    <kbd class="kbd h-[18px] min-w-5 rounded-sm border border-input bg-accent px-1 text-[11px] leading-none font-medium text-foreground" data-search-mod>⌘</kbd>
    <kbd class="kbd h-[18px] min-w-5 rounded-sm border border-input bg-accent px-1 text-[11px] leading-none font-medium text-foreground">K</kbd>
  </span>
</button>
<span class="oe-search-alert" role="alert" data-search-alert></span>`;
}

export function SearchHelp(p) {
  return `
<template id="search-help">
  <p class="search-grouping">${p.grouping}</p>
  <div class="search-failure" role="alert">
    ${p.failure}
    <button type="button" class="btn h-auto min-h-11 px-1 text-sm font-normal text-accent-foreground" data-variant="link">${p.resume}</button>
  </div>
  <div class="search-help">
    <div class="search-empty">
      <span role="status">${p.empty}</span>
      <details>
        <summary>${p.trouble}</summary>
        ${p.connection}
        <button type="button" class="btn h-auto min-h-11 px-1 text-sm font-normal text-accent-foreground" data-variant="link">${p.retry}</button>
      </details>
    </div>
    <div class="search-slow">
      <span role="status">${p.slow}</span>
      <button type="button" class="btn h-auto min-h-11 px-1 text-sm font-normal text-accent-foreground" data-variant="link">${p.retry}</button>
    </div>
  </div>
</template>`;
}

export function header({ lang }) {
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
      theme: zh ? '深色模式' : 'Dark mode',
      source: zh ? '在 GitHub 查看 Oros 源码' : 'Oros source on GitHub',
    }) +
    Search({ label: zh ? '搜索文档' : 'Search docs' })
  );
}
