/**
 * DUP-04 equivalence + count guard for the forwarded-value identity check.
 *
 * `recipe-component-edges.ts` used to prove "this identifier use is the
 * forwarded import binding, not a shadowed local" with a fresh single-file
 * `ts.Program` + checker PER forwarded barrel. The check now lives in
 * `recipe-forwarded-value.ts` and builds ONE lazy Program per scan (DUP-04).
 *
 * This file pins the two properties the refactor must not change:
 *
 * 1. EQUIVALENCE: for the matrix of authored uses (JSX tag, re-export, default
 *    assignment, shorthand property, array read, JSX expression read, type
 *    position, shadowed parameter, shadowed block local, duplicate import) the
 *    shared checker throws exactly the same diagnostic as the retired per-file
 *    oracle — same file:line:col, same message, same first-diagnostic order.
 * 2. ONE PROGRAM PER SCAN: the production edges module contains no
 *    `ts.createProgram`/`ts.createCompilerHost` call, and the checker module
 *    contains exactly one of each, inside the per-scan factory. The Program is
 *    created lazily, so a scan without a candidate value use builds none.
 *
 * The scan-level diagnostic shape (a real recipe graph scan rejecting a barrel)
 * stays pinned by `recipe-module-graph.test.ts`.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, test } from 'vitest';
import {
  createRecipeForwardedValueChecker,
  localValueImports,
} from '../src/vite/internal/recipe-forwarded-value.ts';

/** One parsed barrel source plus the forwarded locals the scan recorded. */
interface Barrel {
  readonly source: ts.SourceFile;
  readonly locals: ReadonlyMap<string, boolean>;
}

function parseBarrel(name: string, text: string, locals: [string, boolean][]): Barrel {
  return {
    source: ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true),
    locals: new Map(locals),
  };
}

/**
 * The RETIRED per-file checker, kept verbatim as the equivalence oracle: one
 * Program whose host serves only the asserted source. Test-only — production
 * must never grow this per-file construction back.
 */
function assertWithPerFileProgram(
  source: ts.SourceFile,
  locals: ReadonlyMap<string, boolean>,
): void {
  const candidates = new Map<string, ts.Identifier[]>();
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isTypeNode(node)) return;
    if (ts.isIdentifier(node) && locals.has(node.text)) {
      const parent = node.parent;
      const isTag =
        (ts.isJsxOpeningLikeElement(parent) || ts.isJsxClosingElement(parent)) &&
        parent.tagName === node;
      const isForwardedAssignment =
        locals.get(node.text) && ts.isExportAssignment(parent) && !parent.isExportEquals;
      if (!isTag && !isForwardedAssignment) {
        const uses = candidates.get(node.text) ?? [];
        uses.push(node);
        candidates.set(node.text, uses);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (candidates.size === 0) return;
  const options = { noLib: true, noResolve: true, allowJs: true };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = (file) => (file === source.fileName ? source : undefined);
  const checker = ts.createProgram([source.fileName], options, host).getTypeChecker();
  const imports = localValueImports(source);
  for (const local of locals.keys()) {
    const uses = candidates.get(local);
    const imported = imports.get(local)?.node;
    if (uses === undefined || imported === undefined) continue;
    const binding = checker.getSymbolAtLocation(
      ts.isImportSpecifier(imported) ? imported.name : imported,
    );
    if (binding === undefined) continue;
    for (const use of uses) {
      const symbol = ts.isShorthandPropertyAssignment(use.parent)
        ? checker.getShorthandAssignmentValueSymbol(use.parent)
        : checker.getSymbolAtLocation(use);
      if (symbol !== binding) continue;
      const { line, character } = source.getLineAndCharacterOfPosition(use.getStart(source));
      throw new Error(
        `${source.fileName}:${line + 1}:${character + 1} - OEIR_LEAF_UNSUPPORTED_COMPONENT: ` +
          `forwarded component '${local}' can be used in JSX or re-exported, but cannot be read as a JavaScript value`,
      );
    }
  }
}

function outcome(run: () => void): { thrown: string } | { thrown: null } {
  try {
    run();
    return { thrown: null };
  } catch (error) {
    return { thrown: error instanceof Error ? error.message : String(error) };
  }
}

const IMPORT = "import { Child } from './child.tsx';\n";

/** The authored use matrix: same local import, different read shapes. */
const USE_CASES: ReadonlyArray<{
  readonly name: string;
  readonly source: string;
  readonly locals: [string, boolean][];
}> = [
  {
    name: 'JSX tag reference is the allowed use',
    source:
      IMPORT +
      'export { Child as PublicChild };\nexport default function Bar() { return <PublicChild />; }\n',
    locals: [['Child', false]],
  },
  {
    name: 'named re-export declaration is the allowed use',
    source: IMPORT + 'export { Child as PublicChild };\n',
    locals: [['Child', false]],
  },
  {
    name: 'forwarded default assignment is the allowed use',
    source: IMPORT + 'export default Child;\n',
    locals: [['Child', true]],
  },
  {
    name: 'direct value read is refused',
    source: IMPORT + 'export const read = Child;\n',
    locals: [['Child', false]],
  },
  {
    name: 'array read is refused',
    source: IMPORT + 'export const read = [Child];\n',
    locals: [['Child', false]],
  },
  {
    name: 'shorthand property read is refused',
    source: IMPORT + 'export const read = { Child };\n',
    locals: [['Child', false]],
  },
  {
    name: 'renamed property value read is refused',
    source: IMPORT + 'export const read = { component: Child };\n',
    locals: [['Child', false]],
  },
  {
    name: 'JSX expression read is refused',
    source: IMPORT + 'export const read = <div title={Child} />;\n',
    locals: [['Child', false]],
  },
  {
    name: 'type-position reference is not a value read',
    source: IMPORT + 'export type T = typeof Child;\n',
    locals: [['Child', false]],
  },
  {
    name: 'a shadowing parameter is not the forwarded value',
    source: IMPORT + 'export const fn = (Child: string) => Child;\n',
    locals: [['Child', false]],
  },
  {
    name: 'a shadowing block local is not the forwarded value',
    source: IMPORT + 'export function fn(): string { const Child = "local"; return Child; }\n',
    locals: [['Child', false]],
  },
  {
    name: 'duplicate import of one local cannot be proven',
    source:
      "import { Child } from './child.tsx';\nimport { Child as Again } from './other.tsx';\nexport const read = Child;\n",
    locals: [['Child', false]],
  },
];

describe('shared forwarded-value checker is equivalent to the per-file oracle', () => {
  for (const testCase of USE_CASES) {
    test(testCase.name, () => {
      const barrel = parseBarrel('/scan/barrel.tsx', testCase.source, testCase.locals);
      const oracle = outcome(() => assertWithPerFileProgram(barrel.source, barrel.locals));
      const shared = outcome(() =>
        createRecipeForwardedValueChecker([barrel.source]).assertOnlyJsxOrReexport(
          barrel.source,
          barrel.locals,
        ),
      );
      expect(shared).toEqual(oracle);
    });
  }

  test('two forwarded locals keep binding order, then source order', () => {
    // `LeftLocal` is forwarded before `RightLocal`; both are read, and the
    // FIRST diagnostic is the earlier forwarded binding even though the later
    // one appears earlier in the source line.
    const barrel = parseBarrel(
      '/scan/barrel.tsx',
      "import { Left as LeftLocal, Right as RightLocal } from './child.tsx';\n" +
        'export { LeftLocal as First, RightLocal as Second };\n' +
        'export const ordinary = [RightLocal, LeftLocal];\n',
      [
        ['LeftLocal', false],
        ['RightLocal', false],
      ],
    );
    const oracle = outcome(() => assertWithPerFileProgram(barrel.source, barrel.locals));
    const shared = outcome(() =>
      createRecipeForwardedValueChecker([barrel.source]).assertOnlyJsxOrReexport(
        barrel.source,
        barrel.locals,
      ),
    );
    expect(shared).toEqual(oracle);
    expect(shared.thrown).toContain("forwarded component 'LeftLocal'");
  });
});

describe('one checker answers every barrel of a scan independently', () => {
  test('a shadowed barrel, a clean barrel and a reading barrel keep their own symbols', () => {
    const shadowed = parseBarrel(
      '/scan/shadowed.tsx',
      IMPORT + 'export const fn = (Child: string) => Child;\n',
      [['Child', false]],
    );
    const clean = parseBarrel(
      '/scan/clean.tsx',
      IMPORT + 'export function Bar() { return <Child />; }\n',
      [['Child', false]],
    );
    const reading = parseBarrel('/scan/reading.tsx', IMPORT + 'export const read = Child;\n', [
      ['Child', false],
    ]);
    // A second source importing the SAME local name from a different module must
    // not borrow the first source's import symbol.
    const otherModule = parseBarrel(
      '/scan/other.tsx',
      "import { Child } from './other-child.tsx';\nexport const read = Child;\n",
      [['Child', false]],
    );
    const checker = createRecipeForwardedValueChecker(
      [shadowed, clean, reading, otherModule].map((barrel) => barrel.source),
    );
    expect(() => checker.assertOnlyJsxOrReexport(shadowed.source, shadowed.locals)).not.toThrow();
    expect(() => checker.assertOnlyJsxOrReexport(clean.source, clean.locals)).not.toThrow();
    expect(() => checker.assertOnlyJsxOrReexport(reading.source, reading.locals)).toThrow(
      /\/scan\/reading\.tsx:2:21 - OEIR_LEAF_UNSUPPORTED_COMPONENT: forwarded component 'Child'/,
    );
    expect(() => checker.assertOnlyJsxOrReexport(otherModule.source, otherModule.locals)).toThrow(
      /\/scan\/other\.tsx:2:21 - OEIR_LEAF_UNSUPPORTED_COMPONENT: forwarded component 'Child'/,
    );
  });
});

describe('count guard: ONE Program per scan, never one per barrel (DUP-04)', () => {
  const sourceOf = (file: string): string =>
    readFileSync(join(import.meta.dirname!, '../src/vite/internal', file), 'utf8');
  const count = (source: string, pattern: RegExp): number => (source.match(pattern) ?? []).length;

  test('the edges scan itself builds no TypeScript Program or compiler host', () => {
    const edges = sourceOf('recipe-component-edges.ts');
    expect(count(edges, /ts\.createProgram\s*\(/g)).toBe(0);
    expect(count(edges, /ts\.createCompilerHost\s*\(/g)).toBe(0);
  });

  test('the checker module has exactly one Program + host construction site', () => {
    const checker = sourceOf('recipe-forwarded-value.ts');
    expect(count(checker, /ts\.createProgram\s*\(/g)).toBe(1);
    expect(count(checker, /ts\.createCompilerHost\s*\(/g)).toBe(1);
    // The single construction lives inside the per-scan factory, and it is
    // lazy (a scan without a candidate value use builds none).
    const factory = checker.slice(
      checker.indexOf('export function createRecipeForwardedValueChecker'),
    );
    expect(factory).toContain('ts.createProgram');
    expect(factory).toContain('if (checker !== undefined) return checker;');
  });
});
