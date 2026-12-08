import { trustedHtml, type TrustedHtml } from '@openelement/element';
import type { PageHead } from '@openelement/router';
import { ARTICLE_COLLECTION_ROUTES } from '../../lib/article-collection-routes.ts';
import { prepareArticle } from './article-body.ts';
import { siteHead } from './head.ts';
import { contentLocale } from './locale.ts';
import { siteHref } from './site-url.ts';
import type { ReadingMetadata } from './page-contract.ts';
import { getPage as getGuidePage, pages as guidePages } from '../data/_generated-guide-data.ts';
import {
  getPage as getArchitecturePage,
  pages as architecturePages,
} from '../data/_generated-architecture-data.ts';
import { contentMeta } from '../data/_generated-content-meta.ts';
import { sourceLineAppliesLabel, sourceLineNote, sourceLineStamp } from '../data/version.ts';

export type ArticleCollection = keyof typeof ARTICLE_COLLECTION_ROUTES;

export interface ArticlePageModel {
  notFoundClass: string;
  articleClass: string;
  slug: string;
  notFoundMessage: string;
  // The contract type is the single source (page-contract.ts); lede stays
  // required here because projectArticlePage always projects one.
  metadata: ReadingMetadata & { lede: string };
  navigation: {
    previous?: { href: string; label: string };
    next?: { href: string; label: string };
  };
  railItems: Array<{ id: string; href: string; label: string; depth: string }>;
  articleHtml: string;
}

const collectionShell = {
  // URL facts (basePath/root) come from the ONE declaration in
  // www/lib/article-collection-routes.ts; this module owns only the copy. The
  // guide breadcrumb names its landing page (/docs, the Docs hub — headerNav
  // agrees), not the /guide URL prefix.
  guide: { breadcrumb: { en: 'Docs', zh: '文档' }, ...ARTICLE_COLLECTION_ROUTES.guide },
  architecture: {
    breadcrumb: { en: 'Architecture', zh: '架构' },
    ...ARTICLE_COLLECTION_ROUTES.architecture,
  },
} as const;

const collectionData = {
  guide: { pages: guidePages, getPage: getGuidePage },
  architecture: { pages: architecturePages, getPage: getArchitecturePage },
};

/**
 * The route path serving an article: the collection overview article lives at
 * the collection root (`/architecture`, `/docs` — the shell root, not the
 * article basePath, so a future guide overview can never canonicalize to the
 * 404ing `/guide`), every other article at `basePath/slug`. One home for the
 * mapping (www/lib/article-collection-routes.ts) so head canonicals, the pager
 * and the generated sidebar can never point at a renamed-away URL.
 */
export function articleRoutePath(collection: ArticleCollection, slug: string): string {
  const shell = collectionShell[collection];
  return slug === collection ? shell.root : `${shell.basePath}/${slug}`;
}

export function emptyArticlePageModel(): ArticlePageModel {
  return {
    notFoundClass: 'container',
    articleClass: 'is-hidden',
    slug: '',
    notFoundMessage: '',
    metadata: { breadcrumb: '', title: '', lede: '' },
    navigation: {},
    railItems: [],
    articleHtml: '',
  };
}

/**
 * Content-route head (Beta.2.2, #1327): the route modules declare their head
 * as a resolver reading the same generated collection truth the body model
 * projects — title and lede come from the render-locale frontmatter, with the
 * English original as the fallback, exactly like the article body.
 */
export function articlePageHead(
  collection: ArticleCollection,
  slug: string,
  localeInput: string | undefined,
): PageHead {
  const locale = contentLocale(localeInput ?? 'en');
  const data = collectionData[collection];
  const page = data.getPage(slug, locale) ?? data.getPage(slug, 'en');
  return siteHead({
    route: articleRoutePath(collection, slug),
    locale,
    title: page?.frontmatter.title ?? slug,
    description: page?.frontmatter.lede ?? '',
  });
}

export function projectArticlePage(
  collection: ArticleCollection,
  slug: string,
  localeInput: string | undefined,
): ArticlePageModel {
  const locale = contentLocale(localeInput ?? 'en');
  const shell = collectionShell[collection];
  const data = collectionData[collection];
  const page = data.getPage(slug, locale) ?? data.getPage(slug, 'en');
  if (!page) {
    return {
      ...emptyArticlePageModel(),
      slug,
      notFoundMessage: locale === 'en' ? 'Page not found' : '未找到页面',
    };
  }

  const article = prepareArticle(
    // Version wording derives from release-state truth (data/version.ts):
    // stamps read "repository baseline" until the source line is published
    // to @alpha for every package, then rewrite themselves on the next build.
    // {{INSTALL_COMMAND}} is already resolved: the content generator
    // interpolates the create CLI's canonical string into the generated
    // collection data (#1414), so no copy of the flags exists to go stale.
    page.html
      .replaceAll('{{OPENELEMENT_VERSION}}', sourceLineAppliesLabel(locale))
      .replaceAll('{{SOURCE_LINE_NOTE}}', sourceLineNote(locale)),
    locale,
    // The reading shell owns <span id="start"> (open-reading-shell.tsx):
    // keep the allocator from handing that id to a "Start" heading.
    ['start'],
  );
  const ordered = data.pages
    .filter((candidate) => candidate.locale === 'en')
    .sort((a, b) => a.frontmatter.order - b.frontmatter.order);
  const index = ordered.findIndex((candidate) => candidate.slug === slug);
  const previous = index > 0 ? ordered[index - 1] : undefined;
  const next = index >= 0 && index < ordered.length - 1 ? ordered[index + 1] : undefined;
  const localizedTitle = (targetSlug: string): string =>
    (data.getPage(targetSlug, locale) ?? data.getPage(targetSlug, 'en'))?.frontmatter.title ??
    targetSlug;
  const navigationItem = (candidate: typeof previous) =>
    candidate
      ? {
          href: siteHref(articleRoutePath(collection, candidate.slug), locale),
          label: localizedTitle(candidate.slug),
        }
      : undefined;
  // Machine-derived freshness: the render locale's source-file stamp
  // from generated content meta. The 'uncommitted' sentinel hides the row
  // instead of showing a date that differs per machine.
  const stamp = contentMeta[`${collection}/${slug}`]?.[locale] ?? '';

  return {
    notFoundClass: 'container is-hidden',
    articleClass: '',
    slug,
    notFoundMessage: '',
    metadata: {
      breadcrumb: shell.breadcrumb[locale],
      breadcrumbHref: siteHref(shell.root, locale),
      title: page.frontmatter.title,
      lede: page.frontmatter.lede ?? '',
      // The version mark is the source-line stamp (never the bare
      // constant — version.ts:1-3 forbids claiming a published line while
      // SOURCE_LINE_PUBLISHED is false).
      updated: stamp === 'uncommitted' ? '' : stamp,
      version: sourceLineStamp(locale),
    },
    navigation: {
      previous: navigationItem(previous),
      next: navigationItem(next),
    },
    railItems: article.outline.map((item) => ({
      id: item.id,
      href: `#${item.id}`,
      label: item.label,
      depth: String(item.level ?? 2),
    })),
    articleHtml: article.html,
  };
}

/**
 * The article page's FLAT prop record — what a generated route module passes to
 * its own page component.
 *
 * The article shell used to be an `@element` class that derived these fields
 * with `computed` rows and rendered them from `this`. The page component is now
 * the route module's own server function, and a server function page's props are
 * a flat inline type literal (the lane refuses a nested model object: the sink
 * and the text Parts read `props.<field>` directly), so the derivation happens
 * HERE — once, in plain TypeScript — instead of in reactive rows.
 *
 * Two derivations moved with it, and both are behaviour-preserving:
 *
 *  - `articleHidden`: the corpus encodes visibility as the class tokens the
 *    generated bindings already carry (`articleClass` holds `'is-hidden'` for the
 *    not-found state). The template reads the token and re-delivers it as the
 *    native `hidden` attribute, so visibility stays a platform fact rather than a
 *    stylesheet rule.
 *  - `notFoundRows`: a zero-or-one list rather than a branch, because a branch
 *    element cannot interpolate text (OEC9012) and the fallback line is exactly
 *    this state's dynamic text. An empty list emits no markup at all, which is
 *    the WEB-002 fix — a valid page carries no "404" string in its textContent.
 *    A genuinely missing article renders the visible block with the model's
 *    message and slug.
 */
export type ArticleViewProps = {
  articleHidden: boolean;
  metadata: {
    breadcrumb: string;
    breadcrumbHref?: string;
    title: string;
    lede: string;
    updated?: string;
    version?: string;
  };
  navigation: {
    previous?: { href: string; label: string };
    next?: { href: string; label: string };
  };
  railItems: Array<{ id: string; href: string; label: string; depth: string }>;
  locale: string;
  articleHtml: TrustedHtml;
  notFoundRows: Array<{ key: string; label: string }>;
};

export function projectArticleView(
  collection: ArticleCollection,
  slug: string,
  localeInput: string | undefined,
): ArticleViewProps {
  const model = projectArticlePage(collection, slug, localeInput);
  return {
    articleHidden: model.articleClass.includes('is-hidden'),
    metadata: model.metadata,
    navigation: model.navigation,
    railItems: model.railItems,
    locale: contentLocale(localeInput ?? 'en'),
    // The body is a `prepareArticle` product of THIS request, never a value that
    // crossed a process boundary, so branding it here keeps the server-component
    // lane's trusted-HTML contract satisfied without engaging ADR-0182's
    // crossing exclusion.
    articleHtml: trustedHtml(model.articleHtml),
    notFoundRows: model.notFoundClass.includes('is-hidden')
      ? []
      : [{ key: 'not-found', label: `${model.notFoundMessage}: ${model.slug}` }],
  };
}
