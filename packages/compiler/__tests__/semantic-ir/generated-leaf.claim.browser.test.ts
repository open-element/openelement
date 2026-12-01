/**
 * M07-2 — browser clean-path claim evidence.
 *
 * Real Chromium only (Playwright `browser.version()`). Firefox and WebKit are
 * M13 and are not a gate. This file does not rewrite the M05 / M06 mount
 * suites, and it does not treat those mount results or the M07-1 Node DOM
 * shim as a browser pass.
 *
 * The four frozen shapes claim the generated mount tree after `dispose(false)`.
 * That input is not SSR→claim. The synchronous leaf is a separate path: a
 * server HTML string is parsed, then claimed. When that string is what the
 * server constructor returns, the path is 「服务端 HTML 字符串 → 生成叶 claim」.
 *
 * The static vertical (M08-2) is a different input: the generated `__ssr()`
 * runs in Node, Chromium parses the returned string, and the generated claim
 * adopts the parser's nodes. It covers a directory whose ranges themselves
 * contain static element subtrees, so the proof includes a deep structure,
 * node identity, zero claim-period mutations and both dispose modes. The
 * mount tree is never the claim input on that path.
 */

import { describe, expect, test } from 'vitest';
import {
  SOURCE,
  functionBody,
  generatedModule,
  harnessModule,
} from './generated-leaf.claim.browser-testlib.ts';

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
    expect(boundClaim).toContain('assertSafeUrlAttribute(');
    expect(harnessModule(module, { exposeRangeClaims: true })).toContain(
      'window.__oeRangeClaims.push(',
    );
    expect(module).not.toContain('window.__oeRangeClaims');
  });
});
