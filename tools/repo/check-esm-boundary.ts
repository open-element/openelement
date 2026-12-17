/** Check authored modules, templates and manifests across every workspace. */
import ts from 'typescript';
import { moduleSpecifier } from '../lib/typescript-ast.ts';
import { SHIPPED_SOURCE_ROOTS } from './version-bump-shipped.ts';

const signalEngine = /^@preact\/signals(?:-core)?(?:\/|$)/;
function importViolation(node: ts.Node, path: string): string | undefined {
  const specifier = moduleSpecifier(node);
  if (!specifier || !ts.isStringLiteralLike(specifier)) return;
  const name = specifier.text;
  if (/^(?:npm:)?(?:zod|valibot)(?:@|\/|$)/.test(name))
    return 'schema-validation library import: ' + name;
  if (signalEngine.test(name) && !path.startsWith('packages/element/src/internal/signal/'))
    return 'signal engine import outside the adapter: ' + name;
}

import { readFile } from 'node:fs/promises';
import process from 'node:process';
import { emitSummary } from './checker-io.ts';
import { spawnCommand } from '../lib/node-command.ts';

interface EsmViolation {
  where: string;
  message: string;
}

function moduleViolation(node: ts.Node): string | undefined {
  if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference))
    return 'import = require';
  if (ts.isExportAssignment(node) && node.isExportEquals) return 'export =';
  if (ts.isIdentifier(node) && ['createRequire', '__dirname', '__filename'].includes(node.text))
    return node.text;
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
    if (node.expression.text === 'require') return 'require()';
    if (
      node.expression.text === 'define' &&
      node.arguments[0] &&
      ts.isArrayLiteralExpression(node.arguments[0])
    )
      return 'AMD define()';
  }
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
    if (node.argumentExpression.text === 'CommonJS') return 'CommonJS compilation';
    if (
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'module' &&
      node.argumentExpression.text === 'exports'
    )
      return 'module exports';
  }
  if (ts.isPropertyAccessExpression(node)) {
    if (node.name.text === 'CommonJS') return 'CommonJS compilation';
    if (ts.isIdentifier(node.expression)) {
      if (node.expression.text === 'require' && node.name.text === 'resolve')
        return 'require.resolve';
      if (node.expression.text === 'module' && node.name.text === 'exports')
        return 'module.exports';
      if (
        node.expression.text === 'exports' &&
        ts.isBinaryExpression(node.parent) &&
        node.parent.left === node
      )
        return 'exports assignment';
    }
  }
  if (
    ts.isPropertyAssignment(node) &&
    /^(module|format|formats|moduleResolution)$/.test(node.name.getText().replace(/['"]/g, '')) &&
    /['"](?:cjs|commonjs)['"]/i.test(node.initializer.getText())
  )
    return 'CommonJS compilation';
  return undefined;
}

export function scanModuleSyntax(files: { path: string; text: string }[]): EsmViolation[] {
  const violations: EsmViolation[] = [];
  for (const { path, text } of files) {
    if (path.endsWith('.md')) continue;
    const published = SHIPPED_SOURCE_ROOTS.some((root) => path.startsWith(root + '/'));
    const file = ts.createSourceFile(
      path.replace(/\.tmpl$/, ''),
      text,
      ts.ScriptTarget.Latest,
      true,
    );
    const visit = (node: ts.Node): void => {
      const message =
        moduleViolation(node) ?? (published ? importViolation(node, path) : undefined);
      if (message)
        violations.push({
          where: path + ':' + (file.getLineAndCharacterOfPosition(node.getStart()).line + 1),
          message,
        });
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  return violations;
}

export function scanExportsConditions(
  records: { path: string; exports?: unknown }[],
): EsmViolation[] {
  const violations: EsmViolation[] = [];
  const visit = (path: string, node: unknown): void => {
    if (typeof node === 'string' && /\.c[jt]s$/.test(node)) {
      violations.push({ where: path, message: 'CommonJS target ' + node });
    } else if (Array.isArray(node)) {
      for (const entry of node) visit(path, entry);
    } else if (node !== null && typeof node === 'object') {
      for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
        if (key === 'require') {
          violations.push({ where: path, message: 'CommonJS conditional export' });
        } else visit(path, value);
      }
    }
  };
  for (const record of records) {
    visit(record.path, record.exports);
  }
  return violations;
}

async function trackedFiles(): Promise<string[]> {
  const command = await spawnCommand('git', {
    args: ['ls-files', '-z'],
    stdout: 'piped',
    stderr: 'null',
  });
  const { code, stdout } = command;
  if (code !== 0) throw new Error('git ls-files failed');
  return new TextDecoder().decode(stdout).split('\0').filter(Boolean);
}

if (import.meta.main) {
  const violations: EsmViolation[] = [];
  let count = 0;
  for (const path of await trackedFiles()) {
    const name = path.replace(/\.tmpl$/, '');
    if (/\.c[jt]s$/.test(name)) violations.push({ where: path, message: 'tracked CommonJS file' });
    if (name.endsWith('.mjs'))
      violations.push({ where: path, message: 'ship .js under type: module' });
    if (/\.[cm]?[jt]sx?$/.test(name)) {
      count++;
      violations.push(...scanModuleSyntax([{ path, text: await readFile(path, 'utf8') }]));
    }
    if (/(^|\/)package\.json$/.test(name)) {
      const manifest = JSON.parse(await readFile(path, 'utf8'));
      if (path === 'packages/element/package.json' || path === 'packages/router/package.json') {
        for (const name of Object.keys(manifest.dependencies ?? {})) {
          if (signalEngine.test(name))
            violations.push({ where: path, message: 'required signal engine dependency: ' + name });
        }
      }
      if (manifest.type !== 'module')
        violations.push({ where: path, message: 'declare type: module' });
      violations.push(
        ...scanExportsConditions([
          ...['exports', 'imports', 'main', 'module', 'types', 'bin'].map((key) => ({
            path: path + ' ' + key,
            exports: manifest[key],
          })),
        ]),
      );
      for (const command of Object.values<string>(manifest.scripts ?? {})) {
        if (/--(?:format|module|moduleResolution)(?:=|\s+)(?:cjs|commonjs)\b/i.test(command))
          violations.push({ where: path, message: 'CommonJS command' });
      }
    }
    if (/(^|\/)tsconfig(?:\.[^.]+)*\.jsonc?$/.test(name)) {
      const { config, error } = ts.parseConfigFileTextToJson(path, await readFile(path, 'utf8'));
      if (error) throw new Error(path + ' invalid tsconfig');
      if (/^commonjs$/i.test(config.compilerOptions?.module))
        violations.push({ where: path, message: 'CommonJS compilation' });
    }
  }
  if (violations.length > 0) {
    for (const violation of violations) {
      console.error(`FAIL ${violation.where}: ${violation.message}`);
    }
    console.error(`${violations.length} esm-boundary violation(s)`);
    process.exit(1);
  }
  emitSummary(`esm-boundary ok (${count} first-party modules scanned)`);
}
