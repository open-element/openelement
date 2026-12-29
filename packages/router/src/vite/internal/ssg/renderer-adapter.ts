import type { ImportDecl } from '@openelement/protocol/ssg';
import { quoteGeneratedJavaScriptValue } from './codegen-literals.ts';

const RUNTIME_MODULE = '@openelement/router/internal/server-runtime';

/** Each generated descriptor owns its import declarations. */
export function nativeServerImport(): ImportDecl {
  return {
    from: '@openelement/element/html',
    names: [
      'createDocumentStyleResources',
      'renderToString',
      'trustedHtml',
      'escapeHtml',
      'wrapInDocument',
      'documentStreamParts',
    ],
  };
}

export function nativePageImports(): ImportDecl[] {
  return [
    { from: RUNTIME_MODULE, names: ['pageDefinition'], alias: '__pageDefinition' },
    { from: RUNTIME_MODULE, names: ['routeMeta'], alias: '__routeMeta' },
    { from: RUNTIME_MODULE, names: ['localeFromPath'], alias: '__localeFromPath' },
  ];
}

export const NATIVE_PAGE_RUNTIME_LINES = [
  `mode: 'native',`,
  `renderToString,`,
  `customElements,`,
  `trustedHtml,`,
  `escapeHtml,`,
] as const;

/** Validate both raw config and independently supplied entry descriptors. */
export function assertNativeRenderer(value: unknown): void {
  if (value === undefined || value === 'native') return;
  if (value === 'lit') {
    throw new Error(
      "[openElement] renderer 'lit' is retired: " +
        'the first-party Lit renderer was removed because a Web Component host ' +
        'cannot carry the full-stack rendering scope. Use the compiled native ' +
        'renderer; no compatibility adapter is provided.',
    );
  }
  throw new Error(
    `[openElement] renderer must be 'native' (got ${quoteGeneratedJavaScriptValue(
      String(value),
    )}). ` +
      'Renderer selection is explicit openElement({ renderer }) config and is never inferred.',
  );
}
