/**
 * M03-I-4 — production function-component frontend (Alpha16a, compiler-private).
 *
 * This is the **parallel entry** for the function-component authoring model: it
 * does not wrap, call or modify the Alpha15 class frontend (`compile.ts` →
 * `lower-program.ts` → `emit-program.ts` → `emit-module.ts`), emits **no Part
 * Program v2**, no `__partProgram`, no module ABI v2 and no generated module.
 * The class frontend stays the default production behaviour for Alpha16a and
 * the regression baseline until the Alpha16b retirement; there is no adapter
 * between the two frontends (approved P-5).
 *
 * The pipeline consumes the merged M03 slices:
 * - A1 `resolveModule` — lexical scopes, binding identity/value kinds, reads,
 *   captures, dependencies and the module-level diagnostic surface;
 * - A2 `createExpressionRegistry` — Route 3 marked-print lowering, recipe
 *   references, node-start anchors and expression source-map segments;
 * - A3 `type-erasure` (inside A2) — TypeScript-only syntax stripping.
 *
 * What this module produces is a compiler-private component model plus the
 * per-compilation `ExpressionRegistry` sidecar; M05/M06 consume the model for
 * codegen, M04 consumes captures/owners. Nothing here is serialized, exported
 * from the package entry, or written to disk.
 *
 * The frontend's implementation was split into sibling modules in the Alpha18
 * bigpass-l2 pass and this module keeps the SAME exported surface: the model
 * vocabulary is re-exported from `function-model.ts`, and the builder's passes
 * live under `function-frontend-{expressions,lifecycle,declarations,nodes}.ts`.
 * The builder state machine itself is `function-frontend-builder.ts`.
 *
 * Diagnostics dialect: the frontend speaks the compiler's OEC dialect
 * (`CompilerDiagnostic`: code, message, file, line, character, start, end) so
 * the Alpha15 parity harness can compare it field-for-field with the class
 * frontend. Shared admission/security rules reuse the canonical predicates
 * instead of a second table: `forbiddenSinkReason` from
 * `@openelement/protocol/forbidden-sinks`, `isSafeAttributeName` from
 * `analyze-module.ts`, and `classifyIntrinsicAttribute` from
 * `attribute-classification.ts`.
 *
 * The five A1-A3 provisional `OEIR_*` codes stay compiler-private: this
 * frontend wraps any resolver/lowering refusal in `OEC9043` and keeps the
 * original code in the message for traceability. A4a is the diagnostics half
 * of the M03 exit evidence; source-map/security parity matrices and the M03
 * ledger flip are M03-I-4b.
 */

import ts from 'typescript';
import { CODES, isComponentShape } from './component-body-grammar.ts';
import { diagnosticAt } from './diagnostics/index.ts';
import {
  ANONYMOUS_RECIPE_DEFAULT,
  anonymousDefaultFunction,
  fromRefusal,
} from './function-frontend-support.ts';
import type { ComponentCandidate } from './function-frontend-support.ts';
import { FunctionFrontendBuilder } from './function-frontend-builder.ts';
import { resolveModule } from './scope-resolution.ts';
import { type ParsedModule, typescriptParser } from './parse-module.ts';
import type { CompilerDiagnostic } from './diagnostics/index.ts';
import type { FunctionFrontendOptions, FunctionFrontendResult } from './function-model.ts';

// The model vocabulary is the frontend's original exported surface; every name
// moved to `function-model.ts` is re-exported here so importers keep the SAME
// specifier (`./function-frontend.ts`).
export type * from './function-model.ts';

function discoverComponents(
  sourceFile: ts.SourceFile,
  admitAnonymousDefault: boolean,
): ComponentCandidate[] {
  const candidates: ComponentCandidate[] = [];
  for (const statement of sourceFile.statements) {
    const anonymous = admitAnonymousDefault ? anonymousDefaultFunction(statement) : undefined;
    if (anonymous !== undefined) {
      candidates.push({ name: ANONYMOUS_RECIPE_DEFAULT, node: anonymous });
      continue;
    }
    if (ts.isFunctionDeclaration(statement) && statement.body !== undefined && statement.name) {
      candidates.push({ name: statement.name.text, bindingName: statement.name, node: statement });
      continue;
    }
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name)) continue;
      const initializer = declaration.initializer;
      if (
        initializer !== undefined &&
        (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
      ) {
        candidates.push({
          name: declaration.name.text,
          bindingName: declaration.name,
          node: initializer,
        });
      }
    }
  }
  return candidates;
}

/**
 * Compile one authored module with the function-component frontend.
 *
 * Parallel entry, compiler-private: returns the component model plus the
 * expression sidecar, or the source-located OEC diagnostics that failed the
 * compile closed. It never calls the class frontend and emits no Part Program.
 */
export function compileFunctionModule(
  source: string,
  fileName: string,
  options: FunctionFrontendOptions = {},
  admitAnonymousDefault = false,
): FunctionFrontendResult {
  return compileParsedFunctionModule(
    typescriptParser.parseModule(source, fileName),
    options,
    admitAnonymousDefault,
  );
}

/** Compile the same parsed module that the host used for lane admission. */
export function compileParsedFunctionModule(
  { sourceFile, syntaxDiagnostics }: ParsedModule,
  options: FunctionFrontendOptions = {},
  admitAnonymousDefault = false,
): FunctionFrontendResult {
  if (syntaxDiagnostics.length > 0) {
    return {
      module: null,
      diagnostics: syntaxDiagnostics.map((diagnostic) => {
        const start = diagnostic.start ?? 0;
        const end = start + (diagnostic.length ?? 0);
        const position = sourceFile.getLineAndCharacterOfPosition(start);
        return {
          code: 'OEC9000',
          message: ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '),
          file: sourceFile.fileName,
          line: position.line + 1,
          character: position.character + 1,
          start,
          end,
        };
      }),
    };
  }

  const candidates = discoverComponents(sourceFile, admitAnonymousDefault);
  const components = candidates.filter(isComponentShape);
  if (components.length === 0) {
    return {
      module: null,
      diagnostics: [
        diagnosticAt(
          sourceFile,
          sourceFile,
          CODES.shape,
          'no function component found (a top-level function or arrow returning JSX is required)',
        ),
      ],
    };
  }

  const resolved = resolveModule(sourceFile, {
    components: components.map((candidate) => candidate.node),
    ...(options.importClassifier === undefined
      ? {}
      : { importClassifier: options.importClassifier }),
  });
  const diagnostics: CompilerDiagnostic[] = resolved.diagnostics.map((diagnostic) =>
    fromRefusal(sourceFile, diagnostic),
  );
  if (diagnostics.length > 0) return { module: null, diagnostics };

  const builder = new FunctionFrontendBuilder(
    sourceFile,
    resolved,
    options.lifecycleAdmission,
    options.resolveTypeModule,
  );
  const module = builder.build(components);
  return module === null
    ? { module: null, diagnostics: builder.diagnosticsView() }
    : { module, resolved, diagnostics: [] };
}
