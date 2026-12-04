/** Vite's forward-slash spelling of a module path. */
export function toPosixModulePath(path: string): string {
  return path.replaceAll('\\', '/');
}

/** Absolute Vite module IDs may be POSIX, drive-rooted, or UNC paths. */
export function isAbsoluteModulePath(path: string): boolean {
  return path.startsWith('/') || /^[A-Za-z]:\//u.test(path);
}

/** Start TypeScript's config lookup in the file's directory, preserving disk roots. */
export function moduleFileDirectory(absolutePath: string): string {
  const slash = absolutePath.lastIndexOf('/');
  return absolutePath.slice(
    0,
    slash === 0 || (slash === 2 && absolutePath[1] === ':') ? slash + 1 : slash,
  );
}

/**
 * Compile-time source identity for a module: absolute Vite ids are converted
 * to project-relative POSIX paths so Part Program `metadata.sourceFile` and
 * `sourceMap.file` never embed the build machine's path. Module resolution,
 * diagnostics, and HMR keys keep using the caller's own id.
 *
 * Anchors are explicit, never guessed from path substrings (a checkout living
 * under e.g. `/srv/www/` must not fool the cut): the Vite project root first,
 * then the workspace root when the caller knows it (a module outside the
 * project root is typically a linked workspace package). Callers that hand
 * the compiler a path outside every known root (synthetic ids, projects
 * without a Vite root) get the id back unchanged — there is no
 * correct relative form to invent, and the library boundary must not reject
 * paths it cannot anchor. This module stays runtime-neutral: resolving a
 * workspace root from disk is the caller's job.
 *
 * Windows is the reason the anchor comparison is not string equality: Vite
 * normalizes ids to `C:/...` while a caller-supplied root may still be the
 * native `C:\...`, and drive-letter casing is not significant on win32.
 * Comparing the POSIX, case-folded forms (win32 only; POSIX stays exact) is
 * what makes a Windows id anchor at all — without it every win32 id is
 * returned absolute, so hosts keyed by the documented project-relative
 * identity never admit the module (the Windows ABI gate's island never
 * reached the generated lane and the authored component import survived to
 * the bundler).
 */
export function stableModuleId(
  file: string,
  root: string | undefined,
  workspaceRoot?: string,
): string {
  const clean = file.split('?', 1)[0];
  const posix = toPosixModulePath(clean);
  if (!isAbsoluteModulePath(posix)) return clean;
  const win32 = /^[A-Za-z]:\//u.test(posix);
  const fold = win32 ? (value: string): string => value.toLowerCase() : (value: string) => value;
  const id = fold(posix);
  for (const base of [root, workspaceRoot]) {
    if (!base) continue;
    const anchor = fold(toPosixModulePath(base));
    const prefix = anchor.endsWith('/') ? anchor : `${anchor}/`;
    if (id.startsWith(prefix)) return posix.slice(prefix.length);
  }
  return clean;
}

/** TypeScript source roots include declarations and both module formats. */
export function isTypeScriptSourcePath(file: string): boolean {
  return /\.(?:[cm]?ts|tsx)$/iu.test(file);
}
