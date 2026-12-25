/** Translate the Router's publish manifest to Cloudflare Pages rules. */
export const HEADERS_RULE_LIMIT = 100;
export type CachePolicyFiles = ReadonlyMap<string, { readonly cacheControl: string }>;
interface Policy {
  IMMUTABLE_CACHE_CONTROL: string;
  REVALIDATE_CACHE_CONTROL: string;
}
interface CacheHeaderRule {
  path: string;
  cacheControl: string;
}

export function ruleMatchesPath(rule: CacheHeaderRule, path: string) {
  const absolute = '/' + path.replaceAll('\\', '/');
  return rule.path.endsWith('/*')
    ? absolute.startsWith(rule.path.slice(0, -1))
    : absolute === rule.path;
}

export function edgeCacheControlFor(rules: readonly CacheHeaderRule[], path: string) {
  const matches = rules.filter((rule) => ruleMatchesPath(rule, path));
  // Pages joins overlapping values rather than overriding the first.
  if (matches.length > 1) throw Error('Cache header rules conflict for ' + path);
  return matches[0]?.cacheControl;
}

export function cacheHeaderRules(
  files: CachePolicyFiles,
  policy: Policy,
  custom: Record<string, string>,
) {
  const { IMMUTABLE_CACHE_CONTROL: immutable, REVALIDATE_CACHE_CONTROL: stable } = policy;
  const mixed = new Set<string>();
  const covers = new Set<string>();
  const exact: string[] = [];
  const client: string[] = [];
  // Any ancestor containing a stable file cannot use an immutable wildcard.
  for (const [path, file] of files) {
    if (file.cacheControl === immutable) continue;
    for (let i = path.indexOf('/'); i >= 0; i = path.indexOf('/', i + 1))
      mixed.add(path.slice(0, i));
    if (path.startsWith('client/') && file.cacheControl === stable) client.push(path);
  }
  for (const [path, file] of files) {
    if (file.cacheControl !== immutable) continue;
    let i = path.indexOf('/');
    while (i >= 0 && mixed.has(path.slice(0, i))) i = path.indexOf('/', i + 1);
    if (i < 0) exact.push(path);
    else covers.add(path.slice(0, i));
  }
  const rules = [
    ...[...covers].sort().map((dir) => ({ path: '/' + dir + '/*', cacheControl: immutable })),
    ...exact.sort().map((path) => ({ path: '/' + path, cacheControl: immutable })),
    ...client.sort().map((path) => ({ path: '/' + path, cacheControl: stable })),
    ...Object.entries(custom).map(([path, cacheControl]) => ({ path, cacheControl })),
  ];
  if (rules.length > HEADERS_RULE_LIMIT)
    throw Error('Cache rules exceed Cloudflare Pages limit of ' + HEADERS_RULE_LIMIT);
  for (const rule of rules) {
    if (
      !rule.path.startsWith('/') ||
      rule.path === '/*' ||
      /[\r\n]/.test(rule.path + rule.cacheControl)
    )
      throw Error('Invalid cache header rule ' + rule.path);
    edgeCacheControlFor(rules, rule.path.slice(1));
  }
  for (const path of files.keys()) edgeCacheControlFor(rules, path);
  return rules;
}

export const DEFAULT_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

export function renderCacheHeaders(
  files: CachePolicyFiles,
  policy: Policy,
  custom: Record<string, string>,
  security?: Readonly<Record<string, string>>,
) {
  const lines = ['# GENERATED FILE — do not edit.'];
  if (security && Object.keys(security).length > 0) {
    lines.push('/*');
    for (const [name, value] of Object.entries(security)) {
      if (/[\r\n]/.test(name + value) || !/^[A-Za-z-]+$/.test(name)) {
        throw Error('Invalid security header ' + name);
      }
      lines.push(`  ${name}: ${value}`);
    }
  }
  for (const rule of cacheHeaderRules(files, policy, custom))
    lines.push(rule.path, '  Cache-Control: ' + rule.cacheControl);
  return lines.join('\n') + '\n';
}
