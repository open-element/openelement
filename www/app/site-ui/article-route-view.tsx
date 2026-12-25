import type { ArticleViewProps } from './article-page-model.ts';
import { PageRailOutline } from './open-page-rail-outline.tsx';

export function ArticleRouteView(props: ArticleViewProps) {
  return (
    <div>
      <div hidden={props.articleHidden} data-pagefind-body>
        <open-reading-shell
          meta
          rail
          footer
          metadata={props.metadata}
          navigation={props.navigation}
          locale={props.locale}
        >
          <div slot='rail'>
            <PageRailOutline items={props.railItems} locale={props.locale} />
          </div>
          <div class='article-content' innerHTML={props.articleHtml} trustedHtml />
        </open-reading-shell>
      </div>
      {props.notFoundRows.map((row) => (
        <div
          key={row.key}
          class='relative mx-auto max-w-(--site-container-reading) px-4 pt-6 pb-10 wrap-break-word [word-break:normal] [background:linear-gradient(90deg,transparent,color-mix(in_srgb,var(--color-border)_20%,transparent),transparent)_top/100%_1px_no-repeat] min-[481px]:px-5 min-[481px]:pt-8 min-[481px]:pb-12 min-[901px]:px-6 min-[901px]:pt-[clamp(2rem,5vh,3.5rem)] min-[901px]:pb-[clamp(6rem,14vh,11rem)]'
          data-pagefind-ignore
        >
          <p class='my-2 font-mono text-(length:--text-6xl) leading-[1.72] text-muted-foreground'>
            404
          </p>
          <p class='my-2 text-sm leading-[1.72] text-foreground min-[901px]:text-(length:--text-base)'>
            {row.label}
          </p>
        </div>
      ))}
    </div>
  );
}
