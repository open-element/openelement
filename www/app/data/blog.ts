import { collectionData } from './_generated-articles.ts';
import type { SiteLocale } from '../site-ui/i18n.ts';

export const blogPath = '/blog';
const slug = 'a-clearer-open-element-site';

function post(locale: SiteLocale) {
  const page = collectionData.blog.find((entry) => entry.slug === slug && entry.locale === locale);
  if (!page?.frontmatter.lede) throw Error('Missing blog translation: ' + locale);
  return { title: page.frontmatter.title, summary: page.frontmatter.lede, html: page.html };
}

export const siteUpdate = {
  path: `${blogPath}/${slug}`,
  published: '2026-11-27',
  en: post('en'),
  zh: post('zh'),
};

export const blogCopy = {
  en: {
    title: 'Blog',
    description: 'Dated notes on the openElement website and its documentation.',
    releaseNotes: 'Package release notes',
  },
  zh: {
    title: '博客',
    description: '记录 openElement 网站和文档的更新。',
    releaseNotes: '查看软件包发布说明',
  },
};

export function formatBlogDate(date: string, locale: SiteLocale): string {
  return new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en', {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).format(new Date(date));
}
