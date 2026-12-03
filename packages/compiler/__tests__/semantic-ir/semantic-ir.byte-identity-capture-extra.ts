/**
 * Byte-identity capture for the wave-5 prototype lanes (M02 IR builder, M05
 * leaf-codegen) and the ADR-0186 component-package validator. Split out of
 * `semantic-ir.byte-identity-testlib.ts` (test-ceiling split); the testlib's
 * `captureCase` dispatches here.
 */

import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import { buildSemanticIr } from '../../src/internal/compiler/semantic-ir/build.ts';
import { generateLeafRecipe } from '../../src/internal/compiler/semantic-ir/leaf-codegen/generate.ts';
import {
  componentManifestRows,
  readComponentManifest,
  validateComponentPackage,
} from '../../src/internal/compiler/semantic-ir/generated-element/component-package.ts';
import { stableJson } from './semantic-ir.byte-identity-artifacts.ts';
import {
  PACKAGE_BAD_MANIFEST,
  PACKAGE_GREEN_MANIFEST,
  PACKAGE_MODULE_SPECIFIER,
  PACKAGE_NAME,
  PACKAGE_RUNTIME_VERSION,
  PACKAGE_VERSION,
} from './semantic-ir.byte-identity-corpus-prototypes.ts';
import type { CaseArtifacts, CorpusCase } from './semantic-ir.byte-identity-testlib.ts';

export function capturePrototypeIr(corpusCase: CorpusCase): CaseArtifacts {
  const result = buildSemanticIr(corpusCase.source, corpusCase.file);
  return { ir: stableJson({ diagnostics: result.diagnostics, component: result.component }) };
}

/**
 * The M05 prototype lane: the leaf recipe's declarations and diagnostics,
 * generated from the M02 model through the one prototype entry.
 */
export function capturePrototypeLeaf(corpusCase: CorpusCase): CaseArtifacts {
  const ir = buildSemanticIr(corpusCase.source, corpusCase.file);
  if (ir.component === null) {
    return { ir: stableJson({ diagnostics: ir.diagnostics, component: null }) };
  }
  const generated = generateLeafRecipe(ir.component);
  return {
    ir: stableJson({ diagnostics: ir.diagnostics, component: 'admitted' }),
    leafRecipe: stableJson({
      recipe: generated.recipe,
      diagnostics: generated.diagnostics,
    }),
  };
}

/**
 * The ADR-0186 component-package validator lane: one green document whose
 * manifest, rows and artifact witness pass, and one document whose declared
 * entry the shipped module does not carry. The captured artifact is the
 * accepted rows (green) or the one coded diagnostic (red).
 */
export function captureComponentPackage(corpusCase: CorpusCase): CaseArtifacts {
  const manifest =
    corpusCase.name === 'component-package-green' ? PACKAGE_GREEN_MANIFEST : PACKAGE_BAD_MANIFEST;
  const facts = {
    packageName: PACKAGE_NAME,
    packageVersion: PACKAGE_VERSION,
    runtimeVersion: PACKAGE_RUNTIME_VERSION,
  };
  try {
    const rows = validateComponentPackage({
      manifest,
      moduleSpecifier: PACKAGE_MODULE_SPECIFIER,
      moduleText: corpusCase.source,
      ...facts,
      runtimeRoot: '/consumer/node_modules/@openelement/element',
    });
    const read = readComponentManifest(manifest, facts);
    return {
      packageRows: stableJson({
        rows,
        manifest: read,
        moduleRows: componentManifestRows(read, PACKAGE_MODULE_SPECIFIER),
      }),
    };
  } catch (error) {
    if (!(error instanceof CompiledElementError)) throw error;
    return {
      packageDiagnostics: stableJson({
        codes: error.diagnostics.map((diagnostic) => diagnostic.code),
        diagnostics: error.diagnostics,
      }),
    };
  }
}
