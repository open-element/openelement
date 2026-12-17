import process from 'node:process';
import { checkPublishOutput } from '../../packages/router/src/vite/internal/publish-manifest.ts';
import { readdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { apiReference } from '../../www/app/data/_generated-reference.ts';
import { normalize as posixNormalize } from 'node:path/posix';
import { attributeValue, findElements, type HtmlTag, findTags } from '../lib/built-html.ts';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { emitSummary } from './checker-io.ts';
import { SITE_LOCALES, SITE_DEFAULT_LOCALE } from '../../www/app/site-ui/i18n.ts';

/**
 * Built-output internal link + fragment truth (#1159, B2.4).
 *
 * Walks www/dist HTML, resolves every internal href/src against the built
 * output tree and requires fragment targets (#id) to exist in the target
 * document. External links are out of scope here — the scheduled external
 * checker is deferred to Beta.3 (#1156, workflow-cap ruling).
 */

interface LinkFailure {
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

interface BuiltPageSeo {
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

interface BuiltLink {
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

/**
 * Built-output internal link/fragment gate (#1159, B2.4).
 *
 * Runs against www/dist after the build: every internal href/src must resolve
 * to a built file, every #fragment must anchor in the target document, and
 * every sitemap.xml URL must resolve. Fails closed — the acceptance bar is
 * zero broken internal links or fragments. External URLs are deliberately not
 * fetched (scheduled external checks are deferred to Beta.3 under #1156).
 *
 * Pagefind skip (#1307 adjudication): the walk skips pagefind/ because those
 * files are generated search-index artifacts (hashed fragment/index chunks),
 * not served documents — no page links into them and they carry no authored
 * anchors. Check every public export and custom element directly against
 * the built /reference documents in both locales.
 */

const SITE_DIST = 'www/dist';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

export async function checkBuiltLinks(dist = join(repoRoot, SITE_DIST)): Promise<LinkFailure[]> {
  const scanRoot =
    existsSync(join(dist, 'publish-manifest.json')) || existsSync(`${dist}-public`)
      ? checkPublishOutput(dist).root
      : dist;
  const failures: LinkFailure[] = [];
  const files = new Set<string>();
  const htmlFiles: string[] = [];
  for (const entry of await readdir(scanRoot, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    const entryPath = `${entry.parentPath}/${entry.name}`;
    const rel = entryPath.slice(scanRoot.length + 1);
    if (rel.split('/').includes('pagefind')) continue;
    files.add(rel);
    if (entryPath.endsWith('.html')) htmlFiles.push(entryPath);
  }
  htmlFiles.sort();
  const exists = (file: string) => files.has(file);
  const cache = new Map<string, ReturnType<typeof inspectPage>>();
  const readPage = async (file: string) => {
    const cached = cache.get(file);
    if (cached) return cached;
    const html = await readFile(join(scanRoot, file), 'utf8');
    const page = inspectPage(html, file);
    cache.set(file, page);
    return page;
  };

  const pages: BuiltPageSeo[] = [];
  for (const htmlFile of htmlFiles) {
    const relative = htmlFile.slice(scanRoot.length + 1);
    const page = await readPage(relative);
    failures.push(...page.failures);
    pages.push(page.seo);
    for (const link of page.links) {
      let target: string | null;
      if (link.path === '') {
        target = relative;
      } else if (link.path.startsWith('/')) {
        target = resolveBuiltPath(link.path, exists);
      } else {
        // Relative link: resolve against the page's directory, normalizing
        // '.'/'..' segments so self-references resolve to the page itself.
        const baseDir = relative.slice(0, relative.lastIndexOf('/') + 1);
        target = resolveBuiltPath(posixNormalize(`${baseDir}${link.path}`), exists);
      }
      if (target === null) {
        failures.push({
          file: `${link.from}:${link.line}`,
          message: `broken internal link '${link.raw}'`,
        });
        continue;
      }
      if (link.fragment !== '' && !(await readPage(target)).hasAnchor(link.fragment)) {
        failures.push({
          file: `${link.from}:${link.line}`,
          message: `broken fragment '#${link.fragment}' in '${link.path || relative}'`,
        });
      }
    }
  }

  // Sitemap URLs must resolve to built pages.
  if (exists('sitemap.xml')) {
    const sitemap = await readFile(join(scanRoot, 'sitemap.xml'), 'utf8');
    for (const match of sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)) {
      const url = match[1];
      const path = new URL(url).pathname;
      if (resolveBuiltPath(path, exists) === null) {
        failures.push({ file: 'sitemap.xml', message: `sitemap URL does not resolve: ${url}` });
      }
    }
  }

  // Cross-page SEO invariants (#1307): per-locale title uniqueness. The
  // single write path (#1327) removed the site-wide boilerplate description,
  // so there is nothing left to reconcile page output against.
  failures.push(...findCrossPageSeoFailures(pages));

  // Check for duplicate links within the article’s See also section, excluding chrome.
  const seeAlsoHeading = /<h2[^>]*id="(see-also|另见)"[^>]*>/;
  const sectionEnd = /<h2[\s>]|<footer[\s>]|<nav[\s>]|<aside[\s>]/;
  for (const htmlFile of htmlFiles) {
    const relative = htmlFile.slice(scanRoot.length + 1);
    const { html } = await readPage(relative);
    const heading = seeAlsoHeading.exec(html);
    if (!heading) continue;
    const afterHeading = html.slice(heading.index + heading[0].length);
    const boundary = afterHeading.search(sectionEnd);
    const section = boundary < 0 ? afterHeading : afterHeading.slice(0, boundary);
    const seenHrefs = new Set<string>();
    for (const anchor of findElements(section, 'a')) {
      const href = attributeValue(anchor, 'href');
      if (href === undefined || href === '') continue;
      if (seenHrefs.has(href)) {
        failures.push({ file: relative, message: `see-also links '${href}' twice` });
      }
      seenHrefs.add(href);
    }
  }

  // Every documented API anchor must resolve in both locales (#1307).
  for (const page of ['reference/index.html', 'zh/reference/index.html']) {
    if (!exists(page)) {
      failures.push({ file: page, message: 'built reference page is missing' });
      continue;
    }
    const { hasAnchor } = await readPage(page);
    const missing: { anchor: string; title: string }[] = [];
    for (const pkg of apiReference.packages) {
      for (const subpath of pkg.subpaths) {
        for (const { anchor, name } of subpath.exports) {
          if (!hasAnchor(anchor))
            missing.push({ anchor, title: `${name} (${pkg.name}/${subpath.label})` });
        }
      }
    }
    for (const { anchor, tag, className } of apiReference.elements) {
      if (!hasAnchor(anchor)) missing.push({ anchor, title: `<${tag}> (${className})` });
    }
    for (const { anchor, title } of missing.sort((a, b) => a.anchor.localeCompare(b.anchor))) {
      failures.push({
        file: page,
        message: `generated reference anchor '#${anchor}' (${title}) is not rendered`,
      });
    }
  }
  return failures;
}

if (import.meta.main) {
  const failures = await checkBuiltLinks();
  if (failures.length > 0) {
    console.error('Built-output link check failed:');
    for (const failure of failures) {
      console.error(`- ${failure.file}: ${failure.message}`);
    }
    process.exit(1);
  }
  emitSummary(`Built-output link check passed (${SITE_DIST}).`);
}
