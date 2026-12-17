/** Authored modules use ESM. Prefer TypeScript for extensionless imports. */
export const SOURCE_MODULE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.mts'] as const;

const SOURCE_MODULE_EXTENSION_SET: ReadonlySet<string> = new Set(SOURCE_MODULE_EXTENSIONS);

/** Whether a clean path spelling ends in an authored source-module extension. */
export function isSourceModulePath(path: string): boolean {
  const dot = path.lastIndexOf('.');
  return dot > path.lastIndexOf('/') && SOURCE_MODULE_EXTENSION_SET.has(path.slice(dot));
}

/**
 * Strip one trailing source-module extension; a spelling that does not end in
 * one is returned unchanged (the caller's own contract decides what that means).
 */
export function stripSourceModuleExtension(path: string): string {
  const dot = path.lastIndexOf('.');
  if (dot <= path.lastIndexOf('/')) return path;
  const extension = path.slice(dot);
  return SOURCE_MODULE_EXTENSION_SET.has(extension) ? path.slice(0, dot) : path;
}
