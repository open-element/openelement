/**
 * Check that authored onError calls register on the instance and compile away.
 * The compiler guards update sites only when a handler can receive the error.
 */

import { describe, expect, test } from 'vitest';
import {
  compileFunctionModule,
  type FunctionModelModule,
} from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { generateLeafModule } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { GENERATED_ELEMENT_IMPORT_CLASSIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { FacadeErrorCode, OpenElementError } from '../../../protocol/src/errors.ts';
import { onError } from '../../../element/src/index.ts';

import {
  ISLANDS_DIR,
  SIDECAR,
  codes,
  compileIsland,
  site,
} from './generated-element.lifecycle-node-testlib.ts';
import { functionText, occurrences } from './testlib/emitted-function.ts';

/**
 * Whether the module calls the AUTHORED intrinsic `onError(...)`. The compiled
 * channel name `__oe_onError` contains the same letters, so a plain substring
 * check cannot answer this; the lookbehind excludes the `__oe_` prefix.
 */
function callsAuthoredOnError(module: string): boolean {
  return /(?<!__oe_)onError\s*\(/.test(module);
}

/** One root with an env-form error handler, a tracked slot and an event handler. */
const ERROR_SOURCE =
  SIDECAR +
  "import { onError } from '@openelement/element';\n" +
  'function ErrCard(props: { seed: number }) {\n' +
  '  onError((env) => { globalThis.__oeCaught = env.error; });\n' +
  '  return <button onClick={() => { throw new Error("boom"); }}>{props.seed}</button>;\n' +
  '}\n' +
  'export default ErrCard;\n';

/** The same component with the hook statement replaced by a same-line comment. */
const ERROR_SOURCE_NO_HOOKS =
  SIDECAR +
  "import { onError } from '@openelement/element';\n" +
  'function ErrCard(props: { seed: number }) {\n' +
  '  // onError((env) => { globalThis.__oeCaught = env.error; });\n' +
  '  return <button onClick={() => { throw new Error("boom"); }}>{props.seed}</button>;\n' +
  '}\n' +
  'export default ErrCard;\n';

/**
 * A module that already uses ALL THREE older intrinsics plus a tracked slot and
 * a DOM event handler. Its pin is the "adding a fourth admitted name changes no
 * existing module" obligation: not one byte of this output may move.
 */
const THREE_INTRINSICS_SOURCE =
  SIDECAR +
  "import { onConnect, onDispose, onPropertyChange } from '@openelement/element';\n" +
  'function Hooked(props: { seed: number }) {\n' +
  '  const snapshot = props.seed;\n' +
  '  onConnect((env) => { globalThis.__a = env.host; });\n' +
  '  onDispose(() => { globalThis.__b = snapshot; });\n' +
  '  onPropertyChange((event) => { globalThis.__c = event.name; });\n' +
  '  return <button onClick={() => { globalThis.__d = props.seed; }}>{props.seed}</button>;\n' +
  '}\n' +
  'export default Hooked;\n';

describe('compiled onError admission and emitted boundaries', () => {
  test('B1 the intrinsic is erased: the module imports and calls neither onError nor the public entry', () => {
    const module = compileIsland('error-erased', ERROR_SOURCE);
    expect(callsAuthoredOnError(module)).toBe(false);
    expect(module).not.toMatch(/from\s+"@openelement\/element"/);
    expect(module).not.toMatch(/from\s+'@openelement\/element'/);
    // The callback body itself is present — it is erased as a CALL, not dropped.
    expect(module).toContain('__oeCaught');
  });

  test('a module without onError emits no update guard', () => {
    const hooked = compileIsland('unguarded-update', THREE_INTRINSICS_SOURCE);
    expect(hooked).not.toContain('guardUpdate');
    expect(hooked).not.toContain('__oe_onError');
    expect(hooked).not.toContain('__oe_reportError');
    // Without the intrinsic, the subscription receives the unwrapped refresh.
    expect(functionText(hooked, 'Hooked__mount')).toContain(
      '__oe_bindPropWrites(__oe_host, __oe_scope, ["seed"], __oe_refresh',
    );
  });

  test('B5 the SSR producer is byte-identical to the same component without the hook and invokes nothing', () => {
    const hookModule = compileIsland('error-ssr-hook', ERROR_SOURCE);
    const plainModule = compileIsland('error-ssr-plain', ERROR_SOURCE_NO_HOOKS);
    const hookSsr = functionText(hookModule, 'ErrCard__ssr');
    const plainSsr = functionText(plainModule, 'ErrCard__ssr');
    expect(hookSsr).toBe(plainSsr);
    for (const marker of ['__oe_onError', '__oe_reportError', 'guardUpdate', 'onError']) {
      expect(hookSsr, marker).not.toContain(marker);
    }
  });

  // ── admission: positives ────────────────────────────────────────────────

  test('B7 all three admitted callback shapes are accepted (zero-arg, env identifier, env pattern)', () => {
    const source =
      SIDECAR +
      "import { onError } from '@openelement/element';\n" +
      'function Shapes(props: { seed: number }) {\n' +
      '  onError(() => { globalThis.__zero = 1; });\n' +
      '  onError((env) => { globalThis.__ident = env.error; });\n' +
      '  onError(({ error }) => { globalThis.__pattern = error; });\n' +
      '  onError(function (env) { globalThis.__fn = env.error; });\n' +
      '  return <p>{props.seed}</p>;\n' +
      '}\n' +
      'export default Shapes;\n';
    const module = compileIsland('error-shapes', source);
    const factory = functionText(module, '__oe_rootInstance');
    expect(occurrences(factory, '__oe_onError((')).toBe(4);
    expect(callsAuthoredOnError(module)).toBe(false);
  });

  test('B8 an aliased import is followed', () => {
    const source =
      SIDECAR +
      "import { onError as catchIt } from '@openelement/element';\n" +
      'function Aliased(props: { seed: number }) {\n' +
      '  catchIt((env) => { globalThis.__oeCaught = env.error; });\n' +
      '  return <p>{props.seed}</p>;\n' +
      '}\n' +
      'export default Aliased;\n';
    const module = compileIsland('error-alias', source);
    expect(functionText(module, '__oe_rootInstance')).toContain('__oe_onError');
    expect(module).not.toContain('catchIt');
  });

  // ── admission: refusals ─────────────────────────────────────────────────

  test('B10 an indirect reference / type arguments / generator / non-top-level are refused with the existing code', () => {
    const file = `${ISLANDS_DIR}/error-refusals.tsx`;
    const frontendCodes = (source: string): string[] => {
      const front = compileFunctionModule(source, file, {
        importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
        lifecycleAdmission: { admission: 'module' },
      });
      return front.diagnostics.map((diagnostic) => diagnostic.code);
    };
    const importLine = "import { onError } from '@openelement/element';\n";
    const wrap = (statement: string, prefix = ''): string =>
      prefix +
      importLine +
      `function Root(props) {\n  ${statement}\n  return <p>{props.x}</p>;\n}\n`;

    // Indirect reference: an identifier that names a function, not an inline callback.
    expect(frontendCodes(wrap('onError(handler);', 'const handler = () => {};\n'))).toEqual([
      'OEC9042',
    ]);
    // Type arguments are outside the admitted slice.
    expect(frontendCodes(wrap('onError<void>(() => {});'))).toEqual(['OEC9042']);
    // A generator callback is refused.
    expect(frontendCodes(wrap('onError(function* () {});'))).toEqual(['OEC9042']);
    // Arity: zero arguments and two arguments are both refused.
    expect(frontendCodes(wrap('onError();'))).toEqual(['OEC9042']);
    expect(frontendCodes(wrap('onError(() => {}, () => {});'))).toEqual(['OEC9042']);
    // Parameter shape: rest / optional / default / destructuring-with-rest.
    for (const malformed of [
      'onError((...rest) => { globalThis.__x = rest; });',
      'onError((env?) => { globalThis.__x = env; });',
      'onError((env = 1) => { globalThis.__x = env; });',
      'onError(([a]) => { globalThis.__x = a; });',
      'onError((a, b) => { globalThis.__x = a + b; });',
    ]) {
      expect(frontendCodes(wrap(malformed)), malformed).toEqual(['OEC9042']);
    }
    // `async` is outside the slice, exactly like the other three names.
    expect(frontendCodes(wrap('onError(async () => {});'))).toEqual(['OEC9042']);

    // NON-TOP-LEVEL placement: inside a nested block/expression it is not a
    // direct setup statement. Since `16b-ER` a top-level `if` is read as an
    // early-return guard, so this shape refuses at the guarded block with the
    // guard form code instead of the generic statement code — still a
    // source-located refusal at the authored statement.
    expect(
      frontendCodes(
        importLine +
          'function Root(props) {\n' +
          '  if (props.x) { onError(() => {}); }\n' +
          '  return <p>{props.x}</p>;\n' +
          '}\n',
      ),
    ).toEqual(['OEC9042']);
    // Statement-level but not a call at all: unchanged grammar refusal. (A
    // `const hook = onError;` declaration is NOT a refusal — it is an ordinary
    // setup local reading a value, exactly as it is for the other three names.)
    expect(frontendCodes(wrap('onError;'))).toEqual(['OEC9041']);
  });

  test('B11 a wrong specifier / a local shadow / no lifecycle admission is NOT the intrinsic', () => {
    const file = `${ISLANDS_DIR}/error-provenance.tsx`;
    const frontendCodes = (
      source: string,
      admission: { admission: 'root'; root: string } | { admission: 'module' } | undefined,
    ): string[] => {
      const front = compileFunctionModule(source, file, {
        importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
        ...(admission === undefined ? {} : { lifecycleAdmission: admission }),
      });
      return front.diagnostics.map((diagnostic) => diagnostic.code);
    };
    const statement = 'onError(() => { globalThis.__x = 1; });';
    // A same-named import from a DIFFERENT module.
    expect(
      frontendCodes(
        "import { onError } from 'somewhere-else';\n" +
          `function Root(props) {\n  ${statement}\n  return <p>{props.x}</p>;\n}\n`,
        { admission: 'root', root: 'Root' },
      ),
    ).toEqual(['OEC9041']);
    // A local declaration shadowing the name.
    expect(
      frontendCodes(
        'function onError(cb: () => void) { cb(); }\n' +
          `function Root(props) {\n  ${statement}\n  return <p>{props.x}</p>;\n}\n`,
        { admission: 'root', root: 'Root' },
      ),
    ).toEqual(['OEC9041']);
    // No lifecycle admission (function pages, hostless leaves, the facts
    // projection): the statement grammar is untouched.
    expect(
      frontendCodes(
        "import { onError } from '@openelement/element';\n" +
          `function Root(props) {\n  ${statement}\n  return <p>{props.x}</p>;\n}\n`,
        undefined,
      ),
    ).toEqual(['OEC9041']);
    // A namespace member is not a value-position identifier binding.
    expect(
      frontendCodes(
        "import * as element from '@openelement/element';\n" +
          `function Root(props) {\n  element.onError(() => { globalThis.__x = 1; });\n  return <p>{props.x}</p>;\n}\n`,
        { admission: 'root', root: 'Root' },
      ),
    ).toEqual(['OEC9041']);
  });

  test('B12 placement outside the admitted body shapes fails closed at the AUTHORED span', () => {
    // The frontend admits the intrinsic module-wide; the GENERATOR owns
    // placement. A depth>=2 / recipe / non-retained target has no lifecycle
    // owner and must not silently drop the handler.
    const source =
      SIDECAR +
      "import { onError } from '@openelement/element';\n" +
      'function Leaf(props: { seed: number }) {\n' +
      '  onError(() => { globalThis.__x = 1; });\n' +
      '  return <p>{props.seed}</p>;\n' +
      '}\n' +
      'function Root(props: { seed: number }) {\n' +
      '  const recipe = <Leaf seed={props.seed} />;\n' +
      '  return <div>{recipe}</div>;\n' +
      '}\n' +
      'export default Root;\n';
    const fact = site('error-placement');
    try {
      compileGeneratedElementIfAdmitted(source, fact.file, { site: fact.site });
      throw new Error('expected the non-retained placement to fail closed');
    } catch (error) {
      expect(codes(error)).toContain('OEIR_LEAF_INVALID_ARTIFACT');
    }
  });

  test('B13 a ROOT signal resource read inside the callback is admitted (ADR-0183 D-4)', () => {
    const source =
      SIDECAR +
      "import { onError, signal } from '@openelement/element';\n" +
      'function SignalError(props: { seed: number }) {\n' +
      '  const count = signal(0);\n' +
      '  onError(() => { globalThis.__count = count.value; });\n' +
      '  return <p>{props.seed}</p>;\n' +
      '}\n' +
      'export default SignalError;\n';
    const fact = site('error-host-binding');
    const compiled = compileGeneratedElementIfAdmitted(source, fact.file, { site: fact.site });
    expect(compiled).not.toBeNull();
    expect(compiled!.code).toContain('const count = signal((');
  });

  test('B14 a model compiled with the root marker but generated without the option never drops the handler', () => {
    const source =
      SIDECAR +
      "import { onError } from '@openelement/element';\n" +
      'function Direct(props: { seed: number }) {\n' +
      '  onError(() => { globalThis.__x = 1; });\n' +
      '  return <p>{props.seed}</p>;\n' +
      '}\n' +
      'export default Direct;\n';
    const front: FunctionModelModule = compileFunctionModule(source, '/proj/src/direct.tsx', {
      importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
      lifecycleAdmission: { admission: 'root', root: 'Direct' },
    }).module!;
    const leaf = generateLeafModule(front);
    expect(leaf.module).toBeNull();
    expect(leaf.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      'OEIR_LEAF_INVALID_ARTIFACT',
    ]);
  });

  test('B15 the standalone public import fails closed outside the compiler (no new error code)', () => {
    let thrown: unknown;
    try {
      onError(() => undefined);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(OpenElementError);
    expect((thrown as OpenElementError).code).toBe(FacadeErrorCode.JSX_OUTSIDE_COMPILER);
    expect((thrown as OpenElementError).phase).toBe('build');
    expect((thrown as OpenElementError).message).toContain('onError');
  });
});
