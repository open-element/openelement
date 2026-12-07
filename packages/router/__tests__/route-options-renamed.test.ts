/**
 * Owner-authorized breaking rename of the published Route Mode options type:
 * `RouteTableOptions` -> `RouteOptions`.
 *
 * Why the TypeScript compiler API and not a `@ts-expect-error` type test:
 * `packages/router/tsconfig.json` has `"include": ["src"]` and the package
 * `typecheck` task is `tsc --noEmit -p tsconfig.json`, so nothing under
 * `__tests__/` is ever compiled by a package task. A type test written here
 * would never fail in any gate — a fake RED. The only instrument that really
 * observes a public *type* rename is a real `ts.createProgram` +
 * `ts.getPreEmitDiagnostics` run inside a vitest test, which makes a violation
 * an ordinary, actually-running failure.
 *
 * Four separate programs, not one: property 3 demands a diagnostic while
 * properties 1, 2 and 4 demand none, and a single program cannot satisfy both.
 * Property 1 is a positive control — it must pass today and after the rename,
 * so that a failure of property 2/3/4 is attributable to the rename and not to
 * a broken harness.
 *
 * Consumer form: the package is reached ONLY through its two public entries —
 * `src/router.ts` (package export `"./router"`) and `src/http.ts` (package
 * export `"./http"`). Nothing under `src/internal/` is imported.
 */
import { unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, test } from 'vitest';

/** `packages/router/__tests__`, derived from this file's own URL and never from the cwd. */
const testsDir = dirname(fileURLToPath(import.meta.url));

/** `packages/router` — the directory that owns `tsconfig.json` and `node_modules`. */
const packageDir = join(testsDir, '..');

const packageTsconfigPath = join(packageDir, 'tsconfig.json');

/**
 * The package's own `tsconfig.json` compiler options, so every probe is checked
 * exactly the way `tsc --noEmit -p packages/router/tsconfig.json` checks the
 * sources (`target ES2022`, `module ESNext`, `moduleResolution bundler`,
 * `strict`, `skipLibCheck`, `noEmit`, `types: ['node']`,
 * `allowImportingTsExtensions`). Only `include` is discarded: the program roots
 * are the probes, not `src`. Fails closed if the config cannot be read or
 * parsed, so a broken config can never masquerade as a clean program.
 */
function packageCompilerOptions(): ts.CompilerOptions {
  const read = ts.readConfigFile(packageTsconfigPath, ts.sys.readFile);
  if (read.error) {
    throw new Error(
      `cannot read ${packageTsconfigPath}: ` +
        ts.flattenDiagnosticMessageText(read.error.messageText, ' '),
    );
  }
  const parsed = ts.parseJsonConfigFileContent(
    read.config,
    ts.sys,
    packageDir,
    undefined,
    packageTsconfigPath,
  );
  if (parsed.errors.length > 0) {
    throw new Error(
      `${packageTsconfigPath} did not parse cleanly: ` +
        parsed.errors
          .map((d) => `TS${d.code} ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`)
          .join(' | '),
    );
  }
  return parsed.options;
}

const compilerOptions: ts.CompilerOptions = packageCompilerOptions();

/** One rendered diagnostic: `TS<code> <file>: <message>`. */
function renderDiagnostic(diagnostic: ts.Diagnostic): string {
  const file = diagnostic.file?.fileName ?? '<no file>';
  const text = ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ');
  return `TS${diagnostic.code} ${file}: ${text}`;
}

/**
 * Write `source` to a dot-prefixed probe next to this file, compile it as its
 * own program, and return every diagnostic. The probe sits inside the package
 * directory so ordinary resolution finds `packages/router/node_modules`; the
 * dot prefix keeps it out of the `__tests__` test-file include glob, and it
 * is removed in `finally` so no probe can survive a failed run.
 */
function compileProbe(probeFileName: string, source: string): readonly ts.Diagnostic[] {
  const probePath = join(testsDir, probeFileName);
  writeFileSync(probePath, source, 'utf8');
  try {
    const program = ts.createProgram([probePath], compilerOptions);
    // Fail closed: a program that never loaded the probe would report zero
    // diagnostics and turn the three "must be clean" pins into a false green.
    if (!program.getSourceFile(probePath)) {
      throw new Error(`the probe source was not loaded by the program: ${probePath}`);
    }
    return ts.getPreEmitDiagnostics(program);
  } finally {
    unlinkSync(probePath);
  }
}

// ═══ 1. Positive control — the harness itself must be sound ════════════════

test('positive control: importing URLPatternRouter from the public ./router entry typechecks', () => {
  const rendered = compileProbe(
    '.route-options-probe-positive-control.ts',
    [
      "import { URLPatternRouter } from '../src/router.ts';",
      '',
      "const router = new URLPatternRouter([{ path: '/about', id: 'about' }]);",
      'void router;',
      '',
    ].join('\n'),
  ).map(renderDiagnostic);

  expect(
    rendered,
    'the harness itself must be sound — this control must pass before and after the rename, ' +
      'otherwise a failure of the RouteOptions pins could not be attributed to the rename; ' +
      `got ${rendered.length} diagnostic(s): ${rendered.join(' | ') || '<none>'}`,
  ).toEqual([]);
});

// ═══ 2. The new name exists on the public entry ════════════════════════════

test('the public ./router entry exports RouteOptions, usable in a type position', () => {
  const rendered = compileProbe(
    '.route-options-probe-new-name.ts',
    [
      "import type { RouteOptions } from '../src/router.ts';",
      '',
      "export const options: RouteOptions = { trailingSlash: 'ignore' };",
      '',
    ].join('\n'),
  ).map(renderDiagnostic);

  expect(
    rendered,
    'RouteOptions must be exported from packages/router/src/router.ts and accept ' +
      "{ trailingSlash: 'ignore' }; " +
      `got ${rendered.length} diagnostic(s): ${rendered.join(' | ') || '<none>'}`,
  ).toEqual([]);
});

// ═══ 3. The old name is gone (the rename must not be an added alias) ═══════

test('the public ./router entry no longer exports RouteTableOptions', () => {
  const diagnostics = compileProbe(
    '.route-options-probe-old-name.ts',
    [
      "import type { RouteTableOptions } from '../src/router.ts';",
      '',
      "export const options: RouteTableOptions = { trailingSlash: 'ignore' };",
      '',
    ].join('\n'),
  );
  const rendered = diagnostics.map(renderDiagnostic);
  // TypeScript reports the missing member as TS2305, or as TS2724 when it can
  // offer a spelling suggestion — which `RouteOptions` always is for
  // `RouteTableOptions` (TypeScript 6.0.3, `getSuggestedSymbolForNonexistentModule`).
  const missingMember = diagnostics.filter(
    (diagnostic) =>
      (diagnostic.code === 2305 || diagnostic.code === 2724) &&
      ts
        .flattenDiagnosticMessageText(diagnostic.messageText, ' ')
        .includes('has no exported member') &&
      ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ').includes('RouteTableOptions'),
  );

  expect(
    missingMember.length,
    'RouteTableOptions must no longer be exported from packages/router/src/router.ts, so the ' +
      'import must raise TS2305 / TS2724 ("Module ... has no exported member ...") naming ' +
      'RouteTableOptions — keeping it alongside RouteOptions would make the rename an alias; ' +
      `got ${rendered.length} diagnostic(s): ${rendered.join(' | ') || '<none>'}`,
  ).toBeGreaterThan(0);
});

// ═══ 4. The published ./http signature uses the new type ═══════════════════

test('the published ./http createRouteMiddleware accepts a RouteOptions second argument', () => {
  const rendered = compileProbe(
    '.route-options-probe-http-signature.ts',
    [
      "import { createRouteMiddleware } from '../src/http.ts';",
      "import type { RouteOptions } from '../src/router.ts';",
      '',
      'const opts: RouteOptions = {};',
      '',
      'const middleware = createRouteMiddleware([], opts);',
      'void middleware;',
      '',
    ].join('\n'),
  ).map(renderDiagnostic);

  expect(
    rendered,
    'createRouteMiddleware in packages/router/src/http.ts must accept a RouteOptions value as ' +
      `its second argument; got ${rendered.length} diagnostic(s): ${rendered.join(' | ') || '<none>'}`,
  ).toEqual([]);
});
