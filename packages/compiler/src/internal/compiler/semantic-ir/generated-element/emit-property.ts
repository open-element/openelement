/**
 * The descriptor's `properties` rows and their module-level fresh-literal
 * default factories: the one place the emitted descriptor table is spelled.
 *
 * Split out of `emit.ts` (Alpha18 wave 5) as a verbatim move; the entry
 * re-exports this module's surface unchanged.
 */

import { quoteGeneratedJavaScriptValue } from '../../semantic-core/codegen-literals.ts';
import type { GeneratedElementDefaultGraph, GeneratedElementPlatformProperty } from './contract.ts';

/** Render one admitted literal default graph as JavaScript source. */
function renderDefaultGraph(graph: GeneratedElementDefaultGraph): string {
  if (graph === null) return 'null';
  // Authored default strings and keys are embedded in generated JavaScript:
  // use the one compiler code-literal boundary (JSON.stringify plus the
  // script-context escapes), never a bare JSON.stringify (CodeQL
  // js/bad-code-sanitization; M09-2c helper).
  if (typeof graph === 'string') return quoteGeneratedJavaScriptValue(graph);
  if (typeof graph === 'number' || typeof graph === 'boolean') return String(graph);
  if (Array.isArray(graph)) {
    return `[${graph.map((entry) => renderDefaultGraph(entry)).join(', ')}]`;
  }
  const entries = Object.entries(graph as Readonly<Record<string, GeneratedElementDefaultGraph>>);
  return `{ ${entries
    .map(([key, value]) => `${quoteGeneratedJavaScriptValue(key)}: ${renderDefaultGraph(value)}`)
    .join(', ')} }`;
}

interface PropertyEmission {
  /** Module-level fresh-literal default factories (array/object rows). */
  readonly factoryLines: readonly string[];
  /** The descriptor row lines, including the trailing `,` on each row. */
  readonly rowLines: readonly string[];
  /** New module-scope identifiers the factory lines declare. */
  readonly identifiers: readonly string[];
  /** True when at least one non-primitive row needs the SSR props resolver. */
  readonly usesPropsResolver: boolean;
  /**
   * True when at least one descriptor row has an attribute channel. Only then
   * does the emitted host producer need the canonical attribute projection from
   * the seeded record (M11-2 SSR->claim parity); a module without attribute rows
   * keeps the pre-slice wrapper bytes exactly.
   */
  readonly hasAttributeRows: boolean;
  /**
   * The host producer must consume the seeder's merged attribute pairs, which
   * happens for THREE reasons: the descriptor has an attribute-backed row (the
   * M11-2 canonical projection), a JSON-seedable non-primitive row (D-18c) whose
   * seed travels as one shell-owned host attribute, or — since the 2026-11-23
   * ADR-0181 A5 amendment — a PROPERTY-ONLY PRIMITIVE row, which has no attribute
   * pair of its own and reaches the claim on that same seed. The predicate is the
   * seeder's own ("any row the JSON seed may carry"), restated here because the
   * compiler cannot import the shell; a descriptor whose only row is a
   * property-only `trustedHtml` brand (the one row type the seed excludes) still
   * emits no attribute seed, keeping those bytes unchanged.
   */
  readonly emitsHostAttributeSeed: boolean;
}

/**
 * The descriptor's `properties` rows, byte-for-byte.
 *
 * Primitive and trustedHtml rows spell the value directly (trustedHtml carries
 * the literal HTML string; the shell brands it per materialisation). Array and
 * object rows emit ONE module-level fresh-literal factory each and the row
 * references that factory name, so the descriptor never holds a mutable shared
 * default graph: the shell calls it once per element instance and the SSR
 * resolver once per render. A module with no table keeps `properties: []`
 * exactly as M09-1a.
 */
export function buildPropertyEmission(
  properties: readonly GeneratedElementPlatformProperty[],
): PropertyEmission {
  if (properties.length === 0) {
    return {
      factoryLines: [],
      rowLines: ['  properties: [],'],
      identifiers: [],
      usesPropsResolver: false,
      hasAttributeRows: false,
      emitsHostAttributeSeed: false,
    };
  }
  const factoryLines: string[] = [];
  const identifiers: string[] = [];
  let usesPropsResolver = false;
  const rows = properties.map((property, index) => {
    const attribute = property.attribute === null ? 'null' : JSON.stringify(property.attribute);
    let defaultValue = '';
    if (property.type === 'array' || property.type === 'object') {
      const factoryName = `__oePropertyDefault${index}`;
      identifiers.push(factoryName);
      factoryLines.push(
        `const ${factoryName} = () => (${renderDefaultGraph(property.defaultGraph!)});`,
      );
      defaultValue = factoryName;
      usesPropsResolver = true;
    } else if (property.parameterDefault === true) {
      defaultValue = '() => undefined';
    } else if (property.type === 'trustedHtml') {
      defaultValue = quoteGeneratedJavaScriptValue(property.default);
      usesPropsResolver = true;
    } else {
      defaultValue = quoteGeneratedJavaScriptValue(property.default);
    }
    return (
      `    { name: ${JSON.stringify(property.name)}, attribute: ${attribute}, ` +
      `type: ${JSON.stringify(property.type)}, reflect: ${String(property.reflect)}, ` +
      `default: ${defaultValue} },`
    );
  });
  return {
    factoryLines,
    rowLines: ['  properties: [', ...rows, '  ],'],
    identifiers,
    usesPropsResolver,
    hasAttributeRows: properties.some((property) => property.attribute !== null),
    // Every declared row reaches the claim on one of the seed's channels (the
    // canonical attribute projection for an attribute-backed row, and the JSON
    // seed for an `array`/`object` row or — since the 2026-11-23 ADR-0181 A5
    // amendment — for a property-only PRIMITIVE row) — EXCEPT an
    // `attribute: null` `trustedHtml` brand, which the seed structurally
    // excludes (a brand cannot be rebuilt from JSON). A brand-only descriptor
    // therefore keeps its pre-amendment bytes with no seeder call.
    emitsHostAttributeSeed: properties.some(
      (property) => property.attribute !== null || property.type !== 'trustedHtml',
    ),
  };
}

/**
 * Append the M09-1a CE tail to one generated leaf module./**
 * Append the M09-1a CE tail to one generated leaf module.
 *
 * `site` null is the hostless case: the result is byte-identical to
 * `generateLeafModule`'s (the proof in `generated-element.emitter.test.ts`).
 * The admission gates that read the authored AST live in `site.ts`; this
 * function is the text stage and refuses only emitter invariants.
 */
