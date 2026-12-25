/** Zero-JS server-rendered table of contents wrapped in the Lit T0 <open-page-rail> enhancer. */

export interface PageRailItem {
  id: string;
  href: string;
  label: string;
  depth: string;
}

export function PageRailOutline(props: { items: PageRailItem[]; locale: string }) {
  return (
    <open-page-rail>
      <div data-pagefind-ignore>
        <span id='page-outline-label' class='sr-only'>
          {props.locale === 'zh' ? <span>本页目录</span> : <span>On this page</span>}
        </span>
        <div class='hidden min-[901px]:block'>
          <nav class='grid gap-1' aria-labelledby='page-outline-label'>
            <a
              class='block py-1 pe-0 ps-3 text-muted-foreground text-sm leading-[1.45] no-underline border-s-2 border-s-transparent hover:text-foreground focus-visible:text-foreground aria-[current=location]:text-foreground aria-[current=location]:font-semibold aria-[current=location]:border-s-primary'
              href='#start'
            >
              {props.locale === 'zh' ? <span>概览</span> : <span>Overview</span>}
            </a>
            {props.items.map((item) => (
              <a
                key={item.id}
                class='block py-1 pe-0 ps-3 text-muted-foreground text-sm leading-[1.45] no-underline border-s-2 border-s-transparent hover:text-foreground focus-visible:text-foreground data-[depth=3]:ps-6 aria-[current=location]:text-foreground aria-[current=location]:font-semibold aria-[current=location]:border-s-primary'
                href={item.href}
                data-depth={item.depth}
              >
                {item.label}
              </a>
            ))}
          </nav>
        </div>
        <details class='block min-[901px]:hidden'>
          <summary
            id='page-outline'
            class='min-h-11 cursor-pointer scroll-mt-[calc(var(--nav-height)+1rem)] rounded-lg border border-border bg-(--surface-1) px-4 py-2 text-sm font-semibold text-foreground'
          >
            {props.locale === 'zh' ? <span>本页目录</span> : <span>On this page</span>}
          </summary>
          <nav class='grid gap-1 pt-3' aria-labelledby='page-outline-label'>
            <a
              class='block py-1 pe-0 ps-3 text-muted-foreground text-sm leading-[1.45] no-underline border-s-2 border-s-transparent hover:text-foreground focus-visible:text-foreground aria-[current=location]:text-foreground aria-[current=location]:font-semibold aria-[current=location]:border-s-primary'
              href='#start'
            >
              {props.locale === 'zh' ? <span>概览</span> : <span>Overview</span>}
            </a>
            {props.items.map((item) => (
              <a
                key={item.id}
                class='block py-1 pe-0 ps-3 text-muted-foreground text-sm leading-[1.45] no-underline border-s-2 border-s-transparent hover:text-foreground focus-visible:text-foreground data-[depth=3]:ps-6 aria-[current=location]:text-foreground aria-[current=location]:font-semibold aria-[current=location]:border-s-primary'
                href={item.href}
                data-depth={item.depth}
              >
                {item.label}
              </a>
            ))}
          </nav>
        </details>
      </div>
    </open-page-rail>
  );
}
