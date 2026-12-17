/** Differential checks for expression lowering and module syntax diagnostics. */
import ts from 'typescript';
import { describe, expect, test } from 'vitest';
import { assertProperty, type Rng, shrinkString } from '../../../../tests/lib/property.ts';
import {
  anchorsToSegments,
  lowerExpressionText,
  type LowerExpressionTextOptions,
} from '../../src/internal/compiler/semantic-core/expression-lowering.ts';
import { tryFastLowerExpressionText } from '../../src/internal/compiler/semantic-core/expression-lowering-markers.ts';
import {
  parsesGeneratedModule,
  typescriptParser,
} from '../../src/internal/compiler/semantic-core/parse-module.ts';

describe('expression lowering against the TypeScript transform and printer', () => {
  const idPool = 'a|props|item|$x|_val|count|eval|arguments'.split('|');
  const numPool = '0|42|3.14|1e5|0xff|1_000|00|08|077'.split('|');
  const propPool = 'value|id|label|default|next'.split('|');

  function generateRandomExpression(rng: Rng, depth = 0, cleanOnly = false): string {
    if (depth >= 3 || rng.bool(0.35)) {
      if (cleanOnly) {
        const ck = rng.int(0, 3);
        if (ck === 0) return rng.pick(idPool.slice(0, 6));
        if (ck === 1) return rng.pick(['true', 'false', 'null']);
        return ck === 2 ? rng.pick(numPool.slice(0, 5)) : JSON.stringify(rng.ascii(8));
      }
      const kind = rng.int(0, 9);
      if (kind === 0) return rng.pick(idPool);
      if (kind === 1) return rng.pick(['true', 'false', 'null']);
      if (kind === 2) return rng.pick(numPool);
      if (kind === 3) return JSON.stringify(rng.unicodeWithEdgeCases(10));
      if (kind === 4) return `'${rng.pick(['plain', '/*not-comment*/', '__oe_lm_0_s0', 'x\\ny'])}'`;
      if (kind === 5) return 'a.\\u0062';
      if (kind === 6) return '<b data-x="1">hi</b>';
      if (kind === 7) return '<>frag</>';
      return kind === 8 ? '(props.x as number)' : 'props.y!';
    }
    const inner = generateRandomExpression(rng, depth + 1, cleanOnly);
    const prop = rng.pick(propPool);
    if (cleanOnly) {
      const co = rng.int(0, 2);
      if (co === 0) return `${inner}.${prop}`;
      return co === 1 ? `${inner}?.${prop}` : `${inner}[${rng.pick(['0', '1', '"k"', 'idx'])}]`;
    }
    const op = rng.int(0, 6);
    if (op === 0) return `${inner}.${prop}`;
    if (op === 1) return `${inner}?.${prop}`;
    if (op === 2) return `${inner}\n.\n${prop}`;
    if (op === 3) return `${inner}[${rng.pick(['0', '1', '"k"', 'idx', 'a.b'])}]`;
    if (op === 4) return `${inner}?.[0]`;
    if (op === 5) return `/* lead */ ${inner} /* trail */`;
    return `${inner}${rng.pick([' ', '\t', '\f', '\u00a0'])}/* ws-comment */`;
  }

  test('Property (seed=0x74ed5978, 250 random TSX expressions): fast-path matches full ts.transform + ts.Printer in text, anchors, and segments', () => {
    let fastPathHits = 0;

    assertProperty<{ readonly exprCode: string; readonly rewritePropA: boolean }>({
      name: 'lowerExpressionText fast-path === full ts.transform + ts.Printer oracle',
      seed: 0x74ed_5978,
      runs: 250,
      generate: (rng) => {
        const clean = rng.bool(0.45);
        return {
          exprCode: generateRandomExpression(rng, 0, clean),
          rewritePropA: !clean && rng.bool(0.25),
        };
      },
      shrink: (s) =>
        [...shrinkString(s.exprCode)].map((exprCode) => ({
          exprCode,
          rewritePropA: s.rewritePropA,
        })),
      check: ({ exprCode, rewritePropA }) => {
        const source = `function Probe(props) { return <div>{${exprCode}}</div>; }\n`;
        const sf = ts.createSourceFile(
          '/probe.tsx',
          source,
          ts.ScriptTarget.ES2022,
          true,
          ts.ScriptKind.TSX,
        );
        const parseDiags = (sf as unknown as { parseDiagnostics?: readonly unknown[] })
          .parseDiagnostics;
        if ((parseDiags ?? []).length > 0) return;

        let jsxExpr: ts.Expression | undefined;
        const findJsx = (n: ts.Node): void => {
          if (ts.isJsxExpression(n) && n.expression && !jsxExpr) jsxExpr = n.expression;
          ts.forEachChild(n, findJsx);
        };
        findJsx(sf);
        if (!jsxExpr) return;

        const makeOpts = (forceSlow: boolean): LowerExpressionTextOptions => {
          let nextRecipe = 0;
          return {
            recipeReference: () => ({ callee: '__oe_ref', id: `r${nextRecipe++}` }),
            ...(rewritePropA
              ? {
                  rewriteIdentifier: (id) =>
                    id.text === 'a'
                      ? ts.factory.createPropertyAccessExpression(
                          ts.factory.createIdentifier('props'),
                          'a',
                        )
                      : undefined,
                }
              : {}),
            ...(forceSlow ? { lifecycle: {} } : {}),
          };
        };

        if (tryFastLowerExpressionText(sf, jsxExpr, makeOpts(false)) !== null) fastPathHits += 1;
        const fastOrDefault = lowerExpressionText(sf, jsxExpr, makeOpts(false));
        const fullOracle = lowerExpressionText(sf, jsxExpr, makeOpts(true));
        expect(fastOrDefault).toEqual(fullOracle);

        if (fastOrDefault.diagnostics.length === 0) {
          expect(parsesGeneratedModule(`(${fastOrDefault.text});\n`, '/out.js')).toBe(true);
          expect(anchorsToSegments(fastOrDefault.anchors, fastOrDefault.text, sf)).toEqual(
            anchorsToSegments(fullOracle.anchors, fullOracle.text, sf),
          );
        }
      },
    });
    expect(fastPathHits).toBeGreaterThanOrEqual(70);
  });

  test('Regression (Alpha19 C1-C4 counterexamples): formfeed/NBSP trailing comments, multi-line property chains, legacy octal/leading-zero literals, and recovery AST empty identifiers', () => {
    for (const exprText of [
      'a.b\f/* formfeed-trailing */',
      'a.b\v/* vtab-trailing */',
      'a.b\u00a0/* nbsp-trailing */',
      'a\n.\nb',
      '00',
      '08',
      '09',
      '077',
      'a.',
      'a?.',
      'a[]',
    ]) {
      const src = `function C() { return <div>{${exprText}}</div>; }`;
      const sf = ts.createSourceFile(
        '/c.tsx',
        src,
        ts.ScriptTarget.ES2022,
        true,
        ts.ScriptKind.TSX,
      );
      let jsxExpr: ts.Expression | undefined;
      const walk = (n: ts.Node): void => {
        if (ts.isJsxExpression(n) && n.expression) jsxExpr = n.expression;
        ts.forEachChild(n, walk);
      };
      walk(sf);
      const ref = () => ({ callee: '__r', id: 'r0' });
      expect(lowerExpressionText(sf, jsxExpr!, { recipeReference: ref }), exprText).toEqual(
        lowerExpressionText(sf, jsxExpr!, { recipeReference: ref, lifecycle: {} }),
      );
    }
  });
});

describe('module syntax diagnostics against ts.transpileModule', () => {
  test('Property (seed=0x1473a190, 120 valid & malformed TSX/TS/JSX/JS/?v=1 modules): syntax diagnostic presence agrees 100% with ts.transpileModule', () => {
    const validSnippets = [
      'export function C(props: { x: number }) { return <div data-x={props.x}>ok</div>; }\n',
      'export const f = <T,>(x: T): T => x;\n',
      'export function Plain(props) { return <section><p>a</p><br /></section>; }\n',
      'const n = 1_000_000; export default n;\n',
      'export function JsDoc(/** @type {{ a: string }} */ props) { return <b>{props.a}</b>; }\n',
    ];
    const tsOnlySnippets = [
      'const x: number = 42; export default x;\n',
      'interface Item { id: string } export function L(p: Item) { return p.id; }\n',
      'const v = (1 as unknown) as string; export default v;\n',
    ];
    const malformedSnippets = [
      'export function Broken() { return <div><span></div>; }\n',
      'export function Unclosed() { return <section id="a"; }\n',
      'const x = === 1;\n',
      'function f(a,,b) { return a; }\n',
      'try { const x = 1; }\n',
      'class C { get x(badParam) { return 1; } }\n',
      'const f = (...rest, after) => rest;\n',
      'export { a as default, b as default };\n',
    ];
    const extensions = ['.tsx', '.ts', '.jsx', '.js', '.mjs'] as const;

    assertProperty({
      name: 'typescriptParser.parseModule vs ts.transpileModule syntax verdict parity',
      seed: 0x1473_a190,
      runs: 120,
      generate: (rng) => {
        const ext = rng.pick(extensions);
        const query = rng.pick(['', '?v=1', '?import&t=12345'] as const);
        const cat = rng.int(0, 2);
        let code =
          cat === 0
            ? rng.pick(validSnippets)
            : cat === 1
              ? rng.pick(tsOnlySnippets)
              : rng.pick(malformedSnippets);
        if ((ext === '.js' || ext === '.mjs') && code.includes(': number'))
          code = 'const x: number = 1;\n';
        return { code, id: `/virtual/mod_${rng.int(0, 50)}${ext}${query}`, ext };
      },
      check: ({ code, id, ext }) => {
        const parsed = typescriptParser.parseModule(code, id);
        const oracleFile =
          ext === '.jsx' || ext === '.js' || ext === '.mjs' ? `/oracle${ext}` : '/oracle.tsx';
        const transpiled = ts.transpileModule(code, {
          fileName: oracleFile,
          reportDiagnostics: true,
          compilerOptions: {
            jsx: ts.JsxEmit.ReactJSX,
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            isolatedModules: true,
          },
        });
        expect(parsed.syntaxDiagnostics.length > 0, `id=${id}`).toBe(
          (transpiled.diagnostics ?? []).length > 0,
        );
      },
    });
  });
});
