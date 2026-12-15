/** Read `export const openElement = defineIslandConfig({ ... })` without executing the island module. */
import ts from 'typescript';
import { isValidTagName } from '@openelement/element';
import { hasControlCharacter } from '../../../internal/control-characters.ts';
import {
  isIslandDeliveryStrategy,
  resolveIslandDeliveryTags,
  validateIslandMediaQuery,
} from './delivery.ts';
import type { LocalIslandMeta } from './island-scanner.ts';
import {
  staticOpenElementError,
  staticEntries,
  parseStaticStringArray,
  parseStaticStyleList,
  parseStaticStringRecord,
  parseStaticPropertyTable,
  locateDefineIslandConfigCall,
  unwrapStaticExpression,
} from './island-sidecar-literal.ts';

/** Static island metadata literal read from defineIslandConfig(). */
export type StaticIslandConfig = Pick<
  LocalIslandMeta,
  | 'ssr'
  | 'dsd'
  | 'hydrate'
  | 'media'
  | 'styles'
  | 'root'
  | 'scopedElements'
  | 'delegatesFocus'
  | 'formAssociated'
  | 'properties'
  | 'tags'
  | 'tagNames'
  | 'exportNames'
  | 'tag'
>;

// Keep the imported binding identity, without executing DOM-only modules on the server.
function scopedImports(raw: ts.Expression, file: ts.SourceFile) {
  if (!ts.isObjectLiteralExpression(raw) || raw.properties.length === 0)
    throw staticOpenElementError('scopedElements must be a non-empty object');
  const imports = new Map<string, { modulePath: string; exportName: string }>();
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue;
    const clause = statement.importClause;
    if (!clause || clause.isTypeOnly) continue;
    const modulePath = statement.moduleSpecifier.text;
    if (clause.name) imports.set(clause.name.text, { modulePath, exportName: 'default' });
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const item of clause.namedBindings.elements) {
        if (!item.isTypeOnly)
          imports.set(item.name.text, {
            modulePath,
            exportName: (item.propertyName ?? item.name).text,
          });
      }
    }
  }
  const result: NonNullable<StaticIslandConfig['scopedElements']> = {};
  for (const [tag, value] of staticEntries(raw)) {
    const binding = ts.isIdentifier(value) && imports.get(value.text);
    if (!binding || !isValidTagName(tag) || Object.hasOwn(result, tag))
      throw staticOpenElementError(
        `scopedElements requires a unique custom name and imported constructor for "${tag}"`,
      );
    result[tag] = binding;
  }
  return result;
}

function parseStaticIslandConfig(
  objectLiteral: ts.ObjectLiteralExpression,
  sourceFile: ts.SourceFile,
): StaticIslandConfig {
  const literalText = (raw: ts.Expression, context: string): string => {
    if (!ts.isStringLiteral(raw)) {
      throw staticOpenElementError(
        `${context} must be a static literal, got dynamic value "${raw.getText(sourceFile)}"`,
      );
    }
    return raw.text;
  };
  const meta: StaticIslandConfig = {};
  const seen = new Set<string>();
  for (const [key, raw] of staticEntries(objectLiteral)) {
    if (seen.has(key)) throw staticOpenElementError(`duplicate metadata key "${key}"`);
    seen.add(key);
    if (
      ![
        'ssr',
        'dsd',
        'hydrate',
        'media',
        'styles',
        'root',
        'scopedElements',
        'delegatesFocus',
        'formAssociated',
        'properties',
        'tags',
        'tagNames',
        'exportNames',
        'tag',
      ].includes(key)
    ) {
      throw staticOpenElementError(`unsupported openElement metadata key "${key}"`);
    }
    if (key === 'ssr' || key === 'dsd') {
      if (raw.kind !== ts.SyntaxKind.TrueKeyword && raw.kind !== ts.SyntaxKind.FalseKeyword) {
        throw staticOpenElementError(
          `openElement.${key} must be a static literal, got dynamic value "${raw.getText(
            sourceFile,
          )}"`,
        );
      }
      meta[key] = raw.kind === ts.SyntaxKind.TrueKeyword;
    } else if (key === 'hydrate') {
      const value = literalText(raw, 'openElement.hydrate');
      if (!isIslandDeliveryStrategy(value)) {
        throw staticOpenElementError(`openElement.hydrate has unsupported value "${value}"`);
      }
      meta.hydrate = value;
    } else if (key === 'media') {
      meta.media = validateIslandMediaQuery(
        literalText(raw, 'openElement.media'),
        'openElement.media',
      );
    } else if (key === 'styles') {
      // The generated-island style declaration (GH issue #1800). The runtime
      // authoring face validates the same shape; this pass is the build-time
      // authority for the authored sidecar and the lane/root admission below
      // (`scanIslandMeta`) decides whether the declaration can be delivered.
      meta.styles = parseStaticStyleList(raw, 'openElement.styles', sourceFile);
    } else if (key === 'root') {
      // `IslandConfig.root` is a published field the runtime already validates;
      // the static scan is the build-time authority for the same two values and
      // fails closed on anything else (P8: one sidecar, two readers, one
      // accepted set).
      const value = literalText(raw, 'openElement.root');
      // THREE values (F16). This reader and the runtime authoring surface are the
      // same fact's two readers (P8), so they must accept the same set: the
      // authoring face gained `closed` and this one kept refusing it, which made
      // the scanner read a valid sidecar as an invalid one — the module was then
      // invisible to every discovery pass while the transform compiled it fine.
      if (value !== 'light' && value !== 'shadow' && value !== 'closed') {
        throw staticOpenElementError(`openElement.root has unsupported value "${value}"`);
      }
      meta.root = value;
    } else if (key === 'delegatesFocus') {
      // The same static-literal rule as ssr/dsd: a boolean literal or a coded
      // refusal. The runtime authoring surface validates the same field; this
      // pass is the build-time authority for the authored sidecar.
      if (raw.kind !== ts.SyntaxKind.TrueKeyword && raw.kind !== ts.SyntaxKind.FalseKeyword) {
        throw staticOpenElementError(
          `openElement.delegatesFocus must be a static literal, got dynamic value "${raw.getText(
            sourceFile,
          )}"`,
        );
      }
      meta.delegatesFocus = raw.kind === ts.SyntaxKind.TrueKeyword;
    } else if (key === 'formAssociated') {
      if (raw.kind !== ts.SyntaxKind.TrueKeyword && raw.kind !== ts.SyntaxKind.FalseKeyword) {
        throw staticOpenElementError(
          `openElement.formAssociated must be a static literal, got dynamic value "${raw.getText(
            sourceFile,
          )}"`,
        );
      }
      meta.formAssociated = raw.kind === ts.SyntaxKind.TrueKeyword;
    } else if (key === 'properties') {
      meta.properties = parseStaticPropertyTable(sourceFile, raw, 'openElement.properties');
    } else if (key === 'tags' || key === 'tagNames') {
      meta[key] = parseStaticStringArray(raw, `openElement.${key}`);
    } else if (key === 'scopedElements') {
      meta.scopedElements = scopedImports(raw, sourceFile);
    } else if (key === 'tag') {
      // The explicit authored identity (a page-local component's only tag
      // source). Static literal, screened by `isValidTagName` — the SAME
      // predicate the runtime authoring face uses, so the router's two readers
      // agree. The COMPILER's sidecar read screens with its own
      // `isCustomElementTag` (the compiler package must not depend on the
      // element package): it is the stricter spelling, so anything this reader
      // accepts there is accepted here too. The reverse — a name this reader
      // rejects (a reserved HTML name, an `xml` prefix) — is refused earlier,
      // by this scan, before the compiler ever sees it.
      const value = literalText(raw, 'openElement.tag');
      if (!isValidTagName(value)) {
        throw staticOpenElementError(
          `openElement.tag "${value}" is not a valid custom-element name`,
        );
      }
      meta.tag = value;
    } else {
      meta.exportNames = parseStaticStringRecord(raw, 'openElement.exportNames');
    }
  }

  if (
    meta.scopedElements &&
    (meta.root !== 'shadow' || meta.tags || meta.tagNames || meta.exportNames)
  ) {
    throw staticOpenElementError('scopedElements requires one owner with root: "shadow"');
  }
  const deliveryTags =
    meta.tags === undefined && meta.tagNames === undefined
      ? undefined
      : resolveIslandDeliveryTags('island-capability', meta.tags, meta.tagNames, 'openElement');
  if (meta.exportNames !== undefined) {
    for (const [tag, exportName] of Object.entries(meta.exportNames)) {
      if (
        !isValidTagName(tag) ||
        (deliveryTags !== undefined && !deliveryTags.includes(tag)) ||
        exportName.trim() === '' ||
        hasControlCharacter(exportName)
      ) {
        throw staticOpenElementError(`openElement.exportNames has an invalid entry for "${tag}"`);
      }
    }
  }
  if (meta.media !== undefined && meta.hydrate !== 'media') {
    throw staticOpenElementError('openElement.media is only valid when hydrate is "media"');
  }
  if (meta.hydrate === 'media' && meta.media === undefined) {
    throw staticOpenElementError('openElement.media is required when hydrate is "media"');
  }
  if (meta.delegatesFocus === true && meta.root !== 'shadow') {
    throw staticOpenElementError(
      'openElement.delegatesFocus requires root: "shadow" — a light root has no shadow boundary',
    );
  }
  return meta;
}

/**
 * Statically extract `export const openElement = defineIslandConfig({ ... })`.
 *
 * The scanner intentionally does not execute island modules. It locates the
 * defineIslandConfig() call through the TypeScript compiler front-end — the
 * same parser the compiler and sibling scanners use — and accepts only a call
 * with literal metadata. Dynamic metadata is rejected instead of guessed so
 * the server admission plan and client manifest cannot disagree.
 */
export function readIslandConfig(
  source: string,
  /**
   * The TypeScript AST of `source` when the caller already parsed it through
   * the scan pass (DUP-06): the parser then reads that tree instead of building
   * a second one under a fake file name. Absent means "parse for yourself".
   */
  sourceFile?: ts.SourceFile,
): StaticIslandConfig | null {
  const parsed =
    sourceFile ??
    ts.createSourceFile(
      'island-module.tsx',
      source,
      ts.ScriptTarget.Latest,
      /* setParentNodes */ true,
      ts.ScriptKind.TSX,
    );
  let initializer: ts.Expression | undefined;
  for (const statement of parsed.statements) {
    if (
      !ts.isVariableStatement(statement) ||
      (statement.declarationList.flags & ts.NodeFlags.Const) === 0 ||
      statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) !==
        true
    ) {
      continue;
    }
    for (const declaration of statement.declarationList.declarations) {
      if (
        ts.isIdentifier(declaration.name) &&
        declaration.name.text === 'openElement' &&
        declaration.initializer !== undefined
      ) {
        initializer = declaration.initializer;
        break;
      }
    }
    if (initializer !== undefined) break;
  }
  if (initializer === undefined) return null;

  const call = locateDefineIslandConfigCall(initializer);
  const argument =
    call.arguments.length > 0 ? unwrapStaticExpression(call.arguments[0]!) : undefined;
  if (argument === undefined || !ts.isObjectLiteralExpression(argument)) {
    throw staticOpenElementError('defineIslandConfig() argument must be a static object literal');
  }
  if (call.arguments.length > 1) {
    throw staticOpenElementError('defineIslandConfig() argument must be one static object literal');
  }
  return parseStaticIslandConfig(argument, parsed);
}
