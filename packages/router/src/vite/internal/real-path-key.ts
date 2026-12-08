/**
 * Set-key discipline for filesystem identities (V1-01: the ONE rule).
 *
 * Identity is a fact about the FILE, not about the spelling it was reached
 * through: `os.tmpdir()` spellings (`/var/folders/…`) and the paths the kernel
 * reports (`/private/var/folders/…` on macOS, symlinked tmp roots on CI
 * runners) must key to the same entry or a guard silently rejects its own
 * directory's events. Keys are realpaths; a path not yet on disk falls back to
 * its parent directory's real path plus the entry name, which stays stable
 * across both spellings.
 *
 * CONSUMERS (all read this module, none re-implements the rule): the dev
 * style session's configuration-input watch set (`dev-style-session.ts`), the
 * dev watch guards and route/island change detection (`plugin-watch.ts`), the
 * module-graph invalidation match (`module-graph-invalidation.ts`), the dev
 * watch registration ledger (`dev-watch-registration.ts`) and the client build
 * graph's delivered-tag join (`cli/build-client-graph.ts`).
 *
 * The fallback joins through `path.join` so a not-yet-existing child key spells
 * its separators the way THIS host's `realpathSync` spells them: on Windows a
 * hardcoded `/` would key `C:\dir/name` while the later event realpaths to
 * `C:\dir\name`, and the set would never recognize its own entry.
 */
import { realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

export const realPathKey = (file: string): string => {
  try {
    return realpathSync.native(file);
  } catch {
    try {
      return join(realpathSync.native(dirname(file)), basename(file));
    } catch {
      return file;
    }
  }
};
