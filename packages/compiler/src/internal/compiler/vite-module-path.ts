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
