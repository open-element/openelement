/**
 * module-id.ts — the Router's ONE module-id comparison rule (V1-02).
 *
 * Vite/Rollup hand the same module to different passes through different
 * spellings of the SAME id: a query suffix (`?v=…`, `?raw`, HMR timestamps)
 * and — on Windows — native path separators, while the emitted graph stores
 * POSIX ids. Every registry that keys by module id must reduce those spellings
 * to one comparison form or two maps of the same build disagree about the same
 * file.
 *
 * This module owns that reduction. The three registries that previously
 * carried verbatim private copies — `client-asset-manifest.ts`,
 * `internal/element-runtime-chunk.ts` and
 * `internal/island-style-declarations.ts` — import this function instead; a
 * fourth private copy is a second truth and fails the convergence guard
 * (`__tests__/module-id-identity.test.ts`).
 *
 * The rule is deliberately narrow: strip the query, normalize separators to
 * POSIX, collapse duplicate slashes (the shared `normalizeSeparators`). It does
 * NOT resolve realpaths, extensions or package identities — callers with a
 * filesystem-identity question use `real-path-key.ts`, and the browser-entry
 * graph's machine-independent artifact identity is a separate, richer rule
 * (`browser-entry-graph-artifact-identity.ts`) because it must also place
 * `node_modules` and virtual ids.
 */
import { normalizeSeparators } from '@openelement/element/build-utils';

/** The comparison spelling of one bundler module id. */
export function normalizeModuleId(id: string): string {
  return normalizeSeparators(id.split('?', 1)[0] ?? id);
}
