/**
 * SVG subtrees in the generated-element lane.
 *
 * An `<svg>` subtree lives in the SVG namespace. The mount must create it with
 * `createElementNS` (an HTML-namespaced lookalike renders nothing), and the
 * claim must assert the element's OWN namespace instead of the HTML ancestor
 * walk (the ancestors are legitimately SVG). Canonical mixed-case SVG names share the
 * same parser tokens as their lowercase equivalents.
 *
 * Artifact-level rows only (no browser).
 */

import { describe, expect, test } from 'vitest';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';

const SIDECAR =
  "import { defineIslandConfig } from '@openelement/router';\n" +
  'export const openElement = defineIslandConfig({ root: "shadow" });\n';

function compile(body: string): string {
  const source = SIDECAR + 'function Icon() {\n' + body + '}\n' + 'export default Icon;\n';
  return compileGeneratedElementIfAdmitted(source, 'app/islands/icon.tsx', {
    site: { tag: 'open-icon' },
  }).code;
}

function section(module: string, header: string): string {
  const start = module.indexOf(header);
  if (start < 0) return '';
  const end = module.indexOf('\nfunction ', start + header.length);
  return module.slice(start, end < 0 ? undefined : end);
}

describe('generated-element SVG subtrees', () => {
  test('mount creates the svg subtree in the SVG namespace', () => {
    const module = compile(
      '  return <svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="3"></circle></svg>;\n',
    );
    const mount = section(module, 'function Icon__mount(');
    expect(mount).toContain(`document.createElementNS("${SVG_NS}", "svg")`);
    expect(mount).toContain(`document.createElementNS("${SVG_NS}", "circle")`);
  });

  test('claim checks the own namespace inside the subtree', () => {
    const module = compile(
      '  return <svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="3"></circle></svg>;\n',
    );
    const claim = section(module, 'function Icon__claim(');
    // Both calls select the own-namespace assertion in the shared helper.
    expect(claim.split('assertElementInNamespace(').length - 1).toBe(1);
    expect(claim.split(`"${SVG_NS}"`).length - 1).toBe(1);
    expect(claim.match(/= __oe_claimEl\(.*?, 1, __oe_host\.retained\);/g)).toHaveLength(2);
  });

  test('only parser-adjusted SVG names accept canonical mixed case', () => {
    const mixed = compile('  return <svg><foreignObject/><linearGradient/></svg>;\n');
    expect(mixed).toContain(`document.createElementNS("${SVG_NS}", "foreignObject")`);
    expect(mixed).toContain(`document.createElementNS("${SVG_NS}", "linearGradient")`);
    expect(() => compile('  return <svg><linearGRADIENT/></svg>;\n')).toThrow(
      /OEIR_LEAF_UNSUPPORTED_TAG/,
    );
  });
});
