/**
 * Single source projection for the bilingual error reference. The compiler
 * literals, framework registries and direct errors supply identifiers,
 * locations and source messages. The site's authored recovery taxonomy fills
 * in guidance where needed. The release check regenerates in memory and
 * rejects undocumented codes and drift in the module the route consumes.
 */
import { formatJson } from '@openelement/element/build-utils';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import {
  readPackage,
  releasePublishOrder,
  type PackageInfo,
} from '../../tools/lib/package-graph.ts';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import process from 'node:process';
import { compilerRecovery, runtimeSpecific, runtimeStages } from '../app/site-ui/error-recovery.ts';

export const ERROR_CODES_ARTIFACT = 'www/app/data/_generated-error-codes.ts';
const ERROR_CODES_ROUTE = 'www/app/routes/errors.tsx';
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
/** Required source files whose producer-owned maps supply the framework catalogue. */
const RUNTIME_CODE_SOURCES: readonly string[] = [
  'packages/protocol/src/errors.ts',
  'packages/router/src/internal/error-codes.ts',
  'packages/router/src/internal/error-codes-build.ts',
  'packages/router/src/vite/build-plan.ts',
  'packages/router/src/vite/internal/module-graph-walk.ts',
  'packages/router/src/vite/internal/recipe-module-graph.ts',
  'packages/router/src/vite/internal/ssg/page-classification.ts',
  'packages/router/src/vite/internal/ssg/route-style-links.ts',
  'packages/router/src/vite/internal/ssg/static-component-scanner.ts',
  'packages/compiler/src/internal/compiler/component-package-build/diagnostics.ts',
];

export interface CodeOccurrence {
  path: string;
  line: number;
  /** The static message text at this call site, `''` when it is dynamic. */
  message: string;
}

export interface DiagnosticCode {
  code: string;
  /** Most frequent normalized message across call sites, with deterministic ties. */
  summary: string;
  /** Every distinct normalized message, sorted. */
  messages: string[];
  occurrences: CodeOccurrence[];
}

export interface RuntimeCode {
  family: string;
  name: string;
  value: string;
  summary: string;
  path: string;
  line: number;
}

export interface ErrorCodesBuild {
  diagnostics: DiagnosticCode[];
  runtime: RuntimeCode[];
  failures: string[];
}

async function readReleasePackages(): Promise<PackageInfo[]> {
  const packages: PackageInfo[] = [];
  for (const entry of await readdir(join(repoRoot, 'packages'), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const info = await readPackage(join(repoRoot, 'packages', entry.name));
    if (info !== null) packages.push(info);
  }
  return releasePublishOrder(packages);
}

const OEC_CODE = /^OEC\d{4}$/;
const RUNTIME_MAP =
  /(?:ErrorCode|DiagnosticCode|ClassificationCode)$|^COMPONENT_PACKAGE_BUILD_DIAGNOSTIC$/u;
const REGISTRY_CODE =
  /^(?:(?:OE|OPEN_ELEMENT)_[A-Z0-9_]+|BOUNDARY_CAUGHT|RENDER_ERROR|SSR_DOM_ACCESS_UNSUPPORTED|SSR_RENDER_ERROR|UNKNOWN)$/u;
const DIRECT_CODE = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/u;

/**
 * Normalize a message for display: collapse whitespace and replace template
 * interpolations with `…`, so (`attribute name "${name}" is unsafe`) reads as
 * a stable, source-independent sentence. The raw text is never edited, only
 * this rendered copy.
 */
function normalizeMessage(text: string): string {
  return text.replace(/\s+/g, ' ').replaceAll('${', '…${').trim();
}

/** Unwrap `as const` / `satisfies` / parentheses around an expression. */
function unwrapExpression(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isParenthesizedExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

/**
 * Render a message expression as the table's display text. Literals contribute
 * their text; template holes and non-literal subexpressions render as `…` (a
 * call renders as `callee(…)`), so a partly dynamic message still documents
 * itself and a wholly dynamic one reads as its own producer. Nothing here is
 * invented: every character comes from the source expression.
 */
function renderStaticText(node: ts.Node | undefined): string {
  if (!node) return '';
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) {
    return node.head.text + node.templateSpans.map((span) => `…${span.literal.text}`).join('');
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return renderStaticText(node.left) + renderStaticText(node.right);
  }
  if (ts.isCallExpression(node)) return `${node.expression.getText()}(…)`;
  if (ts.isIdentifier(node)) return node.text;
  return '…';
}

function jsDocSummary(node: ts.Node): string {
  return normalizeMessage(
    ts
      .getJSDocCommentsAndTags(node)
      .filter(ts.isJSDoc)
      .map((doc) => ts.getTextOfJSDocComment(doc.comment) ?? '')
      .join(' '),
  );
}

/** The message following a code literal in the enclosing call, when static. */
function messageAfter(node: ts.Node): string {
  const parent = node.parent;
  // Call shape: fail(node, 'OECXXXX', 'message')
  if (parent && ts.isCallExpression(parent)) {
    const index = parent.arguments.indexOf(node as ts.Expression);
    if (index !== -1) {
      for (let next = index + 1; next < parent.arguments.length; next++) {
        const text = renderStaticText(parent.arguments[next]);
        if (text !== '' && text !== '…') return text;
      }
      return '';
    }
  }
  if (
    ts.isPropertyAssignment(parent) &&
    ts.isIdentifier(parent.name) &&
    parent.name.text !== 'code'
  ) {
    // A vocabulary map can declare a diagnostic ahead of its first raising site.
    return jsDocSummary(parent);
  }
  // Diagnostic-object shape: { code: 'OECXXXX', message: ... }
  if (
    parent &&
    ts.isPropertyAssignment(parent) &&
    ts.isIdentifier(parent.name) &&
    parent.name.text === 'code' &&
    parent.parent &&
    ts.isObjectLiteralExpression(parent.parent)
  ) {
    for (const property of parent.parent.properties) {
      if (
        ts.isPropertyAssignment(property) &&
        ts.isIdentifier(property.name) &&
        property.name.text === 'message'
      ) {
        const text = renderStaticText(unwrapExpression(property.initializer));
        return text === '…' ? '' : text;
      }
    }
  }
  return '';
}

/** Every string literal in the file whose text is an OEC code. */
function collectCodes(
  source: ts.SourceFile,
  path: string,
  out: Map<string, CodeOccurrence[]>,
  direct: RuntimeCode[],
): void {
  const visit = (node: ts.Node): void => {
    const declared = directErrorCode(node, source, path);
    if (declared !== undefined) direct.push(declared);
    const isCodeLiteral =
      (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
      OEC_CODE.test(node.text);
    if (isCodeLiteral) {
      const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      const list = out.get(node.text) ?? [];
      list.push({ path, line, message: normalizeMessage(messageAfter(node)) });
      out.set(node.text, list);
      // A code literal that is a call's own argument also carries the message
      // as a following argument; keep walking so nested calls are collected.
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

/**
 * A literal on a framework error constructor is a real producer declaration.
 * Match the constructor and its options shape, leaving unrelated string
 * constants and contextual OEIR diagnostics out of this inventory.
 */
function directErrorCode(
  node: ts.Node,
  source: ts.SourceFile,
  path: string,
): RuntimeCode | undefined {
  if (
    !ts.isNewExpression(node) ||
    !ts.isIdentifier(node.expression) ||
    node.expression.text !== 'OpenElementError'
  )
    return;
  const options = node.arguments?.[1];
  if (options === undefined || !ts.isObjectLiteralExpression(options)) return;
  for (const property of options.properties) {
    if (
      !ts.isPropertyAssignment(property) ||
      !ts.isIdentifier(property.name) ||
      property.name.text !== 'code' ||
      !ts.isStringLiteral(property.initializer)
    )
      continue;
    const value = property.initializer.text;
    if (!DIRECT_CODE.test(value)) return;
    return {
      family: 'DirectFrameworkError',
      name: value,
      value,
      summary: normalizeMessage(renderStaticText(node.arguments?.[0])),
      path,
      line: source.getLineAndCharacterOfPosition(property.name.getStart(source)).line + 1,
    };
  }
}

/**
 * Collect every exported `*ErrorCode` map: name, value and its leading JSDoc.
 * Keeping discovery structural means a new Router family such as
 * `RouteScanErrorCode` cannot be omitted by forgetting to update a second
 * hand-maintained list. The exported registry is the authority: each named
 * entry must have a non-empty static string, while unrelated constants and
 * literals elsewhere in the file are never included.
 */
export function collectRuntimeCodes(text: string, path: string, failures: string[]): RuntimeCode[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const codes: RuntimeCode[] = [];
  // Only earlier, same-module literal const bindings can supply a map value.
  const literals = new Map<string, string>();
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const statement = node.parent.parent;
      const topLevel = ts.isVariableStatement(statement) && statement.parent === source;
      if (topLevel && statement.declarationList.flags & ts.NodeFlags.Const) {
        const literal = unwrapExpression(node.initializer);
        if (ts.isStringLiteralLike(literal)) literals.set(node.name.text, literal.text);
      }
      if (
        RUNTIME_MAP.test(node.name.text) &&
        ts.isVariableStatement(statement) &&
        statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
      ) {
        const mapName = node.name.text;
        const initializer = unwrapExpression(node.initializer);
        if (!ts.isObjectLiteralExpression(initializer)) {
          failures.push(`${path}: ${mapName} is not an object literal`);
        } else {
          const firstIndex = codes.length;
          for (const property of initializer.properties) {
            if (!ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name)) {
              failures.push(`${path}: ${mapName} contains a non-literal code entry`);
              continue;
            }
            const valueNode = unwrapExpression(property.initializer);
            const value = ts.isStringLiteralLike(valueNode)
              ? valueNode.text
              : topLevel && ts.isIdentifier(valueNode)
                ? (literals.get(valueNode.text) ?? '')
                : '';
            if (value === '') {
              failures.push(`${path}: ${mapName}.${property.name.text} has no static value`);
              continue;
            }
            if (!REGISTRY_CODE.test(value)) {
              failures.push(
                `${path}: ${mapName}.${property.name.text} has an unclassified code ${value}`,
              );
              continue;
            }
            const summary = jsDocSummary(property);
            codes.push({
              family: mapName,
              name: property.name.text,
              value,
              summary,
              path,
              line: source.getLineAndCharacterOfPosition(property.name.getStart(source)).line + 1,
            });
          }
          if (codes.length === firstIndex) {
            failures.push(`${path}: ${mapName} declares no recognized error-code values`);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return codes.sort((a, b) => a.value.localeCompare(b.value));
}

export async function buildErrorCodes(): Promise<ErrorCodesBuild> {
  const failures: string[] = [];
  const packages = await readReleasePackages();
  const occurrences = new Map<string, CodeOccurrence[]>();
  const direct: RuntimeCode[] = [];

  for (const info of packages) {
    for (const entry of await readdir(join(info.dir, 'src'), {
      recursive: true,
      withFileTypes: true,
    })) {
      if (entry.isDirectory() || (!entry.name.endsWith('.ts') && !entry.name.endsWith('.tsx'))) {
        continue;
      }
      const entryPath = `${entry.parentPath}/${entry.name}`;
      const path = entryPath.slice(repoRoot.length).replace(/^\//, '');
      const text = await readFile(entryPath, 'utf8');
      const source = ts.createSourceFile(
        path,
        text,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
      );
      collectCodes(source, path, occurrences, direct);
    }
  }

  const diagnostics: DiagnosticCode[] = [...occurrences.entries()]
    .map(([code, sites]) => {
      const sorted = [...sites].sort((a, b) =>
        a.path === b.path ? a.line - b.line : a.path.localeCompare(b.path),
      );
      const messages = [
        ...new Set(sorted.map((site) => site.message).filter((m) => m !== '')),
      ].sort();
      // The gloss is the message the code actually raises most often — the
      // shape most call sites agree on — with ties going to the first in
      // sorted order, so the table never invents a description.
      const counts = new Map<string, number>();
      for (const message of sorted.map((site) => site.message)) {
        if (message === '') continue;
        counts.set(message, (counts.get(message) ?? 0) + 1);
      }
      let summary = '';
      let best = 0;
      for (const message of messages) {
        const count = counts.get(message) ?? 0;
        if (count > best) {
          summary = message;
          best = count;
        }
      }
      return { code, summary, messages, occurrences: sorted };
    })
    .sort((a, b) => a.code.localeCompare(b.code));

  if (diagnostics.length === 0) {
    failures.push('no OEC diagnostic codes found in the retained packages');
  }

  const runtime: RuntimeCode[] = [];
  const seenRuntimeValues = new Set<string>();
  for (const path of RUNTIME_CODE_SOURCES) {
    const absolute = join(repoRoot, path);
    let text: string;
    try {
      text = await readFile(absolute, 'utf8');
    } catch (cause) {
      throw new Error(`runtime code source ${path} is missing`, { cause });
    }
    const collected = collectRuntimeCodes(text, path, failures);
    if (collected.length === 0) {
      failures.push(`${path} declares none of its diagnostic code maps`);
    }
    for (const code of collected) {
      if (seenRuntimeValues.has(code.value)) {
        failures.push(`${path} declares a duplicate runtime code value ${code.value}`);
        continue;
      }
      seenRuntimeValues.add(code.value);
      runtime.push(code);
    }
  }
  if (runtime.length === 0) {
    failures.push('the runtime code sources declare no error-code constants');
  }
  direct.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
  for (const code of direct) {
    if (seenRuntimeValues.has(code.value)) continue;
    seenRuntimeValues.add(code.value);
    runtime.push(code);
  }

  for (const diagnostic of diagnostics) {
    if (!diagnostic.summary) {
      failures.push(`${diagnostic.code} has no representative message at its source declarations`);
    }
    if (!Object.hasOwn(compilerRecovery, diagnostic.code)) {
      failures.push(`${diagnostic.code} has no bilingual compiler recovery entry`);
    }
  }
  for (const code of runtime) {
    if (!Object.hasOwn(runtimeStages, code.family)) {
      failures.push(`${code.path}: ${code.family} has no runtime troubleshooting category`);
    }
    if ((!code.summary || code.summary === '…') && !Object.hasOwn(runtimeSpecific, code.value)) {
      failures.push(`${code.value} has no representative message or authored meaning`);
    }
  }

  await checkPageIsProjection(diagnostics, failures);

  return { diagnostics, runtime, failures };
}

/**
 * The /errors page must be a projection of the generated inventory, never a
 * second copy of it (P6). Two machine checks make that structural rather than
 * a convention: the route module must import the generated artifact (it is the
 * one that projects the inventory onto the presentation element's properties),
 * and neither the page element nor the route may contain an `OEC####` literal —
 * a hand-written code list would duplicate the generated rows.
 */
async function checkPageIsProjection(
  diagnostics: readonly DiagnosticCode[],
  failures: string[],
): Promise<void> {
  const routeText = await readFile(join(repoRoot, ERROR_CODES_ROUTE), 'utf8');
  const literal = routeText.match(/OEC\d{4}/);
  if (literal) {
    failures.push(`${ERROR_CODES_ROUTE} contains the hard-coded diagnostic ${literal[0]}`);
  }
  if (!routeText.includes('_generated-error-codes.ts')) {
    failures.push(`${ERROR_CODES_ROUTE} must import ${ERROR_CODES_ARTIFACT}`);
  }
  const familyPrefixes = [...routeText.matchAll(/'(OEC\d{2,})'/g)].map((match) => match[1]);
  for (const prefix of new Set(diagnostics.map((record) => record.code.slice(0, 5)))) {
    if (!familyPrefixes.some((family) => prefix.startsWith(family))) {
      failures.push(
        `${ERROR_CODES_ROUTE}: no code family entry covers '${prefix}…' — add the family ` +
          'label so the new codes are not labelled generically',
      );
    }
  }
}

export function renderErrorCodesModule(build: ErrorCodesBuild): string {
  const payload = {
    diagnostics: build.diagnostics,
    runtime: build.runtime,
  };
  return (
    '// Auto-generated by www/tools/generate-error-codes.ts (#1414) — do not edit\n' +
    '// Source of truth: compiler literals, framework code maps, and direct errors in packages/*/src.\n' +
    '// Regenerate with `pnpm --filter @openelement/www run generate:error-codes`; the file is\n' +
    '// untracked and rebuilt before test/site:build.\n' +
    `export const errorCodes = ${formatJson(payload).trimEnd()} as const;\n`
  );
}

if (import.meta.main) {
  const check = process.argv.slice(2).includes('--check');
  const build = await buildErrorCodes();
  if (build.failures.length > 0) {
    console.error('error-code reference validation failed:');
    for (const failure of build.failures) console.error(`- ${failure}`);
    process.exit(1);
  }
  const module = renderErrorCodesModule(build);
  if (check) {
    let existing: string;
    try {
      existing = await readFile(join(repoRoot, ERROR_CODES_ARTIFACT), 'utf8');
    } catch {
      console.error(
        `${ERROR_CODES_ARTIFACT} is missing; run pnpm --filter @openelement/www run generate:error-codes`,
      );
      process.exit(1);
    }
    if (existing !== module) {
      console.error(
        `${ERROR_CODES_ARTIFACT} is stale; run pnpm --filter @openelement/www run generate:error-codes`,
      );
      process.exit(1);
    }
    console.log(`Error-code reference check passed (${ERROR_CODES_ARTIFACT} is byte-identical).`);
  } else {
    await writeFile(join(repoRoot, ERROR_CODES_ARTIFACT), module);
    const callSites = build.diagnostics.reduce((sum, code) => sum + code.occurrences.length, 0);
    console.log(
      `Wrote ${build.diagnostics.length} OEC codes (${callSites} call sites) and ` +
        `${build.runtime.length} runtime codes to ${ERROR_CODES_ARTIFACT}`,
    );
  }
}
