/**
 * S6-01 — the protocol `LocalePath` contract and the site's only implementation.
 *
 * The protocol declares `LocalePath` (`packages/protocol/src/framework.ts`), but
 * no framework package implements locale-path normalization any more: the
 * retired `@openelement/app` `/i18n` entry point took the implementation with
 * it, and the router deliberately does not expose an `/i18n` surface. The www
 * site owns the only implementation (`www/app/site-ui/i18n.ts`), so the audit
 * finding was "contract with no implementation/parity; www hand-copies".
 *
 * The resolution is registered as an accepted-documented seam: the contract
 * TYPE is not copied — www imports the protocol type through the element root's
 * public surface (`import type { LocalePath } from '@openelement/element'`), so
 * a contract change flows into the implementation's return type and the www app
 * typecheck (`check:routes-types`) reds on drift. This guard pins the other
 * half: the normalization semantics the contract stands for, and the
 * single-owner delegation of every site consumer to this implementation.
 */
import { globSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { normalizeLocalePath } from '../app/site-ui/i18n.ts';
import { localizePath, stripLocalePrefix } from '../app/site-ui/link.ts';
import { FLAT_ROUTES, siteHref } from '../app/site-ui/site-url.ts';
import { SITE_DEFAULT_LOCALE, SITE_LOCALES } from '../site-config.ts';

const WWW_ROOT = new URL('../', import.meta.url);
const EN = { locales: ['en', 'zh'], defaultLocale: 'en' };
const SITE_OPTIONS = { locales: [...SITE_LOCALES], defaultLocale: SITE_DEFAULT_LOCALE };

/** The contract's fields, in the contract's order. */
const CONTRACT_FIELDS = ['locale', 'path', 'localizedPath', 'isDefaultLocalePath'] as const;

test('the default locale path keeps the bare path', () => {
  expect(normalizeLocalePath('/', EN)).toEqual({
    locale: 'en',
    path: '/',
    localizedPath: '/',
    isDefaultLocalePath: true,
  });
  expect(normalizeLocalePath('/guide/getting-started', EN)).toEqual({
    locale: 'en',
    path: '/guide/getting-started',
    localizedPath: '/guide/getting-started',
    isDefaultLocalePath: true,
  });
});

test('a locale prefix is stripped into path and re-applied in localizedPath', () => {
  expect(normalizeLocalePath('/zh', EN)).toEqual({
    locale: 'zh',
    path: '/',
    localizedPath: '/zh',
    isDefaultLocalePath: false,
  });
  expect(normalizeLocalePath('/zh/guide/getting-started', EN)).toEqual({
    locale: 'zh',
    path: '/guide/getting-started',
    localizedPath: '/zh/guide/getting-started',
    isDefaultLocalePath: false,
  });
  // Trailing separators are not part of the normalized path.
  expect(normalizeLocalePath('/zh/', EN).path).toEqual('/');
  expect(normalizeLocalePath('/zh/guide/', EN).path).toEqual('/guide');
});

test('a non-locale first segment is a default-locale path, not a locale', () => {
  // `/fr/...` is a real path on a two-locale site: the default locale is the
  // caller's explicit input, never inferred from the first segment.
  expect(normalizeLocalePath('/fr/guide', EN)).toEqual({
    locale: 'en',
    path: '/fr/guide',
    localizedPath: '/fr/guide',
    isDefaultLocalePath: true,
  });
  // A path without a leading slash is normalized like one with it.
  expect(normalizeLocalePath('zh/guide', EN).path).toEqual('/guide');
  expect(normalizeLocalePath('zh/guide', EN).localizedPath).toEqual('/zh/guide');
});

test('an empty locale list falls back to the caller default, never array order', () => {
  // The fallback list is `[defaultLocale]`, so the site's own default prefix is
  // still recognized and stripped; nothing is inferred from array order.
  const result = normalizeLocalePath('/zh/guide', { locales: [], defaultLocale: 'zh' });
  expect(result).toEqual({
    locale: 'zh',
    path: '/guide',
    localizedPath: '/guide',
    isDefaultLocalePath: true,
  });
});

test('every result carries exactly the protocol contract fields', () => {
  for (const pathname of ['/', '/zh', '/zh/a/b', '/a/b', 'zh/a']) {
    const result = normalizeLocalePath(pathname, EN);
    expect(Object.keys(result)).toEqual([...CONTRACT_FIELDS]);
    expect(typeof result.locale).toEqual('string');
    expect(typeof result.path).toEqual('string');
    expect(typeof result.localizedPath).toEqual('string');
    expect(typeof result.isDefaultLocalePath).toEqual('boolean');
    // The two derived spellings agree by construction.
    expect(result.isDefaultLocalePath).toEqual(result.locale === EN.defaultLocale);
  }
});

test('www imports the protocol contract type instead of copying the interface', () => {
  const source = readFileSync(new URL('app/site-ui/i18n.ts', WWW_ROOT), 'utf8');
  // The contract is imported from the element root's public surface (which
  // re-exports `@openelement/protocol/framework` LocalePath) and aliased, so the
  // site carries no second declaration of the four fields.
  expect(source).toContain("from '@openelement/element'");
  expect(source).toContain('export type LocalePath = ProtocolLocalePath;');
  expect(source).not.toMatch(/interface LocalePath\b/u);
  expect(source).not.toMatch(/isDefaultLocalePath\s*:\s*boolean;/u);

  // The contract itself still exists in protocol (the alias cannot outlive it).
  const protocol = readFileSync(new URL('../packages/protocol/src/framework.ts', WWW_ROOT), 'utf8');
  expect(protocol).toMatch(/export interface LocalePath\b/u);
  for (const field of CONTRACT_FIELDS) expect(protocol).toContain(`${field}:`);
});

test('the protocol contract declares exactly the four reconciled fields', () => {
  const protocol = readFileSync(new URL('../packages/protocol/src/framework.ts', WWW_ROOT), 'utf8');
  const body = /export interface LocalePath \{([\s\S]*?)\n\}/u.exec(protocol)?.[1];
  expect(body, 'LocalePath interface body').toBeTruthy();
  const members = [...(body ?? '').matchAll(/^\s*([A-Za-z_$][\w$]*)\??:/gmu)].map(
    (match) => match[1],
  );
  // An EXTRA protocol field would be a contract change the site implementation
  // and this guard's field list never see; the set is pinned exactly.
  expect(members).toEqual([...CONTRACT_FIELDS]);
});

test('the protocol type reaches the site through the element public surface', () => {
  // The import in i18n.ts names `@openelement/element`, so the re-export chain
  // protocol → element public-contracts → element root must be intact: a dropped
  // link would fail the www typecheck late, but this pins the chain here.
  const publicContracts = readFileSync(
    new URL('../packages/element/src/public-contracts.ts', WWW_ROOT),
    'utf8',
  );
  expect(publicContracts).toMatch(
    /LocalePath,[\s\S]{0,400}from '@openelement\/protocol\/framework';/u,
  );
  const publicSurface = readFileSync(
    new URL('../packages/element/src/public-surface.ts', WWW_ROOT),
    'utf8',
  );
  expect(publicSurface).toMatch(/LocalePath,[\s\S]{0,400}from '\.\/public-contracts\.ts';/u);
});

test('no framework package implements locale-path normalization', () => {
  // The accepted-documented disposition says the site owns the ONLY
  // implementation because no framework package has one. If a package starts
  // implementing it, this finding's disposition must change, so the claim is
  // pinned instead of narrated.
  const packagesRoot = fileURLToPath(new URL('../packages/', WWW_ROOT));
  // Prune before traversal. Router fixtures link back to the workspace and
  // Vite can replace their dependency caches while this guard runs.
  const files = globSync('**/*.{ts,tsx}', {
    cwd: packagesRoot,
    exclude: [
      '**/node_modules/**',
      '**/__tests__/**',
      '**/__test_fixtures__/**',
      '**/__wtr__/**',
      '*/dist/**',
      '*/dist-*/**',
      '*/custom-dist/**',
    ],
  });
  expect(files).toContain(join('protocol', 'src', 'framework.ts'));
  const offenders = files
    .filter((file) =>
      /(?:function|const)\s+normalizeLocalePath\b/u.test(
        readFileSync(join(packagesRoot, file), 'utf8'),
      ),
    )
    .map((file) => file.replaceAll(sep, '/'));
  expect(offenders).toEqual([]);
});

test('every site consumer normalizes through the one implementation', () => {
  // Single-owner delegation: the four consumers import the helper instead of
  // splitting locale prefixes themselves.
  const consumers = [
    'app/site-ui/link.ts',
    'app/site-ui/site-url.ts',
    'app/site-ui/open-layout-navigation.ts',
    'tools/lib/site-sitemap.ts',
  ];
  for (const file of consumers) {
    const source = readFileSync(new URL(file, WWW_ROOT), 'utf8');
    expect(source, file).toMatch(/import \{[^}]*normalizeLocalePath[^}]*\} from '[^']*i18n\.ts';/u);
    // ...and actually CALL it (an import kept only for a type or a dead path
    // would satisfy the import check while the consumer hand-rolls its own).
    expect(source, file).toMatch(/normalizeLocalePath\(/u);
  }
});

test('the site link helpers round-trip through the contract', () => {
  // Consumer form: the two link helpers every page uses are the contract's
  // localizedPath/path fields in action.
  expect(localizePath('/guide/getting-started', 'zh')).toEqual('/zh/guide/getting-started');
  expect(localizePath('/guide/getting-started', 'en')).toEqual('/guide/getting-started');
  expect(localizePath('/', 'zh')).toEqual('/zh');
  expect(localizePath('https://example.test/x', 'zh')).toEqual('https://example.test/x');
  expect(stripLocalePrefix('/zh/guide/getting-started')).toEqual('/guide/getting-started');
  expect(stripLocalePrefix('/guide/getting-started')).toEqual('/guide/getting-started');
  // A bare two-letter segment that is not a declared locale is a real path.
  expect(stripLocalePrefix('/fr/guide')).toEqual('/fr/guide');
});

test('the outward URL builder spells locale prefixes exactly as the contract derives', () => {
  // Parity: the sitemap/canonical/hreflang outward URLs (siteHref) and the
  // contract's own localizedPath must agree on the prefix rule; the site's
  // trailing-slash canonicalization is the only admitted difference, and flat
  // routes are the one no-slash shape.
  for (const identity of ['/', '/404', '/docs', '/guide/getting-started']) {
    for (const locale of SITE_LOCALES) {
      const requested = `/${locale}${identity === '/' ? '' : identity}`;
      const { localizedPath } = normalizeLocalePath(requested, SITE_OPTIONS);
      const outward = siteHref(identity, locale);
      const expected =
        FLAT_ROUTES.has(identity) || localizedPath.endsWith('/')
          ? localizedPath
          : `${localizedPath}/`;
      expect(outward, `${identity} @ ${locale}`).toEqual(expected);
    }
  }
});
