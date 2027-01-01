/** Contract scans over the text in a packed npm archive. */
import ts from 'typescript';
import { createFilter } from 'vite';
import { parseTypeScript } from '../lib/typescript-ast.ts';
import { type PackedMetadata, packedMetadata } from './npm-manifest.ts';

const GLOBAL_OBJECTS = new Set(['globalThis', 'window', 'document', 'customElements', 'self']);
const SEAM_INSTALL_NAME = /^install[A-Z][A-Za-z0-9_$]*$/;
const FORBIDDEN_PRIVATE_SPECIFIER = /^@openelement\/(?:compiler|protocol|ui)(?:\/|$)/;

export interface PackSurfaceViolation {
  packageName: string;
  path: string;
  message: string;
}

const ELEMENT_OPTIONAL_PEERS = ['postcss', 'typescript'] as const;

/**
 * B4-12/ADR-0207: `@openelement/element` ships the TypeScript/PostCSS compiler
 * capability for build-time entries while keeping both packages optional peers.
 * A packed Element manifest that puts either back into hard `dependencies` (or
 * drops its optional peer declaration) would silently re-add ~28 MB to every
 * pure runtime install, so the artifact scan fails closed on it.
 */
export function findOptionalPeerContractViolations(
  packageName: string,
  packageJson: Record<string, unknown>,
): PackSurfaceViolation[] {
  if (packageName !== '@openelement/element') return [];
  const violations: PackSurfaceViolation[] = [];
  const dependencies = (packageJson.dependencies ?? {}) as Record<string, unknown>;
  const peerDependencies = (packageJson.peerDependencies ?? {}) as Record<string, unknown>;
  const peerDependenciesMeta = (packageJson.peerDependenciesMeta ?? {}) as Record<
    string,
    { optional?: unknown } | undefined
  >;
  for (const peer of ELEMENT_OPTIONAL_PEERS) {
    if (Object.hasOwn(dependencies, peer)) {
      violations.push({
        packageName,
        path: 'package.json',
        message:
          `packed dependencies must not include optional peer '${peer}' ` +
          '(runtime consumers must not install the build-time compiler peers)',
      });
    }
    if (typeof peerDependencies[peer] !== 'string' || peerDependencies[peer] === '') {
      violations.push({
        packageName,
        path: 'package.json',
        message: `packed peerDependencies must declare optional peer '${peer}'`,
      });
    }
    if (peerDependenciesMeta[peer]?.optional !== true) {
      violations.push({
        packageName,
        path: 'package.json',
        message: `packed peerDependenciesMeta.${peer}.optional must be true`,
      });
    }
  }
  return violations;
}

/**
 * Facade metadata assertions for one packed manifest. `metadata` is the
 * expected value from packedMetadata(); every field it declares must be
 * present and equal in the packed manifest.
 */
export function findMetadataViolations(
  packageName: string,
  packageJson: Record<string, unknown>,
  metadata: PackedMetadata,
): PackSurfaceViolation[] {
  const violations: PackSurfaceViolation[] = [];
  const fail = (field: string, expected: unknown): void => {
    violations.push({
      packageName,
      path: 'package.json',
      message: `${field} must be ${JSON.stringify(expected)}, got ${JSON.stringify(
        packageJson[field] ?? null,
      )}`,
    });
  };
  if (packageJson.homepage !== metadata.homepage) fail('homepage', metadata.homepage);
  // H6/M4-03: description rides the same parity, and it is NOT optional:
  // packedMetadata() fails closed when a retained package has no description
  // owner, so a packed manifest that drops the key (JSON.stringify omits
  // undefined) can never pass here.
  if (packageJson.description !== metadata.description) {
    fail('description', metadata.description);
  }
  if (JSON.stringify(packageJson.keywords) !== JSON.stringify(metadata.keywords)) {
    fail('keywords', metadata.keywords);
  }
  if (
    metadata.engines &&
    JSON.stringify(packageJson.engines) !== JSON.stringify(metadata.engines)
  ) {
    fail('engines', metadata.engines);
  }
  if (
    metadata.sideEffects !== undefined &&
    JSON.stringify(packageJson.sideEffects) !== JSON.stringify(metadata.sideEffects)
  ) {
    fail('sideEffects', metadata.sideEffects);
  }
  if (
    metadata.bin !== undefined &&
    JSON.stringify(packageJson.bin) !== JSON.stringify(metadata.bin)
  ) {
    fail('bin', metadata.bin);
  }
  // The CEM publish pointer: a package that ships a Custom Elements Manifest
  // must name it in the packed manifest, or the artifact advertises no
  // component metadata to npm consumers and tooling.
  if (
    metadata.customElements !== undefined &&
    packageJson.customElements !== metadata.customElements
  ) {
    fail('customElements', metadata.customElements);
  }
  return violations;
}

/**
 * Bins the packed manifest declares whose target file is missing from the
 * archive. npm materializes one `.bin` shim per declared bin at install time;
 * a shim pointing at an absent file is a broken command, and the same
 * manifest is the only place a consumer can read the command name from. The
 * declared target is the published `./src/…js` form; the archive member is
 * matched after stripping the leading `./`.
 */
export function findMissingBinTargets(
  packageName: string,
  bin: unknown,
  files: ReadonlyMap<string, string>,
): PackSurfaceViolation[] {
  const targets: string[] = [];
  if (typeof bin === 'string') targets.push(bin);
  else if (bin && typeof bin === 'object') {
    for (const value of Object.values(bin as Record<string, unknown>)) {
      if (typeof value === 'string') targets.push(value);
    }
  }
  const violations: PackSurfaceViolation[] = [];
  for (const target of targets) {
    const member = `package/${target.replace(/^\.\//, '')}`;
    if (!files.has(member)) {
      violations.push({
        packageName,
        path: 'package.json',
        message: `declared bin target '${target}' is missing from the packed archive`,
      });
    }
  }
  return violations;
}

/**
 * Exports subpaths the shipped README never names. The README is the only
 * per-subpath documentation an npm consumer gets, so an undocumented public
 * subpath is a facade gap (#1412 acceptance 4). A README names a subpath
 * either qualified (`@openelement/element/html`) or bare (`/html`), so either
 * form counts as documented.
 */
export function findUndocumentedSubpaths(
  packageName: string,
  exportsMap: unknown,
  readme: string,
): PackSurfaceViolation[] {
  if (!exportsMap || typeof exportsMap !== 'object') return [];
  const violations: PackSurfaceViolation[] = [];
  const names = new Set(readme.match(/[@\w./*-]+/g)?.map((word) => word.replace(/\.$/, '')));
  for (const subpath of Object.keys(exportsMap as Record<string, unknown>)) {
    if (subpath === '.') continue;
    const bare = subpath.replace(/^\.\//, '');
    if (names.has(`${packageName}/${bare}`) || names.has(subpath) || names.has('/' + bare))
      continue;
    violations.push({
      packageName,
      path: 'README.md',
      message: `public subpath '${packageName}/${bare}' is not documented`,
    });
  }
  return violations;
}

function unwrap(expression: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(expression)) expression = expression.expression;
  return expression;
}

/** Inspect direct module expressions, default exports, and variable initializers. */
function findModuleExpressions(
  input: string | ts.SourceFile,
  matches: (expression: ts.Expression) => boolean,
): string[] {
  const source = typeof input === 'string' ? parseTypeScript(input) : input;
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
    if (ts.isExpression(node) && matches(node)) {
      found.push(node.getText(source).slice(0, 140));
    }
    ts.forEachChild(node, visit);
  };
  for (const statement of source.statements) {
    if (
      ts.isExpressionStatement(statement) ||
      (ts.isExportAssignment(statement) && !statement.isExportEquals)
    ) {
      visit(statement.expression);
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (declaration.initializer !== undefined) visit(declaration.initializer);
      }
    }
  }
  return found;
}

function isGlobalTarget(target: ts.Expression): boolean {
  let root = unwrap(target);
  while (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root)) {
    root = unwrap(root.expression);
  }
  return ts.isIdentifier(root) && GLOBAL_OBJECTS.has(root.text);
}

function isGlobalWrite(expression: ts.Expression): boolean {
  if (ts.isBinaryExpression(expression)) {
    const operator = expression.operatorToken.kind;
    return (
      operator >= ts.SyntaxKind.FirstAssignment &&
      operator <= ts.SyntaxKind.LastAssignment &&
      isGlobalTarget(expression.left)
    );
  }
  if (ts.isPrefixUnaryExpression(expression) || ts.isPostfixUnaryExpression(expression)) {
    return (
      (expression.operator === ts.SyntaxKind.PlusPlusToken ||
        expression.operator === ts.SyntaxKind.MinusMinusToken) &&
      isGlobalTarget(expression.operand)
    );
  }
  if (ts.isDeleteExpression(expression)) return isGlobalTarget(expression.expression);
  if (!ts.isCallExpression(expression) || !expression.arguments.length) return false;
  const callee = unwrap(expression.expression);
  return (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === 'Object' &&
    callee.name.text === 'defineProperty' &&
    isGlobalTarget(expression.arguments[0])
  );
}

export function findModuleScopeGlobalWrites(text: string): string[] {
  return findModuleExpressions(text, isGlobalWrite);
}

/** Generated code inside template literals runs only in the consuming application. */
export function findModuleScopeSeamInstalls(source: string | ts.SourceFile): string[] {
  return findModuleExpressions(source, (expression) => {
    if (!ts.isCallExpression(expression)) return false;
    const callee = unwrap(expression.expression);
    return ts.isIdentifier(callee) && SEAM_INSTALL_NAME.test(callee.text);
  });
}

/** Private/internal package specifiers still imported or re-exported in one text. */
export function findResidualPrivateSpecifiers(
  source: string | ts.SourceFile,
  path = 'source.ts',
): Array<{ readonly specifier: string; readonly line: number }> {
  const file = typeof source === 'string' ? parseTypeScript(source, path) : source;
  const found: Array<{ readonly specifier: string; readonly line: number }> = [];
  const add = (node: ts.Node | undefined): void => {
    if (node === undefined) return;
    const literal =
      ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node : undefined;
    if (literal === undefined || !FORBIDDEN_PRIVATE_SPECIFIER.test(literal.text)) return;
    found.push({
      specifier: literal.text,
      line: file.getLineAndCharacterOfPosition(literal.getStart(file)).line + 1,
    });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      add(node.moduleSpecifier);
    } else if (ts.isImportTypeNode(node)) {
      if (ts.isLiteralTypeNode(node.argument)) add(node.argument.literal);
    } else if (ts.isExternalModuleReference(node)) {
      add(node.expression);
    } else if (ts.isCallExpression(node)) {
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
      if (isDynamicImport || isRequire) add(node.arguments[0]);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** Scan one packed package: `files` maps `package/<path>` to shipped text. */
export function scanPackedPackage(
  packageName: string,
  files: ReadonlyMap<string, string>,
): PackSurfaceViolation[] {
  const violations: PackSurfaceViolation[] = [];
  const manifestText = files.get('package/package.json');
  if (!manifestText) {
    return [
      {
        packageName,
        path: 'package.json',
        message: 'packed archive is missing package/package.json',
      },
    ];
  }
  const packageJson = JSON.parse(manifestText) as Record<string, unknown>;
  const metadata = packedMetadata(packageName);
  violations.push(...findMetadataViolations(packageName, packageJson, metadata));
  violations.push(...findOptionalPeerContractViolations(packageName, packageJson));
  violations.push(...findMissingBinTargets(packageName, packageJson.bin, files));
  violations.push(
    ...findUndocumentedSubpaths(
      packageName,
      packageJson.exports,
      files.get('package/README.md') ?? '',
    ),
  );
  violations.push(...findUndeclaredSeamInstalls(packageName, packageJson.sideEffects, files));
  for (const [archivePath, text] of files) {
    const path = archivePath.replace(/^package\//, '');
    if (
      path.endsWith('.js') ||
      path.endsWith('.mjs') ||
      path.endsWith('.cjs') ||
      path.endsWith('.d.ts')
    ) {
      for (const residual of findResidualPrivateSpecifiers(text, path)) {
        violations.push({
          packageName,
          path,
          message:
            `packed module still imports or exports private package specifier ` +
            `'${residual.specifier}' (line ${residual.line})`,
        });
      }
    }
    if (metadata.sideEffects === false && path.endsWith('.js')) {
      for (const write of findModuleScopeGlobalWrites(text)) {
        violations.push({
          packageName,
          path,
          message: `module-scope global write contradicts "sideEffects": false: ${write}`,
        });
      }
    }
  }
  return violations;
}

/**
 * Modules a package ships while declaring them without side effects, yet whose
 * module scope installs a seam (#1425). `sideEffects: false` lets a bundler
 * remove the module body — and the bare import that reaches it — so the
 * install never runs at runtime while the artifact still looks correct. The
 * declaration must name every such module (or the package must declare
 * `sideEffects: true`).
 */
export function findUndeclaredSeamInstalls(
  packageName: string,
  sideEffects: unknown,
  files: ReadonlyMap<string, string>,
): PackSurfaceViolation[] {
  if (sideEffects === true || sideEffects === undefined) return [];
  const patterns = Array.isArray(sideEffects)
    ? sideEffects.filter((entry): entry is string => typeof entry === 'string')
    : [];
  // Use the same matcher and basename expansion as Vite's sideEffects
  // resolver. A leading "./" retains package-root anchoring. Archive paths
  // are already package-relative, so no filesystem base is needed.
  const declared = patterns.length
    ? createFilter(
        patterns.map((entry) => (entry.includes('/') ? entry.replace(/^\.\//, '') : `**/${entry}`)),
        undefined,
        { resolve: false },
      )
    : undefined;
  const violations: PackSurfaceViolation[] = [];
  for (const [archivePath, text] of files) {
    const path = archivePath.replace(/^package\//, '');
    if (!path.endsWith('.js') || declared?.(path)) continue;
    for (const install of findModuleScopeSeamInstalls(text)) {
      violations.push({
        packageName,
        path,
        message:
          `module-scope seam install is declared side-effect-free and would be ` +
          `tree-shaken away: ${install} (declare '${path}' in sideEffects)`,
      });
    }
  }
  return violations;
}

/** Decode one archive member as UTF-8 text, or null when it is binary. */
export function decodeText(data: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    return null;
  }
}

/** Check installed-reference data as inert JSON. Only read package-local records. */
export function verifyManual(read: (file: string) => string | undefined): void {
  function json(file: string) {
    const text = read(file);
    if (!text) throw new Error(`Missing manual input: ${file}`);
    return JSON.parse(text);
  }
  const pkg = json('package.json');
  const key = './agent-docs.json';
  const index = json('agent-docs.json');
  if (index?.schema !== 1) throw new Error('Unsupported agent manual schema');
  if (index.name !== pkg.name || index.version !== pkg.version)
    throw new Error('Stale agent manual identity');
  // Bin-only packages may declare no library exports at all in their source
  // manifest; the packer injects only the manual export. A missing or
  // non-string export map is reported as a missing manual export instead of
  // crashing on Object.entries(undefined).
  if (!pkg.exports || pkg.exports[key] !== key) throw new Error('Missing manual export');
  for (const field of ['exports', 'main', 'types', 'engines', 'bin', 'customElements']) {
    if (JSON.stringify(index[field]) !== JSON.stringify(pkg[field]))
      throw new Error(`Stale agent manual ${field}`);
  }
  const imports = Object.entries(pkg.exports)
    .filter(([path, target]) => path !== key && target)
    .map(([path]) => pkg.name + path.slice(1));
  if (!Array.isArray(index.tasks) || !index.tasks.length) throw new Error('Missing manual tasks');
  for (const task of index.tasks) {
    if (
      typeof task?.file !== 'string' ||
      !/^agent-docs(?:\/[\p{L}\p{N}_-][\p{L}\p{N}_.-]*)+\.json$/u.test(task.file) ||
      typeof task.title !== 'string' ||
      typeof task.lang !== 'string' ||
      typeof task.anchor !== 'string' ||
      typeof task.environment !== 'string' ||
      !task.environment ||
      !Array.isArray(task.symbols) ||
      !task.symbols.length ||
      [task.symbols, task.diagnostics ?? []].some(
        (values) =>
          !Array.isArray(values) || values.some((value) => typeof value !== 'string' || !value),
      ) ||
      [task.entry, task.command, task.dependency].filter((value) => value !== undefined).length !==
        1 ||
      !(task.entry || task.command || task.dependency) ||
      (task.entry && !imports.includes(task.entry)) ||
      (task.command &&
        (typeof task.command !== 'string' || !Object.hasOwn(pkg.bin ?? {}, task.command))) ||
      (task.dependency && typeof task.dependency !== 'string')
    )
      throw new Error('Invalid manual task or path');
    const records = json(task.file);
    if (
      !Array.isArray(records) ||
      records.filter((record) => record?.anchor === task.anchor).length !== 1 ||
      !records.some((record) => record?.anchor === task.anchor && record.title === task.title) ||
      records.some(
        (record) =>
          typeof record?.title !== 'string' ||
          typeof record.anchor !== 'string' ||
          typeof record.markdown !== 'string' ||
          !record.markdown.trim(),
      )
    )
      throw new Error(`Invalid manual records: ${task.file}`);
  }
}
