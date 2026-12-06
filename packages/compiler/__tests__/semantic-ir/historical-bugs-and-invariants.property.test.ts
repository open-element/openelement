/**
 * Phase 4 & Phase 5 — Compiler TSX / Semantic IR Property-Based & Differential Verification Suite
 *
 * Historical Bug Lineage (from git fix-mining):
 * - a52c10720  -> Root cause: nested `.map()` returned directly by mapper failed admission
 *              -> Invariant: direct nested `.map()` compiles cleanly across SSR, Mount & Claim [Regression + Property tested]
 * - b031c71d6  -> Root cause: `.map((item, idx) => ...)` compacted sparse array holes, shifting `idx`
 *              -> Invariant: sparse arrays (`[a, , b]`) skip holes and preserve real JS index in SSR, Mount & Claim [Property tested]
 * - 9d29adc8e / e1267b26e
 *              -> Root cause: list mapper locals broke JS lexical TDZ or evaluated before item binding on claim
 *              -> Invariant: straight-line TDZ refuses (`OEC9043`); barrier TDZ throws `ReferenceError` identically in SSR, Mount & Claim [Property tested]
 * - 04a2bf9eb / 8dc92efbe / ddb24ed47
 *              -> Root cause: defaulted/destructured props parameter dropped liveness or per-read getter semantics
 *              -> Invariant: `rewriteIdentifier` & props reads preserve exact lowering and source-map provenance [Property tested]
 * - 9caec4ae5 / 74ed59782
 *              -> Root cause: boolean/nullish conditional arms & hostile text literals (`*\/`, `<!--`, `-->`, `</script>`, `\u2028`, `\uFEFF`)
 *              -> Invariant: 3-way execution parity (SSR HTML === Fresh Mount === SSR->Claim + Reactive Update) with 0 claim writes & 0 leaked subscriptions [Property tested]
 * - Alpha19    -> `tryFastLowerExpressionText` fast-path & single-parse `typescriptParser.parseModule`
 *              -> Counterexamples found & fixed in `expression-lowering-markers.ts`:
 *                 (C1) horizontal `\f`/`\v`/`\u00a0` before trailing comment (`a.b\f` + block comment),
 *                 (C2) multi-line property access (`a\n.\nb`),
 *                 (C3) legacy octal / leading-zero numeric literals (`00`, `08`, `077`),
 *                 (C4) empty recovery identifier (`a.`, `a?.`, `a[]`). [Counterexample found -> Fixed + Property tested]
 */

import vm from 'node:vm';
import { eachMapping, originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import ts from 'typescript';
import { beforeEach, describe, expect, test } from 'vitest';
import { VOID_TAGS } from '@openelement/protocol/void-tags';
import * as leafRuntime from '../../../element/src/internal/compiled/leaf-runtime.ts';
import { LifetimeScope } from '../../../element/src/internal/compiled/lifetime-scope.ts';
import { runtimeProbe } from '../../../element/src/internal/compiled/runtime/observability.ts';
import {
  assertProperty,
  DEFAULT_PROPERTY_SEED,
  type Rng,
  shrinkString,
} from '../../../../tests/lib/property.ts';
import {
  anchorsToSegments,
  lowerExpressionText,
  type LowerExpressionTextOptions,
} from '../../src/internal/compiler/semantic-core/expression-lowering.ts';
import { tryFastLowerExpressionText } from '../../src/internal/compiler/semantic-core/expression-lowering-markers.ts';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import {
  parsesGeneratedModule,
  typescriptParser,
} from '../../src/internal/compiler/semantic-core/parse-module.ts';
import {
  GENERATED_LEAF_RUNTIME_SPECIFIER,
  generateLeafModule,
} from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { type ClaimNode, comment, element, text } from './testlib/claim-dom.ts';
import { ELEMENT_CLASSIFIER } from './testlib/element-classifier.ts';

beforeEach(() => {
  runtimeProbe.reset();
});

// ─── Instrumented Counting Wrapper Around Shared `testlib/claim-dom.ts` ────

interface DomWriteStats {
  creations: number;
  treeMutations: number;
  attrWrites: number;
  textWrites: number;
}

function createTrackedClaimDom() {
  const stats: DomWriteStats = { creations: 0, treeMutations: 0, attrWrites: 0, textWrites: 0 };
  const resetStats = (): void => {
    stats.creations = 0;
    stats.treeMutations = 0;
    stats.attrWrites = 0;
    stats.textWrites = 0;
  };
  const instrumentNode = (node: ClaimNode): ClaimNode => {
    let val = node.nodeValue;
    Object.defineProperty(node, 'nodeValue', {
      get: () => val,
      set: (next: string) => {
        val = next;
        stats.textWrites += 1;
      },
      configurable: true,
    });
    if (node.nodeType === 1) {
      const origAppend = node.appendChild!;
      const origInsert = node.insertBefore!;
      const origRemove = node.removeChild!;
      const origSetAttr = node.setAttribute!;
      const origRemAttr = node.removeAttribute!;
      node.appendChild = (c) => {
        stats.treeMutations += 1;
        return origAppend(c);
      };
      node.insertBefore = (c, ref) => {
        if (c === ref) return c;
        stats.treeMutations += 1;
        return origInsert(c, ref);
      };
      node.removeChild = (c) => {
        stats.treeMutations += 1;
        return origRemove(c);
      };
      node.setAttribute = (k, v) => {
        stats.attrWrites += 1;
        origSetAttr(k, v);
      };
      node.removeAttribute = (k) => {
        stats.attrWrites += 1;
        origRemAttr(k);
      };
    }
    return node;
  };
  const makeElement = (tag: string): ClaimNode => instrumentNode(element(tag));
  const documentShim = {
    createElement: (tag: string) => {
      stats.creations += 1;
      return makeElement(tag);
    },
    createTextNode: (data: string) => {
      stats.creations += 1;
      return instrumentNode(text(data));
    },
    createComment: (data: string) => {
      stats.creations += 1;
      return instrumentNode(comment(data));
    },
  };
  return { documentShim, makeElement, stats, resetStats };
}

const ENTITY_TABLE: Readonly<Record<string, string>> = {
  '&#39;': "'",
  '&quot;': '"',
  '&gt;': '>',
  '&lt;': '<',
  '&amp;': '&',
};

function unescapeEntities(raw: string): string {
  return raw.replace(/&(?:#39|quot|gt|lt|amp);/g, (entity) => ENTITY_TABLE[entity] ?? entity);
}

function serializeClaimNode(node: ClaimNode): string {
  if (node.nodeType === 3) return leafRuntime.escapeText(node.nodeValue ?? '');
  if (node.nodeType === 8) return `<!--${node.nodeValue ?? ''}-->`;
  const tag = node.localName ?? '';
  const attrList = node.attributes!;
  let attrs = '';
  for (let i = 0; i < attrList.length; i += 1) {
    const a = attrList.item(i)!;
    attrs += ` ${a.name}="${leafRuntime.escapeAttrValue(a.value)}"`;
  }
  if (VOID_TAGS.has(tag)) return `<${tag}${attrs}>`;
  return `<${tag}${attrs}>${(node.childNodes ?? []).map(serializeClaimNode).join('')}</${tag}>`;
}

function visibleStructure(parent: ClaimNode): unknown {
  const project = (nodes: readonly ClaimNode[]): unknown[] => {
    const out: unknown[] = [];
    let textAcc = '';
    const flush = (): void => {
      if (textAcc !== '') {
        out.push({ text: textAcc });
        textAcc = '';
      }
    };
    for (const child of nodes) {
      if (child.nodeType === 8) continue;
      if (child.nodeType === 3) {
        textAcc += child.nodeValue ?? '';
        continue;
      }
      flush();
      const attrs: Array<[string, string]> = [];
      for (let i = 0; i < child.attributes!.length; i += 1) {
        const a = child.attributes!.item(i)!;
        attrs.push([a.name, a.value]);
      }
      attrs.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      out.push({ tag: child.localName, attrs, children: project(child.childNodes ?? []) });
    }
    flush();
    return out;
  };
  return project(parent.childNodes ?? []);
}

function parseAttributesInto(el: ClaimNode, rawAttrs: string): void {
  let cursor = 0;
  const len = rawAttrs.length;
  while (cursor < len) {
    while (cursor < len && rawAttrs.charCodeAt(cursor) <= 32) cursor += 1;
    if (cursor >= len || rawAttrs[cursor] === '/') break;
    const nameStart = cursor;
    while (
      cursor < len &&
      rawAttrs.charCodeAt(cursor) > 32 &&
      rawAttrs[cursor] !== '=' &&
      rawAttrs[cursor] !== '/'
    ) {
      cursor += 1;
    }
    const name = rawAttrs.slice(nameStart, cursor);
    if (!name) break;
    let value = '';
    if (rawAttrs[cursor] === '=') {
      cursor += 1;
      if (rawAttrs[cursor] === '"') {
        cursor += 1;
        const valEnd = rawAttrs.indexOf('"', cursor);
        value = valEnd >= 0 ? rawAttrs.slice(cursor, valEnd) : rawAttrs.slice(cursor);
        cursor = valEnd >= 0 ? valEnd + 1 : len;
      }
    }
    el.setAttribute!(name, unescapeEntities(value));
  }
}

function parseSsrHtmlInto(
  dom: ReturnType<typeof createTrackedClaimDom>,
  html: string,
): { readonly container: ClaimNode; readonly allNodes: ClaimNode[] } {
  const container = dom.makeElement('div');
  const allNodes: ClaimNode[] = [];
  const stack: ClaimNode[] = [container];
  let index = 0;
  while (index < html.length) {
    const top = stack[stack.length - 1]!;
    if (html.startsWith('<!--', index)) {
      const end = html.indexOf('-->', index + 4);
      const body = end >= 0 ? html.slice(index + 4, end) : html.slice(index + 4);
      const c = dom.documentShim.createComment(body);
      allNodes.push(c);
      top.appendChild!(c);
      index = end >= 0 ? end + 3 : html.length;
      continue;
    }
    if (html[index] === '<') {
      const closeBracket = html.indexOf('>', index + 1);
      const rawTag =
        closeBracket >= 0 ? html.slice(index + 1, closeBracket) : html.slice(index + 1);
      index = closeBracket >= 0 ? closeBracket + 1 : html.length;
      if (rawTag.startsWith('/')) {
        stack.pop();
        continue;
      }
      const trimmed = rawTag.endsWith('/') ? rawTag.slice(0, -1) : rawTag;
      let splitAt = 0;
      while (splitAt < trimmed.length && trimmed.charCodeAt(splitAt) > 32) splitAt += 1;
      const tag = trimmed.slice(0, splitAt).toLowerCase();
      const el = dom.documentShim.createElement(tag);
      parseAttributesInto(el, trimmed.slice(splitAt));
      allNodes.push(el);
      top.appendChild!(el);
      if (!VOID_TAGS.has(tag) && !rawTag.endsWith('/')) stack.push(el);
      continue;
    }
    const nextAngle = html.indexOf('<', index);
    const textChunk = nextAngle >= 0 ? html.slice(index, nextAngle) : html.slice(index);
    const t = dom.documentShim.createTextNode(unescapeEntities(textChunk));
    allNodes.push(t);
    top.appendChild!(t);
    index = nextAngle >= 0 ? nextAngle : html.length;
  }
  return { container, allNodes };
}

interface EvaluatedLeaf {
  createCompRecipe: (
    owner: LifetimeScope,
    host: {
      readonly bindings: Record<string, unknown>;
      readonly props: Record<string, unknown>;
      readonly propsChanged: { value: number };
    },
  ) => leafRuntime.Recipe<Record<string, unknown>>;
  Comp__ssr?: (
    props?: Record<string, unknown>,
    host?: { readonly bindings: Record<string, unknown> },
  ) => string;
}

const RUNTIME_IMPORT_RE = new RegExp(
  `^import\\s*\\{([^}]+)\\}\\s*from\\s*['"]${GENERATED_LEAF_RUNTIME_SPECIFIER}['"];?`,
  'm',
);

function evaluateLeafCode(moduleCode: string): EvaluatedLeaf {
  const transformed =
    moduleCode
      .replace(RUNTIME_IMPORT_RE, 'const {$1} = __rt;')
      .replace(/^export function /gm, 'function ') +
    "\nreturn { createCompRecipe, Comp__ssr: typeof Comp__ssr === 'function' ? Comp__ssr : undefined };";
  const factory = vm.runInThisContext(`(function(__rt) {\n${transformed}\n})`) as (
    rt: typeof leafRuntime,
  ) => EvaluatedLeaf;
  return factory(leafRuntime);
}

// ─── 1. tryFastLowerExpressionText Differential Oracle ─────────────────────

describe('1. Differential Property Test — tryFastLowerExpressionText vs Full ts.transform + ts.Printer Oracle', () => {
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

// ─── 2. Single-Parse typescriptParser.parseModule Differential Oracle ──────

describe('2. Differential Property Test — typescriptParser.parseModule vs ts.transpileModule Syntax Oracle', () => {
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

// ─── 3. 3-Way Execution Parity (SSR ↔ Fresh Mount ↔ SSR->Claim + Updates) ─

describe('3. 3-Way Execution Parity + Source-Map Round-Trip Property Suite (SSR ↔ Mount ↔ Claim)', () => {
  interface RowItem {
    readonly id: string | number;
    readonly label: string;
  }
  interface ComponentState {
    readonly textVal: string;
    readonly attrVal: string | null;
    readonly flagVal: boolean;
    readonly itemsVal: RowItem[];
    readonly propTitle: string;
  }

  const HOSTILE = [
    'plain-ok',
    '*/ closing-comment /*',
    '<!-- html-open',
    'html-close -->',
    '</script><script>1</script>',
    'a & b < c > "d" \'e\'',
    'line\u2028sep\u2029para',
    '\ufeffbom-prefix',
  ] as const;

  function makeState(rng: Rng): ComponentState {
    const dense = rng.array(
      (r, idx): RowItem => ({
        id: r.bool(0.2)
          ? 'dup-key'
          : r.bool(0.5)
            ? `k_${idx}_${r.int(0, 5)}`
            : idx * 10 + r.int(0, 3),
        label: r.pick([...HOSTILE, '', `item_${r.int(0, 99)}`]),
      }),
      0,
      5,
    );
    let itemsVal: RowItem[] = dense;
    if (dense.length >= 2 && rng.bool(0.3)) {
      const sparse: RowItem[] = [];
      let slot = 0;
      for (const item of dense) {
        if (rng.bool(0.4)) slot += 1;
        sparse[slot++] = item;
      }
      itemsVal = sparse;
    }
    return {
      textVal: rng.pick([...HOSTILE, '', 'alpha']),
      attrVal: rng.bool(0.2) ? null : rng.pick([...HOSTILE, '', 'v1']),
      flagVal: rng.bool(),
      itemsVal,
      propTitle: rng.pick(['p&1', '<title>', 'clean', '']),
    };
  }

  function generateComponentProgram(rng: Rng) {
    const staticAttrJsx = rng.pick(['"s-clean"', "'a&b\"c<d>'", '"*/<!--"', '"\ufeffstatic"']);
    const condForm = rng.pick(['ternary', 'logicalAnd', 'nullishArm'] as const);
    const listMode = rng.pick(['keyedProp', 'keyedIndex', 'unkeyed'] as const);
    const inlineTxt = rng.pick(['head', '*/ mid -->', '</script>', '\u2028sep']);
    const condJsx =
      condForm === 'ternary'
        ? '{flag.value ? <b data-branch="then">{txt.value}</b> : <i data-branch="else">{props.title}</i>}'
        : condForm === 'logicalAnd'
          ? '{flag.value && <span class="and-arm">{txt.value}</span>}'
          : '{flag.value ? <em>{props.title}</em> : null}';
    const listJsx =
      listMode === 'keyedProp'
        ? '{items.value.map((item, idx) => <li key={item.id} data-idx={idx}>{item.label}:{idx}</li>)}'
        : listMode === 'keyedIndex'
          ? '{items.value.map((item, idx) => <li key={idx}>{item.label}#{idx}</li>)}'
          : '{items.value.map((item, idx) => <li data-u={idx}>{item.label}</li>)}';

    const source =
      `${rng.bool(0.15) ? '\ufeff' : ''}import { signal } from '@openelement/element';\n` +
      `function Comp(props = { title: 'def' }) {\n` +
      `  const txt = signal('');\n  const attr = signal(null);\n` +
      `  const flag = signal(false);\n  const items = signal([]);\n` +
      `  return (\n` +
      `    <section data-static=${staticAttrJsx} data-dyn={attr.value} hidden={!flag.value}>\n` +
      `      <h4>{${JSON.stringify(inlineTxt)}} - {txt.value}</h4>\n` +
      `      <div class="cond">${condJsx}</div>\n` +
      `      <ul>${listJsx}</ul>\n` +
      `    </section>\n  );\n}\n`;
    return { source, initial: makeState(rng), updated: makeState(rng) };
  }

  test('Property (seed=0x0e19a1fa, 65 generated component programs): SSR === Fresh Mount === SSR->Claim (0 claim writes) + Reactive Update parity + 0 leaked subscriptions + TraceMap round-trip', () => {
    const FILE = '/proj/src/generated-prop.tsx';
    const dom = createTrackedClaimDom();
    const prevDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = dom.documentShim;

    let threeWayClaimCount = 0;
    try {
      assertProperty({
        name: '3-way SSR / Mount / Claim + Reactive Update + SourceMap parity',
        seed: DEFAULT_PROPERTY_SEED,
        runs: 65,
        generate: (rng) => generateComponentProgram(rng),
        check: ({ source, initial, updated }) => {
          const front = compileFunctionModule(source, FILE, {
            importClassifier: ELEMENT_CLASSIFIER,
          });
          expect(front.diagnostics).toEqual([]);
          const generated = generateLeafModule(front.module!, { authoredSource: source });
          expect(generated.diagnostics).toEqual([]);
          expect(parsesGeneratedModule(generated.module!, '/out.js')).toBe(true);

          const traceMap = new TraceMap(
            generated.sourceMap as unknown as ConstructorParameters<typeof TraceMap>[0],
          );
          const sf = ts.createSourceFile(
            FILE,
            source,
            ts.ScriptTarget.ES2022,
            true,
            ts.ScriptKind.TSX,
          );
          const lineStarts = sf.getLineStarts();
          expect(generated.placements.length).toBeGreaterThan(0);
          for (const p of generated.placements) {
            const dec = originalPositionFor(traceMap, {
              line: p.generatedLine,
              column: p.generatedColumn,
            });
            expect(dec).toMatchObject({
              source: FILE,
              line: p.authoredLine,
              column: p.authoredColumn,
            });
            expect(dec.line!).toBeGreaterThanOrEqual(1);
            expect(dec.line!).toBeLessThanOrEqual(lineStarts.length);
          }
          eachMapping(traceMap, (m) => {
            if (m.originalLine === null || m.originalColumn === null) return;
            expect(m.source).toBe(FILE);
            expect(m.originalLine).toBeGreaterThanOrEqual(1);
            expect(m.originalLine).toBeLessThanOrEqual(lineStarts.length);
            const lineLen =
              (lineStarts[m.originalLine] ?? source.length) - lineStarts[m.originalLine - 1]!;
            expect(m.originalColumn).toBeGreaterThanOrEqual(0);
            expect(m.originalColumn).toBeLessThanOrEqual(lineLen);
          });

          const loaded = evaluateLeafCode(generated.module!);
          const makeSignals = (st: ComponentState) => ({
            txt: leafRuntime.signal(st.textVal),
            attr: leafRuntime.signal(st.attrVal),
            flag: leafRuntime.signal(st.flagVal),
            items: leafRuntime.signal(st.itemsVal),
          });
          const probeBefore = runtimeProbe.snapshot();

          const ssrHtml = loaded.Comp__ssr!(
            { title: initial.propTitle },
            { bindings: makeSignals(initial) },
          );
          const parsedSsr = parseSsrHtmlInto(dom, ssrHtml);

          const mountSignals = makeSignals(initial);
          const mountProps = { title: initial.propTitle };
          const mountPropsChanged = leafRuntime.signal(0);
          const mountOwner = new LifetimeScope();
          const mountParent = dom.makeElement('div');
          const mountedProj = leafRuntime.insertRecipe(
            mountOwner,
            loaded.createCompRecipe(mountOwner, {
              bindings: mountSignals,
              props: mountProps,
              propsChanged: mountPropsChanged,
            }),
            mountParent as unknown as Node,
          );

          expect(ssrHtml).toBe((mountParent.childNodes ?? []).map(serializeClaimNode).join(''));
          expect(visibleStructure(parsedSsr.container)).toEqual(visibleStructure(mountParent));

          const claimSignals = makeSignals(initial);
          const claimProps = { title: initial.propTitle };
          const claimPropsChanged = leafRuntime.signal(0);
          const claimOwner = new LifetimeScope();
          threeWayClaimCount += 1;
          const preClaimNodeRefs = [...parsedSsr.allNodes];
          dom.resetStats();

          const claimedProj = leafRuntime.claimRecipe(
            claimOwner,
            loaded.createCompRecipe(claimOwner, {
              bindings: claimSignals,
              props: claimProps,
              propsChanged: claimPropsChanged,
            }),
            parsedSsr.container as unknown as Node,
          );
          expect(dom.stats).toEqual({
            creations: 0,
            treeMutations: 0,
            attrWrites: 0,
            textWrites: 0,
          });

          const walkAll = (root: ClaimNode): ClaimNode[] =>
            (root.childNodes ?? []).flatMap((c) => [c, ...walkAll(c)]);
          const postClaimNodes = walkAll(parsedSsr.container);
          expect(postClaimNodes.length).toBe(preClaimNodeRefs.length);
          for (let i = 0; i < preClaimNodeRefs.length; i += 1) {
            expect(postClaimNodes[i]).toBe(preClaimNodeRefs[i]);
          }

          for (const [sigs, pObj, pSig] of [
            [mountSignals, mountProps, mountPropsChanged],
            [claimSignals, claimProps, claimPropsChanged],
          ] as const) {
            sigs.txt.value = updated.textVal;
            sigs.attr.value = updated.attrVal;
            sigs.flag.value = updated.flagVal;
            sigs.items.value = updated.itemsVal;
            pObj.title = updated.propTitle;
            pSig.value += 1;
          }

          expect((parsedSsr.container.childNodes ?? []).map(serializeClaimNode).join('')).toBe(
            (mountParent.childNodes ?? []).map(serializeClaimNode).join(''),
          );
          expect(visibleStructure(parsedSsr.container)).toEqual(visibleStructure(mountParent));

          claimedProj.dispose(true);
          mountedProj.dispose(true);
          claimOwner.dispose(true);
          mountOwner.dispose(true);
          expect(parsedSsr.container.childNodes).toEqual([]);
          expect(mountParent.childNodes).toEqual([]);

          const probeAfter = runtimeProbe.snapshot();
          expect(probeAfter.subscriptions - probeBefore.subscriptions).toBe(
            probeAfter.unsubscribed - probeBefore.unsubscribed,
          );
        },
      });
      expect(threeWayClaimCount).toBe(65);
    } finally {
      (globalThis as { document?: unknown }).document = prevDoc;
    }
  });
});

// ─── 4. Mapper Lexical TDZ Parity & Direct Nested .map() Regression ───────

describe('4. Mapper Lexical TDZ Parity (SSR / Mount / Claim) & Direct Nested .map() Admission', () => {
  test('Property (seed=0x9d29adc8, 40 runs): mapper local TDZ throws ReferenceError identically in SSR, Mount, and Claim when flag === true and succeeds identically when flag === false', () => {
    const source = `import { signal } from '@openelement/element';
function Comp(props) {
  const items = signal([]);
  return <ul>{items.value.map((item) => {
    const x = item.flag ? later : item.fallback;
    const later = 1;
    return <li key={item.id}>{x}</li>;
  })}</ul>;
}
`;
    const straightLine = compileFunctionModule(
      source.replace('item.flag ? later : item.fallback', 'later'),
      '/tdz-static.tsx',
      { importClassifier: ELEMENT_CLASSIFIER },
    );
    expect(straightLine.module).toBeNull();
    expect(straightLine.diagnostics.some((d) => d.code === 'OEC9043')).toBe(true);

    const front = compileFunctionModule(source, '/tdz-barrier.tsx', {
      importClassifier: ELEMENT_CLASSIFIER,
    });
    expect(front.diagnostics).toEqual([]);
    const generated = generateLeafModule(front.module!, { authoredSource: source });
    expect(generated.diagnostics).toEqual([]);
    const loaded = evaluateLeafCode(generated.module!);

    const dom = createTrackedClaimDom();
    const prevDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = dom.documentShim;

    try {
      assertProperty({
        name: 'mapper local TDZ 3-way parity (SSR / Mount / Claim)',
        seed: 0x9d29_adc8,
        runs: 40,
        generate: (rng) =>
          rng.array(
            (r, idx) => ({ id: `row_${idx}`, flag: r.bool(0.45), fallback: r.int(10, 99) }),
            1,
            4,
          ),
        check: (rows) => {
          const probeBefore = runtimeProbe.snapshot();
          const makeHost = (data: typeof rows) => ({
            bindings: { items: leafRuntime.signal(data) },
            props: {},
            propsChanged: leafRuntime.signal(0),
          });

          if (rows.some((r) => r.flag)) {
            expect(() => loaded.Comp__ssr!({}, makeHost(rows))).toThrow(ReferenceError);
            const mountOwner = new LifetimeScope();
            const mountParent = dom.makeElement('div');
            expect(() =>
              leafRuntime.insertRecipe(
                mountOwner,
                loaded.createCompRecipe(mountOwner, makeHost(rows)),
                mountParent as unknown as Node,
              ),
            ).toThrow(ReferenceError);
            expect(mountParent.childNodes).toEqual([]);
            mountOwner.dispose(true);

            const safeHtml = loaded.Comp__ssr!(
              {},
              makeHost(rows.map((r) => ({ ...r, flag: false }))),
            );
            const parsed = parseSsrHtmlInto(dom, safeHtml);
            const claimOwner = new LifetimeScope();
            expect(() =>
              leafRuntime.claimRecipe(
                claimOwner,
                loaded.createCompRecipe(claimOwner, makeHost(rows)),
                parsed.container as unknown as Node,
              ),
            ).toThrow(ReferenceError);
            claimOwner.dispose(true);
          } else {
            const html = loaded.Comp__ssr!({}, makeHost(rows));
            const parsed = parseSsrHtmlInto(dom, html);
            const mountOwner = new LifetimeScope();
            const mountParent = dom.makeElement('div');
            const mountProj = leafRuntime.insertRecipe(
              mountOwner,
              loaded.createCompRecipe(mountOwner, makeHost(rows)),
              mountParent as unknown as Node,
            );
            expect((mountParent.childNodes ?? []).map(serializeClaimNode).join('')).toBe(html);

            dom.resetStats();
            const claimOwner = new LifetimeScope();
            const claimProj = leafRuntime.claimRecipe(
              claimOwner,
              loaded.createCompRecipe(claimOwner, makeHost(rows)),
              parsed.container as unknown as Node,
            );
            expect(dom.stats.creations + dom.stats.treeMutations).toBe(0);
            claimProj.dispose(true);
            mountProj.dispose(true);
            claimOwner.dispose(true);
            mountOwner.dispose(true);
          }
          const probeAfter = runtimeProbe.snapshot();
          expect(probeAfter.subscriptions - probeBefore.subscriptions).toBe(
            probeAfter.unsubscribed - probeBefore.unsubscribed,
          );
        },
      });
    } finally {
      (globalThis as { document?: unknown }).document = prevDoc;
    }
  });

  test('Regression (a52c10720): nested .map() returned directly by outer mapper executes identically in SSR, Mount & Claim', () => {
    const source = `import { signal } from '@openelement/element';
function Comp(props) {
  const groups = signal([]);
  return <div>{groups.value.map((g) => g.rows.map((r) => <span key={r.id}>{g.prefix}:{r.v}</span>))}</div>;
}
`;
    const front = compileFunctionModule(source, '/nested-map.tsx', {
      importClassifier: ELEMENT_CLASSIFIER,
    });
    expect(front.diagnostics).toEqual([]);
    const generated = generateLeafModule(front.module!, { authoredSource: source });
    expect(generated.diagnostics).toEqual([]);
    const loaded = evaluateLeafCode(generated.module!);

    const dom = createTrackedClaimDom();
    const prevDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = dom.documentShim;
    try {
      const data = [
        {
          prefix: 'A',
          rows: [
            { id: '1', v: 'x' },
            { id: '2', v: 'y' },
          ],
        },
        { prefix: 'B', rows: [{ id: '3', v: 'z' }] },
      ];
      const makeHost = () => ({
        bindings: { groups: leafRuntime.signal(data) },
        props: {},
        propsChanged: leafRuntime.signal(0),
      });
      const parsed = parseSsrHtmlInto(dom, loaded.Comp__ssr!({}, makeHost()));
      const mountOwner = new LifetimeScope();
      const mountParent = dom.makeElement('div');
      const mountProj = leafRuntime.insertRecipe(
        mountOwner,
        loaded.createCompRecipe(mountOwner, makeHost()),
        mountParent as unknown as Node,
      );
      expect(visibleStructure(parsed.container)).toEqual(visibleStructure(mountParent));

      const claimOwner = new LifetimeScope();
      const claimProj = leafRuntime.claimRecipe(
        claimOwner,
        loaded.createCompRecipe(claimOwner, makeHost()),
        parsed.container as unknown as Node,
      );
      expect(visibleStructure(parsed.container)).toEqual(visibleStructure(mountParent));
      claimProj.dispose(true);
      mountProj.dispose(true);
      claimOwner.dispose(true);
      mountOwner.dispose(true);
    } finally {
      (globalThis as { document?: unknown }).document = prevDoc;
    }
  });
});
