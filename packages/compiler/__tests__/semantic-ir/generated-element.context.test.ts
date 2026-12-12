/**
 * A provider rereads its thunk when a declared property commits. A consumer uses
 * one local signal owned by the context service. SSR resolves the same nearest
 * provider through a render-local owner scope threaded across component calls.
 */

import { trimmedText as textOf } from './testlib/ssr-text.ts';
import { describe, expect, test } from 'vitest';
import {
  compileFunctionModule,
  type FunctionModelModule,
} from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import { GENERATED_ELEMENT_IMPORT_CLASSIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { FacadeErrorCode, OpenElementError } from '../../../protocol/src/errors.ts';
import { useContext } from '../../../element/src/index.ts';
// The generated module's OWN runtime entry, so the harness supplies exactly the
// symbols an emitted island imports (the leaf entry, not the executor facade).
import * as LEAF_RUNTIME from '../../../element/src/internal/compiled/leaf-runtime.ts';
import { createContext } from '../../../element/src/internal/core/signal-context.ts';

import {
  ISLANDS_DIR,
  SIDECAR,
  codes,
  compileIsland,
  sidecar,
  site,
} from './generated-element.lifecycle-node-testlib.ts';
import { functionText, occurrences } from './testlib/emitted-function.ts';

function messages(error: unknown): string[] {
  expect(error).toBeInstanceOf(CompiledElementError);
  return (error as CompiledElementError).diagnostics.map((diagnostic) => diagnostic.message);
}

function attempt(source: string, name = 'ctx-refusal'): unknown {
  const fact = site(name);
  try {
    compileGeneratedElementIfAdmitted(source, fact.file, { site: fact.site });
  } catch (error) {
    return error;
  }
  return null;
}

/**
 * Whether the module calls the AUTHORED intrinsic `useContext(...)`. The emitted
 * channel locals are `__oe_contextScope`, so a plain substring check cannot
 * answer this; the lookbehind excludes the `__oe_` prefix.
 */
function callsAuthoredUseContext(module: string): boolean {
  return /(?<!__oe_)(?<!\.)\buseContext\s*\(/.test(module);
}

function callsAuthoredProvideContext(module: string): boolean {
  return /(?<!__oe_)(?<!\.)\bprovideContext\s*\(/.test(module);
}

/** A root that provides and consumes one token. */
const ROOT_SOURCE =
  SIDECAR +
  "import { provideContext, useContext } from '@openelement/element';\n" +
  "import { Theme } from '../tokens.ts';\n" +
  'function Root(props: { seed: number }) {\n' +
  '  provideContext(Theme, () => props.seed);\n' +
  '  const theme = useContext(Theme);\n' +
  '  return <p>{theme.value}</p>;\n' +
  '}\n' +
  'export default Root;\n';

/** The token module every fixture imports as `../tokens.ts`. */
const TOKEN_MODULE = {
  Theme: createContext(Symbol('theme'), 'theme-default'),
  Shared: createContext(Symbol('shared'), 'shared-default'),
};

/**
 * Instantiate an emitted module against the REAL generated-leaf runtime entry.
 *
 * The emitted code imports from `@openelement/element/internal/compiled/leaf-runtime`
 * and from the authored token module; this rewrites exactly those two edges so
 * the producer runs in Node with the same primitives the browser bundle gets.
 * Nothing is stubbed: `createRenderContextScope`, the escaping pair and the
 * marker helpers are the shipped implementations.
 */
const SSR_EXPORT = /^export function ([\w$]+)\(/gm;
const RUNTIME_IMPORT = /^import \{([^}]+)\} from [^;]+;$/m;
const TOKEN_IMPORT = /^import \{([^}]+)\} from "\.\.\/tokens\.ts";$/m;

function instantiate(module: string): Record<string, unknown> {
  const exported = [...module.matchAll(SSR_EXPORT)].map((match) => match[1]!);
  const runtimeMatch = module.match(RUNTIME_IMPORT);
  if (runtimeMatch === null) throw new Error('generated module has no runtime import');
  const runtimeNames = runtimeMatch[1]!
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
  const tokenMatch = module.match(TOKEN_IMPORT);
  const tokenNames =
    tokenMatch === null
      ? []
      : tokenMatch[1]!
          .split(',')
          .map((name) => name.trim())
          .filter((name) => name.length > 0);
  let body = module
    .replace(RUNTIME_IMPORT, `const { ${runtimeNames.join(', ')} } = __oe_runtime;`)
    .replace(/^export function /gm, 'function ')
    // The appended generated-element TAIL (shell import, descriptor, class,
    // exports) is host wiring, not producer code: the producer bytes and the
    // claim/mount bodies are the subject here, and running the tail would need a
    // DOM `customElements`.
    .replace(/\/\/ ---- generated native element[\s\S]*$/, '');
  if (tokenMatch !== null) {
    body = body.replace(TOKEN_IMPORT, `const { ${tokenNames.join(', ')} } = __oe_tokens;`);
  }
  const factory = new Function(
    '__oe_runtime',
    '__oe_tokens',
    `"use strict";\n${body}\nreturn { ${exported.join(', ')} };`,
  ) as (runtime: unknown, tokens: unknown) => Record<string, unknown>;
  return factory(LEAF_RUNTIME, TOKEN_MODULE);
}

type SsrFunction = (
  props?: Record<string, unknown>,
  host?: { readonly bindings: Record<string, unknown> },
  scope?: unknown,
) => string;

function ssrOf(loaded: Record<string, unknown>, name: string): SsrFunction {
  const value = loaded[`${name}__ssr`];
  if (typeof value !== 'function') throw new Error(`missing ${name}__ssr`);
  return value as SsrFunction;
}

/**
 * A three-owner fixture for the SERVER render: an outer provider, a nested
 * provider that shadows it for its subtree, and a sibling consumer that must
 * keep seeing the OUTER value.
 *
 *   Root           provides Theme = `outer-<mode>`; renders Inner then Sibling
 *     ├─ Inner     provides Theme = `inner-<mode>`, consumes (its own)
 *     └─ Sibling   consumes (the root's)
 *
 * Server-side it is the same owner tree the Chromium row proves on the client:
 * a component reference gives the child producer an `owner()` scope, and a
 * sibling reference therefore cannot see it.
 */
const SSR_TREE_SOURCE =
  sidecar("mode: { default: 'outer' }, seed: { default: 0 }") +
  "import { provideContext, useContext } from '@openelement/element';\n" +
  "import { Theme } from '../tokens.ts';\n" +
  'function Inner(props: { mode: string; seed: number }) {\n' +
  "  provideContext(Theme, () => 'inner-' + props.mode);\n" +
  '  const theme = useContext(Theme);\n' +
  '  return <span id="inner">{theme.value}</span>;\n' +
  '}\n' +
  'function Sibling(props: { mode: string; seed: number }) {\n' +
  '  const theme = useContext(Theme);\n' +
  '  return <b id="sibling">{theme.value}</b>;\n' +
  '}\n' +
  'function Root(props: { mode: string; seed: number }) {\n' +
  "  provideContext(Theme, () => 'outer-' + props.mode);\n" +
  '  return (\n' +
  '    <section id="root">\n' +
  '      <Inner mode={props.mode} seed={props.seed} />\n' +
  '      <Sibling mode={props.mode} seed={props.seed} />\n' +
  '    </section>\n' +
  '  );\n' +
  '}\n' +
  'export default Root;\n';

/** A consumer with NO provider in the render: the declared default applies. */
const SSR_DEFAULT_SOURCE =
  SIDECAR +
  "import { useContext } from '@openelement/element';\n" +
  "import { Shared } from '../tokens.ts';\n" +
  'function Root(props: { seed: number }) {\n' +
  '  const shared = useContext(Shared);\n' +
  '  return <i>{shared.value}</i>;\n' +
  '}\n' +
  'export default Root;\n';

describe('compiled context admission and server render ownership', () => {
  test('the configured feature imports leave authored binding names available', () => {
    const source =
      sidecar('') +
      "import { useContext } from '@openelement/element';\n" +
      "import { Theme } from '../ctx-tokens.ts';\n" +
      'export default function Reader() {\n' +
      '  const createGeneratedElementContext = useContext(Theme);\n' +
      '  return <p>{createGeneratedElementContext.value}</p>;\n' +
      '}\n';
    const module = compileIsland('ctx-author-binding', source);
    expect(module).toContain('createGeneratedElementContext as __oe_contextFeature');
    expect(module).toContain('{ context: __oe_contextFeature }');
    expect(module).toMatch(/createGeneratedElementContext\s*\.\s*value/);
    expect(
      attempt(source.replaceAll('createGeneratedElementContext', '__oe_contextFeature')),
    ).toBeInstanceOf(CompiledElementError);
  });

  test('C1 the intrinsics are erased: the module imports and calls neither one', () => {
    const module = compileIsland('ctx-erased', ROOT_SOURCE);
    expect(callsAuthoredUseContext(module)).toBe(false);
    expect(callsAuthoredProvideContext(module)).toBe(false);
    expect(module).not.toMatch(/from\s+"@openelement\/element"/);
    expect(module).not.toMatch(/from\s+'@openelement\/element'/);
    // The TOKEN import (a normal static module import) IS re-emitted: the
    // consumer and provider both read it, so it must survive the erasure.
    expect(module).toContain('from "../tokens.ts"');
  });

  // ── admission: positives ────────────────────────────────────────────────

  test('C9 the aliased import and the lifecycle subpath are both admitted', () => {
    for (const [name, importLine, local] of [
      [
        'ctx-alias',
        "import { provideContext as provide, useContext as use } from '@openelement/element';\n",
        { provide: 'provide', use: 'use' },
      ],
      [
        'ctx-subpath',
        "import { provideContext, useContext } from '@openelement/element/lifecycle';\n",
        { provide: 'provideContext', use: 'useContext' },
      ],
    ] as const) {
      const source =
        SIDECAR +
        importLine +
        "import { Theme } from '../tokens.ts';\n" +
        'function Aliased(props: { seed: number }) {\n' +
        `  ${local.provide}(Theme, () => props.seed);\n` +
        `  const theme = ${local.use}(Theme);\n` +
        '  return <p>{theme.value}</p>;\n' +
        '}\n' +
        'export default Aliased;\n';
      const module = compileIsland(name, source);
      expect(functionText(module, '__oe_rootInstance'), name).toContain(
        'const theme = __oe_contextScope.use((Theme));',
      );
      expect(module, name).not.toContain(`${local.use}(Theme)`);
    }
  });

  test('C10 the consumer is a model resource with its own kind', () => {
    const front: FunctionModelModule = compileFunctionModule(
      ROOT_SOURCE,
      `${ISLANDS_DIR}/ctx-kind.tsx`,
      {
        importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
        lifecycleAdmission: { admission: 'module' },
      },
    ).module!;
    const component = front.components[0]!;
    expect(component.resources.map((resource) => [resource.name, resource.kind] as const)).toEqual([
      ['theme', 'context'],
    ]);
    // The provider is a statement of its own, not a resource.
    expect(component.contextProviders).toHaveLength(1);
    expect(component.contextProviders[0]!.value).not.toBeNull();
  });

  // ── admission: refusals ─────────────────────────────────────────────────

  test('C11 an arity / type-argument / non-inline / async / parameter shape is refused with OEC9042', () => {
    const frontendCodes = (source: string): string[] =>
      compileFunctionModule(source, `${ISLANDS_DIR}/ctx-refusals.tsx`, {
        importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
        lifecycleAdmission: { admission: 'module' },
      }).diagnostics.map((diagnostic) => diagnostic.code);

    const importLine = "import { provideContext, useContext } from '@openelement/element';\n";
    const token = "import { Theme } from '../tokens.ts';\n";
    const wrap = (body: string, prefix = ''): string =>
      prefix + importLine + token + `function Root(props) {\n  ${body}\n  return <p />;\n}\n`;

    // PROVIDER shape refusals.
    for (const malformed of [
      'provideContext(Theme);',
      'provideContext(Theme, () => 1, () => 2);',
      'provideContext(Theme, props.seed);',
      'provideContext(Theme, handler);',
      'provideContext(Theme, function* () {});',
      'provideContext(Theme, async () => 1);',
      'provideContext(Theme, (value) => value);',
    ]) {
      expect(frontendCodes(wrap(malformed, 'const handler = () => 1;\n')), malformed).toEqual([
        'OEC9042',
      ]);
    }

    // CONSUMER shape refusals.
    for (const malformed of ['const v = useContext();', 'const v = useContext(Theme, Theme);']) {
      expect(frontendCodes(wrap(malformed))).toEqual(['OEC9042']);
    }
    // A `let` consumer is refused: the signal identity is the contract.
    expect(frontendCodes(wrap('let v = useContext(Theme);'))).toEqual(['OEC9042']);
  });

  test('C12 a wrong specifier / a local shadow / a namespace member is NOT the intrinsic', () => {
    // The invariant is NOT "no diagnostic": a non-intrinsic call is an ordinary
    // value whose kind the lane cannot classify, so the pre-existing tracked-slot
    // `OEIR_UNCLASSIFIED_BINDING` refusal applies (OEC9043). What matters is that
    // NONE of these three shapes is admitted as the context intrinsic — i.e. no
    // consumer resource, no provider statement, and no `__oe_contextScope`.
    const analyse = (source: string): { codes: string[]; module: FunctionModelModule | null } => {
      const result = compileFunctionModule(source, `${ISLANDS_DIR}/ctx-provenance.tsx`, {
        importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
        lifecycleAdmission: { admission: 'root', root: 'Root' },
      });
      return {
        codes: result.diagnostics.map((diagnostic) => diagnostic.code),
        module: result.module,
      };
    };

    const shapes: readonly (readonly [string, string])[] = [
      [
        'foreign import',
        "import { useContext } from 'somewhere-else';\n" +
          'function Root(props) {\n  const v = useContext();\n' +
          '  return <p>{String(v)}</p>;\n}\n',
      ],
      [
        'local shadow',
        'function useContext(x) { return x; }\n' +
          'function Root(props) {\n  const v = useContext(1);\n  return <p>{v}</p>;\n}\n',
      ],
      [
        'namespace member',
        "import * as element from '@openelement/element';\n" +
          'function Root(props) {\n  const v = element.useContext(1);\n' +
          '  return <p>{v}</p>;\n}\n',
      ],
    ];
    for (const [label, source] of shapes) {
      const { codes: found, module } = analyse(source);
      // Never a context admission: the consumer kind and the provider list stay
      // empty, so the emitted-marker assertions below are meaningful.
      if (module !== null) {
        const component = module.components[0]!;
        expect(
          component.resources.some((resource) => resource.kind === 'context'),
          label,
        ).toBe(false);
        expect(component.contextProviders, label).toEqual([]);
      }
      // A local shadow is fully legal JS (its call is an ordinary call), so it
      // produces NO diagnostic; the other two are refused by the pre-existing
      // tracked-slot kind gate, never by a context code.
      for (const code of found) {
        expect(code, label).toBe('OEC9043');
      }
      if (label === 'local shadow') expect(found, label).toEqual([]);
    }
  });

  test('C13 a depth-2 provider/consumer pair is ADMITTED and gets its owner scopes', () => {
    // Depth >= 2 (2026-11-21): the retained body that references its own
    // hostless child now carries the child's setup factory, so the grandchild
    // consumer resolves against the retained `Inner` owner scope. The refusal
    // that still exists is the placement one (a consumer in a body that owns no
    // scope) — see the recipe-body case below.
    const deep =
      SIDECAR +
      "import { provideContext, useContext } from '@openelement/element';\n" +
      "import { Theme } from '../tokens.ts';\n" +
      'function Leaf(props: { seed: number }) {\n' +
      '  const theme = useContext(Theme);\n' +
      '  return <em>{theme.value}</em>;\n' +
      '}\n' +
      'function Inner(props: { seed: number }) {\n' +
      "  provideContext(Theme, () => 'inner');\n" +
      '  return <Leaf seed={props.seed} />;\n' +
      '}\n' +
      'function Root(props: { seed: number }) {\n' +
      '  return <div><Inner seed={props.seed} /></div>;\n' +
      '}\n' +
      'export default Root;\n';
    const module = compileIsland('ctx-deep', deep);
    // Both bodies own a retained setup factory, and the grandchild consumer's
    // owner scope is the child's retained anchor.
    expect(module).toContain('function Inner__setup(');
    expect(module).toContain('function Leaf__setup(');
    const innerSetup = functionText(module, 'Inner__setup');
    expect(innerSetup).toContain('provider(');
    expect(innerSetup).toContain('.owner()');
    expect(functionText(module, 'Leaf__setup')).toContain('use(');
    // The child body JOINS the root attempt instead of opening its own pass.
    const innerMount = functionText(module, 'Inner__mount');
    expect(occurrences(innerMount, 'joinInstancePass(')).toBe(1);
    expect(occurrences(innerMount, 'beginInstancePass(')).toBe(0);
  });

  test('C13b a consumer in a RECIPE body is still refused at the authored span', () => {
    const recipeBody =
      SIDECAR +
      "import { provideContext, useContext } from '@openelement/element';\n" +
      "import { Theme } from '../tokens.ts';\n" +
      'function Leaf(props: { seed: number }) {\n' +
      '  const theme = useContext(Theme);\n' +
      '  return <em>{theme.value}</em>;\n' +
      '}\n' +
      'function Root(props: { seed: number }) {\n' +
      '  const card = <Leaf seed={props.seed} />;\n' +
      '  return <div><InnerCard seed={props.seed}>{card}</InnerCard></div>;\n' +
      '}\n' +
      'function InnerCard(props: { seed: number; children?: unknown }) {\n' +
      "  provideContext(Theme, () => 'inner');\n" +
      '  return <div>{props.children as any}</div>;\n' +
      '}\n' +
      'export default Root;\n';
    const thrown = attempt(recipeBody, 'ctx-recipe');
    expect(codes(thrown)).toEqual(['OEIR_LEAF_INVALID_ARTIFACT']);
    expect(messages(thrown).join('\n')).toContain('owner scope');
  });

  test('C14 the standalone public import fails closed outside the compiler (no new error code)', () => {
    // `useContext` is the one name whose meaning is shared by the root entry and
    // the `/lifecycle` subpath, so it is asserted from the root import. The
    // PROVIDER intrinsic is NOT: the root entry keeps the class lane's host-side
    // `provideContext(host, context, value)` under that name, and the author
    // imports the intrinsic from `@openelement/element/lifecycle`. That
    // divergence is pinned in `packages/element/__tests__/lifecycle-subpath.test.ts`
    // (both fail closed, with different identities because they are different
    // functions), which is why it is not re-asserted here.
    const cases: readonly [string, () => unknown][] = [
      ['useContext', () => useContext<number>({ key: Symbol('t'), defaultValue: 0 })],
    ];
    for (const [name, call] of cases) {
      let thrown: unknown;
      try {
        call();
      } catch (error) {
        thrown = error;
      }
      expect(thrown, name).toBeInstanceOf(OpenElementError);
      expect((thrown as OpenElementError).code, name).toBe(FacadeErrorCode.JSX_OUTSIDE_COMPILER);
      expect((thrown as OpenElementError).phase, name).toBe('build');
      expect((thrown as OpenElementError).message, name).toContain(name);
    }
  });

  test('C15 a provider whose thunk reads a ROOT signal resource is admitted (ADR-0183 D-4)', () => {
    // The retained setup scope has no bindings channel, so a thunk reading a
    // `signal` keeps the lane's existing `UNBOUND_BINDING` identity.
    const source =
      SIDECAR +
      "import { provideContext, signal } from '@openelement/element';\n" +
      "import { Theme } from '../tokens.ts';\n" +
      'function Root(props: { seed: number }) {\n' +
      '  const count = signal(0);\n' +
      '  provideContext(Theme, () => count.value);\n' +
      '  return <p>{props.seed}</p>;\n' +
      '}\n' +
      'export default Root;\n';
    const code = compileIsland('ctx-host-binding-admitted', source);
    expect(code).toContain('const count = signal((');
    expect(code).toMatch(/return \{[^}]*count/);
  });

  // ── server render: the value the bytes carry ──────────────────────────────

  test('C17 SSR resolves a consumer with NO provider to the declared default (the context contract)', () => {
    // A `Context` token cannot exist without a default (`createContext` requires
    // one), so "no provider and no default" is not representable — the declared
    // default IS the lawful answer, and the ADR's claim discipline treats a
    // diverging seed as the failure case, not a missing one.
    const module = compileIsland('ctx-ssr-default', SSR_DEFAULT_SOURCE);
    const loaded = instantiate(module);
    const html = ssrOf(loaded, 'Root')({ seed: 0 }, { bindings: {} });
    expect(textOf(html)).toBe('shared-default');
  });

  test('C18 the render scope is PER CALL: two concurrent renders never share a provider value', () => {
    // The mechanism is a PARAMETER, not module state, so two producer calls in
    // the same tick own two scopes. This is the TSX-13 per-request obligation,
    // now a delivered property rather than a vacuous one.
    const module = compileIsland('ctx-ssr-isolation', SSR_TREE_SOURCE);
    const loaded = instantiate(module);
    const render = ssrOf(loaded, 'Root');
    const first = render({ mode: 'one', seed: 0 }, { bindings: {} });
    const second = render({ mode: 'two', seed: 0 }, { bindings: {} });
    expect(first).toMatch(/^<section id="root"/);
    expect(textOf(first)).toBe('inner-oneouter-one');
    expect(textOf(second)).toBe('inner-twoouter-two');
    // Interleaved: start one render's provider/consumer pair and read the other
    // in between. Neither scope is consulted by the other, so each value stays
    // its own.
    const scopeOne = LEAF_RUNTIME.createRenderContextScope();
    const scopeTwo = LEAF_RUNTIME.createRenderContextScope();
    const Theme = TOKEN_MODULE.Theme as { key: symbol; defaultValue: unknown };
    scopeOne.provider(Theme, () => 'a');
    const readOne = scopeOne.use(Theme) as { value: unknown };
    scopeTwo.provider(Theme, () => 'b');
    const readTwo = scopeTwo.use(Theme) as { value: unknown };
    expect(readOne.value).toBe('a');
    expect(readTwo.value).toBe('b');
    // Re-reading after both scopes exist proves neither was mutated by the other.
    expect(readOne.value).toBe('a');
  });

  test('C19 the producer takes the scope as a PARAMETER, and a supplied scope is joined as owner()', () => {
    const module = compileIsland('ctx-ssr-owner', SSR_TREE_SOURCE);
    const loaded = instantiate(module);
    // A caller that supplies its own scope must see the child producer join it as
    // a CHILD owner, so the caller's providers are visible and the child's are
    // not visible to the caller.
    const scope = LEAF_RUNTIME.createRenderContextScope();
    const Theme = TOKEN_MODULE.Theme as { key: symbol; defaultValue: unknown };
    scope.provider(Theme, () => 'supplied');
    const html = ssrOf(loaded, 'Inner')({ mode: 'm', seed: 0 }, { bindings: {} }, scope);
    // Inner provides its OWN value, so it shadows the supplied one for itself.
    expect(textOf(html)).toBe('inner-m');
    // The SIBLING producer called against the same supplied scope reads the
    // supplied value: the child's provider stayed inside its own owner.
    const sibling = ssrOf(loaded, 'Sibling')({ mode: 'm', seed: 0 }, { bindings: {} }, scope);
    expect(textOf(sibling)).toBe('supplied');
  });
});
