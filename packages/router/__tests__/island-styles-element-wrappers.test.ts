/**
 * 2026-12-05 — cross-entry drift guard, router half: `styles` ARRAY ELEMENTS.
 *
 * `parseStaticStyleList` unwraps every element through `unwrapStaticExpression`
 * (parens / `as` / `satisfies`), so those forms are ADMITTED. The compiler's
 * `staticStyleSpecifiers` used to test each raw element, so the same authored
 * sidecar produced an empty specifier list there — a silent unstyled island.
 *
 * These rows pin the router half so the compiler-side fix cannot be "matched"
 * by widening the router instead. Both halves must admit the same element set.
 */
import { describe, expect, test } from 'vitest';
import ts from 'typescript';
import { parseStaticStyleList } from '../src/vite/internal/ssg/island-sidecar-literal.ts';

const FILE = '/proj/src/islands/live-timer.tsx';

function stylesInitializer(source: string): { node: ts.Expression; sourceFile: ts.SourceFile } {
  const sourceFile = ts.createSourceFile(
    FILE,
    source,
    ts.ScriptTarget.ESNext,
    true,
    ts.ScriptKind.TSX,
  );
  let found: ts.Expression | undefined;
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && node.name.getText(sourceFile) === 'styles') {
      found = node.initializer;
      return;
    }
    node.forEachChild(visit);
  };
  sourceFile.forEachChild(visit);
  if (!found) throw new Error('no styles property in fixture');
  return { node: found, sourceFile };
}

function parse(stylesEntry: string): string[] {
  const source = `export const openElement = defineIslandConfig({ root: 'shadow', ${stylesEntry} });\n`;
  const { node, sourceFile } = stylesInitializer(source);
  return parseStaticStyleList(node, 'openElement.styles', sourceFile);
}

const ADMITTED: ReadonlyArray<readonly [string, string]> = [
  ['plain', "styles: ['./a.css']"],
  ['as const', "styles: ['./a.css' as const]"],
  ['parenthesized', "styles: [('./a.css')]"],
  ['satisfies', "styles: ['./a.css' satisfies string]"],
  ['nested', "styles: [(('./a.css' as const))]"],
];

describe('parseStaticStyleList admits the wrapped element forms', () => {
  for (const [label, entry] of ADMITTED) {
    test(`${label} is admitted`, () => {
      expect(parse(entry)).toEqual(['./a.css']);
    });
  }

  test('authored order and multiplicity are preserved across wrappers', () => {
    expect(parse("styles: ['./a.css' as const, ('./b.css'), './c.css' satisfies string]")).toEqual([
      './a.css',
      './b.css',
      './c.css',
    ]);
  });

  test('a wrapped array initializer stays refused (router is the one validator)', () => {
    expect(() => parse("styles: ['./a.css', './b.css'] as const")).toThrow(
      /must be an array of string literals/,
    );
  });

  test('a dynamic element still fails closed', () => {
    expect(() => parse("styles: ['./a.css', someSheet]")).toThrow(
      /static array of string literals/,
    );
  });

  test('a spread element still fails closed', () => {
    expect(() => parse('styles: [...sheets]')).toThrow(/must not contain spreads/);
  });
});
