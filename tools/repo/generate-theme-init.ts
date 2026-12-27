/**
 * Generate the pre-paint theme boot script from the theme contract.
 *
 * `www/public/theme-init.js` runs as a classic synchronous script before first
 * paint, so it cannot import `packages/ui/src/theme-contract.ts` at runtime.
 * This generator is the P6 derived-artifact bridge: the contract stays the one
 * owner of the acceptance rule and the one writer of `html[data-theme]`, and
 * this file is regenerated from it byte-for-byte.
 * The same head script records search activations that occur before the
 * client entry runs.
 *
 * Determinism (the `--check` gates depend on it):
 *   - `ts.transpileModule` with a fixed option set and no source maps;
 *   - the shell contains no timestamp, version, build directory or
 *     `import.meta.url`, so the output is machine-independent;
 *   - the contract module must stay import-free (whole-tree AST scan, so a
 *     dynamic `import()` is caught at any depth), syntactically valid
 *     (transpile diagnostics), and the symbols the shell reads must be its
 *     real ESM exports (emitted AST, not a substring occurrence);
 *   - the assembled text is parsed as the classic script it is and scanned
 *     with the site's machine-path guard before it is allowed to be written.
 *
 * `--check` regenerates in memory and requires byte-identical output, like the
 * other `www` generators. The output is Git-tracked, so the check must run
 * BEFORE `generate:all` in a gate (a trailing check would compare bytes the
 * generator just wrote).
 */
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import ts from 'typescript';
import { SEARCH_OPEN_INTENT_KEY } from '../../www/app/site-ui/open-search-shared.ts';
import { isMainModule } from '../lib/is-main-module.ts';

/** First machine-specific path marker in generated text, if any. */
const MACHINE_PATH_MARKERS: Array<[RegExp, string]> = [
  [/\/Users\/[A-Za-z0-9._-]+\//, 'macOS home path'],
  [/\/home\/[A-Za-z0-9._-]+\//, 'Linux home path'],
  [/\/private\/tmp\//, 'private temp path'],
  [/\/var\/folders\//, 'macOS temp path'],
  [/\/tmp\/[A-Za-z0-9._-]+\//, 'Linux temp path'],
  [/\/builds\/[A-Za-z0-9._-]+\//, 'CI builds path'],
  [/\/root\/[A-Za-z0-9._-]+\//, 'Linux root home path'],
  [/\/opt\/hostedtoolcache\//, 'hosted toolcache path'],
  [/[A-Za-z]:\\[A-Za-z0-9._-]+(?:\\[A-Za-z0-9._-]+)+/, 'Windows drive path'],
  [/[A-Za-z]:\/(?:[A-Za-z0-9._-]+\/){2,}[A-Za-z0-9._-]+/, 'Windows drive path'],
];

function findMachinePath(text: string): { label: string; match: string } | null {
  for (const [pattern, label] of MACHINE_PATH_MARKERS) {
    const match = pattern.exec(text);
    if (match) return { label, match: match[0] };
  }
  return null;
}

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const CONTRACT_SOURCE = 'packages/ui/src/theme-contract.ts';
const THEME_INIT_ARTIFACT = 'www/public/theme-init.js';

// This import-free script combines the site's shell and the UI theme contract.
// Both use the Expat (MIT) license. Bundled dependencies need separate review.
const GENERATED_HEADER = [
  '// GENERATED FILE — do not edit.',
  '// @license magnet:?xt=urn:btih:d3d9a9a6595521f9666a5e94cc830dab83b65699&dn=expat.txt Expat',
  '// Copyright (c) 2026 openelement author and Zhi',
  '// https://github.com/open-element/openelement/blob/main/LICENSE',
  `// Source: ${CONTRACT_SOURCE}`,
  '// Search intent key: www/app/site-ui/open-search-shared.ts',
  '// Generator: tools/repo/generate-theme-init.ts (--check enforces byte equality).',
].join('\n');

/** The contract exports the shell reads. A name in a comment, or an unexported
 * declaration, is not an export: the boot script would throw without them.
 * The shell reads the persisted preference ONLY through `readThemePreference`
 * and resolves it with `resolveThemePreference`; `THEME_STORAGE_KEY` and
 * `resolveSiteTheme` stay exported for the runtime consumers but are no longer
 * the shell's route into the representation. */
const REQUIRED_EXPORTS = ['readThemePreference', 'resolveThemePreference', 'applyDocumentTheme'];

/** The first module-loader construct at ANY depth, or null. The shell must be self-contained. */
function findModuleLoaderSyntax(file: ts.SourceFile): string | null {
  let violation: string | null = null;
  const visit = (node: ts.Node): void => {
    if (violation !== null) return;
    if (ts.isImportDeclaration(node)) violation = 'an import declaration';
    else if (ts.isImportEqualsDeclaration(node)) violation = 'an import-equals declaration';
    else if (ts.isExportDeclaration(node)) violation = 'an export declaration';
    else if (ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword) {
      violation = 'import.meta';
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      violation = 'a dynamic import() call';
    } else if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'require'
    ) {
      violation = 'a require() call';
    }
    if (violation === null) ts.forEachChild(node, visit);
  };
  visit(file);
  return violation;
}

/** Transpile, failing closed on the syntax errors `transpileModule` would
 * otherwise paper over by emitting partial output. */
function transpileContract(source: string): string {
  const result = ts.transpileModule(source, {
    fileName: CONTRACT_SOURCE,
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.ESNext,
      removeComments: true,
      sourceMap: false,
      inlineSourceMap: false,
      inlineSources: false,
      newLine: ts.NewLineKind.LineFeed,
    },
  });
  const errors = (result.diagnostics ?? []).filter(
    (diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error,
  );
  if (errors.length > 0) {
    const detail = errors
      .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '))
      .join('; ');
    throw new Error(`${CONTRACT_SOURCE} must transpile without a syntax error: ${detail}`);
  }
  // Inline only the declarations of this import-free module. Work backwards
  // so removing an export token never changes the next token's offsets.
  let body = result.outputText;
  const file = ts.createSourceFile('theme.js', body, ts.ScriptTarget.Latest, true);
  const exported = new Set<string>();
  for (const statement of [...file.statements].reverse()) {
    if (!ts.isFunctionDeclaration(statement) && !ts.isVariableStatement(statement)) continue;
    const token = statement.modifiers?.find((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (!token) continue;
    if (ts.isFunctionDeclaration(statement) && statement.name) exported.add(statement.name.text);
    body = body.slice(0, token.getStart()) + body.slice(token.end).trimStart();
  }
  const missing = REQUIRED_EXPORTS.find((symbol) => !exported.has(symbol));
  if (missing !== undefined) {
    throw new Error(
      `theme-init generation would be vacuous: compiled contract does not export ${missing}.`,
    );
  }
  return body.trimEnd() + '\n  const contract = { ' + [...exported].reverse().join(', ') + ' };';
}

/** The fixed runtime shell. No machine-dependent values may enter this text. */
function renderShell(compiledContract: string): string {
  return `${GENERATED_HEADER}
(function () {
  'use strict';
  if (typeof document === 'undefined') return;

${compiledContract}

  // The storage read, its normalization (missing/blocked/garbage -> system)
  // and the acceptance rule are the theme contract's. The boot shell is a
  // separate runtime, so it still owns acquiring the storage host (here the
  // global object); it never re-implements the representation itself.
  const preference = contract.readThemePreference(globalThis);

  let prefersLight = false;
  try {
    const matchMedia = globalThis.matchMedia;
    if (typeof matchMedia === 'function') {
      prefersLight = matchMedia.call(globalThis, '(prefers-color-scheme: light)').matches === true;
    }
  } catch {
    // matchMedia may be unavailable or throw in old/embedded WebViews.
  }

  const theme = contract.resolveThemePreference(preference, prefersLight);
  contract.applyDocumentTheme(document.documentElement, theme);

  // The theme control's three-state surface (H3) and the search shortcut's
  // per-platform label (H4) are both first-paint facts: record them here, next
  // to the theme write, so CSS can paint the right state without a post-
  // hydration swap. The mode is the contract's normalized preference, the
  // same value the controller reads back through the same accessor.
  try {
    document.documentElement.dataset.themeMode = preference;
  } catch {
    // The mode marker is presentation only.
  }

  let platform = 'other';
  try {
    const platformName = typeof navigator === 'undefined' ? '' : String(navigator.platform || '');
    const userAgent = typeof navigator === 'undefined' ? '' : String(navigator.userAgent || '');
    if (/Mac|iPhone|iPad|iPod/.test(platformName) || /Macintosh/.test(userAgent)) {
      platform = 'apple';
    }
  } catch {
    // Fall back to the portable shortcut label.
  }
  try {
    document.documentElement.dataset.platform = platform;
  } catch {
    // The platform marker is presentation only.
  }

  // The rendered search button is interactive before the module entry can
  // start framework replay. Retain only the intent on that particular host.
  if (typeof customElements !== 'undefined' && !customElements.get('open-search')) {
    const intent = Symbol.for(${JSON.stringify(SEARCH_OPEN_INTENT_KEY)});
    const rememberSearch = (event) => {
      if (!event.isTrusted || event.button !== 0 || customElements.get('open-search')) return;
      const trigger = event.target instanceof Element && event.target.closest('button[part="trigger"]');
      const host = trigger && trigger.closest('open-search');
      if (host) host[intent] = true;
    };
    document.addEventListener('click', rememberSearch, true);
    customElements.whenDefined('open-search').then(() => {
      document.removeEventListener('click', rememberSearch, true);
    });
  }

  // JavaScript is available. The linked stylesheet keys the no-JS
  // presentation (hidden inert controls, the static counter) to the absence
  // of this marker, so it must be written before first paint, not by an
  // island that may never load. theme-init is the one eager script.
  try {
    document.documentElement.dataset.js = '1';
  } catch {
    // Byte-string fallback: the stylesheet treats a missing marker as no-JS.
  }

  try {
    // Synchronous marker proving theme-init ran before first paint.
    document.documentElement.dataset.themeInit = '1';
  } catch {
    // Ignore errors: the marker is diagnostic only.
  }
})();
// @license-end
`;
}

export async function renderThemeInit(root: string): Promise<string> {
  const contractPath = `${root}/${CONTRACT_SOURCE}`;
  const source = await readFile(contractPath, 'utf8');

  const violation = findModuleLoaderSyntax(
    ts.createSourceFile(CONTRACT_SOURCE, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS),
  );
  if (violation !== null) {
    throw new Error(
      `${CONTRACT_SOURCE} must stay import-free: the pre-paint script is a classic script, ` +
        `and the contract carries ${violation}.`,
    );
  }

  const generated = renderShell(transpileContract(source));
  try {
    new Script(generated);
  } catch (error) {
    throw new Error(`${THEME_INIT_ARTIFACT} must be a classic script: ${(error as Error).message}`);
  }

  const machinePath = findMachinePath(generated);
  if (machinePath) {
    throw new Error(
      `theme-init output contains a machine path (${machinePath.label}: ${machinePath.match}); ` +
        'the artifact must be reproducible on any machine.',
    );
  }
  return generated;
}

if (isMainModule(import.meta)) {
  const generated = await renderThemeInit(repoRoot);
  const path = `${repoRoot}/${THEME_INIT_ARTIFACT}`;
  if (process.argv.includes('--check')) {
    if ((await readFile(path, 'utf8')) !== generated) throw Error('Stale ' + path);
  } else await writeFile(path, generated);
}
