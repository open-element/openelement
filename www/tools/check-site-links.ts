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
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attributeValue, findElements } from '../../tools/lib/built-html.ts';
import { normalize as posixNormalize } from 'node:path/posix';
import {
  inspectPage,
  type BuiltPageSeo,
  findCrossPageSeoFailures,
  type LinkFailure,
  resolveBuiltPath,
} from './lib/site-links.ts';
import { apiReference } from '../app/data/_generated-api-reference.ts';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import process from 'node:process';
import { checkPublishOutput } from '../../packages/router/src/vite/internal/publish-manifest.ts';

export const SITE_DIST = 'www/dist';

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
  console.log(`Built-output link check passed (${SITE_DIST}).`);
}
