/**
 * Check that compiler entry points import their shared semantic facts from the
 * owner modules and do not introduce duplicate declarations.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import ts from 'typescript';
import { compileServerComponentModule } from '../../src/internal/compiler/semantic-core/server-component.ts';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { FunctionFrontendBuilder } from '../../src/internal/compiler/semantic-core/function-frontend-builder.ts';
import { Lowering } from '../../src/internal/compiler/semantic-core/lower-program-core.ts';
import { ScopeResolver } from '../../src/internal/compiler/semantic-core/scope-resolution-core.ts';
import { deferMethodTables } from '../../src/internal/compiler/semantic-core/method-tables.ts';
import {
  isCustomElementTag,
  isIntrinsicElementTag,
} from '../../src/internal/compiler/semantic-core/module-analysis.ts';
import { isComponentTag } from '../../src/internal/compiler/semantic-core/attribute-classification.ts';
import {
  GUARDED_LOCAL_NOT_PLAIN_REFUSAL,
  isPlainGuardedLocal,
  lifecycleIntrinsicImport,
} from '../../src/internal/compiler/semantic-core/function-frontend-support.ts';
import { serverEventHandlerRefusal } from '../../src/internal/compiler/semantic-core/lower-program-support.ts';
import { unsafeAttributeNameRefusal } from '../../src/internal/compiler/semantic-core/analyze-module.ts';
import {
  collectContextRefusals,
  isValueIdentifier,
  sourceSpan,
} from '../../src/internal/compiler/semantic-core/expression-refusals.ts';
import { parseTsxSourceFile } from '../../src/internal/compiler/semantic-core/parse-module.ts';
import { resolveModule } from '../../src/internal/compiler/semantic-core/scope-resolution.ts';
import { createExpressionRegistry } from '../../src/internal/compiler/semantic-core/expression-registry.ts';
import {
  CONTEXT_REFUSAL_FACTS,
  emptySpan,
} from '../../src/internal/compiler/semantic-core/scope-resolution-contract.ts';
import { canonicalPath } from '../../src/internal/compiler/project-module-cache.ts';
import type { FunctionModelResource } from '../../src/internal/compiler/semantic-core/function-model.ts';

const COMPILER_SRC = new URL('../../src/', import.meta.url);

interface CompilerSource {
  readonly file: string;
  readonly text: string;
}

function allCompilerSources(): CompilerSource[] {
  const files: CompilerSource[] = [];
  const walk = (url: URL, prefix: string): void => {
    for (const entry of readdirSync(url, { withFileTypes: true })) {
      const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(new URL(`${entry.name}/`, url), relative);
      else if (entry.name.endsWith('.ts')) {
        files.push({ file: relative, text: readFileSync(new URL(entry.name, url), 'utf8') });
      }
    }
  };
  walk(COMPILER_SRC, '');
  return files;
}

const SOURCES = allCompilerSources();

function declaringFiles(needle: string): string[] {
  return SOURCES.filter(({ text }) => text.includes(needle))
    .map(({ file }) => file)
    .sort();
}

function readCompilerSource(relative: string): string {
  return readFileSync(new URL(`internal/compiler/${relative}`, COMPILER_SRC), 'utf8');
}

function serverDiagnostics(
  source: string,
  options?: Parameters<typeof compileServerComponentModule>[2],
) {
  try {
    compileServerComponentModule(source, 'app/audit-03.tsx', options ?? {});
  } catch (error) {
    const diagnostics = (error as { diagnostics?: Array<{ code: string; message: string }> })
      .diagnostics;
    expect(diagnostics).toBeDefined();
    return diagnostics!;
  }
  throw new Error('unreachable: the compile was expected to throw');
}

function functionDiagnostics(source: string) {
  const result = compileFunctionModule(source, 'app/audit-03.tsx');
  return result.diagnostics;
}

describe('AUDIT-03: prototype method-table installer has ONE owner', () => {
  test('the rule is declared once and every state machine installs through it', () => {
    expect(declaringFiles('function deferMethodTables')).toEqual([
      'internal/compiler/semantic-core/method-tables.ts',
    ]);

    // The prototype tables are installed at first construction (deferred for
    // the side-effect-free module contract); trigger it before inspecting.
    const source =
      'export default function C(props: { label: string }) { return <p>{props.label}</p>; }';
    compileServerComponentModule(source, 'app/audit-03.tsx');
    expect(functionDiagnostics(source)).toEqual([]);
    // Each of the three state machines still owns its complete merged table.
    const ownMethod = (prototype: object, name: string): void => {
      const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
      expect(descriptor, name).toBeDefined();
      expect(descriptor!.enumerable, name).toBe(false);
      expect(descriptor!.writable, name).toBe(true);
      expect(descriptor!.configurable, name).toBe(true);
    };
    for (const name of ['expression', 'buildDeclaration', 'buildLifecycleHook', 'buildSlot']) {
      ownMethod(FunctionFrontendBuilder.prototype, name);
    }
    for (const name of ['lowerElement', 'lowerEach', 'serverAwaitExpression']) {
      ownMethod(Lowering.prototype, name);
    }
    for (const name of ['walkStatement', 'scanComponent', 'declareImports']) {
      ownMethod(ScopeResolver.prototype, name);
    }
  });

  test('a collision still fails loudly, with the caller label', () => {
    const target = { taken: () => 1 };
    const collision = deferMethodTables(
      target,
      'probe: duplicate method',
      { first: () => 1 },
      { taken: () => 2 },
    );
    expect(collision).toThrow("probe: duplicate method 'taken' (two passes define it)");
    expect(target).not.toHaveProperty('first');
    expect(collision).toThrow('duplicate method');
    const fresh = {};
    const initialize = deferMethodTables(fresh, 'probe: duplicate method', { added: () => 3 });
    expect(fresh).not.toHaveProperty('added');
    initialize();
    initialize();
    expect(Object.getOwnPropertyDescriptor(fresh, 'added')?.enumerable).toBe(false);
  });
});

describe('AUDIT-03: tag grammar has ONE owner', () => {
  test('the hyphenated/intrinsic tag predicates are declared once', () => {
    // The custom-element name grammar lives in the protocol's canonical
    // `isValidTagName` (shared with Router's sidecar reader and the runtime
    // authoring face); no compiler module may re-spell it.
    expect(declaringFiles('[a-z0-9]*(-[a-z0-9]+)+')).toEqual([]);
    const moduleAnalysis = readCompilerSource('semantic-core/module-analysis.ts');
    expect(moduleAnalysis).toContain(
      "import { isValidTagName } from '@openelement/protocol/island'",
    );
    expect(moduleAnalysis).toContain('return isValidTagName(value);');
    expect(declaringFiles('^[a-z][a-z0-9]*$')).toEqual([
      'internal/compiler/semantic-core/module-analysis.ts',
    ]);
    expect(declaringFiles('function isComponentTag')).toEqual([
      'internal/compiler/semantic-core/attribute-classification.ts',
    ]);
  });

  test('the consumers import the shared predicates instead of re-spelling them', () => {
    const element = readCompilerSource('semantic-core/lower-program-element.ts');
    const list = readCompilerSource('semantic-core/lower-program-list.ts');
    expect(element).toContain("from './module-analysis.ts'");
    expect(element).toContain('isCustomElementTag(tag)');
    expect(element).toContain('isIntrinsicElementTag(tag)');
    expect(element).toContain('this.admitElement(');
    expect(list).toContain('this.admitElement(');
    expect(list).not.toMatch(/isCustomElementTag|isIntrinsicElementTag/);
    expect(element).toContain('isComponentTag');
    expect(element).toContain("from './attribute-classification.ts'");
    const frontend = readCompilerSource('semantic-core/function-frontend-node-tree.ts');
    expect(frontend).toContain('isComponentTag');
    expect(frontend).toContain("from './attribute-classification.ts'");
    const lowering = readCompilerSource('semantic-core/expression-refusals.ts');
    expect(lowering).toContain("from './attribute-classification.ts'");
    expect(lowering).toContain('isComponentTag(node.text)');
    const scope = readCompilerSource('semantic-core/scope-resolution-analysis.ts');
    expect(scope).toContain("from './expression-refusals.ts'");
    expect(scope).toContain('isValueIdentifier(identifier)');
  });

  test('no module re-spells the tag case rule outside its owner and the declaration-name allowlist', () => {
    // `component-choice`/`component-registry` judge DECLARATION names (a
    // declared component's name), not JSX tag positions; those stay in the
    // modules that own the declaration walk. Every other spelling is a copy
    // that must have been an import.
    const inlineCaseRules = SOURCES.filter(({ text }) => /\/\^\[A-Z\]\/u?\.test\(/.test(text))
      .map(({ file }) => file)
      .sort();
    expect(inlineCaseRules).toEqual([
      'internal/compiler/semantic-core/attribute-classification.ts',
      'internal/compiler/semantic-core/component-choice.ts',
      'internal/compiler/semantic-core/component-registry.ts',
    ]);
  });

  test('the predicate matrix the admission layers depend on is unchanged', () => {
    expect(isCustomElementTag('x-card')).toBe(true);
    expect(isCustomElementTag('x-1')).toBe(true);
    expect(isCustomElementTag('x')).toBe(false);
    expect(isCustomElementTag('x-')).toBe(false);
    expect(isCustomElementTag('X-card')).toBe(false);
    // Canonical platform rules: `.`/`_` are valid name characters; reserved and
    // xml-prefixed names are not custom-element names.
    expect(isCustomElementTag('my-panel.v2')).toBe(true);
    expect(isCustomElementTag('my_panel-x')).toBe(true);
    expect(isCustomElementTag('font-face')).toBe(false);
    expect(isCustomElementTag('annotation-xml')).toBe(false);
    expect(isCustomElementTag('xml-card')).toBe(false);
    expect(isIntrinsicElementTag('div')).toBe(true);
    expect(isIntrinsicElementTag('h1')).toBe(true);
    expect(isIntrinsicElementTag('x-card')).toBe(false);
    expect(isIntrinsicElementTag('Div')).toBe(false);
    expect(isComponentTag('Row')).toBe(true);
    expect(isComponentTag('div')).toBe(false);
    expect(isComponentTag('x-card')).toBe(false);
  });

  test('the server lowering admits a custom host and refuses an invalid tag', () => {
    expect(() =>
      compileServerComponentModule(
        'export default function C(props: { label: string }) { return <x-card title={props.label}></x-card>; }',
        'app/audit-03.tsx',
      ),
    ).not.toThrow();
    const invalid = serverDiagnostics(
      'export default function C(props: { label: string }) { return <x-></x->; }',
    );
    expect(invalid.map(({ code }) => code)).toContain('OEC9010');
    const component = serverDiagnostics(
      'export default function C(props: { label: string }) { return <Row label={props.label}></Row>; }',
    );
    expect(component.map(({ code }) => code)).toContain('OEC9032');
    expect(component.find(({ code }) => code === 'OEC9032')?.message).toContain(
      'not a server function component',
    );
  });
});

describe('AUDIT-03: server-lane refusal sentences have ONE owner', () => {
  test('the client-only event-handler sentence is spelled once in the server lane', () => {
    expect(declaringFiles('event handlers are a client-only construct')).toEqual([
      'internal/compiler/semantic-core/lower-program-support.ts',
    ]);
    // The unsafe-name sentence is shared by BOTH lanes: the server lowering
    // and the function frontend's attribute screens refuse an unsafe authored
    // name with the same sentence, whose ONE owner sits next to the canonical
    // `isSafeAttributeName` predicate. Scope the row to the whole compiler
    // source so a lane-local copy cannot hide.
    expect(declaringFiles('names must be valid HTML attribute names')).toEqual([
      'internal/compiler/semantic-core/analyze-module.ts',
    ]);
    for (const pass of [
      'attribute-screening.ts',
      'lower-program-element.ts',
      'lower-program-list.ts',
    ]) {
      expect(readCompilerSource(`semantic-core/${pass}`), pass).toContain(
        'unsafeAttributeNameRefusal',
      );
    }
  });

  test('the function lane reports the one shared unsafe-name sentence', () => {
    const diagnostics = functionDiagnostics(
      'function C(props: { f: string }) { return <div srcdoc="x">y</div>; }',
    );
    const diagnostic = diagnostics.find(({ code }) => code === 'OEC9011');
    expect(diagnostic?.message).toBe(unsafeAttributeNameRefusal('srcdoc'));
  });

  test('every position reports the identical event-handler refusal', () => {
    const intrinsic = serverDiagnostics(
      'export default function C(props: { f: string }) { return <button onClick={props.f}>x</button>; }',
    );
    const component = serverDiagnostics(
      "import Child from './child';\nexport default function C(props: { f: string }) { return <Child onClick={props.f} />; }",
      {
        resolveModule: (specifier) =>
          specifier === './child'
            ? 'export default function Child(props: { f: string }) { return <b>{props.f}</b>; }'
            : undefined,
      },
    );
    const listItem = serverDiagnostics(
      'export default function C(props: { f: string, items: Array<{ id: string }> }) { return <ul>{props.items.map((item) => <li key={item.id} onClick={props.f}>{item.id}</li>)}</ul>; }',
    );
    const expected = serverEventHandlerRefusal('onClick');
    for (const diagnostics of [intrinsic, component, listItem]) {
      const diagnostic = diagnostics.find(({ code }) => code === 'OEC9031');
      expect(diagnostic?.message).toBe(expected);
    }
  });

  test('the unsafe-name refusal reports the one shared sentence', () => {
    const diagnostics = serverDiagnostics(
      'export default function C(props: { f: string }) { return <div srcdoc="x">y</div>; }',
    );
    const diagnostic = diagnostics.find(({ code }) => code === 'OEC9011');
    expect(diagnostic?.message).toBe(unsafeAttributeNameRefusal('srcdoc'));
  });
});

describe('AUDIT-03: TypeScript wrapper policy is pinned per lane', () => {
  test('the two wrapper policies are separately named and separately declared', () => {
    expect(declaringFiles('export function unwrapServerExpression')).toEqual([
      'internal/compiler/semantic-core/analyze-module.ts',
    ]);
    expect(declaringFiles('export function unwrapExpression')).toEqual([
      'internal/compiler/semantic-core/scope-resolution-contract.ts',
    ]);
    // No server-lane module imports the canonical frontend unwrapper by the
    // old ambiguous name: the lane's narrower policy is its own symbol.
    for (const { file, text } of SOURCES) {
      expect(text, file).not.toMatch(/unwrapExpression[\s\S]{0,200}from '\.\/analyze-module\.ts'/);
    }
    for (const pass of [
      'lower-program-component.ts',
      'lower-program-element.ts',
      'lower-program-expression.ts',
      'lower-program-await.ts',
      'lower-program-core.ts',
      'lower-program-list.ts',
      'lower-program-support.ts',
      'server-component.ts',
      'analyze-module.ts',
    ]) {
      expect(readCompilerSource(`semantic-core/${pass}`), pass).toContain('unwrapServerExpression');
    }
  });

  test('the server lane admits `as` and refuses `!` / `satisfies`', () => {
    expect(() =>
      compileServerComponentModule(
        'export default function C(props: { f: string }) { return <div>{props.f as string}</div>; }',
        'app/audit-03.tsx',
      ),
    ).not.toThrow();
    for (const expression of ['props.f!', 'props.f satisfies string']) {
      const diagnostics = serverDiagnostics(
        `export default function C(props: { f: string }) { return <div>{${expression}}</div>; }`,
      );
      expect(
        diagnostics.map(({ code }) => code),
        expression,
      ).toContain('OEC9013');
    }
  });

  test('the function frontend strips all three runtime-identity wrappers', () => {
    for (const expression of ['props.f!', 'props.f satisfies string', 'props.f as string']) {
      const result = compileFunctionModule(
        `function C(props: { f: string }) { return <div>{${expression}}</div>; }`,
        'app/audit-03.tsx',
      );
      expect(result.diagnostics, expression).toEqual([]);
      expect(result.module, expression).not.toBeNull();
    }
  });
});

describe('AUDIT-03: project-path canonical form has ONE owner', () => {
  test('the canonicalizer is declared once and folds the documented forms', () => {
    expect(declaringFiles('function canonicalPath')).toEqual([
      'internal/compiler/project-module-cache.ts',
    ]);
    expect(canonicalPath('/a/b.ts')).toBe('/a/b.ts');
    const win32 = 'C:\\A\\B.TS';
    expect(canonicalPath(win32)).toBe(ts.sys.useCaseSensitiveFileNames ? 'C:/A/B.TS' : 'c:/a/b.ts');
  });
});

describe('AUDIT-03: registry foreign-diagnostic span reuses the canonical empty span', () => {
  test('the foreign diagnostic SPANS through the owner, it does not re-inline the literal', () => {
    const registry = readCompilerSource('semantic-core/expression-registry.ts');
    expect(registry).toContain('span: emptySpan(sourceFile.fileName)');
    expect(registry).not.toMatch(/span:\s*\{\s*file:/);
    expect(declaringFiles('export function emptySpan')).toEqual([
      'internal/compiler/semantic-core/scope-resolution-contract.ts',
    ]);
    // Inside `semantic-core` the zero span is the owner's literal only; a
    // re-inlined `{file, start: 0, end: 0, line: 1, column: 1}` would be a
    // second spelling even when its value happens to be equal.
    const inlineEmptySpans = SOURCES.filter(
      ({ file, text }) => file.includes('semantic-core/') && /start: 0,\s*end: 0/.test(text),
    ).map(({ file }) => file);
    expect(inlineEmptySpans).toEqual([
      'internal/compiler/semantic-core/scope-resolution-contract.ts',
    ]);
  });

  test('a foreign expression is reported at the canonical empty span', () => {
    const sourceFile = parseTsxSourceFile('export default 1;\n', '/app/audit-03.tsx');
    const module = resolveModule(sourceFile);
    const registry = createExpressionRegistry({
      module,
      recipeReference: () => undefined,
    });
    const result = registry.lower(ts.factory.createIdentifier('foreign'), 'setup');
    expect(result.record).toBeNull();
    const foreign = result.diagnostics.find(({ code }) => code === 'OEIR_EXPRESSION_FOREIGN');
    expect(foreign?.span).toEqual(emptySpan('/app/audit-03.tsx'));
    expect(sourceSpan(sourceFile, sourceFile)).not.toEqual(foreign?.span);
  });
});

describe('AUDIT-03: guarded-local refusal has ONE spelling', () => {
  test('the sentence and predicate are declared once and consumed by both passes', () => {
    expect(declaringFiles(GUARDED_LOCAL_NOT_PLAIN_REFUSAL)).toEqual([
      'internal/compiler/semantic-core/function-frontend-support.ts',
    ]);
    for (const pass of ['function-frontend-builder.ts', 'mutable-guard-local.ts']) {
      expect(readCompilerSource(`semantic-core/${pass}`), pass).toContain('isPlainGuardedLocal');
    }
  });

  test('the predicate keeps the plain-value boundary', () => {
    const plain = { kind: 'local', recipeId: null } as unknown as FunctionModelResource;
    const signal = { kind: 'signal', recipeId: null } as unknown as FunctionModelResource;
    const recipe = { kind: 'local', recipeId: '#recipe0' } as unknown as FunctionModelResource;
    expect(isPlainGuardedLocal(plain)).toBe(true);
    expect(isPlainGuardedLocal(signal)).toBe(false);
    expect(isPlainGuardedLocal(recipe)).toBe(false);
  });
});

describe('AUDIT-03: intrinsic class one-value rule has ONE implementation', () => {
  test('the messages are declared once', () => {
    expect(
      declaringFiles('literal class and a spread-carried class are mutually exclusive'),
    ).toEqual(['internal/compiler/semantic-core/jsx-attributes.ts']);
    expect(declaringFiles('literal class and a dynamic class are mutually exclusive')).toEqual([
      'internal/compiler/semantic-core/jsx-attributes.ts',
    ]);
  });

  test('all three authored mixes are still refused with the same wording', () => {
    const cases: Array<[string, string]> = [
      [
        'function C(props: { x: string }) { const attrs = { class: props.x }; return <div class="a" {...attrs} />; }',
        'spread-carried class',
      ],
      [
        'function C(props: { x: string }) { return <div class={props.x} class="a" />; }',
        'dynamic class channel',
      ],
      [
        'function C(props: { x: string }) { return <div class="a" class={props.x} />; }',
        'literal class and a dynamic class are mutually exclusive',
      ],
    ];
    for (const [source, expected] of cases) {
      const diagnostics = functionDiagnostics(source);
      const diagnostic = diagnostics.find(({ code }) => code === 'OEC9042');
      expect(diagnostic?.message, source).toContain(expected);
    }
  });
});

describe('AUDIT-03: generated-helper vocabulary has ONE owner', () => {
  test('the helper list is declared once and reused', () => {
    expect(declaringFiles("['__h', '__t', '__ssr']")).toEqual([
      'internal/compiler/semantic-core/server-component-admission.ts',
    ]);
    for (const consumer of [
      'server-component.ts',
      'server-component-body.ts',
      'lower-program-await.ts',
    ]) {
      expect(readCompilerSource(`semantic-core/${consumer}`), consumer).toContain('SERVER_HELPERS');
    }
  });

  test.each([
    'export function Panel(__h: { label: string }) { return <p>{__h.label}</p>; }',
    'export function Panel(p: { show: boolean }) { if (p.show) { const p = 1; return <p>{p}</p>; } return <div/>; }',
  ])('server constructor bindings cannot be shadowed: %s', (source) => {
    expect(serverDiagnostics(source)).toMatchObject([
      { code: 'OEC9032', message: expect.stringContaining('cannot shadow') },
    ]);
  });

  test('a body local shadowing a generated helper is still refused', () => {
    const diagnostics = serverDiagnostics(
      'export default function C(props: { f: string }) { const __t = props.f; return <div>{props.f}</div>; }',
    );
    expect(diagnostics.find(({ code }) => code === 'OEC9032')?.message).toContain(
      "a server local cannot shadow '__t'",
    );
  });

  test('a reserved constructor callee is still refused in the await slice', () => {
    const diagnostics = serverDiagnostics(
      'export default async function C(props: { f: string }) { return <div>{await __h()}</div>; }',
    );
    expect(diagnostics.map(({ code }) => code)).toContain('OEC9032');
    expect(diagnostics.find(({ code }) => code === 'OEC9032')?.message).toContain(
      'reserved callee',
    );
  });
});

describe('AUDIT-03: the two value-read predicates agree on JSX tag positions', () => {
  test('intrinsic tags are not value reads; component tags are', () => {
    const sourceFile = parseTsxSourceFile(
      'export const a = <Row />;\nexport const b = <div />;\n',
      '/app/audit-03.tsx',
    );
    const resolver = new ScopeResolver(sourceFile, {});
    const tags: Record<string, { intrinsic: boolean; reference: boolean }> = {};
    const visit = (node: ts.Node): void => {
      if (ts.isJsxSelfClosingElement(node) && ts.isIdentifier(node.tagName)) {
        tags[node.tagName.text] = {
          intrinsic: isValueIdentifier(node.tagName),
          reference: resolver.isValueReference(node.tagName),
        };
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    expect(tags).toEqual({
      Row: { intrinsic: true, reference: true },
      div: { intrinsic: false, reference: false },
    });
  });
});

describe('AUDIT-03: lifecycle-intrinsic binding provenance has ONE implementation', () => {
  test('the rule is declared once and every intrinsic family delegates to it', () => {
    expect(declaringFiles('function lifecycleIntrinsicImport')).toEqual([
      'internal/compiler/semantic-core/function-frontend-support.ts',
    ]);
    // The unwrap → identifier → import-origin → canonical-specifier preamble is
    // not re-spelled in any pass module: the one rule lives in the support leaf.
    expect(declaringFiles("binding.origin.form !== 'import'")).toEqual([
      'internal/compiler/semantic-core/function-frontend-support.ts',
    ]);
    for (const pass of [
      'function-frontend-expressions.ts',
      'function-frontend-declarations.ts',
      'function-frontend-lifecycle.ts',
    ]) {
      expect(readCompilerSource(`semantic-core/${pass}`), pass).toContain(
        'lifecycleIntrinsicImport',
      );
    }
  });

  test('the one rule recognises canonical intrinsics by binding provenance only', () => {
    const sourceFile = parseTsxSourceFile(
      "import { ref, useHost } from '@openelement/element';\n" +
        "import { onConnect as foreignConnect } from '@openelement/element/internal/server';\n" +
        "import { other } from 'react';\n" +
        'const a = ref();\n' +
        'const b = useHost();\n' +
        'const c = other();\n' +
        'const d = foreignConnect();\n' +
        'function C(ref: () => void) { return ref(); }\n',
      '/app/audit-03.tsx',
    );
    const module = resolveModule(sourceFile);
    const calls: ts.CallExpression[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node)) calls.push(node);
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    const host = { resolved: module };
    expect(lifecycleIntrinsicImport(host, calls[0]!)).toBe('ref');
    expect(lifecycleIntrinsicImport(host, calls[1]!)).toBe('useHost');
    expect(lifecycleIntrinsicImport(host, calls[2]!)).toBeNull();
    expect(lifecycleIntrinsicImport(host, calls[3]!)).toBeNull();
    expect(lifecycleIntrinsicImport(host, calls[4]!)).toBeNull();
  });
});

describe('AUDIT-03: the §6 context refusal vocabulary has ONE owner', () => {
  test('each shared code and sentence is declared once in the contract', () => {
    for (const fact of [
      CONTEXT_REFUSAL_FACTS.thisRead,
      CONTEXT_REFUSAL_FACTS.superRead,
      CONTEXT_REFUSAL_FACTS.newTarget,
      CONTEXT_REFUSAL_FACTS.argumentsRead,
      CONTEXT_REFUSAL_FACTS.dynamicScope,
    ]) {
      expect(declaringFiles(`'${fact.code}'`), fact.code).toEqual([
        'internal/compiler/semantic-core/scope-resolution-contract.ts',
      ]);
      expect(declaringFiles(fact.message), fact.message).toEqual([
        'internal/compiler/semantic-core/scope-resolution-contract.ts',
      ]);
    }
  });

  test('the resolver scans and the expression walk report the same facts', () => {
    const sourceFile = parseTsxSourceFile(
      'function C() { const t = this; const n = new.target; const a = arguments; ' +
        'const e = eval("1"); return t; }',
      '/app/audit-03.tsx',
    );
    const component = sourceFile.statements.find(ts.isFunctionDeclaration)!;
    const resolved = resolveModule(sourceFile, { components: [component] });
    const walked: Parameters<typeof collectContextRefusals>[2] = [];
    collectContextRefusals(sourceFile, sourceFile, walked);
    for (const fact of [
      CONTEXT_REFUSAL_FACTS.thisRead,
      CONTEXT_REFUSAL_FACTS.newTarget,
      CONTEXT_REFUSAL_FACTS.argumentsRead,
      CONTEXT_REFUSAL_FACTS.dynamicScope,
    ]) {
      expect(resolved.diagnostics.find(({ code }) => code === fact.code)?.message, fact.code).toBe(
        fact.message,
      );
      expect(walked.find(({ code }) => code === fact.code)?.message, fact.code).toBe(fact.message);
    }
  });
});

test('server and component compilation diagnose a paragraph closed by its descendant', () => {
  for (const child of ['<div>B</div>', '<span><section/></span>', '<p/>']) {
    const source = `export function Card() { return <p>A${child}</p>; }`;
    expect(() => compileServerComponentModule(source, 'card.tsx')).toThrow(/implicitly closes <p>/);
    const result = compileFunctionModule(source, 'card.tsx');
    expect(result.module).toBeNull();
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'OEC9013',
        message: expect.stringContaining('implicitly closes <p>'),
      }),
    );
  }
  const valid = 'export function Card() { return <div><p>A<span>B</span></p><div>C</div></div>; }';
  expect(compileFunctionModule(valid, 'card.tsx').diagnostics).toEqual([]);
  expect(compileServerComponentModule(valid, 'card.tsx')).not.toBeNull();
});
