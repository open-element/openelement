import { expect, test } from 'vitest';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { renderThemeInit } from '../../tools/repo/generate-theme-init.ts';
import {
  persistThemePreference,
  readThemePreference,
  resolveThemePreference,
  themePreferenceOf,
  THEME_STORAGE_KEY,
  type ThemeStorageHost,
} from '../../packages/ui/src/theme-contract.ts';

/**
 * The theme consumers share the same acceptance rule, the same persisted
 * preference representation (key, normalization and blocked-storage policy)
 * and the same document attribute writer, including the classic pre-paint
 * artifact. The static assertions here pin that the package toggle and the site
 * appearance controls never name localStorage themselves — direct,
 * optional-chained or aliased spellings are all probed — and never copy the
 * storage key or the acceptance rule, so the contract's accessors are their
 * only route to the persisted preference.
 *
 * The resolution matrix below pins the CONTRACT's answer over one storage
 * state; it is not a second implementation of the runtime owners. Their
 * consumer forms run in a real browser in `www/e2e/theme-seam-consumer.spec.ts`
 * (exactly one pre-paint mutation, a saved preference wins, the toggle click
 * repaints), `www/e2e/theme-system.spec.ts` (the toggle persists) and
 * `www/e2e/site-shell-behaviors.spec.ts` (the localized site controls' pressed
 * state). The pre-paint artifact is executed against the same contract matrix
 * in `tools/repo/generate-theme-init.test.ts`, which also pins
 * `data-theme-mode`.
 */
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const THEME_CONTRACT_SOURCE = readFile(
  new URL('../../packages/ui/src/theme-contract.ts', import.meta.url),
  'utf8',
);
const THEME_INIT_SOURCE = readFile(new URL('../public/theme-init.js', import.meta.url), 'utf8');
const THEME_TOGGLE_SOURCE = readFile(
  new URL('../../packages/ui/src/open-theme-toggle.tsx', import.meta.url),
  'utf8',
);
const SITE_MENU_SOURCE = readFile(
  new URL('../app/site-ui/open-site-menu-controller.ts', import.meta.url),
  'utf8',
);

/**
 * Every spelling by which a consumer could read or write the persisted
 * preference itself: a direct access, an optional-chained access, a computed
 * access, or an alias bound to a localStorage object and then used
 * (`const store = doc.defaultView?.localStorage; store?.getItem(…)`). This is
 * the probe the earlier `localStorage?.getItem` regex missed: `?.` before the
 * accessor and a captured alias both have to be caught.
 */
function persistedPreferenceAccesses(source: string): string[] {
  const hits: string[] = [];
  const direct = [
    /localStorage\s*(?:\?\.|\.)\s*(?:getItem|setItem)\s*\(/g,
    /localStorage\s*\[\s*['"](?:getItem|setItem)['"]\s*\]/g,
  ];
  for (const pattern of direct) {
    for (const match of source.matchAll(pattern)) hits.push(match[0]);
  }
  for (const match of source.matchAll(
    /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*[^;\n]*\blocalStorage\b[^;\n]*/g,
  )) {
    const alias = match[1]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (const pattern of [
      new RegExp(`\\b${alias}\\s*(?:\\?\\.|\\.)\\s*(?:getItem|setItem)\\b`, 'g'),
      new RegExp(`\\b${alias}\\s*\\[\\s*['"](?:getItem|setItem)['"]`, 'g'),
    ]) {
      for (const hit of source.matchAll(pattern)) hits.push(hit[0]);
    }
  }
  return hits;
}

test('the storage-access probe catches direct, optional-chained and aliased spellings', () => {
  for (const probe of [
    "localStorage.getItem('open-theme')",
    "doc.defaultView?.localStorage?.getItem('open-theme')",
    "const store = doc.defaultView?.localStorage; store?.getItem('open-theme')",
    "window.localStorage.setItem('open-theme', 'dark')",
    "const store = window.localStorage; store['getItem']('open-theme')",
  ]) {
    expect(persistedPreferenceAccesses(probe), probe).not.toEqual([]);
  }
  // The contract route is not a storage access.
  expect(
    persistedPreferenceAccesses('const preference = readThemePreference(globalThis);'),
  ).toEqual([]);
});

/** A writable storage host with the browser's localStorage surface. */
function storageHost(saved: string | null = null): ThemeStorageHost {
  const values = new Map<string, string>();
  if (saved !== null) values.set(THEME_STORAGE_KEY, saved);
  return {
    localStorage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
    },
  };
}

/** The boot script's call sequence (mirrors generate-theme-init.ts; the
 * artifact itself is EXECUTED in `generate-theme-init.test.ts`). */
function prePaintTheme(saved: string | null, prefersLight: boolean): string {
  return resolveThemePreference(themePreferenceOf(saved), prefersLight);
}

/** The toggle's init call sequence. */
function toggleTheme(saved: string | null, prefersLight: boolean): string {
  return resolveThemePreference(readThemePreference(storageHost(saved)), prefersLight);
}

/** The site controller's paint call sequence (stored mode, device theme for
 * `system`). */
function controllerTheme(saved: string | null, prefersLight: boolean): string {
  const preference = readThemePreference(storageHost(saved));
  return resolveThemePreference(preference, prefersLight);
}

test('the theme contract is import-free and owns the one acceptance rule', async () => {
  const contract = await THEME_CONTRACT_SOURCE;

  // The pre-paint artifact is transpiled standalone: an import here cannot be
  // carried by the classic script and would break first paint.
  expect(contract).not.toMatch(/^\s*import\s/m);
  expect(contract).not.toMatch(/\brequire\s*\(/);
  // The strict saved-value acceptance rule lives once, here.
  expect(contract).toContain("value === 'light'");
  expect(contract).toContain("value === 'dark'");
  expect(contract).toMatch(/prefersLight\s*\?\s*'light'\s*:\s*'dark'/);
  // The one storage key and the one persistence representation both owners
  // use live here, not in a consumer.
  expect(contract).toContain("'open-theme'");
  expect(contract).toContain('readThemePreference');
  expect(contract).toContain('persistThemePreference');
});

test('the pre-paint artifact is the generator output, byte for byte', async () => {
  const onDisk = await THEME_INIT_SOURCE;
  const regenerated = await renderThemeInit(repoRoot);

  expect(onDisk, 'www/public/theme-init.js must be regenerated from theme-contract.ts').toBe(
    regenerated,
  );
  expect(onDisk.split('\n')[0]).toContain('GENERATED FILE');
  // Exactly one write site for the attribute survives in the derived artifact.
  expect((onDisk.match(/setAttribute\('data-theme'/g) ?? []).length).toBe(1);
  // The pre-paint consumer reaches the persisted preference through the
  // contract accessor and seeds the three-state marker from the SAME normalized
  // preference the controller reads back (no shell-local `saved === 'light'`
  // copy; generate-theme-init.test.ts executes the artifact over the matrix).
  expect(onDisk).toContain('contract.readThemePreference(globalThis)');
  expect(onDisk).toContain('dataset.themeMode = preference');
  // The no-preference default stays 'dark' — the toggle's documented default.
  expect(onDisk).toMatch(/prefersLight\s*\?\s*'light'\s*:\s*'dark'/);
});

test('the toggle delegates storage, resolution and the document write to the contract', async () => {
  const toggle = await THEME_TOGGLE_SOURCE;

  // A generated component receives its host, so the document write goes
  // through `host.ownerDocument`; the contract remains the only writer.
  expect(toggle).toMatch(/applyDocumentTheme\(\s*[\w.]*documentElement\s*,/);
  expect(toggle, 'the toggle must not write html[data-theme] itself').not.toMatch(
    /documentElement\.setAttribute\(\s*'data-theme'/,
  );
  // The preference read/write representation is the contract's; the consumer
  // only names the host. Direct, optional-chained and aliased storage spellings
  // are all probed.
  expect(toggle).toContain('readThemePreference(');
  expect(toggle).toContain('persistThemePreference(');
  expect(persistedPreferenceAccesses(toggle), 'toggle must not touch localStorage').toEqual([]);
  // The acceptance rule is not copied into the consumer: the toggle resolves
  // through the contract's rule and only reads its inputs locally.
  expect(toggle).toContain('resolveThemePreference(');
  expect(toggle).toContain('isSiteTheme(');
  expect(toggle, 'no second copy of the saved-value acceptance rule').not.toMatch(
    /saved\s*===\s*'light'/,
  );
  expect(toggle, 'no second copy of the storage key').not.toMatch(
    /(?:const|let)\s+THEME_STORAGE_KEY\s*=/,
  );
});

test('the site appearance actions delegate storage, resolution and the document write', async () => {
  const menu = await SITE_MENU_SOURCE;
  expect(menu).toMatch(/applyDocumentTheme\(doc\.documentElement, theme\)/);
  expect(menu).toContain('readThemePreference(');
  expect(menu).toContain('persistThemePreference(');
  expect(menu).toContain('resolveThemePreference(');
  expect(menu).toContain('isSiteTheme(detail');
  // The three-state marker is painted from the contract's normalized
  // preference, so pre-paint and controller cannot mean different things by
  // `data-theme-mode`.
  expect(menu).toContain('doc.documentElement.dataset.themeMode = mode');
  expect(menu).toMatch(/const mode = readThemePreference\(doc\.defaultView\)/);
  expect(persistedPreferenceAccesses(menu), 'controller must not touch localStorage').toEqual([]);
  expect(menu).not.toMatch(
    /documentElement\.(?:setAttribute\(\s*['"]data-theme|dataset\.theme\s*=(?!=)|style\.colorScheme\s*=(?!=))/,
  );
  expect(menu).not.toMatch(/(?:const|let)\s+THEME_STORAGE_KEY\s*=/);
});

test('the contract resolves one storage state identically for all three read shapes', () => {
  // This pins the CONTRACT's answer, using the documented call sequence of each
  // consumer. It is not a second implementation of the runtime owners: their
  // consumer forms are the Playwright specs named in the header, and the
  // pre-paint artifact is executed against the same contract in
  // generate-theme-init.test.ts.
  for (const saved of ['light', 'dark', 'system', 'garbage', '', 'Light', null]) {
    for (const prefersLight of [true, false]) {
      const label = `saved=${String(saved)} prefersLight=${prefersLight}`;
      const boot = prePaintTheme(saved, prefersLight);
      expect(toggleTheme(saved, prefersLight), label).toBe(boot);
      expect(controllerTheme(saved, prefersLight), label).toBe(boot);
    }
  }
});

test('a toggle press persists the one representation both owners read back', () => {
  const host = storageHost(null);
  expect(readThemePreference(host)).toBe('system');
  expect(persistThemePreference(host, 'dark')).toBe(true);
  expect(readThemePreference(host)).toBe('dark');
  expect(persistThemePreference(host, 'system')).toBe(true);
  expect(readThemePreference(host)).toBe('system');
});
