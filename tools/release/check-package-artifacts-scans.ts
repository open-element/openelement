/**
 * Packed-artifact scanners: publish-surface and template-script violations, the custom-elements manifest rules, the per-file runtime scan under its host policy, scanArchiveFiles and the CSS export subpath helper.
 */
import ts from 'typescript';
import { stripComments } from '../lib/text.ts';
import { declarationHost, extractStaticModuleSpecifiers } from '../lib/typescript-ast.ts';
import {
  findNonNpmRegistryInput,
  findNonNpmRegistrySpecifier,
} from './npm-manifest-dependencies.ts';
import {
  BARE_NODE_MODULES_PATTERN,
  CJS_PATTERNS,
  EXCLUSIVE_CONTRACT_PAIRS,
  FORBIDDEN_LEGACY_PATHS,
  FORBIDDEN_LEGACY_SOURCE_PATTERNS,
  NODE_PATTERNS,
  HOST_TOOLING_PATH_ALLOWLIST,
  NODE_FREE_PACKAGES,
  PUBLISH_SURFACE_EXTENSIONS,
  RUNTIME_EXTENSIONS,
  RUNTIME_FREE_PACKAGES,
  RUNTIME_SURFACE_PATHS,
  SOURCE_SCAN_EXTENSIONS,
  UPSTREAM_RESIDUE_EXTENSIONS,
  UPSTREAM_RESIDUE_MARKERS,
} from './check-package-artifacts-policy.ts';

/** A script token that names a file path rather than a resolvable command. */
function isScriptPathToken(token: string): boolean {
  if (token.startsWith('-')) return false;
  if (token.includes('/') || token.includes('\\')) return true;
  return /\.(?:[cm]?[jt]sx?)$/.test(token);
}

/**
 * Publish-surface violations in one shipped text file. `relative` is
 * package-relative so the reported path is the artifact's own path.
 */
export function findPublishSurfaceViolations(
  packageName: string,
  relative: string,
  text: string,
): ArtifactViolation[] {
  const violations: ArtifactViolation[] = [];
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index++) {
    if (BARE_NODE_MODULES_PATTERN.test(lines[index])) {
      violations.push({
        path: `${packageName}/${relative}`,
        line: index + 1,
        message:
          'installed-tree command form (`node node_modules/...`) must not ship: run the ' +
          "package's declared bin instead",
      });
    }
  }
  for (const [left, right] of EXCLUSIVE_CONTRACT_PAIRS) {
    if (text.includes(left) && text.includes(right)) {
      violations.push({
        path: `${packageName}/${relative}`,
        message: `file asserts both '${left}' and '${right}', which cannot both hold`,
      });
    }
  }
  if (relative.endsWith('package.json.tmpl')) {
    violations.push(...findTemplateScriptViolations(packageName, relative, text));
  }
  return violations;
}

/**
 * Script values a shipped template manifest may carry: a bare command name
 * (npm resolves it through the consumer's `node_modules/.bin` at run time)
 * with optional flags, or Node's built-in test runner (`node --test`). Any
 * value naming a file path is a facade leak — the path is not a versioned
 * contract, and the installed tree's layout is not the consumer's to depend
 * on.
 */
export function findTemplateScriptViolations(
  packageName: string,
  relative: string,
  text: string,
): ArtifactViolation[] {
  let scripts: unknown;
  try {
    scripts = (JSON.parse(text) as { scripts?: unknown }).scripts;
  } catch {
    return [
      {
        path: `${packageName}/${relative}`,
        message: 'template manifest is not valid JSON; script values cannot be checked',
      },
    ];
  }
  if (!scripts || typeof scripts !== 'object') return [];
  const violations: ArtifactViolation[] = [];
  for (const [name, value] of Object.entries(scripts as Record<string, unknown>)) {
    if (typeof value !== 'string') continue;
    const pathToken = value.split(/\s+/).find((token) => isScriptPathToken(token));
    if (pathToken !== undefined) {
      violations.push({
        path: `${packageName}/${relative}`,
        message:
          `script '${name}' names a file path ('${pathToken}'); template scripts must be bare ` +
          'commands (resolved through node_modules/.bin) or the `node --test` form',
      });
    }
  }
  return violations;
}

function isRawTypeScript(relative: string): boolean {
  return (relative.endsWith('.ts') || relative.endsWith('.tsx')) && !relative.endsWith('.d.ts');
}

export interface ArtifactViolation {
  path: string;
  message: string;
  line?: number;
}

export interface PackageScanResult {
  packageName: string;
  violations: ArtifactViolation[];
}

function extension(path: string): string {
  const idx = path.lastIndexOf('.');
  return idx === -1 ? '' : path.slice(idx);
}

/**
 * The published Custom Elements Manifest (CEM) contract for @openelement/ui:
 * the tarball must contain `custom-elements.json` and its bytes must equal the
 * tracked source-of-truth file (`packages/ui/custom-elements.json`), whose
 * drift gate is `@openelement/ui#ui-cem:check`. The packed copy is what a
 * consumer actually reads, so a tarball built from a stale file (or packaged
 * without the file's `files` entry) fails here rather than on npm.
 */
export function findCustomElementsManifestViolations(
  packageName: string,
  members: ReadonlyMap<string, Uint8Array>,
  expected: Buffer,
): ArtifactViolation[] {
  if (packageName !== '@openelement/ui') return [];
  const relative = 'custom-elements.json';
  const packed = members.get(relative);
  if (!packed) {
    return [
      {
        path: `${packageName}/${relative}`,
        message:
          `required Custom Elements Manifest is missing from the packed tarball; keep ` +
          `'${relative}' in packages/ui/package.json files and re-run pack:dry-run`,
      },
    ];
  }
  if (!expected.equals(packed)) {
    return [
      {
        path: `${packageName}/${relative}`,
        message:
          'packed Custom Elements Manifest is stale (bytes differ from ' +
          `packages/ui/custom-elements.json); run pnpm --filter @openelement/ui run generate:ui-cem and ` +
          're-run pack:dry-run',
      },
    ];
  }
  const { modules } = JSON.parse(expected.toString('utf8'));
  return modules.flatMap(({ path }: { path: string }) =>
    path.endsWith('.js') && members.has(path)
      ? []
      : [
          {
            path: packageName + '/' + relative,
            message: 'Custom Elements Manifest points to a missing JavaScript module: ' + path,
          },
        ],
  );
}

function dependencyName(specifier: string): string | null {
  if (
    specifier.startsWith('.') ||
    specifier.startsWith('/') ||
    specifier.startsWith('node:') ||
    specifier.startsWith('data:') ||
    specifier.startsWith('file:') ||
    specifier.startsWith('http:') ||
    specifier.startsWith('https:')
  )
    return null;
  const bare = specifier.startsWith('npm:') ? specifier.slice('npm:'.length) : specifier;
  if (bare.startsWith('@'))
    return bare
      .split('/')
      .slice(0, 2)
      .join('/')
      .replace(/@[^/]*$/u, '');
  return bare.split('/')[0].split('@')[0];
}

function scanImports(
  packageName: string,
  relative: string,
  source: string,
  declared: ReadonlySet<string>,
  violations: ArtifactViolation[],
): void {
  for (const { value, line } of extractStaticModuleSpecifiers(source, relative)) {
    const specifierForm = findNonNpmRegistrySpecifier(value);
    if (specifierForm !== null) {
      violations.push({
        path: `${packageName}/${relative}`,
        line,
        message:
          `non-npm registry specifier '${value}' (form '${specifierForm}') is forbidden; ` +
          'npm is the only public registry',
      });
      continue;
    }
    const name = dependencyName(value);
    if (!name || declared.has(name)) continue;
    violations.push({
      path: `${packageName}/${relative}`,
      line,
      message: `external import '${value}' is absent from package dependencies or peers`,
    });
  }
}

function pushPackageJsonViolations(
  packageName: string,
  manifest: string,
  violations: ArtifactViolation[],
) {
  const packageJson = JSON.parse(manifest) as Record<string, unknown>;
  const declared = new Set([packageName]);
  if (packageJson.type !== 'module') {
    violations.push({
      path: `${packageName}/package.json`,
      message: 'package.json must declare "type": "module"',
    });
  }

  if (typeof packageJson.main === 'string' && packageJson.main.endsWith('.cjs')) {
    violations.push({
      path: `${packageName}/package.json`,
      message: 'package.json main must not point at a CommonJS entry',
    });
  }

  if (!packageJson.exports) {
    violations.push({
      path: `${packageName}/package.json`,
      message: 'package.json must expose an exports map',
    });
  }
  for (const section of ['dependencies', 'peerDependencies', 'optionalDependencies'] as const) {
    for (const [key, value] of Object.entries(
      (packageJson[section] as Record<string, string>) ?? {},
    )) {
      declared.add(key);
      const input = findNonNpmRegistryInput(key, value);
      if (input === null) continue;
      const detail =
        input.field === 'name'
          ? `name '${key}' has the non-npm registry name form '${input.form}'`
          : `'${key}' declares '${String(value)}' with the non-npm registry value form '${input.form}'`;
      violations.push({
        path: `${packageName}/package.json`,
        message: `non-npm registry dependency in ${section}: ${detail}; npm is the only public registry`,
      });
    }
  }
  return { packageJson, declared };
}

// Check each module in isolation. Ambient types from the workspace or another
// package must not turn an unbound host global into a valid reference.
const options: ts.CompilerOptions = {
  allowJs: true,
  checkJs: true,
  noImplicitAny: true,
  skipLibCheck: true,
  noResolve: true,
  types: [],
  target: ts.ScriptTarget.ESNext,
  lib: ['lib.esnext.d.ts', 'lib.dom.d.ts'],
};
const host = declarationHost(options);
export function unresolvedHostLines(text: string): number[] {
  // Source-level suppression comments cannot waive a package boundary.
  const file = ts.createSourceFile(
    'consumer.mjs',
    text.replaceAll('@ts-', ' ts-'),
    ts.ScriptTarget.ESNext,
  );
  const program = ts.createProgram([file.fileName], options, {
    ...host,
    getSourceFile: (name, ...args) =>
      name === file.fileName ? file : host.getSourceFile(name, ...args),
  });
  return program.getSemanticDiagnostics(file).flatMap(({ code, start, length, messageText }) => {
    if (start === undefined || !length) return [];
    // Unresolved names, shorthand properties, and missing properties on the global object.
    const unbound = [2304, 2552, 2868, 18004].includes(code);
    const global =
      [2339, 7017, 7053].includes(code) &&
      ts.flattenDiagnosticMessageText(messageText, ' ').includes('typeof globalThis');
    if (!unbound && !global) return [];
    const reference = text.slice(start, start + length);
    // Apply the same rule to literal global lookups and direct names. Preserve
    // compile-time flags such as OE_DOCUMENT_CLIENT_BUILD.
    const name =
      code === 7053 ? /^globalThis\[\s*['"`](\w+)['"`]\s*\]$/.exec(reference)?.[1] : reference;
    if (!name || !/^[A-Z].*[a-z]/.test(name)) return [];
    return [file.getLineAndCharacterOfPosition(start).line + 1];
  });
}

function scanRuntimeFile(
  packageName: string,
  relative: string,
  text: string,
  violations: ArtifactViolation[],
): void {
  const path = `${packageName}/${relative}`;
  if (relative.endsWith('.cjs')) {
    violations.push({ path, message: 'CommonJS .cjs artifact is not allowed' });
  }

  const firstCodeLine = text.split('\n').find((l) => l.trim() !== '') ?? '';
  const strict =
    RUNTIME_FREE_PACKAGES.has(packageName) &&
    (RUNTIME_SURFACE_PATHS[packageName]?.test(relative) ||
      !HOST_TOOLING_PATH_ALLOWLIST[packageName]?.test(relative));
  const exempt = firstCodeLine.trim().startsWith('// retired-host-api-free:ignore');
  if (!exempt && (strict || NODE_FREE_PACKAGES.has(packageName))) {
    for (const line of unresolvedHostLines(text))
      violations.push({ path, line, message: 'non-Node host API' });
  }
  const patterns = strict && !exempt ? [...CJS_PATTERNS, ...NODE_PATTERNS] : CJS_PATTERNS;
  const lines = stripComments(text).split('\n');
  for (let index = 0; index < lines.length; index++) {
    for (const [pattern, message] of patterns) {
      if (pattern.test(lines[index])) violations.push({ path, message, line: index + 1 });
    }
  }
}

export function scanArchiveFiles(
  packageName: string,
  files: ReadonlyMap<string, Uint8Array>,
): PackageScanResult {
  const manifestBytes = files.get('package.json');
  if (!manifestBytes) throw Error(packageName + ': missing package.json');
  const manifest = Buffer.from(manifestBytes).toString();
  // Keep diagnostic order (manifest, imports, file policy, UI notices) across one inventory.
  const violations: ArtifactViolation[] = [];
  const manifestAndImports: ArtifactViolation[] = [];
  const residue: ArtifactViolation[] = [];
  const { packageJson, declared } = pushPackageJsonViolations(
    packageName,
    manifest,
    manifestAndImports,
  );

  const forbiddenPaths = FORBIDDEN_LEGACY_PATHS[packageName] ?? [];
  const forbiddenSourcePatterns = FORBIDDEN_LEGACY_SOURCE_PATTERNS[packageName] ?? [];
  for (const [relative, bytes] of files) {
    if (relative.split('/').includes('node_modules')) continue;
    if (isRawTypeScript(relative)) {
      violations.push({
        path: `${packageName}/${relative}`,
        message:
          'raw TypeScript source must not be published; emit JavaScript and declarations only',
      });
    }
    if (forbiddenPaths.includes(relative)) {
      violations.push({
        path: `${packageName}/${relative}`,
        message: 'dead v0.43 residue must not be published (#1273)',
      });
    }
    const ext = extension(relative);
    let source = relative === 'package.json' ? manifest : undefined;
    const text = () =>
      (source ??= Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString());
    if (RUNTIME_EXTENSIONS.has(ext) || relative.endsWith('.d.ts'))
      scanImports(packageName, relative, text(), declared, manifestAndImports);
    if (PUBLISH_SURFACE_EXTENSIONS.has(ext)) {
      violations.push(...findPublishSurfaceViolations(packageName, relative, text()));
    }
    if (forbiddenSourcePatterns.length > 0 && SOURCE_SCAN_EXTENSIONS.has(ext)) {
      const code = stripComments(text());
      for (const [pattern, message] of forbiddenSourcePatterns) {
        if (pattern.test(code)) {
          violations.push({ path: `${packageName}/${relative}`, message });
        }
      }
    }
    if (
      packageName === '@openelement/router' &&
      relative
        .split('/')
        .some(
          (segment) =>
            segment === '__tests__' || segment === '__fixtures__' || segment === 'fixtures',
        )
    ) {
      violations.push({
        path: `${packageName}/${relative}`,
        message: 'internal test and fixture files must not be published',
      });
    }
    if (RUNTIME_EXTENSIONS.has(ext)) scanRuntimeFile(packageName, relative, text(), violations);
    // @openelement/ui retired its inline Open Props redistribution (#1504): no
    // upstream declarations or notices may ship. Fail closed on the upstream
    // markers themselves, not on a file list, so any re-entry path (sources,
    // docs, notices, manifest) is caught.
    if (packageName === '@openelement/ui' && UPSTREAM_RESIDUE_EXTENSIONS.has(ext)) {
      for (const marker of UPSTREAM_RESIDUE_MARKERS) {
        if (marker.test(text())) {
          residue.push({
            path: `${packageName}/${relative}`,
            message: `retired third-party redistribution marker ${marker} must not ship (#1504)`,
          });
        }
      }
    }
  }

  if (packageName === '@openelement/router') {
    for (const required of ['package.json', 'README.md', 'LICENSE']) {
      if (!files.has(required)) {
        violations.push({
          path: `${packageName}/${required}`,
          message: 'required package metadata is missing',
        });
      }
    }
  }

  violations.push(...residue);

  // Every object-form export that serves JavaScript must serve a matching
  // declaration file: publint/attw catch most of this, but an explicit
  // violation names the subpath instead of burying it in tool output.
  // Pure-CSS asset subpaths (#1518) serve no JavaScript — they ship verbatim
  // for consumer Tailwind @theme builds and carry no types by nature, the
  // same carve-out the pack proof applies (publish-npm.ts). Only .css is
  // exempt; every JS-serving subpath still needs its declarations. This
  // stayed masked while attw threw on the same subpath before the scan ran.
  const exports = (packageJson.exports ?? {}) as Record<string, unknown>;
  const cssSubpaths = new Set(cssExportSubpaths(exports));
  for (const [subpath, conditions] of Object.entries(exports)) {
    if (cssSubpaths.has(subpath)) continue;
    if (!conditions || typeof conditions !== 'object') continue;
    const cond = conditions as Record<string, unknown>;
    const jsTarget = cond.import ?? cond.default;
    if (typeof jsTarget !== 'string') continue;
    const typesTarget = cond.types;
    if (typeof typesTarget !== 'string' || !typesTarget.endsWith('.d.ts')) {
      violations.push({
        path: `${packageName}/package.json`,
        message: `export '${subpath}' must expose a types condition`,
      });
      continue;
    }
    if (!files.has(typesTarget.replace(/^\.\//, ''))) {
      violations.push({
        path: `${packageName}/package.json`,
        message: `export '${subpath}' types target '${typesTarget}' is missing from the tarball`,
      });
    }
  }

  return { packageName, violations: manifestAndImports.concat(violations) };
}

/**
 * Export subpaths whose target is a pure stylesheet (`.css`). The target is
 * either the plain string form or the condition object's `default` fallback —
 * the same discriminator the pack synthesizer uses for verbatim assets
 * (tools/lib/vp-pack.ts isAssetExportTarget) and the manifest proof uses
 * (publish-npm.ts).
 *
 * Why these sit outside attw's domain (#1518): attw resolves every exports
 * subpath as a TypeScript/JavaScript module, and a `.css` target is neither —
 * TypeScript resolution fails under every resolution mode by construction
 * (`./theme.css` reported "Resolution failed" on node16 AND bundler), with
 * nothing to type-check since the file ships verbatim for consumer Tailwind
 * `@theme` builds. Constraint: ONLY `.css` targets are exempt. Every other
 * subpath — JS modules, JSON, anything else — stays under the full check; a
 * non-CSS asset must not borrow this exclusion to hide a real resolution bug.
 */
export function cssExportSubpaths(exports: unknown): string[] {
  if (!exports || typeof exports !== 'object') return [];
  const subpaths: string[] = [];
  for (const [subpath, target] of Object.entries(exports as Record<string, unknown>)) {
    const resolved =
      typeof target === 'string' ? target : (target as Record<string, unknown>)?.default;
    if (typeof resolved === 'string' && resolved.endsWith('.css')) subpaths.push(subpath);
  }
  return subpaths;
}
