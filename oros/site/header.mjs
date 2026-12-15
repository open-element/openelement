export function header({ lang }) {
  const zh = lang === 'zh';
  return `<div class="mast">
    <a class="brand" href="${zh ? '/zh/' : '/'}"><img src="/mark.svg" alt="" width="36" height="36">Oros</a>
    <a class="publisher" href="https://openelement.org/" lang="en">by openElement</a>
    <a class="source" href="https://github.com/open-element/openelement/tree/main/oros">${zh ? '查看源码' : 'Source code'}
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 13 13 3M4 3h9v9"/></svg>
    </a>
  </div>`;
}
