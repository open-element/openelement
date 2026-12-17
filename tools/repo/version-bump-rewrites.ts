/**
 * Text rewrites for the release-line stamp sites.
 */
import ts from 'typescript';
import { readConfigVersion } from '../lib/release-roster.ts';
import { ADMITTED_TARGET_SOURCE, RELEASE_STATE, VERSION_SOURCE } from './version-bump-targets.ts';
import { escapeRegExp } from '../lib/text.ts';

/** Rewrite only the root version, preserving every byte outside its value. */
export function rewriteConfigVersion(text: string, from: string, to: string): string {
  const file = ts.parseJsonText('package.json', text);
  const root = file.statements[0]?.expression;
  if (root && ts.isObjectLiteralExpression(root) && readConfigVersion(text) === from) {
    // JSON.parse takes the last occurrence of a repeated key.
    const field = root.properties.findLast(
      ({ name }) => name && ts.isStringLiteral(name) && name.text === 'version',
    );
    if (field && ts.isPropertyAssignment(field)) {
      const value = field.initializer;
      return text.slice(0, value.getStart(file)) + JSON.stringify(to) + text.slice(value.end);
    }
  }
  throw new Error(`package.json does not declare version "${from}"`);
}

/** Rewrite the CREATE_VERSION anchor; the other embedded starter pins stay put. */
export function rewriteCreateVersion(text: string, from: string, to: string): string {
  const pattern = new RegExp(`(CREATE_VERSION = ')${escapeRegExp(from)}(')`);
  if (!pattern.test(text)) {
    throw new Error(`CREATE_VERSION anchor for "${from}" not found in ${VERSION_SOURCE}`);
  }
  return text.replace(pattern, `$1${to}$2`);
}

/**
 * Rewrite release-state bookkeeping: `sourceVersion` (bare) and `activeTarget`
 * (`v`-prefixed). The `registry` dist-tags and `latestPrerelease` record what
 * npm serves and are deliberately NOT touched.
 */
export function rewriteReleaseState(text: string, from: string, to: string): string {
  const source = new RegExp(`("sourceVersion"\\s*:\\s*")${escapeRegExp(from)}(")`);
  const target = new RegExp(`("activeTarget"\\s*:\\s*"v)${escapeRegExp(from)}(")`);
  if (!source.test(text) || !target.test(text)) {
    throw new Error(`${RELEASE_STATE} does not carry sourceVersion/activeTarget "${from}"`);
  }
  return text.replace(source, `$1${to}$2`).replace(target, `$1${to}$2`);
}

/** The one admitted-train constant's binding name. */
const ADMITTED_TARGET_BINDING = 'ADMITTED_ACTIVE_TARGET';

/**
 * Locate the `ADMITTED_ACTIVE_TARGET` string-literal node in the owner
 * module's source. Parsed, not regex-matched: the stamp removes every
 * ambiguity a text pattern carries (comments, a renamed local, a second
 * literal) and fails closed when the binding is absent or not a string
 * literal.
 */
function admittedTargetLiteral(text: string): ts.StringLiteral {
  const file = ts.createSourceFile(
    ADMITTED_TARGET_SOURCE,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name)) continue;
      if (declaration.name.text !== ADMITTED_TARGET_BINDING) continue;
      const initializer = declaration.initializer;
      if (initializer && ts.isStringLiteral(initializer)) return initializer;
      throw new Error(
        `${ADMITTED_TARGET_SOURCE}: ${ADMITTED_TARGET_BINDING} must be a string-literal declaration`,
      );
    }
  }
  throw new Error(`${ADMITTED_TARGET_SOURCE}: ${ADMITTED_TARGET_BINDING} declaration not found`);
}

/** Read the admitted-train value currently carried by the owner module source. */
export function readAdmittedTarget(text: string): string {
  return admittedTargetLiteral(text).text;
}

/** Rewrite the admitted-train constant in its ONE owner module. */
export function rewriteAdmittedTarget(text: string, from: string, to: string): string {
  const literal = admittedTargetLiteral(text);
  if (literal.text !== `v${from}`) {
    throw new Error(
      `${ADMITTED_TARGET_SOURCE}: ${ADMITTED_TARGET_BINDING} is "${literal.text}", ` +
        `not "v${from}"`,
    );
  }
  // The owner module is TypeScript under oxfmt's singleQuote rule; keep the
  // literal spelling stable so a stamp never re-formats a line.
  return text.slice(0, literal.getStart()) + `'v${to}'` + text.slice(literal.end);
}

/** Rewrite one README source-tree sentence, anchored to its bilingual lead. */
export function rewriteReadmeSourceLine(
  text: string,
  from: string,
  to: string,
  anchor: string,
  path: string,
): string {
  const pattern = new RegExp(`(${escapeRegExp(anchor)})${escapeRegExp(from)}(\`)`);
  if (!pattern.test(text)) {
    throw new Error(`${path} does not carry the source-tree line for "${from}"`);
  }
  return text.replace(pattern, `$1${to}$2`);
}
