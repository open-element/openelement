/**
 * Check authored lifecycle intrinsic provenance and lowering into retained setup,
 * including one-time setup, connection replay, cleanup on partial failure and
 * source-map locations. Runtime connection behavior is exercised in Chromium.
 */

import { describe, expect, test } from 'vitest';
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import { generateLeafModule } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import {
  GENERATED_ELEMENT_DIAGNOSTIC,
  GENERATED_ELEMENT_IMPORT_CLASSIFIER,
} from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { FacadeErrorCode, OpenElementError } from '../../../protocol/src/errors.ts';
import { onConnect, onDispose } from '../../../element/src/index.ts';
import { LifetimeScope } from '../../../element/src/internal/compiled/lifetime-scope.ts';
import {
  LIFECYCLE_SOURCE,
  LIFECYCLE_SOURCE_NO_HOOKS,
  SIDECAR,
  codes,
  compileIsland,
  frontModuleWithRoot,
  site,
} from './generated-element.lifecycle-node-testlib.ts';
import { functionRange, functionText, occurrences } from './testlib/emitted-function.ts';

describe('compiled lifecycle admission and emitted boundaries', () => {
  test('A2 the intrinsic calls and their public import are erased from the emitted module', () => {
    const module = compileIsland('lifecycle-erased', LIFECYCLE_SOURCE);
    expect(module).not.toContain('onConnect');
    expect(module).not.toContain('onDispose');
    // The only ESM import is the compiler-private runtime surface; the authored
    // public import never reaches generated code.
    expect(module).not.toMatch(/from\s+"@openelement\/element"/);
    expect(module).not.toMatch(/from\s+'@openelement\/element'/);
  });

  test('A5 an onDispose-only root registers on the owner and emits NO connect replay', () => {
    const source =
      SIDECAR +
      "import { onDispose } from '@openelement/element';\n" +
      'function DisposeOnly(props: { seed: number }) {\n' +
      '  onDispose(() => { globalThis.__oeDispose = 1; });\n' +
      '  return <p>{props.seed}</p>;\n' +
      '}\n' +
      'export default DisposeOnly;\n';
    const module = compileIsland('lifecycle-dispose-only', source);
    const factory = functionText(module, '__oe_rootInstance');
    expect(occurrences(factory, '__oe_owner.add((')).toBe(1);
    expect(factory).toContain('return {};');
    expect(factory).not.toContain('__oe_connect');
    expect(module).toContain('  createInstance: __oe_rootInstance,');
    for (const body of ['DisposeOnly__mount', 'DisposeOnly__claim']) {
      expect(functionText(module, body)).not.toContain('__oe_lifecycleHooks');
    }
  });

  test('failed setup retains only disposers reached before the throwing initializer', () => {
    const source = `${SIDECAR}
      import { onDispose } from '@openelement/element';
      export default function CleanupOrder(props: { seed: number }) {
        onDispose(() => { globalThis.journal.push('registered'); });
        const value = globalThis.failSetup();
        onDispose(() => { globalThis.journal.push('unreached'); });
        return <div>{value}</div>;
      }`;
    const module = compileIsland('cleanup-order', source);
    const factory = functionText(module, '__oe_rootInstance');
    const journal: string[] = [];
    const owner = new LifetimeScope();
    const setup = new Function('globalThis', `${factory}\nreturn __oe_rootInstance;`)({
      journal,
      failSetup() {
        throw new Error('setup failed');
      },
    }) as (owner: LifetimeScope, host: object) => unknown;
    expect(() => setup(owner, {})).toThrow('setup failed');
    owner.dispose(true);
    expect(journal).toEqual(['registered']);
  });

  test('A7 SSR producer is byte-identical to the same component without hooks and invokes nothing', () => {
    const hookModule = compileIsland('lifecycle-ssr-hook', LIFECYCLE_SOURCE);
    const plainModule = compileIsland('lifecycle-ssr-plain', LIFECYCLE_SOURCE_NO_HOOKS);
    const hookSsr = functionText(hookModule, 'LifeCard__ssr');
    const plainSsr = functionText(plainModule, 'LifeCard__ssr');
    expect(hookSsr).toBe(plainSsr);
    for (const marker of [
      '__oe_connect',
      '__oe_owner',
      '__oe_lifecycleHooks',
      'globalThis',
      'onConnect',
      'onDispose',
    ]) {
      expect(hookSsr).not.toContain(marker);
    }
  });

  test('A9 the admitted slice fails closed with the existing diagnostics (no new code)', () => {
    const hook = 'onConnect(() => { globalThis.__oeX = 1; });';
    const importLine = "import { onConnect, onDispose } from '@openelement/element';\n";

    const frontendCodes = (
      source: string,
      admission: { admission: 'root'; root: string } | { admission: 'module' } | undefined,
    ): string[] => {
      const front = compileFunctionModule(source, '/proj/src/refused.tsx', {
        importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
        ...(admission === undefined ? {} : { lifecycleAdmission: admission }),
      });
      return front.diagnostics.map((diagnostic) => diagnostic.code);
    };
    const moduleAdmission = { admission: 'module' } as const;
    const rootAdmission = { admission: 'root', root: 'Root' } as const;

    // Nested component hooks are admitted MODULE-WIDE by the frontend now; the
    // generator owns the placement verdict (authored-span refusal), so the
    // frontend reports no diagnostic here. `A13` pins the placement gate.
    expect(
      frontendCodes(
        importLine +
          'function Child(props) {\n  ' +
          hook +
          '\n  return <em>{props.x}</em>;\n}\n' +
          'function Root(props) { return <p><Child x={props.x} /></p>; }\n',
        moduleAdmission,
      ),
    ).toEqual([]);
    // No lifecycle marker (function-page / hostless lane): same unchanged refusal.
    expect(
      frontendCodes(
        importLine + `function Root(props) {\n  ${hook}\n  return <p>{props.x}</p>;\n}\n`,
        undefined,
      ),
    ).toEqual(['OEC9041']);
    // Malformed admitted shapes use the existing OEC9042 form code.
    for (const malformed of [
      'onConnect(async () => { globalThis.__oeX = 1; });',
      'onConnect((a, b) => { globalThis.__oeX = a + b; });',
      'onConnect((...rest) => { globalThis.__oeX = rest; });',
      'onConnect((env?) => { globalThis.__oeX = env; });',
      'onConnect((env = 1) => { globalThis.__oeX = env; });',
      'onConnect(([a]) => { globalThis.__oeX = a; });',
      'onConnect();',
      'onConnect(fn);',
      'onDispose(async () => { globalThis.__oeX = 1; });',
    ]) {
      const source =
        'const fn = () => { globalThis.__oeX = 1; };\n' +
        importLine +
        `function Root(props) {\n  ${malformed}\n  return <p>{props.x}</p>;\n}\n`;
      expect(frontendCodes(source, moduleAdmission), malformed).toEqual(['OEC9042']);
    }
    // A same-named foreign import or a local declaration is NOT an intrinsic.
    expect(
      frontendCodes(
        "import { onConnect } from 'somewhere-else';\n" +
          `function Root(props) {\n  ${hook}\n  return <p>{props.x}</p>;\n}\n`,
        rootAdmission,
      ),
    ).toEqual(['OEC9041']);
    expect(
      frontendCodes(
        `function onConnect(cb: () => void) { cb(); }\n` +
          `function Root(props) {\n  ${hook}\n  return <p>{props.x}</p>;\n}\n`,
        rootAdmission,
      ),
    ).toEqual(['OEC9041']);
  });

  test('A10 alias-followed import provenance is admitted', () => {
    const source =
      SIDECAR +
      "import { onConnect as connect, onDispose as dispose } from '@openelement/element';\n" +
      'function Aliased(props: { seed: number }) {\n' +
      '  connect(() => { globalThis.__oeConnect = 1; });\n' +
      '  dispose(() => { globalThis.__oeDispose = 1; });\n' +
      '  return <p>{props.seed}</p>;\n' +
      '}\n' +
      'export default Aliased;\n';
    const module = compileIsland('lifecycle-alias', source);
    expect(functionText(module, '__oe_rootInstance')).toContain('__oe_connect.push((');
    expect(module).not.toContain('connect(() =>');
    expect(module).not.toContain('dispose(() =>');
    expect(module).not.toContain('@openelement/element"');
  });

  test('A10b the tree-shakeable /lifecycle subpath is the SAME intrinsic', () => {
    // A16-LANE-M (M10-P1/P4): the intrinsics are compiler-ERASED, so an authored
    // import exists only to satisfy binding provenance. Importing them from the
    // side-effect-free `@openelement/element/lifecycle` subpath keeps the root
    // entry (whose `sideEffects` flag carries the hydration/Blocks installs) out
    // of the client graph. Admission is otherwise identical.
    const source =
      SIDECAR +
      "import { onConnect, onDispose } from '@openelement/element/lifecycle';\n" +
      'function SubpathHook(props: { seed: number }) {\n' +
      '  onConnect((env) => { globalThis.__oeSubpathHost = env.host; });\n' +
      '  onDispose(() => { globalThis.__oeSubpathDispose = 1; });\n' +
      '  return <p>{props.seed}</p>;\n' +
      '}\n' +
      'export default SubpathHook;\n';
    const module = compileIsland('lifecycle-subpath', source);
    // The hook is carried into the retained factory and the intrinsic call is
    // erased; the authored specifier is gone from the emitted module, exactly as
    // it is for the root-entry spelling. The env form lands in its own recorded
    // bucket (`__oe_connectEnv`), the same as the root-entry spelling does.
    expect(functionText(module, '__oe_rootInstance')).toContain('__oe_connectEnv.push((');
    // The authored ROOT-ENTRY and /lifecycle specifiers are both gone from the
    // emitted IMPORT list: the module imports only the internal leaf-runtime
    // artifact target. (The inline source map still carries the authored text,
    // so the assertion is scoped to the import statements.)
    const emittedImports = module
      .split('\n')
      .filter((line) => line.startsWith('import '))
      .join('\n');
    expect(emittedImports).not.toContain('/lifecycle');
    expect(emittedImports).not.toContain('from "@openelement/element"');
    expect(emittedImports).toContain('@openelement/element/internal/compiled/leaf-runtime');

    // Aliases are followed for the subpath spelling too.
    const aliased =
      SIDECAR +
      "import { onConnect as connect } from '@openelement/element/lifecycle';\n" +
      'function SubpathAliased(props: { seed: number }) {\n' +
      '  connect(() => { globalThis.__oeSubpathAlias = 1; });\n' +
      '  return <p>{props.seed}</p>;\n' +
      '}\n' +
      'export default SubpathAliased;\n';
    const aliasedModule = compileIsland('lifecycle-subpath-alias', aliased);
    expect(functionText(aliasedModule, '__oe_rootInstance')).toContain('__oe_connect.push((');
    expect(aliasedModule).not.toContain('connect(() =>');

    // Every other admission rule is unchanged: a third subpath and a foreign
    // module both fall through to the unchanged statement refusal.
    const frontendCodes = (
      text: string,
      admission: { admission: 'root'; root: string },
    ): string[] =>
      compileFunctionModule(text, '/proj/src/subpath.tsx', {
        importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
        lifecycleAdmission: admission,
      }).diagnostics.map((diagnostic) => diagnostic.code);
    const rootAdmission = { admission: 'root', root: 'Root' } as const;
    const hook = 'onConnect(() => { globalThis.__oeX = 1; });';
    for (const specifier of [
      '@openelement/element/lifecycle/extra',
      '@openelement/element/authoring',
    ]) {
      expect(
        frontendCodes(
          `import { onConnect } from '${specifier}';\n` +
            `function Root(props) {\n  ${hook}\n  return <p>{props.x}</p>;\n}\n`,
          rootAdmission,
        ),
        specifier,
      ).toEqual(['OEC9041']);
    }
    // A malformed hook on the new specifier keeps the same OEC9042 form code.
    expect(
      frontendCodes(
        "import { onConnect } from '@openelement/element/lifecycle';\n" +
          'function Root(props) {\n  onConnect();\n  return <p>{props.x}</p>;\n}\n',
        rootAdmission,
      ),
    ).toEqual(['OEC9042']);
  });

  test('A11 host-binding reads keep the existing fail-closed gates', () => {
    // A signal is a host binding in the generated element lane (unchanged M09
    // boundary): a hook reading it is refused by the existing gate.
    const signalHook =
      SIDECAR +
      "import { onConnect, signal } from '@openelement/element';\n" +
      'function SignalHook(props: { seed: number }) {\n' +
      '  const count = signal(0);\n' +
      '  onConnect(() => { globalThis.__oeCount = count.value; });\n' +
      '  return <p>{props.seed}</p>;\n' +
      '}\n' +
      'export default SignalHook;\n';
    const fact = site('lifecycle-signal');
    // ADR-0183 D-4: a ROOT `signal` resource is created by the retained factory
    // and returned in its record, so a hook reading it is admitted — and it is
    // CARRIED: before 2026-11-20 the read was classified as a host binding and
    // the hook was skipped without any diagnostic, so this row must assert the
    // emitted callback, not just the signal declaration.
    const signalCompiled = compileGeneratedElementIfAdmitted(signalHook, fact.file, {
      site: fact.site,
    });
    expect(signalCompiled).not.toBeNull();
    expect(signalCompiled!.code).toContain('const count = signal((');
    expect(signalCompiled!.code).toContain('__oe_connect.push');
    expect(signalCompiled!.code).toContain('count . value');
    // A root setup local that reads a host binding cannot host the factory: the
    // emitter keeps its existing fail-closed binding identity instead of
    // silently dropping the admitted hooks.
    const localReadsBinding =
      SIDECAR +
      "import { onConnect, signal } from '@openelement/element';\n" +
      'function LocalHook(props: { seed: number }) {\n' +
      '  const count = signal(0);\n' +
      '  const snapshot = count.value;\n' +
      '  onConnect(() => { globalThis.__oeSnapshot = snapshot; });\n' +
      '  return <p>{snapshot}</p>;\n' +
      '}\n' +
      'export default LocalHook;\n';
    const localFact = site('lifecycle-local-binding');
    // ADR-0183 D-4: the factory declares `count` before the locals, so a setup
    // local reading it is a fillable read, not an unbound one.
    const localCompiled = compileGeneratedElementIfAdmitted(localReadsBinding, localFact.file, {
      site: localFact.site,
    });
    expect(localCompiled).not.toBeNull();
    expect(localCompiled!.code).toContain('const count = signal((');
    expect(localCompiled!.code).toContain('const snapshot =');
    // Defensive emitter invariant: a model compiled with the root marker but
    // generated without the root instance option must not drop the hooks.
    const front = frontModuleWithRoot(
      SIDECAR +
        "import { onConnect } from '@openelement/element';\n" +
        'function Direct(props: { seed: number }) {\n' +
        '  onConnect(() => { globalThis.__oeConnect = 1; });\n' +
        '  return <p>{props.seed}</p>;\n' +
        '}\n' +
        'export default Direct;\n',
      '/proj/src/direct.tsx',
      'Direct',
    );
    const leaf = generateLeafModule(front);
    expect(leaf.module).toBeNull();
    expect(leaf.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      'OEIR_LEAF_INVALID_ARTIFACT',
    ]);
  });

  test('A13 the standalone public imports fail closed outside the compiler (no new error code)', () => {
    // Evaluated WITHOUT the compiler the intrinsic has no dispatcher: silently
    // dropping the callback would be a lie, so the public imports throw the
    // existing "outside the compiler pipeline" identity with a lifecycle-
    // specific message. This is the one runtime behaviour the author surface
    // carries; it is not a hook engine.
    for (const [intrinsic, call] of [
      ['onConnect', () => onConnect(() => undefined)],
      ['onDispose', () => onDispose(() => undefined)],
    ] as const) {
      let thrown: unknown;
      try {
        call();
      } catch (error) {
        thrown = error;
      }
      expect(thrown, intrinsic).toBeInstanceOf(OpenElementError);
      expect((thrown as OpenElementError).code, intrinsic).toBe(
        FacadeErrorCode.JSX_OUTSIDE_COMPILER,
      );
      expect((thrown as OpenElementError).phase, intrinsic).toBe('build');
      expect((thrown as OpenElementError).message, intrinsic).toContain(intrinsic);
    }
  });

  test('A12 the source map still decodes the callback placements that moved into the factory', () => {
    const fact = site('lifecycle-sourcemap');
    const front = frontModuleWithRoot(LIFECYCLE_SOURCE, fact.file, 'LifeCard');
    const emitted = compileGeneratedElementIfAdmitted(LIFECYCLE_SOURCE, fact.file, {
      site: fact.site,
      authoredSource: LIFECYCLE_SOURCE,
    });
    expect(emitted.map).not.toBeNull();
    const leaf = generateLeafModule(front, {
      rootInstance: 'LifeCard',
      authoredSource: LIFECYCLE_SOURCE,
    });
    expect(leaf.sourceMap).not.toBeNull();
    const module = leaf.module!;
    const map = new TraceMap(
      leaf.sourceMap as unknown as ConstructorParameters<typeof TraceMap>[0],
    );
    const lines = module.split('\n');
    const records = new Map(front.expressions.expressions.map((record) => [record.id, record]));
    const factoryRange = functionRange(module, '__oe_rootInstance');
    let callbackPlacements = 0;
    for (const placement of leaf.placements) {
      const record = records.get(placement.exprId);
      expect(record, placement.exprId).toBeDefined();
      const firstLoweredLine = record!.lowered.split('\n')[0]!.trim();
      expect(lines[placement.generatedLine - 1], placement.exprId).toContain(firstLoweredLine);
      const decoded = originalPositionFor(map, {
        line: placement.generatedLine,
        column: placement.generatedColumn,
      });
      expect(decoded.source, placement.exprId).toBe(fact.file);
      expect(decoded.line, placement.exprId).toBe(placement.authoredLine);
      expect(decoded.column, placement.exprId).toBe(placement.authoredColumn);
      if (
        placement.generatedLine - 1 >= factoryRange.start &&
        placement.generatedLine - 1 <= factoryRange.end &&
        record!.lowered.includes('globalThis')
      ) {
        callbackPlacements += 1;
      }
    }
    expect(callbackPlacements).toBe(3);
  });

  test('A12 a depth-1 retained hostless child carries hooks in its own setup record', () => {
    const nested = (hooks: boolean): string =>
      SIDECAR +
      "import { onConnect, onDispose } from '@openelement/element';\n" +
      'function Child(props: { seed: number }) {\n' +
      '  const snapshot = props.seed;\n' +
      (hooks
        ? '  onConnect(() => {\n' +
          '    globalThis.__oeChildConnect = snapshot;\n' +
          '    return () => { globalThis.__oeChildCleanup = 1; };\n' +
          '  });\n' +
          '  onDispose(() => { globalThis.__oeChildDispose = 1; });\n'
        : '') +
      '  return <em className="child">{snapshot}</em>;\n' +
      '}\n' +
      'function Host(props: { seed: number }) {\n' +
      '  const rootSnapshot = props.seed;\n' +
      '  return <span className="root"><b>{rootSnapshot}</b><Child seed={props.seed} /></span>;\n' +
      '}\n' +
      'export default Host;\n';
    const module = compileIsland('lifecycle-nested', nested(true));
    // The depth-1 retained child's ONE setup factory carries both channels:
    // connect callbacks recorded in the retained record, dispose registrations
    // on the instance owner. No second lifecycle engine.
    const childSetup = functionText(module, 'Child__setup');
    expect(childSetup).toContain('__oe_connect.push((');
    expect(childSetup).toContain('__oe_owner.add((');
    expect(childSetup).toContain('return { snapshot, __oe_connect }');
    // The child replays from its OWN retained setup record...
    expect(functionText(module, 'Child__mount')).toContain('__oe_host.setup.__oe_connect');
    // ...while the root body (no hooks here) never invents the setup channel.
    expect(functionText(module, 'Host__mount')).not.toContain('setup.__oe_connect');
    // The SSR producer is untouched by hooks (no invocation text).
    const childSsr = functionText(module, 'Child__ssr');
    expect(childSsr).not.toContain('__oe_connect');
    expect(childSsr).not.toContain('__oe_owner');
    // Root/module bytes that do not carry the hooks are unchanged by them.
    const plain = compileIsland('lifecycle-nested-plain', nested(false));
    expect(functionText(module, 'Host__ssr')).toBe(functionText(plain, 'Host__ssr'));
    expect(functionText(module, 'Child__ssr')).toBe(functionText(plain, 'Child__ssr'));
    expect(functionText(plain, 'Child__setup')).not.toContain('__oe_connect');
    expect(functionText(plain, 'Child__setup')).not.toContain('__oe_owner.add');
  });

  test('A13 nested hook placement outside any retaining body fails closed at the AUTHORED span', () => {
    const importLine = "import { onConnect } from '@openelement/element';\n";
    const hookLine = '  onConnect(() => { globalThis.__oeNested = 1; });';
    const authoredLine = (source: string): number =>
      source.split('\n').findIndex((line) => line.includes('onConnect(')) + 1;
    const cases: Array<{ name: string; source: string; expected: RegExp }> = [
      {
        // Depth >= 2 (2026-11-21): a retained body that retains its own child
        // CARRIES its hooks now, so the refused case is a body that retains
        // nothing — here `Deep` is referenced only from a body the plan cannot
        // retain, so it has no lifecycle owner.
        name: 'depth2',
        expected: /depth>=2|no lifecycle owner/,
        source:
          SIDECAR +
          importLine +
          'function Child(props: { seed: number }) {\n' +
          hookLine +
          '\n  return <em>{props.seed}</em>;\n}\n' +
          'function Mid(props: { seed: number }) {\n' +
          '  return <div>{[props.seed].map((item) => <Child seed={item} />)}</div>;\n}\n' +
          'function Host(props: { seed: number }) {\n' +
          '  return <span><Mid seed={props.seed} /></span>;\n}\n' +
          'export default Host;\n',
      },
      {
        name: 'recipe',
        expected: /recipe\/list bodies|no lifecycle owner/,
        source:
          SIDECAR +
          importLine +
          'function Child(props: { seed: number }) {\n' +
          hookLine +
          '\n  return <em>{props.seed}</em>;\n}\n' +
          'function Host(props: { seed: number }) {\n' +
          '  const card = <Child seed={props.seed} />;\n' +
          '  return <span>{card}</span>;\n}\n' +
          'export default Host;\n',
      },
      {
        name: 'list',
        expected: /recipe\/list bodies|no lifecycle owner/,
        source:
          SIDECAR +
          importLine +
          'function Child(props: { seed: number }) {\n' +
          hookLine +
          '\n  return <em>{props.seed}</em>;\n}\n' +
          'function Host(props: { seed: number }) {\n' +
          '  return <span>{[props.seed].map((item) => <Child seed={item} />)}</span>;\n}\n' +
          'export default Host;\n',
      },
      {
        name: 'non-retained-target',
        expected: /no lifecycle owner|depth>=2/,
        source:
          SIDECAR +
          importLine +
          'function Child(props: { seed: number }) {\n' +
          hookLine +
          '\n  return <em>{props.seed}</em>;\n}\n' +
          'function Host(props: { seed: number }) {\n' +
          '  return <span><Child seed={props.seed} /></span>;\n}\n' +
          'export function Outer() {\n  return <Host seed={1} />;\n}\n' +
          'export default Host;\n',
      },
    ];
    for (const item of cases) {
      const fact = site(`lifecycle-nested-refused-${item.name}`);
      let error: unknown = null;
      try {
        compileGeneratedElementIfAdmitted(item.source, fact.file, { site: fact.site });
      } catch (caught) {
        error = caught;
      }
      expect(error, item.name).not.toBeNull();
      const diagnostics = (error as CompiledElementError).diagnostics;
      const relevant = diagnostics.find(
        (diagnostic) => diagnostic.code === 'OEIR_LEAF_INVALID_ARTIFACT',
      );
      expect(relevant, item.name).toBeDefined();
      expect(relevant!.message, item.name).toMatch(item.expected);
      // Authored span: the refusal points at the author's hook line, never 1:1.
      expect(relevant!.file, item.name).toBe(fact.file);
      expect(relevant!.line, item.name).toBe(authoredLine(item.source));
    }
  });

  test('A14 a nested hook reading a host binding keeps the UNBOUND_BINDING refusal', () => {
    // A module-scope read is a host binding in this lane (same rule that makes
    // a root hook that reads one fail closed): the nested child cannot receive
    // it through the retained setup record, so the existing module gate keeps
    // the identity instead of emitting a factory with an undeclared name.
    const source =
      SIDECAR +
      "import { onConnect } from '@openelement/element';\n" +
      'const external = 1;\n' +
      'function Child(props: { seed: number }) {\n' +
      '  const snapshot = props.seed;\n' +
      '  onConnect(() => { globalThis.__oeNestedExt = external + snapshot; });\n' +
      '  return <em>{snapshot}</em>;\n' +
      '}\n' +
      'function Host(props: { seed: number }) {\n' +
      '  return <span><Child seed={props.seed} /></span>;\n' +
      '}\n' +
      'export default Host;\n';
    const fact = site('lifecycle-nested-binding');
    let error: unknown = null;
    try {
      compileGeneratedElementIfAdmitted(source, fact.file, { site: fact.site });
    } catch (caught) {
      error = caught;
    }
    expect(error).not.toBeNull();
    expect(codes(error)).toContain(GENERATED_ELEMENT_DIAGNOSTIC.UNBOUND_BINDING);
    // The binding refusal is the module gate, not an invalid-artifact drop.
    expect(codes(error)).not.toContain('OEIR_LEAF_INVALID_ARTIFACT');
    expect(String((error as CompiledElementError).diagnostics[0]!.message)).toContain('"external"');
  });

  test('A15 an env-form hook is recorded separately and replayed with {host, signal}', () => {
    const source =
      SIDECAR +
      "import { onConnect, onDispose } from '@openelement/element';\n" +
      'function EnvCard(props: { seed: number }) {\n' +
      '  const snapshot = props.seed;\n' +
      '  onConnect(({ host, signal }) => {\n' +
      '    globalThis.__oeHostTag = host.tagName;\n' +
      '    globalThis.__oeAbortedAtConnect = signal.aborted;\n' +
      '    return () => { globalThis.__oeAbortedAtCleanup = signal.aborted; };\n' +
      '  });\n' +
      '  onDispose((env) => { globalThis.__oeAbortedAtDispose = env.signal.aborted; });\n' +
      '  return <span className="seed">{snapshot}</span>;\n' +
      '}\n' +
      'export default EnvCard;\n';
    const module = compileIsland('lifecycle-env', source);
    const factory = functionText(module, '__oe_rootInstance');
    // The env form has its OWN retained record; no zero-argument record is
    // emitted in an env-only module, so the two byte paths never mix.
    expect(factory).toContain('const __oe_connectEnv = [];');
    expect(factory).toContain('__oe_connectEnv.push((');
    expect(factory).not.toContain('const __oe_connect = [];');
    expect(factory).toContain('const __oe_teardownSignal = __oe_owner.signal;');
    expect(factory).toContain('__oe_owner.add(() => (');
    expect(factory).toContain(
      ')({ host: __oe_host.__oe_hostElement, signal: __oe_teardownSignal, states: __oe_host.__oe_states }));',
    );
    expect(factory).toContain('return { snapshot, __oe_connectEnv };');
    for (const body of ['EnvCard__mount', 'EnvCard__claim']) {
      const text = functionText(module, body);
      expect(text).toContain('const __oe_lifecycleEnvHooks = __oe_host.bindings.__oe_connectEnv;');
      expect(text).toContain('for (const __oe_lifecycleEnvHook of __oe_lifecycleEnvHooks)');
      expect(text).toContain(
        '__oe_lifecycleEnvHook({ host: __oe_host.__oe_hostElement, signal: __oe_scope.signal, states: __oe_host.__oe_states })',
      );
      expect(text).toContain('__oe_scope.add(__oe_lifecycleEnvCleanup)');
      // The zero-argument replay is not emitted for an env-only module.
      expect(text).not.toContain('__oe_lifecycleHooks');
    }
    // The recipe's mount host forwards the shell-attached runtime property.
    expect(functionText(module, 'createEnvCardRecipe')).toContain(
      '__oe_hostElement: __oe_host.__oe_hostElement',
    );
    // The intrinsic calls, their import and the env parameter never reach the
    // emitted module.
    expect(module).not.toContain('onConnect');
    expect(module).not.toContain('onDispose');
    expect(module).not.toMatch(/from\s+"@openelement\/element"/);
  });

  test('A16 a zero-argument module keeps the pre-env host record and replay bytes', () => {
    const module = compileIsland('lifecycle-zero-arg', LIFECYCLE_SOURCE);
    const factory = functionText(module, '__oe_rootInstance');
    expect(factory).not.toContain('__oe_connectEnv');
    expect(factory).not.toContain('__oe_teardownSignal');
    expect(factory).toContain('const __oe_connect = [];');
    expect(factory).toContain('return { snapshot, __oe_connect };');
    for (const body of ['LifeCard__mount', 'LifeCard__claim']) {
      const text = functionText(module, body);
      expect(text).not.toContain('__oe_lifecycleEnv');
      expect(text).not.toContain('__oe_hostElement');
      for (const line of [
        'const __oe_lifecycleHooks = __oe_host.bindings.__oe_connect;',
        'if (__oe_lifecycleHooks !== undefined) {',
        'for (const __oe_lifecycleHook of __oe_lifecycleHooks) {',
        'const __oe_lifecycleCleanup = __oe_lifecycleHook();',
        'if (typeof __oe_lifecycleCleanup === "function") __oe_scope.add(__oe_lifecycleCleanup);',
      ]) {
        expect(text, `${body}: ${line}`).toContain(line);
      }
      const replay = text.indexOf('__oe_lifecycleHook()');
      const firstDomWork = body.endsWith('__mount')
        ? 'document.createElement'
        : 'assertElementInHtmlNamespace(';
      expect(replay, body).toBeLessThan(text.indexOf(firstDomWork));
      expect(occurrences(text, '__oe_lifecycleHook()'), body).toBe(1);
    }
    // No host-record forwarding is added to a module without the env form.
    expect(functionText(module, 'createLifeCardRecipe')).not.toContain('__oe_hostElement');
  });

  test('A18 mixed forms in one component keep one record per form and both replays', () => {
    const source =
      SIDECAR +
      "import { onConnect } from '@openelement/element';\n" +
      'function Mixed(props: { seed: number }) {\n' +
      '  const snapshot = props.seed;\n' +
      '  onConnect(() => { globalThis.__oeLegacy = snapshot; });\n' +
      '  onConnect((env) => { globalThis.__oeHostTag = env.host.tagName; });\n' +
      '  return <span>{snapshot}</span>;\n' +
      '}\n' +
      'export default Mixed;\n';
    const module = compileIsland('lifecycle-mixed', source);
    const factory = functionText(module, '__oe_rootInstance');
    expect(factory).toContain('const __oe_connect = [];');
    expect(factory).toContain('const __oe_connectEnv = [];');
    expect(factory).toContain('return { snapshot, __oe_connect, __oe_connectEnv };');
    for (const body of ['Mixed__mount', 'Mixed__claim']) {
      const text = functionText(module, body);
      expect(text).toContain('__oe_lifecycleHooks');
      expect(text).toContain('__oe_lifecycleEnvHooks');
      // Zero-argument callbacks are still invoked with no argument.
      expect(text).toContain('__oe_lifecycleHook();');
    }
  });

  test('hook-only setup emits a factory and forwards the property change channel', () => {
    const source = `${SIDECAR}
import { onConnect, onDispose, onPropertyChange } from '@openelement/element';
export default function HookOnly(props: { seed: number }) {
  onConnect(() => { globalThis.__oeConnect = 1; });
  onDispose(() => { globalThis.__oeDispose = 1; });
  onPropertyChange(({ value }) => { globalThis.__oeSeen = value; });
  return <p>{props.seed}</p>;
}
`;
    const module = compileIsland('lifecycle-hook-only', source);
    expect(module).toContain('createInstance: __oe_rootInstance');
    expect(module).not.toContain('__oe_requireRootSetup');
    const factory = functionText(module, '__oe_rootInstance');
    expect(factory).toContain('__oe_connect.push(');
    expect(factory).toContain('__oe_owner.add(');
    expect(factory).toContain('__oe_host.__oe_onPropertyChange(');
    expect(functionText(module, 'createHookOnlyRecipe')).toContain(
      '__oe_onPropertyChange: __oe_host.__oe_onPropertyChange',
    );
  });

  test('A20 a module without the intrinsic forwards no change channel', () => {
    for (const module of [
      compileIsland('lifecycle-no-change', LIFECYCLE_SOURCE),
      compileIsland(
        'lifecycle-no-change-plain',
        SIDECAR + LIFECYCLE_SOURCE_NO_HOOKS.split(SIDECAR)[1]!,
      ),
    ]) {
      expect(module).not.toContain('__oe_onPropertyChange');
    }
  });
});
