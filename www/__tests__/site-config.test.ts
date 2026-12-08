/**
 * Canonical site locale configuration contract.
 *
 * These assertions guard the invariants that every derived consumer (Vite
 * i18n, link helpers, sitemap, redirects, head alternates) relies on; adding
 * a locale must stay a single edit in www/site-config.ts. The content-locale
 * selector (`www/app/site-ui/locale.ts`) is the one consumer that maps an
 * arbitrary route locale to a content record, so its derivation is pinned
 * here too — audit AUDIT-04 found it restating one built locale.
 */
import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { contentLocale } from '../app/site-ui/locale.ts';
import { isSiteLocale, SITE_DEFAULT_LOCALE, SITE_LOCALES } from '../site-config.ts';

test('site-config: locales are non-empty and unique', () => {
  expect(SITE_LOCALES.length > 0, 'the site must build at least one locale').toEqual(true);
  expect(new Set(SITE_LOCALES).size, 'duplicate locale entry').toEqual(SITE_LOCALES.length);
  for (const locale of SITE_LOCALES) {
    expect(/^[a-z]{2}(?:-[A-Za-z0-9]+)*$/.test(locale), `invalid locale tag: ${locale}`).toEqual(
      true,
    );
  }
});

test('site-config: the default locale is one of the built locales', () => {
  expect(SITE_LOCALES.includes(SITE_DEFAULT_LOCALE)).toEqual(true);
  expect(isSiteLocale(SITE_DEFAULT_LOCALE)).toEqual(true);
  expect(isSiteLocale('not-a-locale')).toEqual(false);
});

test('site-config: the content-locale selector derives every built locale', () => {
  // Every built locale must select its own content record; a selector with a
  // hardcoded locale would silently serve the default record for the others.
  for (const locale of SITE_LOCALES) {
    expect(contentLocale(locale), `${locale} must select its own content`).toBe(locale);
  }
  expect(contentLocale('not-a-locale')).toBe(SITE_DEFAULT_LOCALE);
});

test('site-config: the content-locale selector does not restate a built locale', () => {
  // The behavioural matrix above cannot see a hardcoded selector while the
  // built set is what the literal names; the source is the evidence.
  const source = readFileSync(new URL('../app/site-ui/locale.ts', import.meta.url), 'utf8');
  expect(source, 'the selector must read the config predicates').toContain('isSiteLocale');
  for (const locale of SITE_LOCALES) {
    for (const spelling of [`'${locale}'`, `"${locale}"`]) {
      expect(
        source.includes(spelling),
        `www/app/site-ui/locale.ts must not restate the built locale ${spelling}; derive it from www/site-config.ts`,
      ).toBe(false);
    }
  }
});

test('site-config: the layout sidecar carries no second locale owner', () => {
  // The generated-element sidecar reader proves property defaults as static
  // literals, so a locale default/list in app/layout.tsx could only be a
  // second spelling of www/site-config.ts. The layout reads the config module
  // directly instead (body fallback + builder list).
  const source = readFileSync(new URL('../app/layout.tsx', import.meta.url), 'utf8');
  expect(source, 'the layout reads the default locale from site-config').toContain(
    'SITE_DEFAULT_LOCALE',
  );
  expect(source, 'the layout reads the built locale set from site-config').toContain(
    'SITE_LOCALES',
  );
  expect(source, 'no restated locale default').not.toMatch(/locale:\s*\{\s*default:/);
  expect(source, 'no restated locale list prop').not.toMatch(/locales:\s*\{/);
  expect(source, 'the locale-set prop retired').not.toContain('props.locales');
});

test('site-config: the chrome builders do not derive the default from array order', () => {
  // A builder that takes localeList[0] as the default lets the caller's list
  // order silently decide which tree is unprefixed (audit AUDIT-04).
  const source = readFileSync(
    new URL('../app/site-ui/open-layout-navigation.ts', import.meta.url),
    'utf8',
  );
  expect(source, 'the builders read site-config').toContain('SITE_DEFAULT_LOCALE');
  expect(source, 'the array-order default derivation is retired').not.toContain('localeList[0]');
});

test('site-config: the chrome locale readers derive through the content-locale selector', () => {
  // The search and registry chrome map the <html lang> contract to a built
  // locale. A local two-value conditional restates the locale set and would
  // read a third built locale as English by name.
  for (const relative of [
    '../app/site-ui/open-search-shared.ts',
    '../app/site-ui/open-registry-lookup-controller.ts',
  ]) {
    const source = readFileSync(new URL(relative, import.meta.url), 'utf8');
    expect(source, `${relative} reads the shared selector`).toContain('contentLocale(');
    expect(source, `${relative} imports the shared selector`).toContain("from './locale.ts'");
    expect(source, `${relative} must not restate the locale set`).not.toMatch(
      /startsWith\('zh'\)|lang === 'zh' \? 'zh' : 'en'/,
    );
  }
});

test('site-config: the collection schema derives the content-locale default', () => {
  // The unsuffixed content file is the default locale's; a literal in the
  // collection schema would keep labelling English after the site default
  // moved (audit AUDIT-04 - the same second-owner class as the layout sidecar).
  const source = readFileSync(new URL('../content-collections.ts', import.meta.url), 'utf8');
  expect(source, 'the schema reads the default locale from site-config').toContain(
    'SITE_DEFAULT_LOCALE',
  );
  for (const locale of SITE_LOCALES) {
    for (const spelling of [`'${locale}'`, `"${locale}"`]) {
      expect(
        source.includes(spelling),
        `www/content-collections.ts must not restate the built locale ${spelling}`,
      ).toBe(false);
    }
  }
});
