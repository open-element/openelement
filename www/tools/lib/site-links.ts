/**
 * Built-output internal link + fragment truth (#1159, B2.4).
 *
 * Walks www/dist HTML, resolves every internal href/src against the built
 * output tree and requires fragment targets (#id) to exist in the target
 * document. External links are out of scope here — the scheduled external
 * checker is deferred to Beta.3 (#1156, workflow-cap ruling).
 */

import { SITE_LOCALES } from '../../site-config.ts';
import { attributeValue, findElements, findTags } from '../../../tools/lib/built-html.ts';

export interface LinkFailure {
  file: string;
  message: string;
}

/** Effective description length: CJK glyphs carry roughly twice the information density. */
function effectiveLength(text: string): number {
  const cjk = text.match(/[　-鿿豈-﫿]/g)?.length ?? 0;
  return text.length + cjk;
}

/** Per-page SEO invariants checked over built HTML (#1159, strengthened #1307). */
export function findSeoFailures(html: string, file: string): LinkFailure[] {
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
    for (const locale of SITE_LOCALES) {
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
  return failures;
}

export interface BuiltPageSeo {
  file: string;
  title: string;
  description: string;
  locale: string;
}

/** Extract the comparable SEO fields from one built page. */
export function pageSeo(
  html: string,
  file: string,
  locales: readonly string[],
  defaultLocale: string,
): BuiltPageSeo {
  const first = file.split('/').filter(Boolean)[0];
  const locale = locales.includes(first) && first !== defaultLocale ? first : defaultLocale;
  const title = findElements(html, 'title')[0]?.content ?? '';
  const description = findTags(html).find(
    (tag) => tag.name === 'meta' && attributeValue(tag, 'name') === 'description',
  );
  return {
    file,
    title,
    description: description === undefined ? '' : (attributeValue(description, 'content') ?? ''),
    locale,
  };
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
export function extractBuiltLinks(file: string, html: string): BuiltLink[] {
  const links: BuiltLink[] = [];
  // The ONE built-HTML parser (audit S5-03): a real `href`/`src` attribute on
  // a start tag, whatever the quoting, never a `data-href=` substring.
  for (const tag of findTags(html)) {
    for (const name of ['href', 'src'] as const) {
      const raw = attributeValue(tag, name);
      if (raw === undefined || raw === '') continue;
      if (/^[a-z][a-z0-9+.-]*:/iu.test(raw) || raw.startsWith('//')) continue;
      const line = html.slice(0, tag.start).split('\n').length;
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

/**
 * True when the target document anchors the fragment.
 *
 * A URL fragment is percent-encoded while an `id` attribute is the text the
 * document carries, so comparing the two as written only works while every
 * anchor is ASCII. The first non-Latin heading — a zh translation's `#部署在代理之后`
 * arrives as `#%E9%83%A8%E7%BD%B2%E5%9C%A8%E4%BB%A3%E7%90%86%E4%B9%8B%E5%90%8E` —
 * made this report a perfectly good anchor as broken. Both spellings are tried,
 * and a fragment that is not valid percent-encoding is compared as written.
 */
export function anchorsFragment(html: string, fragment: string): boolean {
  const candidates = new Set([fragment]);
  try {
    candidates.add(decodeURIComponent(fragment));
  } catch {
    // Not percent-encoded: the literal form above is the only one to try.
  }
  for (const tag of findTags(html)) {
    const id = attributeValue(tag, 'id');
    if (id !== undefined && candidates.has(id)) return true;
    const name = attributeValue(tag, 'name');
    if (name !== undefined && candidates.has(name)) return true;
  }
  return false;
}
