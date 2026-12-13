/**
 * Inspect claim compare-before-write emission. The actual browser claims run
 * in generated-leaf.claim.browser.clean-path-browser.test.ts.
 */

import { describe, expect, test } from 'vitest';
import { SOURCE, functionBody, generatedModule } from './generated-leaf.claim.browser-testlib.ts';

describe('M07-2 claim emission (not browser qualification)', () => {
  test('mount writes stay unconditional and claim writes compare before touching the DOM', () => {
    const module = generatedModule(SOURCE);
    const repeatMount = functionBody(module, 'Repeat__mount');
    const repeatClaim = functionBody(module, 'Repeat__claim');
    expect(repeatMount).toContain('.nodeValue = displayValue(');
    expect(repeatMount).not.toContain('nodeValue !==');
    expect(repeatClaim).toContain('.nodeValue !==');
    expect(repeatClaim).toContain('bindSignalWrites(');
    const boundClaim = functionBody(module, 'Bound__claim');
    expect(boundClaim).toContain('hasAttribute(');
    expect(boundClaim).toContain('getAttribute(');
    expect(module).not.toContain('assertSafeUrlAttribute');
    const link = generatedModule('function Link(props) { return <a href={props.url}>go</a>; }');
    expect(functionBody(link, 'Link__claim')).toContain('assertSafeUrlAttribute("href"');
    const deepClaim = functionBody(module, 'Deep__claim');
    expect([...deepClaim.matchAll(/\bclaimStaticSiblingRange\(/gu)]).toHaveLength(2);
    expect(module).not.toContain('observed-runtime');
  });
});
