/** Component-package validator cases and byte-identity capture. */

import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import {
  componentManifestRows,
  readComponentManifest,
  validateComponentPackage,
} from '../../src/internal/compiler/semantic-ir/generated-element/component-package.ts';
import { stableJson } from './semantic-ir.byte-identity-artifacts.ts';
import type { CaseArtifacts, CorpusCase } from './semantic-ir.byte-identity-testlib.ts';

const PACKAGE_PHASE_DECLARATIONS = `function Leaf__mount() {}
function __oe_recipeClaim_Leaf() {}
export function Leaf__ssr() {}
`;
const PACKAGE_FROZEN_ENTRY = `export const __oe_component_Leaf = Object.freeze({
  mount: Leaf__mount,
  claim: __oe_recipeClaim_Leaf,
  ssr: Leaf__ssr,
  source: "src/leaf.tsx#Leaf",
});
`;
const PACKAGE_MODULE_TEXT = `${PACKAGE_PHASE_DECLARATIONS}${PACKAGE_FROZEN_ENTRY}`;
const PACKAGE_MODULE_SPECIFIER = '@acme/leaf-kit/leaf';
const PACKAGE_NAME = '@acme/leaf-kit';
const PACKAGE_VERSION = '1.0.0';
const PACKAGE_RUNTIME_VERSION = '1.0.0-alpha.16';

/** The canonical green manifest the validator must accept. */
const PACKAGE_GREEN_MANIFEST = {
  schemaVersion: 1,
  abiVersion: 1,
  packageName: PACKAGE_NAME,
  packageVersion: PACKAGE_VERSION,
  runtime: { package: '@openelement/element', version: PACKAGE_RUNTIME_VERSION },
  components: [
    {
      module: PACKAGE_MODULE_SPECIFIER,
      export: 'Leaf',
      entry: '__oe_component_Leaf',
      phases: ['mount', 'claim', 'ssr'],
      source: 'src/leaf.tsx#Leaf',
      styles: ['./styles/leaf.css'],
      classCandidates: ['leaf'],
    },
  ],
} as const;

/** The same document with a declared entry the module does not export. */
const PACKAGE_BAD_MANIFEST = {
  ...PACKAGE_GREEN_MANIFEST,
  components: [{ ...PACKAGE_GREEN_MANIFEST.components[0], entry: '__oe_component_Missing' }],
} as const;

export const COMPONENT_PACKAGE_CORPUS: readonly CorpusCase[] = [
  {
    name: 'component-package-green',
    lane: 'component-package',
    file: '/proj/app/packages/leaf-kit.ts',
    source: PACKAGE_MODULE_TEXT,
  },
  {
    name: 'component-package-row-mismatch',
    lane: 'component-package',
    file: '/proj/app/packages/leaf-kit-bad.ts',
    source: PACKAGE_MODULE_TEXT,
  },
];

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
