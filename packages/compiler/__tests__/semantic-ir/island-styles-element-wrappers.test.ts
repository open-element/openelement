/**
 * 2026-12-05 — cross-entry drift guard: `styles` ARRAY ELEMENTS.
 *
 * The sidecar lane made the compiler read every sidecar PROPERTY VALUE through
 * the canonical `unwrapExpression`, which removed 13 compiler/router
 * disagreements at the property-value level. The array-element level was left
 * behind: `staticStyleSpecifiers` tested each RAW element with
 * `ts.isStringLiteralLike`, while the router's `parseStaticStyleList` unwraps
 * each element through `unwrapStaticExpression`. So `styles: ['./a.css' as const]`
 * was admitted by the router scan and silently produced an EMPTY specifier list
 * in the compiler — the island shipped unstyled, with no diagnostic.
 *
 * These rows pin the compiler half: every element wrapper the router admits
 * yields the same specifier list from the compiler reader.
 */
import { describe, expect, test } from 'vitest';
import type ts from 'typescript';
import { typescriptParser } from '../../src/internal/compiler/semantic-core/parse-module.ts';
import { readIslandMetadata } from '../../src/internal/compiler/semantic-ir/generated-element/site.ts';

const FILE = '/proj/src/islands/live-timer.tsx';

function parse(source: string): ts.SourceFile {
  const parsed = typescriptParser.parseModule(source, FILE);
  expect(parsed.syntaxDiagnostics).toEqual([]);
  return parsed.sourceFile;
}

function island(stylesEntry: string): string {
  return (
    "import { defineIslandConfig } from '@openelement/router';\n" +
    `export const openElement = defineIslandConfig({ root: 'shadow', ${stylesEntry} });\n` +
    'function LiveTimer() {\n' +
    '  return <div class="row"><span id="elapsed">0.0</span></div>;\n' +
    '}\n' +
    'export default LiveTimer;\n'
  );
}

function factsOf(source: string) {
  const read = readIslandMetadata(parse(source));
  expect(read.kind).toBe('read');
  if (read.kind !== 'read') throw new Error('unreachable');
  return read.facts;
}

/** Element forms the router's `unwrapStaticExpression` admits. */
const WRAPPED_ELEMENTS: ReadonlyArray<readonly [string, string]> = [
  ['plain', "styles: ['./a.css']"],
  ['as const', "styles: ['./a.css' as const]"],
  ['parenthesized', "styles: [('./a.css')]"],
  ['satisfies', "styles: ['./a.css' satisfies string]"],
  ['nested', "styles: [(('./a.css' as const))]"],
];

describe('island styles array elements read through the canonical unwrap', () => {
  for (const [label, entry] of WRAPPED_ELEMENTS) {
    test(`${label}: the compiler publishes the specifier the router admits`, () => {
      const facts = factsOf(island(entry));
      expect(facts.declaresStyles).toBe(true);
      expect(facts.styles).toEqual(['./a.css']);
    });
  }

  test('authored order and multiplicity are preserved across wrappers', () => {
    const facts = factsOf(
      island("styles: ['./a.css' as const, ('./b.css'), './c.css' satisfies string]"),
    );
    expect(facts.styles).toEqual(['./a.css', './b.css', './c.css']);
  });

  test('a dynamic element is never invented into a specifier', () => {
    const facts = factsOf(island("styles: ['./a.css', someSheet]"));
    expect(facts.declaresStyles).toBe(true);
    expect(facts.styles).toEqual(['./a.css']);
  });
});
