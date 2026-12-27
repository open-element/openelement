import type { PageProps } from '@openelement/router';
import { trustedHtml, type TrustedHtml } from '@openelement/element';
import { blogCopy, blogPath, formatBlogDate, siteUpdate } from '../../data/blog.ts';
import { siteHead } from '#site-ui/head.ts';
import { contentLocale } from '#site-ui/i18n.ts';
import { siteHref } from '#site-ui/site-url.ts';

export function BlogSiteUpdatePage(props: {
  title: string;
  summary: string;
  body: TrustedHtml;
  blogLabel: string;
  backToBlog: string;
  blogHref: string;
  published: string;
  publishedLabel: string;
}) {
  return (
    <article
      class='mx-auto w-full max-w-[44rem] px-5 pt-10 pb-20 sm:px-8 sm:pt-16'
      data-pagefind-body
    >
      <header class='border-b border-(--site-hairline) pb-5 sm:pb-6'>
        <a
          href={props.blogHref}
          class='inline-flex min-h-8 items-center text-sm text-(--site-muted) underline decoration-(--site-hairline-strong) underline-offset-4 hover:text-foreground hover:decoration-current max-sm:min-h-11 any-pointer-coarse:min-h-11'
          data-pagefind-ignore
        >
          {props.blogLabel}
        </a>
        <h1 class='mt-3 text-4xl leading-tight font-semibold tracking-[-0.03em] text-foreground sm:text-[2.75rem]'>
          {props.title}
        </h1>
        <p class='mt-4 text-base leading-relaxed text-(--site-ink-soft) sm:text-lg'>
          {props.summary}
        </p>
        <time
          datetime={props.published}
          class='mt-4 block font-mono text-sm tabular-nums text-(--site-muted)'
        >
          {props.publishedLabel}
        </time>
      </header>
      <div
        class='article-content mt-6 [&_p>a]:inline-flex [&_p>a]:min-h-8 max-sm:[&_p>a]:min-h-11 any-pointer-coarse:[&_p>a]:min-h-11'
        innerHTML={props.body}
        trustedHtml
      />
      <footer class='mt-8 border-t border-(--site-hairline) pt-4' data-pagefind-ignore>
        <a
          href={props.blogHref}
          class='inline-flex min-h-8 items-center text-sm text-(--site-muted) underline decoration-(--site-hairline-strong) underline-offset-4 hover:text-foreground hover:decoration-current max-sm:min-h-11 any-pointer-coarse:min-h-11'
        >
          {props.backToBlog}
        </a>
      </footer>
    </article>
  );
}

export const head = ({ locale }: PageProps) => {
  const article = siteUpdate[contentLocale(locale ?? 'en')];
  return siteHead({
    route: siteUpdate.path,
    locale,
    title: article.title,
    description: article.summary,
  });
};

function projectBlogSiteUpdatePageProps({ locale }: { locale: string }) {
  const language = contentLocale(locale ?? 'en');
  return {
    title: siteUpdate[language].title,
    summary: siteUpdate[language].summary,
    body: trustedHtml(siteUpdate[language].html),
    blogLabel: blogCopy[language].title,
    backToBlog: language === 'zh' ? '返回博客' : 'Back to Blog',
    blogHref: siteHref(blogPath, language),
    published: siteUpdate.published,
    publishedLabel: formatBlogDate(siteUpdate.published, language),
  };
}

export default function BlogSiteUpdatePageRoute({ locale }: PageProps) {
  const props = projectBlogSiteUpdatePageProps({ locale });
  return <BlogSiteUpdatePage {...props} />;
}
