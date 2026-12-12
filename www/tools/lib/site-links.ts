/**
 * Built-output internal link + fragment truth (#1159, B2.4).
 *
 * Walks www/dist HTML, resolves every internal href/src against the built
 * output tree and requires fragment targets (#id) to exist in the target
 * document. External links are out of scope here — the scheduled external
 * checker is deferred to Beta.3 (#1156, workflow-cap ruling).
 */

import { SITE_LOCALES, SITE_DEFAULT_LOCALE } from '../../site-config.ts';
import {
  type HtmlTag,
  attributeValue,
  findElements,
  findTags,
} from '../../../tools/lib/built-html.ts';

export interface LinkFailure {
  file: string;
  message: string;
}

/** Effective description length: CJK glyphs carry roughly twice the information density. */
function effectiveLength(text: string): number {
  const cjk = text.match(/[　-鿿豈-﫿]/g)?.length ?? 0;
  return text.length + cjk;
}

/** Extract a page's checks once; only compact facts and the source survive the scan. */
export function inspectPage(
  html: string,
  file: string,
  locales: readonly string[] = SITE_LOCALES,
  defaultLocale: string = SITE_DEFAULT_LOCALE,
) {
  const failures: LinkFailure[] = [];
  // Every fact below is read through the ONE built-HTML parser (audit S5-03):
  // the invariants are the declared element facts, not one serializer's byte
  // spelling or attribute order.
  const tags = findTags(html);
  const links = tags.filter((tag) => tag.name === 'link');
  const titles = findElements(html, 'title');
  if (titles.length !== 1) {
    failures.push({ file, message: `expected exactly one <title>, found ${titles.length}` });
  }
  // The boilerplate era shipped the bare site name as every page's title;
  // a real page title always says more than the brand.
  const titleText = titles[0]?.content ?? '';
  if (titleText === 'openElement' || titleText === '') {
    failures.push({ file, message: `boilerplate or empty <title> '${titleText}'` });
  }
  const metaDescription = tags.find(
    (tag) => tag.name === 'meta' && attributeValue(tag, 'name') === 'description',
  );
  const description =
    metaDescription === undefined ? undefined : attributeValue(metaDescription, 'content');
  if (description === undefined || effectiveLength(description) < 20) {
    failures.push({ file, message: 'missing or trivial meta description' });
  }
  const hasOgTitle = tags.some(
    (tag) =>
      tag.name === 'meta' &&
      attributeValue(tag, 'property') === 'og:title' &&
      (attributeValue(tag, 'content') ?? '') !== '',
  );
  if (!hasOgTitle) {
    failures.push({ file, message: 'missing og:title' });
  }
  // Error documents (404) deliberately carry no canonical/hreflang.
  const is404 = /(?:^|\/)404(?:\.html|\/index\.html)$/.test(file);
  if (!is404) {
    const canonical = links.some(
      (tag) =>
        attributeValue(tag, 'rel') === 'canonical' &&
        /^https:\/\/openelement\.org(?:\/|$)/u.test(attributeValue(tag, 'href') ?? ''),
    );
    if (!canonical) {
      failures.push({ file, message: 'missing canonical link' });
    }
    // Attribute order is the serializer's own (rel/href/hreflang since #1326);
    // the invariant is that the page declares an alternate carrying an href
    // for each locale, not the byte order of its attributes.
    for (const locale of locales) {
      const alternate = links.some(
        (tag) =>
          attributeValue(tag, 'rel') === 'alternate' &&
          attributeValue(tag, 'hreflang') === locale &&
          attributeValue(tag, 'href') !== undefined,
      );
      if (!alternate) {
        failures.push({ file, message: `missing hreflang alternate for '${locale}'` });
      }
    }
  }
  const first = file.split('/').filter(Boolean)[0];
  const locale = locales.includes(first) ? first : defaultLocale;
  const seo: BuiltPageSeo = { file, title: titleText, description: description ?? '', locale };
  return {
    html,
    seo,
    failures,
    links: extractBuiltLinks(file, html, tags),
    hasAnchor: indexAnchors(tags),
  };
}

export interface BuiltPageSeo {
  file: string;
  title: string;
  description: string;
  locale: string;
}

/**
 * Cross-page SEO invariants (#1307): within one locale, two distinct routes
 * must not share a <title> (the boilerplate era made every title identical).
 *
 * #1327: the zh-vs-boilerplate-description reconciliation was removed with
 * the boilerplate itself — page metadata is written exactly once now (the
 * route descriptor head, serialized at SSG time), so there is no site-wide
 * default description left in the output to reconcile against. Per-page
 * description presence/length stays asserted by findSeoFailures; locale
 * honesty of the copy is guarded by the i18n e2e suites (i18n-locale,
 * seo-meta).
 */
export function findCrossPageSeoFailures(pages: readonly BuiltPageSeo[]): LinkFailure[] {
  const failures: LinkFailure[] = [];
  const titleByLocale = new Map<string, Map<string, string>>();
  for (const page of pages) {
    if (page.title === '') continue;
    const titles = titleByLocale.get(page.locale) ?? new Map<string, string>();
    const existing = titles.get(page.title);
    if (existing !== undefined) {
      failures.push({
        file: page.file,
        message: `duplicate <title> '${page.title}' within locale '${page.locale}' (also ${existing})`,
      });
    } else {
      titles.set(page.title, page.file);
    }
    titleByLocale.set(page.locale, titles);
  }
  return failures;
}

export interface BuiltLink {
  from: string;
  raw: string;
  path: string;
  fragment: string;
  line: number;
}

/** Extract internal link targets from one built HTML document. */
function extractBuiltLinks(file: string, html: string, tags: readonly HtmlTag[]): BuiltLink[] {
  const links: BuiltLink[] = [];
  let line = 1;
  let newline = html.indexOf('\n');
  // The ONE built-HTML parser (audit S5-03): a real `href`/`src` attribute on
  // a start tag, whatever the quoting, never a `data-href=` substring.
  for (const tag of tags) {
    for (const name of ['href', 'src'] as const) {
      const raw = attributeValue(tag, name);
      if (raw === undefined || raw === '') continue;
      if (/^[a-z][a-z0-9+.-]*:/iu.test(raw) || raw.startsWith('//')) continue;
      while (newline !== -1 && newline < tag.start) {
        line++;
        newline = html.indexOf('\n', newline + 1);
      }
      const [path, ...fragmentParts] = raw.split('#');
      links.push({ from: file, raw, path: path!, fragment: fragmentParts.join('#'), line });
    }
  }
  return links;
}

/** Map a URL path to the built-output file that serves it, or null. */
export function resolveBuiltPath(path: string, exists: (file: string) => boolean): string | null {
  const clean = path.replace(/^\//, '').replace(/\/+$/, '');
  if (clean === '') return exists('index.html') ? 'index.html' : null;
  // Resolve real files first, then real directory routes (slugs may contain dots).
  // An extension-shaped suffix alone cannot distinguish a route from an asset.
  if (exists(clean)) return clean;
  const asRoute = `${clean}/index.html`;
  if (exists(asRoute)) return asRoute;
  const asFile = `${clean}.html`;
  return exists(asFile) ? asFile : null;
}

/** Index once per document, including legacy named anchors. */
function indexAnchors(tags: readonly HtmlTag[]): (fragment: string) => boolean {
  const anchors = new Set<string>();
  for (const tag of tags) {
    for (const key of ['id', 'name']) {
      const value = attributeValue(tag, key);
      if (value !== undefined) anchors.add(value);
    }
  }
  return (fragment) => {
    // Try the literal spelling first, including malformed percent escapes.
    if (anchors.has(fragment)) return true;
    if (!fragment.includes('%')) return false;
    try {
      return anchors.has(decodeURIComponent(fragment));
    } catch {
      return false;
    }
  };
}
