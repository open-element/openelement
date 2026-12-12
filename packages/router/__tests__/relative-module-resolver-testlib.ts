import { statSync } from 'node:fs';
import { dirname, extname, resolve as resolvePath } from 'node:path';
import type { ModuleWalkResolver } from '../src/vite/internal/module-graph-walk.ts';

/** Relative-specifier resolver double (production resolution is the bundler's). */
export function relativeModuleResolver(): ModuleWalkResolver {
  const extensions = ['.tsx', '.ts', '.jsx', '.js'];
  const probe = (base: string): string | undefined => {
    const candidates = extname(base) ? [base] : extensions.map((extension) => base + extension);
    for (const candidate of candidates) {
      try {
        if (statSync(candidate).isFile()) return candidate;
      } catch {
        // keep probing
      }
    }
    return undefined;
  };
  return {
    resolve(specifier: string, importer?: string) {
      if (!specifier.startsWith('.') || importer === undefined) return Promise.resolve(null);
      const id = probe(resolvePath(dirname(importer), specifier));
      return Promise.resolve(id === undefined ? null : { id });
    },
  };
}
