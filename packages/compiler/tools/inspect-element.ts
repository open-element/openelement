// Build-time metadata for manifest tooling. Never included in the runtime package.
import ts from 'typescript';
import { CompiledElementError } from '../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import {
  compileParsedFunctionModule,
  type FunctionModelComponent,
  type FunctionModelElement,
  type FunctionModelNode,
  type FunctionModelRecipe,
} from '../src/internal/compiler/semantic-core/function-frontend.ts';
import { typescriptParser } from '../src/internal/compiler/semantic-core/parse-module.ts';
import {
  compileParsedGeneratedElementIfAdmitted,
  type CompiledGeneratedElement,
} from '../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import {
  GENERATED_ELEMENT_DIAGNOSTIC,
  GENERATED_ELEMENT_IMPORT_CLASSIFIER,
} from '../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import {
  admitGeneratedElementSite,
  findDefaultExport,
} from '../src/internal/compiler/semantic-ir/generated-element/site.ts';

export interface GeneratedElementRefusal {
  readonly code: string;
  readonly message: string;
  readonly file: string;
  readonly line: number;
  readonly column: number;
}

function refusal(
  code: string,
  message: string,
  file: string,
  line = 1,
  column = 1,
): GeneratedElementRefusal {
  return { code, message, file, line, column };
}

function staticAttribute(element: FunctionModelElement, name: string): string | null {
  for (const attribute of element.attributes) {
    if (attribute.name !== name || attribute.kind !== 'static') continue;
    return attribute.value;
  }
  return null;
}

function hasDynamicAttribute(element: FunctionModelElement, name: string): boolean {
  return element.attributes.some(
    (attribute) => attribute.name === name && attribute.kind === 'dynamic',
  );
}

interface SlotAndPartNames {
  readonly slots: string[];
  readonly cssParts: string[];
}

/**
 * Collect slot and CSS-part NAMES from the root component's lowered JSX model.
 *
 * Dynamic names and synthesized descriptions are excluded.
 */
function collectSlotAndPartNames(component: FunctionModelComponent): SlotAndPartNames {
  const slots: string[] = [];
  const cssParts: string[] = [];
  const seenSlots = new Set<string>();
  const seenParts = new Set<string>();
  const addSlots = (element: FunctionModelElement): void => {
    if (element.tag !== 'slot') return;
    // A dynamic `name={…}` cannot be a manifest slot name; skip it.
    if (!hasDynamicAttribute(element, 'name')) {
      const name = (staticAttribute(element, 'name') ?? '').trim();
      if (!seenSlots.has(name)) {
        seenSlots.add(name);
        slots.push(name);
      }
    }
  };
  const addParts = (element: FunctionModelElement): void => {
    const part = staticAttribute(element, 'part');
    if (part === null) return;
    for (const name of part.trim().split(/\s+/)) {
      if (name === '' || seenParts.has(name)) continue;
      seenParts.add(name);
      cssParts.push(name);
    }
  };
  const visit = (node: FunctionModelNode): void => {
    switch (node.kind) {
      case 'element':
        addSlots(node);
        addParts(node);
        for (const child of node.children) visit(child);
        return;
      case 'fragment':
        for (const child of node.children) visit(child);
        return;
      case 'condition':
        for (const child of node.consequent) visit(child);
        for (const child of node.alternate ?? []) visit(child);
        return;
      case 'list':
        for (const child of node.template) visit(child);
        return;
      // text/dynamic-text/component-ref/insertion-site/children-projection
      // carry no intrinsic slot/part declaration of THIS component.
      default:
        return;
    }
  };
  const visitRecipe = (recipe: FunctionModelRecipe): void => {
    if (recipe.target.kind === 'fragment') {
      for (const child of recipe.target.children) visit(child);
      return;
    }
    visit(recipe.target);
  };
  for (const root of component.roots) visit(root);
  for (const recipe of component.recipes) visitRecipe(recipe);

  // The default slot is listed first; the remaining names keep authored order.
  const ordered = slots.includes('') ? ['', ...slots.filter((name) => name !== '')] : [...slots];
  return { slots: ordered, cssParts };
}

export function inspectElement(input: { source: string; file: string; tag: string }) {
  const parsed = typescriptParser.parseModule(input.source, input.file);
  if (parsed.syntaxDiagnostics.length > 0) {
    return {
      kind: 'refused' as const,
      diagnostics: parsed.syntaxDiagnostics.map((diagnostic) => {
        const position = parsed.sourceFile.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
        return refusal(
          'OEC9000',
          ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
          parsed.sourceFile.fileName || input.file,
          position.line + 1,
          position.character + 1,
        );
      }),
    };
  }

  const defaultExport = findDefaultExport(parsed.sourceFile);
  if (defaultExport === null || defaultExport.kind !== 'local-function') {
    // Structural opt-outs (no default export, class/expression/anonymous
    // default) are not modules this lane owns.
    return { kind: 'declined' as const };
  }

  const siteAdmission = admitGeneratedElementSite(parsed.sourceFile, { tag: input.tag });
  if (siteAdmission.kind === 'declined') return { kind: 'declined' as const };
  if (siteAdmission.kind === 'refused') {
    return {
      kind: 'refused' as const,
      diagnostics: siteAdmission.diagnostics.map((diagnostic) =>
        refusal(
          diagnostic.code,
          diagnostic.message,
          diagnostic.span.file,
          diagnostic.span.line,
          diagnostic.span.column,
        ),
      ),
    };
  }
  const admission = siteAdmission.admission;

  // S2-07: the SAME parse feeds the frontend and the lane entry. The lane
  // entry below receives this frontend through the internal `precomputed`
  // channel, so one component module is parsed exactly once.
  const frontend = compileParsedFunctionModule(parsed, {
    importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
    // The lane entry compiles with the SAME module-wide lifecycle admission;
    // the facts projection must mirror it or a component with admitted hooks
    // would be refused here while the build accepts it.
    lifecycleAdmission: { admission: 'module' },
  });
  if (frontend.module === null) {
    return {
      kind: 'refused' as const,
      diagnostics: frontend.diagnostics.map((diagnostic) =>
        refusal(
          diagnostic.code,
          diagnostic.message,
          diagnostic.file ?? input.file,
          diagnostic.line ?? 1,
          diagnostic.character ?? 1,
        ),
      ),
    };
  }
  const root: FunctionModelComponent | undefined = frontend.module.components.find(
    (component) => component.name === admission.componentName,
  );
  if (root === undefined) {
    const span = admission.defaultExportSpan;
    return {
      kind: 'refused' as const,
      diagnostics: [
        refusal(
          GENERATED_ELEMENT_DIAGNOSTIC.NOT_A_COMPONENT,
          `the default export "${admission.componentName}" is a function, but the function ` +
            'frontend did not admit it as a component (a component returns JSX)',
          span.file,
          span.line,
          span.column,
        ),
      ],
    };
  }

  let emitted: CompiledGeneratedElement | null;
  try {
    emitted = compileParsedGeneratedElementIfAdmitted(parsed, frontend, input.file, {
      site: { tag: input.tag },
    });
  } catch (error) {
    if (!(error instanceof CompiledElementError)) throw error;
    return {
      kind: 'refused' as const,
      diagnostics: error.diagnostics.map((diagnostic) =>
        refusal(
          diagnostic.code,
          diagnostic.message,
          diagnostic.file ?? input.file,
          diagnostic.line ?? 1,
          diagnostic.character ?? 1,
        ),
      ),
    };
  }
  if (emitted === null) {
    // The lane declined a module whose admission already succeeded; defensive
    // closure so a lane ownership change cannot silently produce a declaration.
    return { kind: 'declined' as const };
  }
  return {
    kind: 'admitted' as const,
    sourceFile: parsed.sourceFile,
    declaration: defaultExport.node,
    properties: admission.properties,
    root: admission.root,
    styles: admission.styles,
    declaresStyles: admission.declaresStyles,
    code: emitted.code,
    ssrHostExport: emitted.ssrHostExport,
    ...collectSlotAndPartNames(root),
  };
}
