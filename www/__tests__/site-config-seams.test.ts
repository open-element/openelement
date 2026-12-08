/**
 * Root-config seam guards for the official Site (audit AUDIT-04).
 *
 * The six root configuration modules (www/openelement.config.ts,
 * www/vite.config.ts, www/site-config.ts, www/site-fonts.ts,
 * www/content-collections.ts, www/site-css.css) are read by more than one
 * system each. Three of those crossings are pinned here because they are
 * hand-maintained on both sides:
 *
 * 1. `www/site-css.css` role layer — the ONE top-level writer of the site role
 *    remap. The layer sits last in the authored sheet, so a token it declares
 *    may not be declared again in an earlier top-level block (that declaration
 *    is unreachable) and a media layer may not split its root-token remap over
 *    two blocks (the earlier one loses); a print remap of a theme-palette token
 *    carries the themed root selector, and the one paper remap of an
 *    OS-owned token precedes the forced-colors layers so the OS palette wins
 *    for a forced-colors reader who prints. The runtime probes that established
 *    the cascade (documentElement computed values equal the layer's values in
 *    both themes; forced-colors print reads Canvas) are recorded in the audit
 *    row; these tests pin the structure so the obsolete orderings cannot return.
 * 2. Site palette → package shadow hosts — the compiled `@openelement/ui`
 *    component sheets carry the package role table at `:host`, so the document
 *    role layer must enumerate every package host the site renders (and no
 *    host it does not): a host left out of the enumeration keeps the package
 *    palette inside its shadow tree.
 * 3. Article collection URL prefixes — `www/content-collections.ts` (build
 *    metadata), `www/app/site-ui/article-page-model.ts` (runtime canonicals,
 *    pager) and the Node tooling readers `www/tools/lib/site-lastmod.ts`
 *    (sitemap dates) and `www/tools/lib/site-retired.ts` (redirect fragment
 *    verification and baseline title collection) all read the collection URL
 *    mapping, and the generated route directory under `www/app/routes/` mirrors
 *    it. The URL facts must come from the ONE dependency-free declaration
 *    (www/lib/article-collection-routes.ts) and agree with the route files; a
 *    consumer that restates a prefix or enumerates the roster reds the guard.
 *
 * One portability pin rides along: `www/vite.config.ts` must convert the
 * `#site-ui` URL to a filesystem path (`URL.pathname` keeps the URL spelling,
 * which is not a path on Windows).
 */
import { expect, test } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { articleRoutePath } from '../app/site-ui/article-page-model.ts';
import { articleCollections } from '../content-collections.ts';
import {
  ARTICLE_COLLECTION_ROUTES,
  articleBehindRoute,
  type ArticleCollectionName,
} from '../lib/article-collection-routes.ts';
import { articleLastmodByRoute } from '../tools/lib/site-lastmod.ts';

const siteRoot = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const collectionNames = Object.keys(ARTICLE_COLLECTION_ROUTES) as ArticleCollectionName[];

interface CssBlock {
  /** The block's selector list (whitespace-normalized), or the at-rule prelude. */
  readonly selector: string;
  /** The enclosing at-rule prelude, or null for a top-level block. */
  readonly media: string | null;
  readonly tokens: readonly string[];
}

/** Custom-property declarations in one rule body (comments already stripped). */
function declaredTokens(body: string): string[] {
  return [...body.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((match) => match[1]!);
}

function parseCssBlocks(css: string): CssBlock[] {
  // Comment bodies mention custom properties in prose; they are not
  // declarations and must not register.
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const blocks: CssBlock[] = [];
  let media: string | null = null;
  let buffer = '';
  let index = 0;
  while (index < source.length) {
    const char = source[index]!;
    if (char === '{') {
      const header = buffer.trim();
      buffer = '';
      if (header.startsWith('@')) {
        media = header.replace(/\s+/g, ' ');
        index += 1;
        continue;
      }
      // A rule body: capture to its matching brace. The authored sheet has no
      // nested rules, but the depth counter keeps a future nested block honest.
      let depth = 1;
      let cursor = index + 1;
      let body = '';
      while (cursor < source.length && depth > 0) {
        const next = source[cursor]!;
        if (next === '{') depth += 1;
        else if (next === '}') depth -= 1;
        if (depth > 0) body += next;
        cursor += 1;
      }
      blocks.push({
        selector: header.replace(/\s+/g, ' '),
        media,
        tokens: declaredTokens(body),
      });
      index = cursor;
      continue;
    }
    if (char === '}') {
      media = null;
      index += 1;
      continue;
    }
    buffer += char;
    index += 1;
  }
  return blocks;
}

function selectorsOf(block: CssBlock): string[] {
  return block.selector.split(',').map((selector) => selector.trim());
}

function hasBareRootSelector(block: CssBlock): boolean {
  return selectorsOf(block).includes(':root');
}

const siteCss = readFileSync(join(siteRoot, 'site-css.css'), 'utf8');
const siteCssBlocks = parseCssBlocks(siteCss);

/** The one role-remap layer: root + host enumeration at the end of the sheet. */
function roleLayerBlock(): CssBlock {
  const matches = siteCssBlocks.filter(
    (block) =>
      block.media === null &&
      block.selector.includes('open-button') &&
      block.tokens.includes('--color-background'),
  );
  expect(
    matches.map((block) => block.selector),
    'exactly one role-remap layer',
  ).toHaveLength(1);
  return matches[0]!;
}

test('site-css: the role layer is the only top-level writer of the tokens it declares', () => {
  const role = roleLayerBlock();
  const roleTokens = [...new Set(role.tokens)];
  expect(roleTokens.length, 'the role layer declares tokens').toBeGreaterThan(0);

  const violations: string[] = [];
  for (const token of roleTokens) {
    for (const block of siteCssBlocks) {
      if (block === role || block.media !== null) continue;
      if (block.tokens.includes(token)) {
        violations.push(`${token} also declared by top-level block "${block.selector}"`);
      }
    }
  }
  expect(
    violations,
    'the role layer is last in the authored sheet: an earlier top-level declaration of one ' +
      'of its tokens is unreachable and must not be kept',
  ).toEqual([]);
});

test('site-css: a media layer remaps root tokens in exactly one block', () => {
  const mediaGroups = new Map<string, CssBlock[]>();
  for (const block of siteCssBlocks) {
    if (block.media === null) continue;
    const group = mediaGroups.get(block.media) ?? [];
    group.push(block);
    mediaGroups.set(block.media, group);
  }
  const violations: string[] = [];
  for (const [media, blocks] of mediaGroups) {
    const rootBlocks = blocks.filter(hasBareRootSelector);
    const owners = new Map<string, string[]>();
    for (const block of rootBlocks) {
      for (const token of new Set(block.tokens)) {
        const list = owners.get(token) ?? [];
        list.push(block.selector);
        owners.set(token, list);
      }
    }
    for (const [token, selectors] of owners) {
      if (selectors.length > 1) {
        violations.push(`${media}: ${token} remapped by ${selectors.length} root blocks`);
      }
    }
  }
  expect(
    violations,
    'under one media condition the later root block wins; earlier duplicate remaps are ' +
      'unreachable and must be removed rather than left as a second owner',
  ).toEqual([]);
});

test('site-css: a print token remap out-specifies the theme palette it overrides', () => {
  // The palette blocks use themed selectors (`:root[data-theme="light"]`,
  // specificity 0-2-0); a print remap that spells only a bare `:root` loses in
  // one theme and silently keeps the palette value on paper.
  const themePaletteTokens = new Set<string>();
  for (const block of siteCssBlocks) {
    if (block.media !== null) continue;
    if (!selectorsOf(block).some((selector) => selector.includes('data-theme'))) continue;
    for (const token of block.tokens) themePaletteTokens.add(token);
  }
  expect(themePaletteTokens.size, 'the theme palette blocks declare tokens').toBeGreaterThan(0);

  const violations: string[] = [];
  for (const block of siteCssBlocks) {
    if (block.media === null || !block.media.startsWith('@media print')) continue;
    const selectors = selectorsOf(block);
    for (const token of new Set(block.tokens)) {
      if (!themePaletteTokens.has(token)) continue;
      if (!selectors.includes(':root[data-theme]')) {
        violations.push(`${block.media}: ${token} remapped without :root[data-theme]`);
      }
    }
  }
  expect(
    violations,
    'a print remap of a theme-palette token must carry the themed root selector, or the ' +
      "palette's :root[data-theme=…] specifier wins on paper",
  ).toEqual([]);
});

test('site-css: a paper remap outside the final print layer yields to the OS palette', () => {
  // At equal specificity the LATER block wins. The final print layer is the
  // designed last word on paper colours, so tokens it remaps are exempt; a
  // token whose paper remap is NOT in that layer must instead lose to its
  // forced-colors remap, or a forced-colors reader who prints keeps the paper
  // value where the site claims the OS palette wins (the pre-fix cascade read
  // --site-panel-selected = white instead of Canvas).
  const printBlocks = siteCssBlocks
    .map((block, index) => ({ block, index }))
    .filter(({ block }) => block.media !== null && block.media.startsWith('@media print'));
  const finalPrint = printBlocks[printBlocks.length - 1];
  expect(finalPrint, 'the sheet declares a final print layer').toBeDefined();
  const finalPrintTokens = new Set(finalPrint!.block.tokens);
  const forced = siteCssBlocks
    .map((block, index) => ({ block, index }))
    .filter(
      ({ block }) =>
        block.media !== null &&
        block.media.startsWith('@media (forced-colors: active)') &&
        hasBareRootSelector(block),
    );
  expect(forced.length, 'the sheet remaps root tokens under forced colors').toBeGreaterThan(0);

  const violations: string[] = [];
  let pinned = 0;
  for (const { block: printBlock, index: printIndex } of printBlocks.slice(0, -1)) {
    if (!hasBareRootSelector(printBlock)) continue;
    for (const token of new Set(printBlock.tokens)) {
      // The final print layer owns the paper value for these tokens.
      if (finalPrintTokens.has(token)) continue;
      const owners = forced.filter(({ block }) => block.tokens.includes(token));
      if (owners.length === 0) continue;
      pinned += 1;
      for (const { index: forcedIndex } of owners) {
        if (forcedIndex < printIndex) {
          violations.push(
            `${token}: the paper remap at block "${printBlock.selector}" comes after its ` +
              'forced-colors remap and no later print layer re-states it',
          );
        }
      }
    }
  }
  // Anti-vacuity: the early paper remap of an OS-owned token is pinned today.
  expect(pinned, 'an early paper remap of an OS-owned token is pinned').toBeGreaterThan(0);
  expect(
    violations,
    'put the paper remap before the forced-colors layer: at equal specificity the OS palette must ' +
      'keep winning when a forced-colors reader prints',
  ).toEqual([]);
});

test('site-css: the role layer enumerates exactly the package hosts the site renders', () => {
  const manifest = JSON.parse(
    readFileSync(join(repoRoot, 'packages/ui/src/generated-manifest.json'), 'utf8'),
  ) as { declarations?: unknown };
  expect(Array.isArray(manifest.declarations), 'the ui package manifest declares components').toBe(
    true,
  );
  // Only shadow-root package components carry the role table at `:host` and
  // therefore need the document remap on the host element.
  const uiHostTags = new Set(
    (manifest.declarations as Array<{ tagName?: unknown; openElement?: { root?: unknown } }>)
      .filter(
        (declaration) =>
          typeof declaration.tagName === 'string' && declaration.openElement?.root === 'shadow',
      )
      .map((declaration) => declaration.tagName as string),
  );
  expect(
    uiHostTags.size,
    'the ui package manifest declares at least one shadow host',
  ).toBeGreaterThan(0);

  const rendered = new Set<string>();
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        // Generated content data is build output, not authored markup.
        if (entry.name === 'data') continue;
        walk(path);
        continue;
      }
      if (!entry.name.endsWith('.ts') && !entry.name.endsWith('.tsx')) continue;
      const source = readFileSync(path, 'utf8');
      for (const match of source.matchAll(/<([a-z][a-z0-9]*(?:-[a-z0-9]+)+)/g)) {
        if (uiHostTags.has(match[1]!)) rendered.add(match[1]!);
      }
    }
  };
  walk(join(siteRoot, 'app'));
  expect(rendered.size, 'the site renders at least one package host').toBeGreaterThan(0);

  const role = roleLayerBlock();
  const selectors = selectorsOf(role);
  const remapped = new Set(selectors.filter((selector) => uiHostTags.has(selector)));

  const missing = [...rendered].filter((tag) => !remapped.has(tag)).sort();
  const dead = [...remapped].filter((tag) => !rendered.has(tag)).sort();
  expect(
    missing,
    'a package host the site renders but the role layer does not enumerate keeps the package ' +
      'palette inside its shadow tree',
  ).toEqual([]);
  expect(
    dead,
    'a host enumerated but never rendered is dead remap CSS (and hides a host that was removed)',
  ).toEqual([]);
  // The root pair is the other half of the crossing: the bare :root carries
  // the pre-init document and :root[data-theme] out-specifies the shipped
  // @theme dark block at equal specificity by file order.
  expect(selectors, 'the role layer remaps the bare root').toContain(':root');
  expect(selectors, 'the role layer remaps the themed root').toContain(':root[data-theme]');
});

test('vite config: the #site-ui alias is a filesystem path, not a URL pathname', () => {
  // URL.pathname keeps the URL spelling (`/C:/…` on Windows); Vite resolves an
  // alias value as a filesystem path, so the config must convert the URL.
  const source = readFileSync(join(siteRoot, 'vite.config.ts'), 'utf8');
  const aliasLine = source.split('\n').find((line) => line.includes("'#site-ui':"));
  expect(aliasLine, '#site-ui alias declaration').toBeDefined();
  expect(aliasLine).toContain('fileURLToPath(');
  expect(aliasLine).toContain("'./app/site-ui'");
  expect(aliasLine, 'pathname keeps the URL spelling').not.toContain('.pathname');
  expect(existsSync(join(siteRoot, 'app/site-ui')), 'the alias target exists').toBe(true);
});

test('article collections: one declared URL mapping mirrored by routes and the runtime projection', () => {
  const routesRoot = join(siteRoot, 'app/routes');
  for (const collection of collectionNames) {
    const declared = ARTICLE_COLLECTION_ROUTES[collection];
    expect(articleCollections[collection].basePath, 'build config reads the one declaration').toBe(
      declared.basePath,
    );
    // The generated route directory is the file-based URL owner; it mirrors
    // the declared prefix.
    expect(declared.basePath, `www/app/routes/${collection} must serve this prefix`).toBe(
      `/${collection}`,
    );
    const routeFiles = readdirSync(join(routesRoot, collection)).filter((name) =>
      name.endsWith('.tsx'),
    );
    expect(
      routeFiles.length,
      `www/app/routes/${collection} declares article routes`,
    ).toBeGreaterThan(0);
    for (const file of routeFiles) {
      const slug = file.replace(/\.tsx$/, '');
      const served = slug === 'index' ? `/${collection}` : `/${collection}/${slug}`;
      const projected = articleRoutePath(collection, slug === 'index' ? collection : slug);
      expect(projected, `projected route for www/app/routes/${collection}/${file}`).toBe(served);
    }
  }

  // The guide overview is served by the Docs hub, not by a generated /guide
  // index route; the projection's root field must keep saying so.
  expect(ARTICLE_COLLECTION_ROUTES.guide.root).not.toBe(ARTICLE_COLLECTION_ROUTES.guide.basePath);
  expect(existsSync(join(routesRoot, 'guide/index.tsx')), 'no /guide overview route').toBe(false);
  expect(existsSync(join(routesRoot, 'docs/index.tsx')), 'the guide overview route exists').toBe(
    true,
  );
  expect(articleRoutePath('guide', 'guide')).toBe(ARTICLE_COLLECTION_ROUTES.guide.root);
});

const URL_MAP_CONSUMERS = [
  'www/content-collections.ts',
  'www/app/site-ui/article-page-model.ts',
  'www/tools/lib/site-lastmod.ts',
  'www/tools/lib/site-retired.ts',
] as const;

/** Drop comments so prose about a route is not read as a restated literal. */
function codeOnly(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
}

test('article collections: every consumer derives the URL map and the roster', () => {
  for (const name of URL_MAP_CONSUMERS) {
    const source = readFileSync(join(siteRoot, name.replace(/^www\//, '')), 'utf8');
    const code = codeOnly(source);
    expect(code, `${name} must read www/lib/article-collection-routes.ts`).toContain(
      'article-collection-routes',
    );
    // A restated route appears as a quoted path or a regex/template segment.
    // The collection roster is derived too: a hardcoded pair silently skips a
    // new collection.
    expect(code, `${name} must not enumerate the collection roster`).not.toMatch(
      /\['(?:guide|architecture)',\s*'(?:guide|architecture)'\]/,
    );
    for (const collection of collectionNames) {
      for (const route of Object.values(ARTICLE_COLLECTION_ROUTES[collection])) {
        const quoted = new RegExp(`['"\`]\\${route}`);
        const escaped = new RegExp(`\\\\${route.replace('/', '\\/')}`);
        expect(quoted.test(code), `${name} must not restate '${route}'`).toBe(false);
        expect(escaped.test(code), `${name} must not restate /${route} in a regex`).toBe(false);
      }
    }
  }
});

test('article collections: the reverse mapping derives from the one declaration', () => {
  for (const collection of collectionNames) {
    const { basePath, root } = ARTICLE_COLLECTION_ROUTES[collection];
    expect(articleBehindRoute(`${basePath}/probe-slug`), `${collection} article route`).toEqual({
      collection,
      slug: 'probe-slug',
    });
    if (root === basePath) {
      // The overview article's slug is the collection name.
      expect(articleBehindRoute(root), `${collection} overview route`).toEqual({
        collection,
        slug: collection,
      });
    } else {
      // The overview is served by another route builder, never by this map.
      expect(articleBehindRoute(root), `${collection} overview is not an article`).toBeNull();
    }
  }
  expect(articleBehindRoute('/')).toBeNull();
  expect(articleBehindRoute('/changelog')).toBeNull();
  expect(articleBehindRoute('/guide/foo/bar')).toBeNull();
});

test('article collections: the sitemap lastmod reader resolves every declared collection', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'site-lastmod-derived-'));
  try {
    const articles: Record<string, Record<string, string>> = {};
    const routes: string[] = [];
    const expected = new Map<string, string>();
    let index = 1;
    for (const collection of collectionNames) {
      const { basePath, root } = ARTICLE_COLLECTION_ROUTES[collection];
      const en = `2026-01-0${index}`;
      const zh = `2026-02-0${index}`;
      articles[`${collection}/probe-slug`] = { en, zh };
      routes.push(`${basePath}/probe-slug`, `/zh${basePath}/probe-slug`);
      expected.set(`${basePath}/probe-slug`, en);
      expected.set(`/zh${basePath}/probe-slug`, zh);
      if (root === basePath) {
        const rootEn = `2026-03-0${index}`;
        const rootZh = `2026-04-0${index}`;
        articles[`${collection}/${collection}`] = { en: rootEn, zh: rootZh };
        routes.push(root, `/zh${root}`);
        expected.set(root, rootEn);
        expected.set(`/zh${root}`, rootZh);
      }
      index += 1;
    }
    const manifestFile = join(dir, 'content-dates.json');
    await writeFile(manifestFile, JSON.stringify({ articles }));
    const map = await articleLastmodByRoute(routes, manifestFile);
    expect(Object.fromEntries(map)).toEqual(Object.fromEntries(expected));
  } finally {
    await rm(dir, { recursive: true });
  }
});
