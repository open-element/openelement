/**
 * The SSG client-only island stub must carry the canonical pure object
 * sidecar and no Router runtime import: the stub is loaded inside the
 * self-contained SSR bundle where `@openelement/router` is not a runtime peer.
 */
import { expect, test } from 'vitest';
import { analyzeModuleSemantics } from '../../compiler/src/internal/compiler/semantic-core/module-analysis.ts';
import { clientOnlyIslandStubSource } from '../src/vite/internal/ssg/client-only-island-stub.ts';
import { readIslandConfig } from '../src/vite/internal/ssg/island-scanner.ts';

test('the client-only island stub declares a pure object sidecar', () => {
  const source = clientOnlyIslandStubSource('client-only-widget');
  expect(source).toContain('export const tagName = "client-only-widget";');
  expect(source).toContain('export const openElement = { ssr: false };');
  expect(source).not.toContain('defineIslandConfig');
  expect(source).not.toContain('@openelement/router');
  expect(readIslandConfig(source)).toEqual({ ssr: false });
  expect(
    analyzeModuleSemantics(source, 'app/islands/client-only-widget.tsx').hasGeneratedElementSidecar,
  ).toBe(true);
});
