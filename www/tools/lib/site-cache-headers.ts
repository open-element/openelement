/**
 * Generate the Site's Cloudflare Pages `_headers` from the ONE framework cache
 * policy (S5-02).
 *
 * Before this module the policy had two owners: `packages/router/src/vite/
 * internal/static-cache.ts` decided cache control for the publish manifest and
 * every static HTTP answer, while `www/public/_headers` restated the immutable
 * rule by hand for the deployed edge. The two drifted in ways a human could
 * not keep in sync (content-hashed island chunks and the SSG view-transition
 * stylesheet were immutable per the framework but had no edge rule at all).
 *
 * The single source is now the verified publish manifest: the Router build
 * stamps `cacheControlFor(...)` into `dist/publish-manifest.json`, and this
 * module only translates that record into the host file. The directive
 * literals come from the framework owner, so the edge cannot spell them a
 * second time.
 *
 * What this module deliberately does NOT translate:
 * - `no-cache` for site-owned stable URLs (HTML documents, `llms.txt`,
 *   `favicon.svg`, ...) stays the host's default revalidation. Cloudflare
 *   Pages has no per-rule override semantics: when two rules match one
 *   request, their `Cache-Control` values are joined with a comma, which
 *   produces conflicting directives. A `/*` rule would therefore corrupt
 *   every immutable rule below it, so the generated file never carries one.
 * - Files under `client/` do get the framework's own stable rule: the unhashed
 *   client entry is `no-cache`, exactly like the static server answers it.
 * - Site-owned path policies that are NOT the framework's business (the
 *   document-chrome stylesheet, the social image, the search index and the
 *   redirect table) are declared in `SITE_CACHE_RULES` with their reasons and
 *   are the only rules this module adds on its own.
 */

import {
  IMMUTABLE_CACHE_CONTROL,
  REVALIDATE_CACHE_CONTROL,
} from '../../../packages/router/src/vite/internal/static-cache.ts';

/**
 * Cloudflare Pages applies at most 100 header rules per `_headers` file
 * (measured limit from its documentation). The build fails closed above this
 * instead of emitting a file the host would silently truncate.
 */
export const HEADERS_RULE_LIMIT = 100;

/** The framework tree whose whole policy the edge mirrors (see module doc). */
const CLIENT_OUTPUT_TREE = 'client/';

/** One `_headers` rule: a site-absolute path/pattern and its Cache-Control. */
export interface CacheHeaderRule {
  readonly path: string;
  readonly cacheControl: string;
}

interface HeaderSection {
  readonly comment: readonly string[];
  readonly rules: readonly CacheHeaderRule[];
}

/** The minimal manifest shape this translator consumes (a `PublicFiles` fits). */
export type CachePolicyFiles = ReadonlyMap<string, { readonly cacheControl: string }>;

/** Site-owned path policies outside the framework cache contract. */
const SITE_CACHE_RULES: readonly {
  readonly rule: CacheHeaderRule;
  readonly rationale: readonly string[];
}[] = [
  {
    rule: { path: '/assets/site-chrome.css', cacheControl: 'public, max-age=0, must-revalidate' },
    rationale: [
      'The document-chrome stylesheet keeps a stable URL across deployments, so the',
      'edge must revalidate it. max-age=0 + must-revalidate is the host spelling of the',
      "framework's no-cache for this site-owned file.",
    ],
  },
  {
    rule: { path: '/brand/og-default.png', cacheControl: 'public, max-age=604800' },
    rationale: [
      'The social image is referenced by absolute URL from every page head. Its name is',
      'stable, so it gets a week: long enough to be useful, short enough to replace.',
    ],
  },
  {
    rule: { path: '/pagefind/*', cacheControl: 'public, max-age=0, must-revalidate' },
    rationale: [
      'The search index is rebuilt on every deploy under unhashed names, so browsers',
      'must revalidate it each time.',
    ],
  },
  {
    rule: { path: '/_redirects', cacheControl: 'no-store' },
    rationale: [
      'The redirect table is read by the host per request, never by the browser; the',
      'edge should not store it at all.',
    ],
  },
];

function siteAbsolute(path: string): string {
  return `/${path}`;
}

function publicPaths(files: CachePolicyFiles): string[] {
  return [...files.keys()].sort();
}

function cacheControlOf(files: CachePolicyFiles, path: string): string {
  const entry = files.get(path);
  if (entry === undefined) throw new Error(`Cache policy input has no record for ${path}`);
  return entry.cacheControl;
}

/** True when every public file below `dir/` is content-hashed/immutable. */
function isFullyImmutable(files: CachePolicyFiles, paths: readonly string[], dir: string): boolean {
  const prefix = `${dir}/`;
  const below = paths.filter((path) => path.startsWith(prefix));
  return (
    below.length > 0 &&
    below.every((path) => cacheControlOf(files, path) === IMMUTABLE_CACHE_CONTROL)
  );
}

/** The shortest directory ancestor whose whole subtree is immutable, or undefined. */
function immutableCoverFor(
  files: CachePolicyFiles,
  paths: readonly string[],
  path: string,
): string | undefined {
  const segments = path.split('/');
  for (let depth = 1; depth < segments.length; depth += 1) {
    const dir = segments.slice(0, depth).join('/');
    if (isFullyImmutable(files, paths, dir)) return dir;
  }
  return undefined;
}

function isWildcardPath(path: string): boolean {
  return path.endsWith('/*');
}

/** Match one site-absolute public path against one rule path. */
export function ruleMatchesPath(rule: CacheHeaderRule, path: string): boolean {
  const absolute = siteAbsolute(path.replaceAll('\\', '/'));
  if (!isWildcardPath(rule.path)) return rule.path === absolute;
  return absolute.startsWith(rule.path.slice(0, -1));
}

/**
 * The Cache-Control the deployed edge would answer for one public path.
 *
 * `undefined` means no generated rule matches: the host's own default applies
 * (the documented site policy for stable, non-client URLs). A path matched by
 * two rules with different values throws, because Cloudflare Pages joins the
 * two values with a comma instead of replacing one — a conflict would ship a
 * `Cache-Control` header with contradictory directives.
 */
export function edgeCacheControlFor(
  rules: readonly CacheHeaderRule[],
  path: string,
): string | undefined {
  const matches = rules.filter((rule) => ruleMatchesPath(rule, path));
  if (matches.length === 0) return undefined;
  const values = new Set(matches.map((rule) => rule.cacheControl));
  if (values.size > 1) {
    throw new Error(
      `Cache header rules conflict for ${JSON.stringify(path)}: ` +
        `${[...values].map((value) => JSON.stringify(value)).join(' vs ')}; ` +
        'Cloudflare joins matching Cache-Control values instead of replacing one',
    );
  }
  return matches[0]!.cacheControl;
}

/**
 * Translate the verified publish manifest into the ordered `_headers` rule
 * sections. Deterministic: the same manifest always renders the same file.
 */
export function buildCacheHeaderSections(files: CachePolicyFiles): readonly HeaderSection[] {
  const paths = publicPaths(files);
  const immutablePaths = paths.filter(
    (path) => cacheControlOf(files, path) === IMMUTABLE_CACHE_CONTROL,
  );

  const wildcardDirs = new Set<string>();
  const exactImmutable: string[] = [];
  for (const path of immutablePaths) {
    const cover = immutableCoverFor(files, paths, path);
    if (cover === undefined) exactImmutable.push(path);
    else wildcardDirs.add(cover);
  }
  // A chosen cover makes every deeper cover redundant (its subtree is already
  // proven fully immutable and the wildcard spans it).
  const covers = [...wildcardDirs]
    .sort()
    .filter(
      (dir) => ![...wildcardDirs].some((other) => other !== dir && dir.startsWith(`${other}/`)),
    );

  const immutableRules: CacheHeaderRule[] = [
    ...covers.map((dir) => ({
      path: `${siteAbsolute(dir)}/*`,
      cacheControl: IMMUTABLE_CACHE_CONTROL,
    })),
    ...exactImmutable
      .sort()
      .map((path) => ({ path: siteAbsolute(path), cacheControl: IMMUTABLE_CACHE_CONTROL })),
  ];

  const stableClientRules: CacheHeaderRule[] = paths
    .filter(
      (path) =>
        path.startsWith(CLIENT_OUTPUT_TREE) &&
        cacheControlOf(files, path) === REVALIDATE_CACHE_CONTROL,
    )
    .map((path) => ({ path: siteAbsolute(path), cacheControl: REVALIDATE_CACHE_CONTROL }));

  const sections: HeaderSection[] = [
    {
      comment: [
        'Content-addressed browser output: the verified publish manifest classified these',
        'files immutable (the URL changes whenever the bytes do). `/client/assets/*` is a',
        'wildcard because every file the build emits in that tree is content-addressed; the',
        'other trees also carry stable files, so they are listed per file.',
      ],
      rules: immutableRules,
    },
    {
      comment: [
        'Stable client URLs: the framework static server answers `no-cache` for these, and',
        'the edge must revalidate them too rather than rely on a default.',
      ],
      rules: stableClientRules,
    },
    {
      comment: [
        'Site-owned rules (not framework policy): each one is a deliberate site decision',
        'with its reason next to it.',
      ],
      rules: SITE_CACHE_RULES.map((entry) => entry.rule),
    },
  ];

  const rules = sections.flatMap((section) => section.rules);
  const seen = new Set<string>();
  for (const rule of rules) {
    if (seen.has(rule.path)) throw new Error(`Duplicate cache header rule ${rule.path}`);
    seen.add(rule.path);
    if (rule.path === '/*') throw new Error('A catch-all header rule would corrupt per-path rules');
    if (!rule.path.startsWith('/'))
      throw new Error(`Header rule path must be absolute: ${rule.path}`);
  }
  if (rules.length > HEADERS_RULE_LIMIT) {
    throw new Error(
      `Generated ${rules.length} cache header rules, above the Cloudflare Pages limit of ` +
        `${HEADERS_RULE_LIMIT}; compress the immutable rule set before shipping`,
    );
  }

  // Defense in depth: no public path (and no exact site rule) may match two
  // values. The construction above is disjoint; a future site rule added under
  // a compressed immutable tree would violate it.
  const exactSitePaths = SITE_CACHE_RULES.filter((entry) => !isWildcardPath(entry.rule.path)).map(
    (entry) => entry.rule.path.slice(1),
  );
  for (const path of [...paths, ...exactSitePaths]) edgeCacheControlFor(rules, path);

  return sections;
}

/** The flattened rules, for consumers that only need the matching policy. */
export function cacheHeaderRules(files: CachePolicyFiles): readonly CacheHeaderRule[] {
  return buildCacheHeaderSections(files).flatMap((section) => section.rules);
}

/** Render the `_headers` file bytes for the verified publish manifest. */
export function renderCacheHeaders(files: CachePolicyFiles): string {
  const lines = [
    '# GENERATED FILE — do not edit.',
    '# Source: the verified publish manifest (dist/publish-manifest.json), written by the',
    '#   Router build and verified by checkPublishOutput; framework cache policy owned by',
    '#   packages/router/src/vite/internal/static-cache.ts.',
    '# Generator: www/tools/emit-site-headers.ts (regenerated on every site build).',
    '#',
    '# Cloudflare Pages reads this file from the build output root. It is the edge',
    '# translation of the framework cache policy, never a second copy: every immutable rule',
    '# names a file the manifest itself recorded as immutable, and the stable client entry',
    '# keeps the same no-cache value the framework static server answers.',
    '#',
    '# What is deliberately NOT here:',
    '#   - no `/*` rule: Cloudflare joins the Cache-Control values of two matching rules with',
    '#     a comma instead of replacing one, so a catch-all would corrupt every immutable',
    '#     rule and ship contradictory directives. HTML keeps the host revalidation policy.',
    '#   - no rule for other site-owned stable URLs (llms.txt, favicon.svg, robots.txt,',
    '#     sitemap.xml): the host default revalidation is this site’s policy for them.',
  ];
  for (const section of buildCacheHeaderSections(files)) {
    lines.push('', ...section.comment.map((line) => `# ${line}`));
    for (const rule of section.rules) {
      lines.push(rule.path, `  Cache-Control: ${rule.cacheControl}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

/** One parsed `_headers` rule (the documented file shape: path + indented headers). */
export interface ParsedHeaderRule {
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
}

/** Parse a `_headers` file, failing closed on shapes the host would not accept. */
export function parseHeaderRules(text: string): ParsedHeaderRule[] {
  const rules: ParsedHeaderRule[] = [];
  let current: { path: string; headers: Record<string, string> } | null = null;
  for (const [index, rawLine] of text.split('\n').entries()) {
    const line = rawLine.replace(/\s+$/u, '');
    if (line === '' || line.trimStart().startsWith('#')) continue;
    if (!/^\s/u.test(line)) {
      current = { path: line.trim(), headers: {} };
      if (!current.path.startsWith('/')) {
        throw new Error(`_headers: line ${index + 1} is not a site-absolute rule: '${line}'`);
      }
      rules.push(current);
      continue;
    }
    if (current === null) {
      throw new Error(`_headers: header line before any path: '${line}'`);
    }
    const match = /^\s+([A-Za-z-]+):\s*(.+)$/u.exec(line);
    if (!match) throw new Error(`_headers: unparsable line: '${line}'`);
    current.headers[match[1]!.toLowerCase()] = match[2]!.trim();
  }
  return rules;
}
