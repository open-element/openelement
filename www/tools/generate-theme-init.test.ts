/**
 * Guard for the pre-paint theme boot generator.
 *
 * The artifact `www/public/theme-init.js` is a tracked classic script derived
 * from `packages/ui/src/theme-contract.ts`. Two properties keep that derivation
 * honest and both are pinned here:
 *
 *   determinism — the same contract renders the same bytes on every machine,
 *     so `--check` means something (a timestamp or machine path would make the
 *     byte comparison vacuous or unreproducible);
 *   fail-closed inputs — a contract that stopped being import-free, that has a
 *     syntax error, or that stopped EXPORTING the functions the shell calls,
 *     must throw instead of emitting a boot script that cannot work. The three
 *     negative cases are the holes a top-level scan, a diagnostic-free
 *     transpile and a substring `includes()` used to leave open; the last tests
 *     run the generator's output, so the positive path proves the artifact
 *     actually boots a document instead of merely being text — including the
 *     `data-theme-mode` marker the shell used to normalize with its OWN copy of
 *     the saved-value comparison. The artifact is now driven against the
 *     contract's `readThemePreference` / `resolveThemePreference` over the
 *     whole stored-value × device-preference × storage-failure matrix, so the
 *     pre-paint consumer cannot silently diverge from the runtime owners.
 */
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { expect, test } from 'vitest';
import { renderThemeInit } from './generate-theme-init.ts';
import {
  readThemePreference,
  resolveThemePreference,
  themePreferenceOf,
  THEME_STORAGE_KEY,
  type ThemePreference,
} from '../../packages/ui/src/theme-contract.ts';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

async function tempRoot(contractSource: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'theme-init-'));
  await mkdir(join(root, 'packages/ui/src'), { recursive: true });
  await writeFile(join(root, 'packages/ui/src/theme-contract.ts'), contractSource);
  return root;
}

interface FakeDocumentRoot {
  style: { colorScheme?: string };
  dataset: Record<string, string>;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
}

interface FakeDocument {
  attributes: Map<string, string>;
  documentElement: FakeDocumentRoot;
}

function makeFakeDocument(): FakeDocument {
  const attributes = new Map<string, string>();
  return {
    attributes,
    documentElement: {
      style: {},
      dataset: {},
      getAttribute: (name) => attributes.get(name) ?? null,
      setAttribute: (name, value) => {
        attributes.set(name, value);
      },
    },
  };
}

/** How the boot shell's storage host is presented to the artifact. */
type StorageMode = 'host' | 'missing' | 'blocked-getter' | 'throwing-getItem';

interface BootOptions {
  saved?: string | null;
  storage?: StorageMode;
  /** A device preference, or the unavailable/throwing media-query shapes. */
  prefersLight?: boolean | 'missing' | 'throwing';
}

/** Parse the artifact exactly as a classic <script> (a module construct would
 * throw here), then execute it against a fake document. */
function bootArtifact(artifact: string, document: FakeDocument, options: BootOptions = {}): void {
  const { saved = null, storage = 'host', prefersLight = false } = options;
  const sandbox: Record<string, unknown> = { document };
  if (storage === 'host') {
    sandbox.localStorage = {
      getItem: (key: string) => (key === THEME_STORAGE_KEY ? saved : null),
    };
  } else if (storage === 'throwing-getItem') {
    sandbox.localStorage = {
      getItem: () => {
        throw new Error('storage blocked');
      },
    };
  } else if (storage === 'blocked-getter') {
    Object.defineProperty(sandbox, 'localStorage', {
      get: () => {
        throw new Error('storage blocked');
      },
    });
  }
  // 'missing' leaves `localStorage` undefined on the sandbox global.
  if (prefersLight === 'missing') {
    // Leave `matchMedia` undefined (old/embedded WebViews).
  } else if (prefersLight === 'throwing') {
    sandbox.matchMedia = () => {
      throw new Error('matchMedia blocked');
    };
  } else {
    sandbox.matchMedia = () => ({ matches: prefersLight });
  }
  new Script(artifact).runInNewContext(sandbox);
}

/** Assert the three first-paint facts against the CONTRACT's own result, so a
 * second normalization copy in the shell shows up as a mismatch. */
function expectContractFacts(
  document: FakeDocument,
  preference: ThemePreference,
  prefersLight: boolean,
): void {
  const theme = resolveThemePreference(preference, prefersLight);
  expect(document.attributes.get('data-theme'), 'data-theme').toBe(theme);
  expect(document.documentElement.style.colorScheme, 'colorScheme').toBe(theme);
  // The control's three-state marker is the preference alphabet, normalized by
  // the contract accessor — not a shell-local `saved === 'light'`/`'dark'` copy.
  expect(document.documentElement.dataset.themeMode, 'data-theme-mode').toBe(preference);
  expect(document.documentElement.dataset.themeInit, 'theme-init marker').toBe('1');
}

test('renders byte-identical output on every run', async () => {
  const first = await renderThemeInit(repoRoot);
  const second = await renderThemeInit(repoRoot);
  expect(second).toBe(first);
  expect(first).toContain('GENERATED FILE');
  expect(first).toContain(
    '// @license magnet:?xt=urn:btih:d3d9a9a6595521f9666a5e94cc830dab83b65699&dn=expat.txt Expat\n',
  );
  expect(first.trimEnd().endsWith('// @license-end')).toBe(true);
  // One write site for the seam attribute survives in the derived script.
  expect((first.match(/setAttribute\('data-theme'/g) ?? []).length).toBe(1);
  // No machine-dependent paths: the artifact is reproducible on any checkout.
  expect(first).not.toMatch(/\/Users\/|\/home\/|[A-Z]:\\\\/);
});

test('runs as a classic script: the generated artifact boots the document theme', async () => {
  const artifact = await renderThemeInit(repoRoot);

  const savedLight = makeFakeDocument();
  bootArtifact(artifact, savedLight, { saved: 'light' });
  expectContractFacts(savedLight, 'light', false);

  // An unrecognised saved value falls back to the documented dark default.
  const garbage = makeFakeDocument();
  bootArtifact(artifact, garbage, { saved: 'legacy-truthy-garbage' });
  expectContractFacts(garbage, 'system', false);
});

test('the boot shell reads the persisted preference only through the contract accessor', async () => {
  const artifact = await renderThemeInit(repoRoot);
  // The compiled contract body precedes this marker; the shell follows it.
  const shell = artifact.slice(artifact.indexOf('const contract = module.exports;'));
  expect(shell).toContain('contract.readThemePreference(globalThis)');
  expect(shell).toContain('contract.resolveThemePreference(preference, prefersLight)');
  expect(shell).toContain('dataset.themeMode = preference');
  // No second storage read and no second normalization copy in the shell: the
  // only `localStorage`/`saved === 'light'` spellings live in the contract body.
  expect(shell).not.toMatch(/localStorage/);
  expect(shell).not.toMatch(/===\s*'light'|===\s*'dark'/);
});

test('the artifact mirrors the contract over the whole first-paint input matrix', async () => {
  const artifact = await renderThemeInit(repoRoot);
  const SAVED_VALUES = ['light', 'dark', 'system', 'garbage', '', 'Light', null];

  for (const saved of SAVED_VALUES) {
    for (const prefersLight of [true, false]) {
      for (const storage of ['host', 'blocked-getter', 'throwing-getItem', 'missing'] as const) {
        const document = makeFakeDocument();
        bootArtifact(artifact, document, { saved, storage, prefersLight });
        const preference: ThemePreference =
          storage === 'host' ? themePreferenceOf(saved) : themePreferenceOf(null);
        expectContractFacts(document, preference, prefersLight);
      }
    }
  }

  // An unavailable or throwing media query means "no light preference" — the
  // same input the runtime owners feed the contract.
  for (const prefersLight of ['missing', 'throwing'] as const) {
    const document = makeFakeDocument();
    bootArtifact(artifact, document, { saved: 'system', prefersLight });
    expectContractFacts(document, themePreferenceOf('system'), false);
  }
});

test('a stored explicit choice survives a blocked getItem and still paints one theme', async () => {
  const artifact = await renderThemeInit(repoRoot);
  // The block throws on read, so the contract normalizes to `system`; the shell
  // must not fall back to the raw key or paint with a half-read preference.
  const document = makeFakeDocument();
  bootArtifact(artifact, document, {
    saved: 'light',
    storage: 'throwing-getItem',
    prefersLight: false,
  });
  expectContractFacts(document, readThemePreference(undefined), false);
});

test('refuses a contract that stopped being import-free', async () => {
  const root = await tempRoot(
    "import { helper } from './helper.ts';\nexport function resolveSiteTheme() { return helper(); }\nexport function applyDocumentTheme() { return true; }\n",
  );
  await expect(renderThemeInit(root)).rejects.toThrow(/import-free/);
});

test('refuses a contract with a dynamic import() (whole-tree scan, not top-level only)', async () => {
  const root = await tempRoot(
    "export const THEME_STORAGE_KEY = 'open-theme';\n" +
      'export async function resolveSiteTheme(saved: string | null, prefersLight: boolean) {\n' +
      "  const helper = await import('./helper.ts');\n" +
      '  return helper.resolve(saved, prefersLight);\n' +
      '}\n' +
      'export function applyDocumentTheme(root: unknown, theme: string) { return true; }\n',
  );
  await expect(renderThemeInit(root)).rejects.toThrow(/import-free.*dynamic import/);
});

test('refuses a contract with a syntax error instead of transpiling partial output', async () => {
  const root = await tempRoot(
    "export const THEME_STORAGE_KEY = 'open-theme';\n" +
      'export function resolveSiteTheme(saved: string | null {\n' +
      '  return saved;\n' +
      '}\n' +
      'export function applyDocumentTheme(root: unknown, theme: string) { return true; }\n',
  );
  await expect(renderThemeInit(root)).rejects.toThrow(/syntax error/);
});

test('ignores loader-looking text in comments (AST scan, not a string search)', async () => {
  const root = await tempRoot(
    "// require('./helper') and import('./helper') appear here as prose only.\n" +
      "export const THEME_STORAGE_KEY = 'open-theme';\n" +
      "export function readThemePreference() { return 'system'; }\n" +
      'export function resolveThemePreference(preference: string, prefersLight: boolean) {\n' +
      "  return preference === 'system' ? (prefersLight ? 'light' : 'dark') : preference;\n" +
      '}\n' +
      'export function resolveSiteTheme(saved: string | null, prefersLight: boolean) {\n' +
      "  return prefersLight ? 'light' : 'dark';\n" +
      '}\n' +
      'export function applyDocumentTheme(root: unknown, theme: string) { return true; }\n',
  );
  await expect(renderThemeInit(root)).resolves.toContain('GENERATED FILE');
});

test('refuses symbols that are declared but not exported (includes() is not an export check)', async () => {
  const root = await tempRoot(
    "export const THEME_STORAGE_KEY = 'open-theme';\n" +
      "export function readThemePreference() { return 'system'; }\n" +
      'export function resolveThemePreference(preference: string, prefersLight: boolean) {\n' +
      "  return preference === 'system' ? (prefersLight ? 'light' : 'dark') : preference;\n" +
      '}\n' +
      'function applyDocumentTheme(root: unknown, theme: string) { return true; }\n',
  );
  await expect(renderThemeInit(root)).rejects.toThrow(/vacuous.*applyDocumentTheme/);
});

test('refuses a contract that no longer exports the shell symbols (anti-vacuity)', async () => {
  const root = await tempRoot('export const THEME_STORAGE_KEY = "open-theme";\n');
  await expect(renderThemeInit(root)).rejects.toThrow(/vacuous/);
});
