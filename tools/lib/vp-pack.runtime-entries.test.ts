/**
 * vp pack — client-runtime entry coverage.
 *
 * the ROUTER_CLIENT_RUNTIME_ENTRIES drift guard: every consumer path-resolved runtime module is covered, with its fail-closed negative rows.
 *
 * Split from `vp-pack.test.ts` (1139 lines) by the Alpha18 size pass; the
 * test bodies are verbatim. `ROUTER_PACKAGE_DIR` and the runtime-extraction helpers stay local to the runtime-entry suite.
 */
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { expect, test } from 'vitest';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { ROUTER_CLIENT_RUNTIME_ENTRIES } from './vp-pack.ts';

// ─── ROUTER_CLIENT_RUNTIME_ENTRIES drift guard (single source, no parallel
// mechanism) ────────────────────────────────────────────────────────────────

const ROUTER_PACKAGE_DIR = fileURLToPath(new URL('../../packages/router', import.meta.url));

/** The file exists and is not a directory. */
function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** True when `candidate` sits inside `dir` (no `..` escape). */
function isWithin(candidate: string, dir: string): boolean {
  const from = relative(resolve(dir), resolve(candidate));
  return from === '' || (!from.startsWith('..') && !isAbsolute(from));
}

/**
 * The relative specifiers of one module's VALUE imports. `import type` and
 * inline `type` specifiers are erased at transpile and never execute the
 * module; every other import/export-from shape (and dynamic `import()`) does,
 * so the consumer bundler pulls those modules from the packed payload.
 */
function relativeValueImportSpecifiers(source: string): string[] {
  const sourceFile = ts.createSourceFile('module.ts', source, ts.ScriptTarget.Latest, true);
  const specifiers: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const named = clause?.namedBindings;
      const typeOnly =
        (clause?.isTypeOnly ?? false) ||
        (named !== undefined &&
          ts.isNamedImports(named) &&
          named.elements.length > 0 &&
          named.elements.every((element) => element.isTypeOnly));
      // A side-effect import (no clause at all) executes the module.
      if (!typeOnly) specifiers.push(node.moduleSpecifier.text);
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const reexports = node.exportClause;
      const typeOnly =
        node.isTypeOnly ||
        (reexports !== undefined &&
          ts.isNamedExports(reexports) &&
          reexports.elements.length > 0 &&
          reexports.elements.every((element) => element.isTypeOnly));
      // `export * from './x'` (no clause) re-exports values.
      if (!typeOnly) specifiers.push(node.moduleSpecifier.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length === 1 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      specifiers.push((node.arguments[0] as ts.StringLiteral).text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return specifiers.filter((specifier) => specifier.startsWith('.'));
}

/** Resolve one relative specifier the way the source tree spells it (.ts/.tsx, index fallbacks). */
function resolveRelativeSpecifier(
  fromFile: string,
  specifier: string,
  packageDir: string,
): string | null {
  const clean = specifier.split(/[?#]/, 1)[0];
  const base = resolve(dirname(fromFile), clean);
  if (!isWithin(base, packageDir)) return null;
  const candidates = /\.(?:ts|tsx)$/.test(base)
    ? [base]
    : [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')];
  return candidates.find((candidate) => isFile(candidate)) ?? null;
}

interface RuntimeExtraction {
  /** Package-relative module paths (src/...) the consumer build consumes by path. */
  modules: Set<string>;
  /** Fail-closed extraction problems (non-literal arguments, unresolved roots). */
  problems: string[];
}

/**
 * Every router source that resolves a runtime module BY PATH for a consumer
 * build. One seed is not enough: the element-services wrappers are selected in
 * entry-client-codegen.ts (the generated entry reaches them through an import
 * STRING, so the pack module graph has no edge to follow), while the
 * scheduler/enhance specifiers are mapped in the two build hosts. A file added
 * here contributes its literal resolutions to the union the entries list must
 * cover.
 */
const RUNTIME_CONSUMPTION_SEEDS = [
  'src/cli/build-client.ts',
  'src/vite/dev-island-client.ts',
  'src/vite/internal/ssg/entry-client-codegen.ts',
] as const;

/**
 * Extract the consumer-side path-consumed runtime set from the router's OWN
 * sources — never from vp-pack.ts, so the guard cannot self-certify. The
 * roots are the `runtimeModulePath('...')` literal resolutions in
 * {@linkcode RUNTIME_CONSUMPTION_SEEDS} (#868: the virtual runtime specifiers
 * resolve to real modules the bundler inlines from the packed payload; B2
 * added the element-services wrappers, selected by the generated entry's own
 * codegen); the rest of the set is the transitive closure of their static
 * value imports (type-only imports add nothing). This mirrors the vp-pack.ts
 * header's definition of the entry list: the roots resolved directly, the
 * siblings riding along as value imports (G0.5 §2).
 *
 * Literal arguments resolve the way the shared helper resolves them:
 * relative to runtime-module-path.ts's own directory (src/vite/internal/),
 * not relative to the call site — every seed passes './ssg/...' for that
 * reason.
 */
function consumerPathConsumedModules(packageDir: string): RuntimeExtraction {
  const problems: string[] = [];
  const runtimeModulePathModule = join(
    packageDir,
    'src',
    'vite',
    'internal',
    'runtime-module-path.ts',
  );
  if (!isFile(runtimeModulePathModule)) {
    return {
      modules: new Set(),
      problems: [
        `runtime-module-path.ts not found at src/vite/internal/ — the literal ` +
          'resolution base moved; update this guard to the helper\u2019s new directory',
      ],
    };
  }
  const modules = new Set<string>();
  const queue: string[] = [];
  for (const seed of RUNTIME_CONSUMPTION_SEEDS) {
    const seedPath = join(packageDir, seed);
    if (!isFile(seedPath)) {
      problems.push(
        `${seed} not found — a runtime-consumption seed moved or was renamed; ` +
          'update RUNTIME_CONSUMPTION_SEEDS deliberately',
      );
      continue;
    }
    const source = readFileSync(seedPath, 'utf8');
    const literalArgs = [...source.matchAll(/runtimeModulePath\(\s*(['"])(.*?)\1\s*\)/g)].map(
      (match) => match[2],
    );
    const callSites =
      (source.match(/runtimeModulePath\(/g) ?? []).length -
      (source.match(/function runtimeModulePath\(/g) ?? []).length;
    if (literalArgs.length !== callSites) {
      problems.push(
        `${seed} has ${callSites} runtimeModulePath call site(s) but only ` +
          `${literalArgs.length} literal string argument(s); the extraction only sees ` +
          'string literals — pass the module path as a literal or extend this guard ' +
          'deliberately',
      );
    }
    for (const argument of literalArgs) {
      const resolved = resolve(dirname(runtimeModulePathModule), argument.split(/[?#]/, 1)[0]);
      if (!isWithin(resolved, packageDir) || !isFile(resolved)) {
        problems.push(
          `runtimeModulePath('${argument}') in ${seed} does not resolve to a file in the package`,
        );
        continue;
      }
      const modulePath = relative(packageDir, resolved);
      if (!modules.has(modulePath)) {
        modules.add(modulePath);
        queue.push(resolved);
      }
    }
  }
  while (queue.length > 0) {
    const file = queue.shift()!;
    for (const specifier of relativeValueImportSpecifiers(readFileSync(file, 'utf8'))) {
      const imported = resolveRelativeSpecifier(file, specifier, packageDir);
      if (imported === null) continue;
      const modulePath = relative(packageDir, imported);
      if (!modules.has(modulePath)) {
        modules.add(modulePath);
        queue.push(imported);
      }
    }
  }
  return { modules, problems };
}

/**
 * The guard's verdict over one extraction: entries no seed consumes (stale)
 * and seed-consumed modules the entries list does not cover (missing).
 * Extracted so the negative test below can prove the stale direction fails
 * closed on a genuinely unconsumed entry.
 */
function packEntryDrift(
  modules: ReadonlySet<string>,
  entries: readonly string[],
): { missing: string[]; stale: string[] } {
  return {
    missing: [...modules].filter((module) => !entries.includes(module)).sort(),
    stale: entries.filter((entry) => !modules.has(entry)).sort(),
  };
}

test('ROUTER_CLIENT_RUNTIME_ENTRIES covers every consumer path-resolved runtime module', () => {
  const { modules, problems } = consumerPathConsumedModules(ROUTER_PACKAGE_DIR);
  expect(problems).toEqual([]);
  const entries: string[] = [...ROUTER_CLIENT_RUNTIME_ENTRIES];
  const { missing, stale } = packEntryDrift(modules, entries);
  expect(
    missing,
    'path-consumed runtime modules missing from ROUTER_CLIENT_RUNTIME_ENTRIES — the ' +
      'pack would not guarantee their emitted .js, so add them to the entries list',
  ).toEqual([]);
  expect(
    stale,
    'ROUTER_CLIENT_RUNTIME_ENTRIES entries no longer consumed by path from ' +
      `${RUNTIME_CONSUMPTION_SEEDS.join(', ')} — remove them from the entries list`,
  ).toEqual([]);
  expect([...modules].sort()).toEqual(entries.sort());
});

test('the guard fails an entry no seed file consumes (negative)', async () => {
  // The stale direction, on a synthetic package: every seed contributes one
  // root, and an entry named by none of them must surface as stale. Without
  // the RUNTIME_CONSUMPTION_SEEDS union the codegen seed's wrapper would also
  // show up as missing, which is the second half of the same assertion.
  const root = await mkdtemp(join(tmpdir(), 'vp-pack-stale-entry-'));
  try {
    const cli = join(root, 'src', 'cli');
    const vite = join(root, 'src', 'vite');
    const internal = join(vite, 'internal');
    const ssg = join(internal, 'ssg');
    mkdirSync(cli, { recursive: true });
    mkdirSync(ssg, { recursive: true });
    writeFileSync(
      join(internal, 'runtime-module-path.ts'),
      'export const runtimeModulePath = (p: string): string => p;\n',
    );
    writeFileSync(
      join(cli, 'build-client.ts'),
      "export const scheduler = runtimeModulePath('./ssg/island-scheduler.ts');\n",
    );
    writeFileSync(
      join(vite, 'dev-island-client.ts'),
      '// no path-resolved roots in this fixture\n',
    );
    writeFileSync(
      join(ssg, 'entry-client-codegen.ts'),
      "export const surface = runtimeModulePath('./ssg/element-document-services.ts');\n",
    );
    writeFileSync(join(ssg, 'island-scheduler.ts'), 'export const schedule = 1;\n');
    writeFileSync(join(ssg, 'element-document-services.ts'), 'export const surface = 1;\n');

    const { modules, problems } = consumerPathConsumedModules(root);
    expect(problems).toEqual([]);
    const drift = packEntryDrift(modules, [
      'src/vite/internal/ssg/island-scheduler.ts',
      'src/vite/internal/ssg/element-document-services.ts',
      'src/vite/internal/ssg/element-services-retired.ts',
    ]);
    expect(drift.missing).toEqual([]);
    expect(drift.stale).toEqual(['src/vite/internal/ssg/element-services-retired.ts']);
  } finally {
    await rm(root, { recursive: true });
  }
});

test('runtime extraction captures a ninth value-consumed module and skips type-only edges', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vp-pack-drift-capture-'));
  try {
    const cli = join(root, 'src', 'cli');
    const internal = join(root, 'src', 'vite', 'internal');
    const ssg = join(internal, 'ssg');
    mkdirSync(cli, { recursive: true });
    mkdirSync(ssg, { recursive: true });
    writeFileSync(
      join(internal, 'runtime-module-path.ts'),
      'export const runtimeModulePath = (p: string): string => p;\n',
    );
    writeFileSync(
      join(cli, 'build-client.ts'),
      [
        "export const first = runtimeModulePath('./ssg/root-a.ts');",
        "export const second = runtimeModulePath('./ssg/root-b.ts');",
      ].join('\n'),
    );
    // The other two seeds exist but contribute no roots: the fixture is about
    // the build host's closure walk, not about the seed union (the negative
    // test below covers that).
    writeFileSync(join(internal, '..', 'dev-island-client.ts'), '// no roots\n');
    writeFileSync(join(ssg, 'entry-client-codegen.ts'), '// no roots\n');
    writeFileSync(join(ssg, 'root-a.ts'), 'export const rootA = 1;\n');
    writeFileSync(
      join(ssg, 'root-b.ts'),
      [
        "import { createNinth } from './ninth.ts';",
        "import type { TypedShape } from './typed.ts';",
        'export const rootB = createNinth() as unknown as TypedShape;\n',
      ].join('\n'),
    );
    writeFileSync(
      join(ssg, 'ninth.ts'),
      [
        "import type { TypedShape } from './typed.ts';",
        'export const createNinth = () => 9;\n',
      ].join('\n'),
    );
    writeFileSync(join(ssg, 'typed.ts'), 'export interface TypedShape { n: number };\n');

    const { modules, problems } = consumerPathConsumedModules(root);
    expect(problems).toEqual([]);
    // The value-imported ninth module IS path-consumed; the type-only edge is not.
    expect([...modules].sort()).toEqual([
      'src/vite/internal/ssg/ninth.ts',
      'src/vite/internal/ssg/root-a.ts',
      'src/vite/internal/ssg/root-b.ts',
    ]);
    expect(!modules.has('src/vite/internal/ssg/typed.ts')).toBeTruthy();
  } finally {
    await rm(root, { recursive: true });
  }
});

test('runtime extraction fails closed on a non-literal runtimeModulePath argument', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vp-pack-drift-failclosed-'));
  try {
    const cli = join(root, 'src', 'cli');
    const internal = join(root, 'src', 'vite', 'internal');
    mkdirSync(cli, { recursive: true });
    mkdirSync(internal, { recursive: true });
    writeFileSync(
      join(internal, 'runtime-module-path.ts'),
      'export const runtimeModulePath = (p: string): string => p;\n',
    );
    writeFileSync(
      join(cli, 'build-client.ts'),
      'export const mapped = runtimeModulePath(dynamicArgument);\n',
    );
    writeFileSync(join(internal, '..', 'dev-island-client.ts'), '// no roots\n');
    mkdirSync(join(internal, 'ssg'), { recursive: true });
    writeFileSync(join(internal, 'ssg', 'entry-client-codegen.ts'), '// no roots\n');
    const { modules, problems } = consumerPathConsumedModules(root);
    expect(modules.size).toEqual(0);
    expect(problems.length).toEqual(1);
    expect(problems[0]).toContain('literal string argument');
  } finally {
    await rm(root, { recursive: true });
  }
});

test('runtime extraction fails closed when the runtimeModulePath helper is missing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vp-pack-drift-helper-'));
  try {
    const cli = join(root, 'src', 'cli');
    mkdirSync(cli, { recursive: true });
    writeFileSync(
      join(cli, 'build-client.ts'),
      "export const mapped = runtimeModulePath('./ssg/island-scheduler.ts');\n",
    );
    const { modules, problems } = consumerPathConsumedModules(root);
    expect(modules.size).toEqual(0);
    expect(problems.length).toEqual(1);
    expect(problems[0]).toContain('runtime-module-path.ts');
  } finally {
    await rm(root, { recursive: true });
  }
});
