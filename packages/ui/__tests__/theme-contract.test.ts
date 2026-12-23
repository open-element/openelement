/**
 * @openelement/ui — theme contract tests.
 *
 * Pins the single acceptance rule, the single preference/storage
 * representation and the idempotent single-writer contract that the pre-paint
 * script, the package toggle and the site appearance controls rely on
 * (seams.md: html[data-theme] broadcast). A regression here re-opens the
 * dual-owner seam: either the boot script and the runtime owners disagree
 * about the saved-value acceptance rule, the storage representation drifts, or
 * hydration writes a second time.
 */
import { expect, test } from 'vitest';
import {
  applyDocumentTheme,
  isSiteTheme,
  persistThemePreference,
  readThemePreference,
  resolveSiteTheme,
  resolveThemePreference,
  themePreferenceOf,
  THEME_STORAGE_KEY,
  type ThemeStorageHost,
} from '../src/theme-contract.ts';

test('accepts only the exact light/dark spellings', () => {
  expect(isSiteTheme('light')).toBe(true);
  expect(isSiteTheme('dark')).toBe(true);
  expect(isSiteTheme('Light')).toBe(false);
  expect(isSiteTheme('garbage')).toBe(false);
  expect(isSiteTheme('')).toBe(false);
  expect(isSiteTheme('system')).toBe(false);
  expect(isSiteTheme(null)).toBe(false);
  expect(isSiteTheme(undefined)).toBe(false);
});

test('one acceptance rule: exact saved value wins, otherwise system preference', () => {
  expect(resolveSiteTheme('light', false)).toBe('light');
  expect(resolveSiteTheme('dark', true)).toBe('dark');
  expect(resolveSiteTheme(null, true)).toBe('light');
  expect(resolveSiteTheme(null, false)).toBe('dark');
  // A stored `system` follows the device, exactly like a missing value.
  expect(resolveSiteTheme('system', true)).toBe('light');
  expect(resolveSiteTheme('system', false)).toBe('dark');
  // Legacy truthy garbage under the key must not reach data-theme.
  expect(resolveSiteTheme('garbage', true)).toBe('light');
  expect(resolveSiteTheme('garbage', false)).toBe('dark');
  expect(resolveSiteTheme('', false)).toBe('dark');
  expect(resolveSiteTheme(undefined, true)).toBe('light');
});

test('the preference alphabet normalizes every stored spelling once', () => {
  expect(themePreferenceOf('light')).toBe('light');
  expect(themePreferenceOf('dark')).toBe('dark');
  expect(themePreferenceOf('system')).toBe('system');
  expect(themePreferenceOf(null)).toBe('system');
  expect(themePreferenceOf(undefined)).toBe('system');
  expect(themePreferenceOf('')).toBe('system');
  expect(themePreferenceOf('Light')).toBe('system');
  expect(themePreferenceOf('garbage')).toBe('system');

  // The raw-value rule and the preference rule cannot disagree.
  for (const saved of ['light', 'dark', 'system', 'garbage', '', null, undefined]) {
    for (const prefersLight of [true, false]) {
      expect(resolveSiteTheme(saved, prefersLight)).toBe(
        resolveThemePreference(themePreferenceOf(saved), prefersLight),
      );
    }
  }
});

function storageHost(saved: string | null, throws?: { read?: boolean; write?: boolean }) {
  const writes: Array<readonly [string, string]> = [];
  const host: ThemeStorageHost = {
    localStorage: {
      getItem: (key: string) => {
        if (throws?.read === true) throw new Error('storage blocked');
        return key === THEME_STORAGE_KEY ? saved : null;
      },
      setItem: (key: string, value: string) => {
        if (throws?.write === true) throw new Error('storage blocked');
        writes.push([key, value]);
      },
    },
  };
  return { host, writes };
}

test('readThemePreference reads the one key through the host and fails open to system', () => {
  expect(readThemePreference(storageHost('light').host)).toBe('light');
  expect(readThemePreference(storageHost('dark').host)).toBe('dark');
  expect(readThemePreference(storageHost('system').host)).toBe('system');
  expect(readThemePreference(storageHost('garbage').host)).toBe('system');
  expect(readThemePreference(storageHost(null).host)).toBe('system');
  // Unavailable host, unavailable property, and a throwing getter all degrade
  // to the same policy instead of throwing at the consumer.
  expect(readThemePreference(undefined)).toBe('system');
  expect(readThemePreference(null)).toBe('system');
  expect(readThemePreference({} as ThemeStorageHost)).toBe('system');
  expect(readThemePreference(storageHost('light', { read: true }).host)).toBe('system');
  const blockedGetter: ThemeStorageHost = {
    get localStorage(): never {
      throw new Error('storage blocked');
    },
  };
  expect(readThemePreference(blockedGetter)).toBe('system');
});

test('persistThemePreference writes the one key and reports blocked storage', () => {
  const writable = storageHost(null);
  expect(persistThemePreference(writable.host, 'dark')).toBe(true);
  expect(writable.writes).toEqual([[THEME_STORAGE_KEY, 'dark']]);
  expect(persistThemePreference(writable.host, 'system')).toBe(true);
  expect(writable.writes).toEqual([
    [THEME_STORAGE_KEY, 'dark'],
    [THEME_STORAGE_KEY, 'system'],
  ]);

  // A blocked store is a policy result, not a thrown consumer failure.
  expect(persistThemePreference(storageHost(null, { write: true }).host, 'light')).toBe(false);
  expect(persistThemePreference(undefined, 'light')).toBe(false);
  expect(persistThemePreference(null, 'light')).toBe(false);
  expect(persistThemePreference({} as ThemeStorageHost, 'light')).toBe(false);
  const blockedGetter: ThemeStorageHost = {
    get localStorage(): never {
      throw new Error('storage blocked');
    },
  };
  expect(persistThemePreference(blockedGetter, 'light')).toBe(false);
});

test('a persisted preference round-trips through the same representation', () => {
  const writes = new Map<string, string>();
  const host: ThemeStorageHost = {
    localStorage: {
      getItem: (key) => writes.get(key) ?? null,
      setItem: (key, value) => {
        writes.set(key, value);
      },
    },
  };
  expect(readThemePreference(host)).toBe('system');
  for (const preference of ['light', 'dark', 'system'] as const) {
    expect(persistThemePreference(host, preference)).toBe(true);
    expect(readThemePreference(host)).toBe(preference);
  }
});

test('resolveThemePreference: explicit wins, system follows the device', () => {
  expect(resolveThemePreference('light', false)).toBe('light');
  expect(resolveThemePreference('dark', true)).toBe('dark');
  expect(resolveThemePreference('system', true)).toBe('light');
  expect(resolveThemePreference('system', false)).toBe('dark');
});

test('applyDocumentTheme is the one writer and is idempotent', () => {
  const attributes = new Map<string, string>();
  const style: { colorScheme?: string } = {};
  let writes = 0;
  const root = {
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => {
      writes++;
      attributes.set(name, value);
    },
    style,
  };

  expect(applyDocumentTheme(root, 'dark')).toBe(true);
  expect(attributes.get('data-theme')).toBe('dark');
  expect(style.colorScheme).toBeUndefined();
  expect(writes).toBe(1);

  // Hydration after pre-paint: the value is already in place, so this is a
  // no-op — no second DOM mutation on the document element.
  expect(applyDocumentTheme(root, 'dark')).toBe(false);
  expect(writes).toBe(1);

  expect(applyDocumentTheme(root, 'light')).toBe(true);
  expect(attributes.get('data-theme')).toBe('light');
  expect(style.colorScheme).toBeUndefined();
  expect(writes).toBe(2);
});

test('the storage key is the one both consumers read', () => {
  expect(THEME_STORAGE_KEY).toBe('open-theme');
});
