/**
 * Compile function components into a private model and an expression registry.
 * The builder owns per-module state and delegates to the expression, lifecycle,
 * declaration and node passes. Code generation consumes the model in memory.
 * Resolver and lowering refusals retain their original codes in OEC diagnostics.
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
import { detectReactiveSnapshotWarnings } from './reactive-snapshot-warnings.ts';
import { resolveModule } from './scope-resolution.ts';
import { type ParsedModule, typescriptParser } from './parse-module.ts';
import type { CompilerDiagnostic } from './diagnostics/index.ts';
import type { FunctionFrontendOptions, FunctionFrontendResult } from './function-model.ts';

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
 * Return the component model and expression registry or source-located diagnostics.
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
    fromRefusal(diagnostic),
  );
  if (diagnostics.length > 0) return { module: null, diagnostics };

  const builder = new FunctionFrontendBuilder(
    sourceFile,
    resolved,
    options.lifecycleAdmission,
    options.resolveTypeModule,
  );
  const module = builder.build(components);
  if (module === null) return { module: null, diagnostics: builder.diagnosticsView() };
  const warnings = detectReactiveSnapshotWarnings(module, resolved);
  return {
    module,
    resolved,
    diagnostics: [],
    ...(warnings.length === 0 ? {} : { warnings }),
  };
}
