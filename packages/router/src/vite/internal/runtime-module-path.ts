import { fileURLToPath } from 'node:url';
import { normalizeSeparators } from '@openelement/element/internal/build-utils';

// Generated imports have no static edge in the Router build. Dev, production
// and packaging use the same roots. Vite follows their ordinary imports.
export const VIRTUAL_RUNTIME_SPECIFIERS = {
  scheduler: 'virtual:open-client-runtime/scheduler',
  enhance: 'virtual:open-client-runtime/enhance',
  documentIslands: 'virtual:open-client-runtime/document-islands.ts',
  documentServices: 'virtual:open-client-runtime/element-document-services.ts',
} as const;

export const runtimeSources: ReadonlyMap<string, string> = new Map([
  [VIRTUAL_RUNTIME_SPECIFIERS.scheduler, 'island-scheduler'],
  [VIRTUAL_RUNTIME_SPECIFIERS.enhance, 'form-enhancement-loader'],
  [VIRTUAL_RUNTIME_SPECIFIERS.documentIslands, 'document-islands'],
  [VIRTUAL_RUNTIME_SPECIFIERS.documentServices, 'element-document-services'],
]);

export function resolveClientRuntime(id: string): string | null {
  const name = runtimeSources.get(id);
  if (!name) return null;
  const extension = import.meta.filename.endsWith('.ts') ? 'ts' : 'js';
  return normalizeSeparators(fileURLToPath(new URL(`./ssg/${name}.${extension}`, import.meta.url)));
}
