/**
 * The derived CEM generator (ADR-0189 split of qualify.ts): classify the
 * compiled SSR capability of one corpus component and regenerate the
 * deterministic CEM artifact from the canonical corpus. The corpus stays the
 * only hand-written truth; this module owns the derived form.
 */
import type {
  CustomElementDeclaration,
  CustomElementField,
  JavaScriptModule,
} from 'custom-elements-manifest';
import type {
  InteropCemManifest,
  InteropComponent,
  InteropFramework,
  SsrCapabilityDecision,
} from './corpus-schema.ts';

export function classifySsrCapability(capability: unknown): SsrCapabilityDecision {
  if (capability === 'ssr' || capability === 'ssr+client') {
    return {
      renderPath: 'ssr+client',
      code: 'OEI1000',
      message: 'validated SSR capability permits the ssr+client path',
    };
  }
  if (capability === 'client-only') {
    return {
      renderPath: 'client-only',
      code: 'OEI2000',
      message: 'client-only capability is explicit; no SSR output is claimed',
    };
  }
  return {
    renderPath: 'client-only',
    code: 'OEI2001',
    message:
      `unknown SSR capability ${JSON.stringify(capability)}; fail closed to client-only ` +
      'without a compatibility fallback',
  };
}

const SUPERCLASS_BY_FRAMEWORK: Record<InteropFramework, string> = {
  native: 'HTMLElement',
  lit: 'LitElement',
  fast: 'FASTElement',
  stencil: 'IonButton',
};

/**
 * Regenerate the compiler-facing CEM artifact from the canonical corpus,
 * typed and shaped by the upstream CEM schema (npm:custom-elements-manifest):
 * members use the upstream `reflects` field and every member `attribute` is
 * cross-listed in the declaration's `attributes` array, as the upstream
 * schema requires. corpus.json is the single source of truth; the CEM (named
 * by the corpus `cem` field, e.g. compiler-output.cem.json) is derived
 * evidence and is never committed.
 *
 * The upstream analyzer (@custom-elements-manifest/analyzer) is deliberately
 * NOT used for this generation: the corpus is synthetic, the analyzer expects
 * real per-framework source files (plus framework plugins for FAST/Stencil
 * and JSDoc annotations for slots/cssParts/events), and its output is not
 * byte-deterministic across versions — all incompatible with a canonical
 * corpus whose derived artifact must be reproducible on every run.
 */
export function generateCemManifest(components: readonly InteropComponent[]): InteropCemManifest {
  const modules: JavaScriptModule[] = components.map((component) => {
    const member: CustomElementField = {
      kind: 'field',
      name: component.property,
      type: {
        text: component.property === 'disabled' ? 'boolean' : 'string',
      },
      attribute: component.attribute,
      reflects: true,
    };
    const declaration: CustomElementDeclaration = {
      kind: 'class',
      name: component.className,
      customElement: true,
      tagName: component.tag,
      superclass: { name: SUPERCLASS_BY_FRAMEWORK[component.framework] },
      members: [member],
      attributes: [{ name: component.attribute, fieldName: component.property }],
      events: [{ name: component.event, type: { text: 'CustomEvent' } }],
      slots: [{ name: '', description: 'Default content slot' }],
      cssParts: [{ name: component.cssPart }],
    };
    return {
      kind: 'javascript-module',
      path: `./${component.framework}.ts`,
      declarations: [declaration],
    };
  });
  return {
    $schema:
      'https://raw.githubusercontent.com/webcomponents/custom-elements-manifest/main/schema.json',
    schemaVersion: '1.0.0',
    modules,
  };
}

/**
 * Load and validate the deterministic interop corpus, then regenerate and
 * validate its derived CEM artifact.
 */
