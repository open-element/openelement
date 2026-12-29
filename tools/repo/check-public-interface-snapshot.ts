/**
 * Generate/check the deterministic retained-package public-interface baseline.
 *
 * Cross-package `@openelement/*` imports are pinned to workspace sources via
 * `ts.CompilerOptions.paths` built from each package's package.json `exports`,
 * so the snapshot depends only on the checked-out sources — never on whatever
 * `node_modules/@openelement/*` layout the generating machine happens to have.
 */
import { formatJson } from '@openelement/element/internal/build-utils';
import ts from 'typescript';
import { resolve } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import process from 'node:process';
import { emitSummary } from './checker-io.ts';
import { sha256Hex } from '../lib/deterministic-tar.ts';
import {
  publicSymbolName,
  entryPrograms,
  isTypeScriptEntry,
  resolveAlias,
} from '../lib/typescript-ast.ts';
import { workspacePaths, readPackages, releasePublishOrder } from '../lib/package-graph.ts';
import { isMainModule } from '../lib/is-main-module.ts';

const PUBLIC_SNAPSHOT = 'docs/release/public-interface-snapshot.json';
const INTERNAL_ABI_SNAPSHOT = 'docs/release/internal-abi-snapshot.json';
const TYPE_FLAGS =
  ts.TypeFormatFlags.NoTruncation |
  ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope |
  ts.TypeFormatFlags.WriteTypeArgumentsOfSignature;

function isInsidePackage(declaration: ts.Declaration, packageDir: string): boolean {
  const file = resolve(declaration.getSourceFile().fileName);
  return file.startsWith(`${resolve(packageDir)}/`);
}

function isPrivate(symbol: ts.Symbol): boolean {
  return (symbol.declarations ?? []).some(
    (declaration) =>
      ts.canHaveModifiers(declaration) &&
      ts
        .getModifiers(declaration)
        ?.some((modifier) => modifier.kind === ts.SyntaxKind.PrivateKeyword),
  );
}

function isReadonly(symbol: ts.Symbol): boolean {
  return (symbol.declarations ?? []).some(
    (declaration) =>
      ts.canHaveModifiers(declaration) &&
      ts
        .getModifiers(declaration)
        ?.some((modifier) => modifier.kind === ts.SyntaxKind.ReadonlyKeyword),
  );
}

function signatureShape(
  checker: ts.TypeChecker,
  signature: ts.Signature,
  packageDir: string,
  seen: Set<number>,
  depth: number,
): string {
  const declaration = signature.getDeclaration();
  const typeParameters = signature.getTypeParameters() ?? [];
  const generics =
    typeParameters.length === 0
      ? ''
      : `<${typeParameters
          .map((parameter) => {
            const constraint = parameter.getConstraint();
            const fallback = parameter.getDefault();
            return [
              checker.typeToString(parameter, declaration, TYPE_FLAGS),
              constraint
                ? `extends ${typeShape(checker, constraint, packageDir, seen, depth + 1)}`
                : '',
              fallback ? `=${typeShape(checker, fallback, packageDir, seen, depth + 1)}` : '',
            ]
              .filter(Boolean)
              .join(' ');
          })
          .join(',')}>`;
  const parameters = signature
    .getParameters()
    .map((parameter) => {
      const parameterDeclaration = parameter.valueDeclaration ?? parameter.declarations?.[0];
      const type = parameterDeclaration
        ? checker.getTypeOfSymbolAtLocation(parameter, parameterDeclaration)
        : checker.getAnyType();
      const optional = (parameter.flags & ts.SymbolFlags.Optional) !== 0 ? '?' : '';
      const rest =
        parameterDeclaration &&
        ts.isParameter(parameterDeclaration) &&
        parameterDeclaration.dotDotDotToken
          ? '...'
          : '';
      return `${rest}${parameter.getName()}${optional}:${typeShape(
        checker,
        type,
        packageDir,
        seen,
        depth + 1,
      )}`;
    })
    .join(',');
  return `${generics}(${parameters})=>${typeShape(
    checker,
    signature.getReturnType(),
    packageDir,
    seen,
    depth + 1,
  )}`;
}

function typeShape(
  checker: ts.TypeChecker,
  type: ts.Type,
  packageDir: string,
  seen: Set<number> = new Set(),
  depth = 0,
): string {
  if (depth > 20) return checker.typeToString(type, undefined, TYPE_FLAGS);
  if (type.isUnion()) {
    return `union(${type.types
      .map((part) => typeShape(checker, part, packageDir, new Set(seen), depth + 1))
      .sort()
      .join('|')})`;
  }
  if (type.isIntersection()) {
    return `intersection(${type.types
      .map((part) => typeShape(checker, part, packageDir, new Set(seen), depth + 1))
      .sort()
      .join('&')})`;
  }

  const typeId = (type as ts.Type & { id?: number }).id;
  if (typeId !== undefined && seen.has(typeId)) {
    return `recursive(${checker.typeToString(type, undefined, TYPE_FLAGS)})`;
  }
  const nextSeen = new Set(seen);
  if (typeId !== undefined) nextSeen.add(typeId);

  if ((type.flags & ts.TypeFlags.Object) === 0) {
    return checker.typeToString(type, undefined, TYPE_FLAGS);
  }

  if (checker.isTupleType(type)) {
    const arguments_ = checker.getTypeArguments(type as ts.TypeReference);
    return `tuple(${arguments_
      .map((item) => typeShape(checker, item, packageDir, nextSeen, depth + 1))
      .join(',')})`;
  }
  if (checker.isArrayType(type)) {
    const [item] = checker.getTypeArguments(type as ts.TypeReference);
    return `array(${item ? typeShape(checker, item, packageDir, nextSeen, depth + 1) : 'unknown'})`;
  }

  const symbol = type.aliasSymbol ?? type.getSymbol();
  const declarations = symbol?.declarations ?? [];
  const local = declarations.some((declaration) => isInsidePackage(declaration, packageDir));
  const anonymous = symbol?.getName() === '__type' || symbol?.getName() === '__object';
  if (!local && !anonymous) return checker.typeToString(type, undefined, TYPE_FLAGS);

  const parts: string[] = [];
  for (const property of checker
    .getPropertiesOfType(type)
    .sort((a, b) => a.getName().localeCompare(b.getName()))) {
    if (isPrivate(property) || property.getName().startsWith('#')) continue;
    const declaration = property.valueDeclaration ?? property.declarations?.[0];
    if (!declaration) continue;
    // External lib/DOM inheritance is not owned by this package. Local
    // inherited members are pinned by their exported base symbol.
    if (!(property.declarations ?? []).some((item) => isInsidePackage(item, packageDir))) continue;
    const propertyType = checker.getTypeOfSymbolAtLocation(property, declaration);
    const optional = (property.flags & ts.SymbolFlags.Optional) !== 0 ? '?' : '';
    const readonly = isReadonly(property) ? 'readonly ' : '';
    parts.push(
      `${readonly}${publicSymbolName(property)}${optional}:${typeShape(
        checker,
        propertyType,
        packageDir,
        nextSeen,
        depth + 1,
      )}`,
    );
  }
  for (const signature of checker.getSignaturesOfType(type, ts.SignatureKind.Call)) {
    parts.push(`call:${signatureShape(checker, signature, packageDir, nextSeen, depth + 1)}`);
  }
  for (const signature of checker.getSignaturesOfType(type, ts.SignatureKind.Construct)) {
    parts.push(`construct:${signatureShape(checker, signature, packageDir, nextSeen, depth + 1)}`);
  }
  for (const index of checker.getIndexInfosOfType(type)) {
    parts.push(
      `index:${typeShape(checker, index.keyType, packageDir, nextSeen, depth + 1)}=>${typeShape(
        checker,
        index.type,
        packageDir,
        nextSeen,
        depth + 1,
      )}`,
    );
  }
  if (parts.length === 0) return checker.typeToString(type, undefined, TYPE_FLAGS);
  return `{${parts.sort().join(';')}}`;
}

export async function publicInterfaceShape(
  entryFile: string,
  packageDir: string,
  load = entryPrograms({}),
): Promise<{ publicShapeSha256: string; publicSymbols: string[]; localAnyTypeAliases: string[] }> {
  const resolvedEntry = resolve(entryFile);
  const program = load(resolvedEntry);
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(resolvedEntry);
  if (!source) throw new Error(`TypeScript did not load public entry ${entryFile}`);
  const moduleSymbol = checker.getSymbolAtLocation(source);
  if (!moduleSymbol) throw new Error(`TypeScript did not resolve module ${entryFile}`);

  const localAnyTypeAliases: string[] = [];
  const publicSymbols = checker
    .getExportsOfModule(moduleSymbol)
    .map((exportSymbol) => {
      const target = resolveAlias(checker, exportSymbol);
      const declaration = target.valueDeclaration ?? target.declarations?.[0] ?? source;
      const shapes: string[] = [];
      if ((target.flags & ts.SymbolFlags.Value) !== 0) {
        shapes.push(
          `value:${typeShape(
            checker,
            checker.getTypeOfSymbolAtLocation(target, declaration),
            packageDir,
          )}`,
        );
      }
      if (
        (target.flags &
          (ts.SymbolFlags.Type |
            ts.SymbolFlags.Interface |
            ts.SymbolFlags.TypeAlias |
            ts.SymbolFlags.Class |
            ts.SymbolFlags.Enum)) !==
        0
      ) {
        const declaredShape = typeShape(
          checker,
          checker.getDeclaredTypeOfSymbol(target),
          packageDir,
        );
        // A local type alias collapsing to `any` means an import failed to
        // resolve — a resolution defect, not a contract. Reported so the
        // --write path can refuse to pin a degraded baseline.
        if (
          (target.flags & ts.SymbolFlags.TypeAlias) !== 0 &&
          declaredShape === 'any' &&
          (target.declarations ?? []).some((item) => isInsidePackage(item, packageDir))
        ) {
          localAnyTypeAliases.push(exportSymbol.getName());
        }
        shapes.push(`type:${declaredShape}`);
      }
      if ((target.flags & ts.SymbolFlags.Namespace) !== 0) {
        const members = checker
          .getExportsOfModule(target)
          .map((member) => member.getName())
          .sort();
        shapes.push(`namespace:${members.join(',')}`);
      }
      return `${exportSymbol.getName()}=${shapes.sort().join('|')}`;
    })
    .sort();
  const publicShapeSha256 = await sha256Hex(new TextEncoder().encode(publicSymbols.join('\n')));
  return { publicShapeSha256, publicSymbols, localAnyTypeAliases };
}

function isInternalAbiExport(path: string): boolean {
  return path.startsWith('./internal/');
}

interface SnapshotDeclaration {
  readonly publicShapeSha256: string;
  readonly publicSymbols?: readonly unknown[];
  readonly publicSymbolDigests?: readonly unknown[];
}

interface SnapshotPackage {
  readonly exports: Record<string, unknown>;
  readonly declarations: Record<string, SnapshotDeclaration>;
}

function snapshotStats(
  snapshot: { readonly packages: readonly SnapshotPackage[] },
  text: string,
): { readonly exports: number; readonly symbols: number; readonly bytes: number } {
  let exports = 0;
  let symbols = 0;
  for (const pkg of snapshot.packages) {
    exports += Object.keys(pkg.exports).length;
    for (const declaration of Object.values(pkg.declarations)) {
      symbols += (declaration.publicSymbols ?? declaration.publicSymbolDigests ?? []).length;
    }
  }
  return { exports, symbols, bytes: Buffer.byteLength(text, 'utf8') };
}

async function readSnapshot(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

async function main(): Promise<void> {
  const write = process.argv.slice(2).includes('--write');
  const packages = releasePublishOrder(await readPackages());
  const load = entryPrograms(workspacePaths(packages, isTypeScriptEntry));
  const degraded: string[] = [];
  const generated = await Promise.all(
    packages.map(async (pkg) => {
      const exports = typeof pkg.exports === 'string' ? { '.': pkg.exports } : (pkg.exports ?? {});
      const publicExports: Array<[string, string]> = [];
      const internalExports: Array<[string, string]> = [];
      const publicDeclarations: Record<string, SnapshotDeclaration> = {};
      const internalDeclarations: Record<string, SnapshotDeclaration> = {};
      for (const [path, source] of Object.entries(exports).sort(([left], [right]) =>
        left.localeCompare(right),
      )) {
        if (isInternalAbiExport(path)) internalExports.push([path, String(source)]);
        else publicExports.push([path, String(source)]);
        if (!isTypeScriptEntry(source)) continue;
        const entry = resolve(pkg.dir, String(source).replace(/^\.\//, ''));
        const shape = await publicInterfaceShape(entry, pkg.dir, load);
        for (const alias of shape.localAnyTypeAliases) {
          degraded.push(`${pkg.name} ${path}: ${alias}`);
        }
        if (isInternalAbiExport(path)) {
          internalDeclarations[path] = {
            publicShapeSha256: shape.publicShapeSha256,
            publicSymbols: shape.publicSymbols,
          };
        } else {
          publicDeclarations[path] = {
            publicShapeSha256: shape.publicShapeSha256,
            publicSymbolDigests: await Promise.all(
              shape.publicSymbols.map(async (symbol) => {
                const separator = symbol.indexOf('=');
                const name = separator === -1 ? symbol : symbol.slice(0, separator);
                const digest = await sha256Hex(new TextEncoder().encode(symbol));
                return `${name}:${digest}`;
              }),
            ),
          };
        }
      }
      return {
        publicPackage: {
          name: pkg.name,
          exports: Object.fromEntries(publicExports),
          declarations: publicDeclarations,
        },
        internalPackage: {
          name: pkg.name,
          exports: Object.fromEntries(internalExports),
          declarations: internalDeclarations,
        },
      };
    }),
  );
  const publicSnapshot = {
    schema: 3,
    kind: 'public-author-surface',
    packages: generated.map(({ publicPackage }) => publicPackage),
  };
  const internalSnapshot = {
    schema: 1,
    kind: 'internal-abi',
    packages: generated.map(({ internalPackage }) => internalPackage),
  };
  const publicText = formatJson(publicSnapshot);
  const internalText = formatJson(internalSnapshot);
  const publicStats = snapshotStats(publicSnapshot, publicText);
  const internalStats = snapshotStats(internalSnapshot, internalText);

  if (write) {
    if (degraded.length > 0) {
      throw new Error(
        `Refusing to write interface snapshots: local type aliases resolved to \`any\` ` +
          `(unresolved imports — fix dependency resolution instead of pinning a degraded baseline):\n  ${degraded
            .sort()
            .join('\n  ')}`,
      );
    }
    await Promise.all([
      writeFile(PUBLIC_SNAPSHOT, publicText, 'utf8'),
      writeFile(INTERNAL_ABI_SNAPSHOT, internalText, 'utf8'),
    ]);
  } else {
    const drifted: string[] = [];
    if ((await readSnapshot(PUBLIC_SNAPSHOT)) !== publicText) drifted.push(PUBLIC_SNAPSHOT);
    if ((await readSnapshot(INTERNAL_ABI_SNAPSHOT)) !== internalText)
      drifted.push(INTERNAL_ABI_SNAPSHOT);
    if (drifted.length > 0) {
      throw new Error(
        `${drifted.join(' and ')} drifted; run node tools/repo/check-public-interface-snapshot.ts --write`,
      );
    }
  }
  emitSummary(
    `Public interface snapshot ${write ? 'written' : 'matches'} (` +
      `${publicStats.exports} author exports, ${publicStats.symbols} symbols, ${publicStats.bytes} B); ` +
      `internal ABI snapshot ${write ? 'written' : 'matches'} (` +
      `${internalStats.exports} internal entries, ${internalStats.symbols} symbols, ${internalStats.bytes} B).`,
  );
}

if (isMainModule(import.meta)) await main();
