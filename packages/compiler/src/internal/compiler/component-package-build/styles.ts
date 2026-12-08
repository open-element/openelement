/**
 * The authored CSS carrier of a component package.
 *
 * A component module declares its sheets with plain side-effect ESM imports:
 *
 *   import './leaf.css';
 *
 * This file owns the only reading of that convention: static scan of the
 * authored module, the `src/` path rule, the de-duplicated published
 * `./styles/<rel-to-src>` specifier, and the bytes that ship. Nothing here
 * compiles CSS, hashes it, or attributes it to a selector; the sheet is copied
 * byte-for-byte and the consumer's existing style pipeline stays the only asset
 * emitter.
 *
 * The rule is deliberately narrow and fails closed: a binding/default/namespace
 * import from a `.css` specifier, a bare CSS specifier, an `export … from`
 * sheet, a dynamic CSS import, a missing sheet, a sheet outside `<root>/src/`,
 * or an undeclared local CSS resource is one coded `OE_COMPONENT_PACKAGE_BUILD_STYLE_INVALID`.
 */

import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import type { ParsedModule } from '../semantic-core/parse-module.ts';
import { COMPONENT_PACKAGE_BUILD_DIAGNOSTIC, buildFail } from './diagnostics.ts';
import { validateStylesheetReferences } from './stylesheet-references.ts';

/** One authored sheet a module imports. */
export interface ModuleSheet {
  /** The package-relative published specifier, e.g. `./styles/leaf.css`. */
  readonly published: string;
  /** The sheet path relative to `src/`, POSIX, e.g. `leaf.css`. */
  readonly relToSrc: string;
  /** Absolute authored path. */
  readonly absolute: string;
  /** The authored bytes (copied verbatim). */
  readonly bytes: Buffer;
}

/** The sheets one module declares and the manifest row specifiers they publish. */
export interface ModuleStyles {
  /** `./styles/…` specifiers in first authored import order for the module's rows. */
  readonly styles: readonly string[];
  /** The resolved sheets, de-duplicated by published path. */
  readonly sheets: readonly ModuleSheet[];
}

/** `a/b` on every platform: the published identity strings are POSIX. */
function toPosix(relativePath: string): string {
  return relativePath.split(sep).join('/');
}

function isCssSpecifier(specifier: string): boolean {
  return specifier.endsWith('.css');
}

function styleFail(sourceFile: string, message: string, cause?: unknown): never {
  buildFail(COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STYLE_INVALID, message, { file: sourceFile, cause });
}

function isRelativeSpecifier(specifier: string): boolean {
  return specifier.startsWith('./') || specifier.startsWith('../');
}

/**
 * Resolve one authored sheet specifier to its absolute path and enforce the
 * `src/` containment rule. The published path is relative to `src/`, which is
 * what makes the layout stable whether the author writes `./leaf.css` from
 * `src/leaf.tsx` (published `./styles/leaf.css`).
 */
function resolveSheet(root: string, sourceFile: string, specifier: string): ModuleSheet {
  const absoluteSource = resolve(root, sourceFile);
  const resolved = resolve(dirname(absoluteSource), specifier);
  const sourceRoot = resolve(root, 'src');
  const relToSrc = toPosix(relative(sourceRoot, resolved));
  if (relToSrc === '' || relToSrc.startsWith('../') || isAbsolute(relToSrc)) {
    styleFail(
      sourceFile,
      `the sheet ${JSON.stringify(specifier)} resolves outside the package source root src/ ` +
        '(a published sheet is copied under styles/ and must stay inside src/). Move the ' +
        'sheet under src/ or import the package that ships it.',
    );
  }
  let bytes: Buffer;
  try {
    bytes = readFileSync(resolved);
  } catch (cause) {
    styleFail(
      sourceFile,
      `the sheet ${JSON.stringify(specifier)} does not resolve to a readable file ` +
        `(${resolved}). Create the sheet under src/ or remove the import.`,
      cause,
    );
  }
  validateStylesheetReferences(bytes.toString('utf8'), `src/${relToSrc}`);
  return {
    published: `./styles/${relToSrc}`,
    relToSrc,
    absolute: resolved,
    bytes,
  };
}

/** Every dynamic `import()` argument in the module that is a string literal. */
function collectDynamicCssImports(sourceFile: ts.SourceFile): string[] {
  const specs: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length === 1 &&
      ts.isStringLiteral(node.arguments[0]!)
    ) {
      const specifier = node.arguments[0].text;
      if (isCssSpecifier(specifier)) specs.push(specifier);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return specs;
}

/**
 * Scan one authored module's CSS imports and return the module's declared
 * sheets plus its row `styles` list. `sourceFile` is package-relative
 * (`src/leaf.tsx`), which keeps every diagnostic and published identity
 * machine-independent. The AST is the caller's ONE parse (DUP-05): the
 * producer parses each authored module once and hands the same tree to the
 * import validation, this style scan and the recipe lane.
 */
export function scanModuleStyles(input: {
  readonly root: string;
  readonly sourceFile: string;
  /** The producer's ONE parse of this module (DUP-05), shared by every stage. */
  readonly parsed: ParsedModule;
}): ModuleStyles {
  const { root, sourceFile } = input;
  const parsed = input.parsed.sourceFile;
  const sheets = new Map<string, ModuleSheet>();
  for (const statement of parsed.statements) {
    if (ts.isImportDeclaration(statement)) {
      const specifierNode = statement.moduleSpecifier;
      if (!ts.isStringLiteral(specifierNode) || !isCssSpecifier(specifierNode.text)) continue;
      const specifier = specifierNode.text;
      if (statement.importClause !== undefined) {
        styleFail(
          sourceFile,
          `the module imports the sheet ${JSON.stringify(specifier)} with a binding. A package ` +
            'sheet is declared with a bare side-effect import only (`import "./x.css";`); CSS ' +
            'modules are not part of the precompiled component package generation.',
        );
      }
      if (!isRelativeSpecifier(specifier)) {
        styleFail(
          sourceFile,
          `the sheet import ${JSON.stringify(specifier)} is not relative. Authored sheets are ` +
            'declared by a relative side-effect import under src/; a bare specifier would ' +
            'resolve outside the package source tree.',
        );
      }
      const sheet = resolveSheet(root, sourceFile, specifier);
      if (!sheets.has(sheet.published)) sheets.set(sheet.published, sheet);
      continue;
    }
    if (ts.isExportDeclaration(statement) && statement.moduleSpecifier !== undefined) {
      const specifierNode = statement.moduleSpecifier;
      if (ts.isStringLiteral(specifierNode) && isCssSpecifier(specifierNode.text)) {
        styleFail(
          sourceFile,
          `the module re-exports the sheet ${JSON.stringify(specifierNode.text)}. A sheet is ` +
            'declared with a bare side-effect import, not an export; nothing can re-export a ' +
            'CSS file from a precompiled component package.',
        );
      }
    }
  }
  for (const specifier of collectDynamicCssImports(parsed)) {
    styleFail(
      sourceFile,
      `the module loads the sheet ${JSON.stringify(specifier)} with a dynamic import. A sheet ` +
        'is declared with a static bare side-effect import; dynamic CSS loading has no ' +
        'declared home in a precompiled component package.',
    );
  }
  const authoredSheets = [...sheets.values()];
  return {
    styles: authoredSheets.map((sheet) => sheet.published),
    sheets: authoredSheets,
  };
}

/** The staged POSIX path a published sheet is written to (`./styles/a.css` → `styles/a.css`). */
export function stagedSheetPath(sheet: ModuleSheet): string {
  return `styles/${sheet.relToSrc}`;
}
