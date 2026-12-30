/**
 * The declared property table of an island sidecar.
 *
 * Split from `generated-element/site.ts` (Alpha18 L1): one row per declared
 * property (`type`/`attribute`/`reflect`/`default`), the trusted-HTML
 * annotation read and the bounded default-value graph that keeps an authored
 * default a literal. `readIslandMetadata` consumes the table this module reads.
 */

import ts from 'typescript';
import { isSafeAttributeName } from '@openelement/protocol/forbidden-sinks';
import {
  ISLAND_PROPERTY_DEFAULT_MAX_DEPTH,
  ISLAND_PROPERTY_FIELDS,
  ISLAND_PROPERTY_NAME,
  resolveIslandPropertyAttribute,
} from '@openelement/protocol/island';
import { literalValue } from '../../semantic-core/analyze-module.ts';
import { createModuleIntrinsicBindings } from '../../semantic-core/module-analysis.ts';
import { unwrapExpression } from '../../semantic-core/scope-resolution-contract.ts';
import { forbiddenSinkReason } from '@openelement/protocol/forbidden-sinks';
import type { IrDiagnostic } from '../types.ts';
import { type GeneratedElementDefaultGraph } from './contract.ts';
import { propertyDiagnostic, staticPropertyName } from './site-syntax.ts';

/**
 * One sidecar `properties` entry as read from the authored AST: the platform
 * facts a typed props member cannot express, with the attribute channel
 * already resolved (omitted ⇒ `camelToKebab(name)`, `false` ⇒ null) so this
 * reader and the router scanner compare one vocabulary.
 */
export interface IslandPropertyDeclaration {
  readonly name: string;
  readonly attribute: string | null;
  /**
   * True when the sidecar spells `attribute` explicitly (a string or `false`).
   * Non-primitive rows require the explicit `false` spelling; an omitted key
   * would derive a kebab attribute and silently open the JSON-attribute path.
   */
  readonly attributeExplicit: boolean;
  readonly reflect: boolean;
  /**
   * Synthesized from a typed primitive props member that the sidecar did not
   * list. Inferred rows carry the kebab attribute channel, no reflection and
   * the primitive type's safe zero default.
   */
  readonly inferred?: true;
  /**
   * Authored default. Primitives carry the literal value; non-primitive rows
   * carry either the recursively literal array/object graph or the
   * trustedHtml literal string (already proven from the canonical import).
   */
  readonly default?: IslandPropertyDefault;
  /** The table entry node, for source-located diagnostics. */
  readonly node: ts.Node;
}

/**
 * The sidecar default forms this reader can prove statically. A
 * `trustedHtml` default is kept as the literal HTML string plus its provenance
 * tag; the compiler lane brands it only for a `trustedHtml` typed member.
 */
export type IslandPropertyDefault =
  | {
      readonly kind: 'literal';
      readonly value: string | number | boolean | GeneratedElementDefaultGraph;
    }
  | { readonly kind: 'trustedHtml'; readonly html: string };

/**
 * Resolve one declared attribute name the way the shell will: a missing
 * `attribute` key derives `camelToKebab(name)`, `false` means no attribute
 * channel, and a string is lowercased and screened by the canonical safe
 * attribute predicate. The scanner applies the identical rule; the drift
 * guard compares the resolved forms. It reports no node of its own, so it takes
 * the value the caller already read through the runtime-identity wrappers.
 */
function resolveDeclaredAttribute(name: string, raw: ts.Expression): string | null {
  // The caller proved the shape (boolean literal or string literal); the
  // resolution itself is the ONE protocol rule every sidecar reader applies.
  return resolveIslandPropertyAttribute(
    name,
    raw.kind === ts.SyntaxKind.FalseKeyword
      ? false
      : ts.isStringLiteral(raw)
        ? raw.text
        : undefined,
  );
}

function defaultGraphDepthOk(value: unknown, depth: number): boolean {
  if (depth > ISLAND_PROPERTY_DEFAULT_MAX_DEPTH) return false;
  if (value === null) return true;
  if (typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every((entry) => defaultGraphDepthOk(entry, depth + 1));
  if (typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).every((entry) =>
      defaultGraphDepthOk(entry, depth + 1),
    );
  }
  return false;
}

/**
 * Every recursively literal default-graph key must pass the canonical
 * property-sink predicate. Three surfaces read one authored default graph — the
 * compiler, the static scanner and the runtime authoring face — and all three
 * use `forbiddenSinkReason('prop', key)` rather than a private deny list:
 * `__proto__` would re-prototype an object built from the graph, while
 * `constructor`/`prototype` are the canonical property-sink names the repo
 * refuses for compiled property declarations as well.
 */
function defaultGraphKeysAdmissible(value: unknown): boolean {
  if (Array.isArray(value)) return value.every(defaultGraphKeysAdmissible);
  if (value !== null && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).every(
      ([key, entry]) =>
        forbiddenSinkReason('prop', key) === null && defaultGraphKeysAdmissible(entry),
    );
  }
  return true;
}

/**
 * Read one sidecar `default` initializer into the proven default vocabulary.
 *
 * Accepted forms: a static primitive, a bounded recursively literal
 * array/object graph (`literalValue`; spreads/identifiers/functions and
 * `__proto__` already refuse there), or a `trustedHtml('<literal>')` call whose
 * callee is the canonical runtime import (the class-lane provenance rule).
 * Every recursive object key in the graph is additionally checked with the
 * canonical `forbiddenSinkReason('prop', …)` predicate — the same rule the
 * scanner and the runtime authoring face apply — so `__proto__`,
 * `constructor` and `prototype` are refused at any depth. Anything else
 * refuses with a source-located message.
 *
 * The shape tests read THROUGH the runtime-identity TypeScript wrappers the
 * canonical `unwrapExpression` strips (`(...)`, `as T`, `satisfies T`, `!`,
 * `<T>`); this function reports no node of its own — the CALLER positions the
 * refusal at the authored initializer — so unwrapping here cannot move a
 * diagnostic.
 */
function readPropertyDefault(
  sourceFile: ts.SourceFile,
  initializer: ts.Expression,
  context: string,
):
  | { readonly kind: 'read'; readonly value: IslandPropertyDefault }
  | {
      readonly kind: 'refused';
      readonly message: string;
    } {
  // ONE unwrap serves both halves, so the shape inspection reads through every
  // runtime-identity wrapper the router's static scanner admits. `literalValue`
  // carries its OWN narrower unwrap (parentheses, `as` and `<T>` only — no
  // `satisfies`, no `!`), so the canonical one has to be applied here first.
  // This function reports no node of its own — the CALLER positions the refusal
  // at the authored initializer — so unwrapping here cannot move a diagnostic.
  const value = unwrapExpression(initializer) as ts.Expression;
  const literal = literalValue(value);
  if (literal !== undefined && defaultGraphDepthOk(literal, 0)) {
    if (literal === null) {
      return {
        kind: 'refused',
        message: `openElement.properties.${context} must not be null; declare an explicit literal default`,
      };
    }
    if (!defaultGraphKeysAdmissible(literal)) {
      return {
        kind: 'refused',
        message:
          `openElement.properties.${context}.default must not contain a property-sink key ` +
          '("__proto__", "constructor" or "prototype") at any depth; use an ordinary data key',
      };
    }
    return { kind: 'read', value: { kind: 'literal', value: literal } };
  }
  if (ts.isCallExpression(value)) {
    const intrinsics = createModuleIntrinsicBindings(sourceFile);
    const resolution = intrinsics.resolveIntrinsic(value.expression, 'trustedHtml');
    if (!resolution.canonical) {
      return {
        kind: 'refused',
        message:
          `openElement.properties.${context} must be created by the canonical ` +
          "`trustedHtml(...)` import from '@openelement/element'; a same-name or aliased callee " +
          'is not admitted',
      };
    }
    if (value.arguments.length !== 1) {
      return {
        kind: 'refused',
        message: `openElement.properties.${context} trustedHtml(...) takes exactly one literal string`,
      };
    }
    // The scanner unwraps the argument too, so a wrapped literal string is the
    // same admitted value on both sides.
    const html = unwrapExpression(value.arguments[0]!);
    if (!ts.isStringLiteral(html) && !ts.isNoSubstitutionTemplateLiteral(html)) {
      return {
        kind: 'refused',
        message: `openElement.properties.${context} trustedHtml(...) requires a literal string argument`,
      };
    }
    return { kind: 'read', value: { kind: 'trustedHtml', html: html.text } };
  }
  return {
    kind: 'refused',
    message:
      `openElement.properties.${context} must be a static string, number, or boolean literal, ` +
      'a recursively literal array/object graph, or trustedHtml(<literal string>)',
  };
}

/**
 * Read the sidecar's `properties` table from the authored AST.
 *
 * The shape is the platform-fact complement of the typed props parameter:
 * an object map keyed by member name, each entry carrying `reflect`,
 * `attribute` and `default` only. It is deliberately narrower than the
 * scanner's parser in one direction (it needs the same facts) and identical
 * in the other (fail closed on anything not provable from literal text). The
 * type/name cross-check is the admission's job because only it sees the root
 * component's parameter.
 *
 * The shape tests read through the runtime-identity TypeScript wrappers the
 * canonical `unwrapExpression` strips (`(...)`, `as T`, `satisfies T`, `!`,
 * `<T>`); a refusal still reports the AUTHORED node and its authored text.
 */
export function readIslandPropertyTable(
  sourceFile: ts.SourceFile,
  node: ts.Expression,
):
  | { readonly kind: 'read'; readonly declarations: readonly IslandPropertyDeclaration[] }
  | {
      readonly kind: 'refused';
      readonly diagnostic: IrDiagnostic;
    } {
  const refuse = (at: ts.Node, message: string) => ({
    kind: 'refused' as const,
    diagnostic: propertyDiagnostic(sourceFile, at, message),
  });
  // Shape tests read THROUGH the runtime-identity TypeScript wrappers; every
  // `refuse(...)` below keeps the AUTHORED node, so a wrapped literal is
  // admitted and a genuinely dynamic value still reports what the author wrote.
  const object = unwrapExpression(node);
  if (!ts.isObjectLiteralExpression(object)) {
    return refuse(node, 'openElement.properties must be an object of static property entries');
  }
  const declarations: IslandPropertyDeclaration[] = [];
  const names = new Set<string>();
  const attributes = new Set<string>();
  for (const entry of object.properties) {
    if (!ts.isPropertyAssignment(entry)) {
      return refuse(
        entry,
        'openElement.properties must contain only static property entries; ' +
          `"${entry.getText(sourceFile)}" cannot be read statically`,
      );
    }
    const name = staticPropertyName(entry.name);
    if (name === null) {
      return refuse(
        entry.name,
        `the openElement.properties key "${entry.name.getText(sourceFile)}" is not a static ` +
          'property name',
      );
    }
    if (!ISLAND_PROPERTY_NAME.test(name)) {
      return refuse(
        entry.name,
        `openElement.properties key "${name}" must be an identifier naming a typed props member`,
      );
    }
    const sinkReason = forbiddenSinkReason('prop', name);
    if (sinkReason !== null) {
      return refuse(
        entry.name,
        `openElement.properties key "${name}" is not an admissible property name: ${sinkReason}`,
      );
    }
    // A duplicate NAME is refused before any attribute resolution: with
    // `attribute: false` (or distinct explicit attributes) the resolved
    // attribute set cannot see it, and the shell would throw a duplicate
    // property at class creation instead of the build failing here (D2).
    if (names.has(name)) {
      return refuse(
        entry.name,
        `openElement.properties declares property "${name}" more than once`,
      );
    }
    names.add(name);
    const table = unwrapExpression(entry.initializer);
    if (!ts.isObjectLiteralExpression(table)) {
      return refuse(entry.initializer, `openElement.properties.${name} must be an object`);
    }
    const seenFields = new Set<string>();
    let reflect = false;
    let attribute: string | null | undefined;
    let attributeExplicit = false;
    let defaultValue: IslandPropertyDefault | undefined;
    for (const field of table.properties) {
      if (!ts.isPropertyAssignment(field)) {
        return refuse(
          field,
          `openElement.properties.${name} must contain only static key/value pairs; ` +
            `"${field.getText(sourceFile)}" cannot be read statically`,
        );
      }
      const fieldName = staticPropertyName(field.name);
      if (fieldName === null || !ISLAND_PROPERTY_FIELDS.has(fieldName)) {
        return refuse(
          field.name,
          `openElement.properties.${name} does not accept ` +
            `"${field.name.getText(sourceFile)}" — admitted options are reflect, attribute, and ` +
            'default (the property type comes from the typed props parameter)',
        );
      }
      if (seenFields.has(fieldName)) {
        return refuse(field, `openElement.properties.${name} declares ${fieldName} more than once`);
      }
      seenFields.add(fieldName);
      if (fieldName === 'reflect') {
        const value = unwrapExpression(field.initializer);
        if (value.kind !== ts.SyntaxKind.TrueKeyword && value.kind !== ts.SyntaxKind.FalseKeyword) {
          return refuse(
            field.initializer,
            `openElement.properties.${name}.reflect must be a static boolean literal`,
          );
        }
        reflect = value.kind === ts.SyntaxKind.TrueKeyword;
      } else if (fieldName === 'attribute') {
        const value = unwrapExpression(field.initializer);
        if (value.kind !== ts.SyntaxKind.FalseKeyword && !ts.isStringLiteral(value)) {
          return refuse(
            field.initializer,
            `openElement.properties.${name}.attribute must be a static string literal or false`,
          );
        }
        // `resolveDeclaredAttribute` reports no node of its own, so it takes the
        // unwrapped value the shape test above already proved.
        attribute = resolveDeclaredAttribute(name, value as ts.Expression);
        attributeExplicit = true;
        if (attribute !== null) {
          if (attribute.length === 0 || !isSafeAttributeName(attribute)) {
            return refuse(
              field.initializer,
              `openElement.properties.${name}.attribute "${attribute}" is not a safe HTML ` +
                'attribute name',
            );
          }
        }
      } else {
        const parsed = readPropertyDefault(sourceFile, field.initializer, `${name}.default`);
        if (parsed.kind === 'refused') return refuse(field.initializer, parsed.message);
        defaultValue = parsed.value;
      }
    }
    if (reflect && attribute === null) {
      return refuse(
        entry,
        `openElement.properties.${name} cannot reflect without an attribute channel ` +
          '(attribute: false)',
      );
    }
    const effectiveAttribute = resolveIslandPropertyAttribute(name, attribute);
    if (effectiveAttribute !== null) {
      if (attributes.has(effectiveAttribute)) {
        return refuse(
          entry,
          `openElement.properties declares attribute "${effectiveAttribute}" more than once`,
        );
      }
      attributes.add(effectiveAttribute);
    }
    declarations.push({
      name,
      attribute: effectiveAttribute,
      attributeExplicit,
      reflect,
      ...(defaultValue === undefined ? {} : { default: defaultValue }),
      node: entry,
    });
  }
  return { kind: 'read', declarations };
}
